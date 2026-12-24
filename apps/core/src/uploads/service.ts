/**
 * Every file a person gave Emberline, in one list: those of the assistant's chats, in core's data
 * folder, and those of tasks, in the folder of their project. What an agent made of a file in the
 * project is the project's own and not touched here.
 */
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { type Upload, type UploadsResponse } from '@emberline/protocol';
import { eq, like } from 'drizzle-orm';
import type { AssistantService } from '../assistant/service.js';
import { readAssistantSettings } from '../assistant/settings.js';
import type { Db } from '../db/index.js';
import { projects, tickets } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { mimeTypeOf } from '../factory/files.js';
import { matchesDeclaredType } from '../factory/materials.js';
import { TASK_ATTACHMENTS_DIR } from '../factory/orchestration.js';
import { isMissing, openFileUnder, realDirUnder, SafeRoot, UnsafePathError } from '../outputs/safe-fs.js';
import type { TicketService } from '../tickets/service.js';

/** `<time>-<number>-<name>`, as persistTaskAttachments writes it. */
const STORED = /^(\d{13})-\d+-([A-Za-z0-9._-]+)$/;
const VIEW_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** A larger picture is not loaded only to show it small. */
const VIEW_BYTES_MAX = 2 * 1024 * 1024;

const gone = () => new HttpError(404, 'not_found', 'This file does not exist any more.');

export interface UploadServiceDeps {
  db: Db;
  tickets: Pick<TicketService, 'forgetAttachment'>;
  assistant: Pick<AssistantService, 'uploads'>;
  workspacesDir: string;
}

export class UploadService {
  constructor(private readonly deps: UploadServiceDeps) {}

  async list(): Promise<UploadsResponse> {
    const { db, assistant } = this.deps;
    const all = db.select({ id: projects.id, name: projects.name, path: projects.path }).from(projects).all();
    const chats = assistant.uploads().map(({ file, projectId, createdAt, proposed }): Upload => {
      const project = all.find((p) => p.id === projectId);
      return {
        url: `/api/assistant/messages/${file.messageId}/files/${file.index + 1}`,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        createdAt: createdAt.toISOString(),
        picture: file.view !== null,
        project: project ? { id: project.id, name: project.name } : null,
        from: { kind: 'chat' },
        neededBy: [],
        proposed,
      };
    });
    const naming = this.ticketsWithFiles();
    const ofTasks = await Promise.all(all.map((project) => this.ofProject(project, naming)));
    const uploads = [...chats, ...ofTasks.flat()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { uploads, chats: readAssistantSettings(db).enabled };
  }

  /** The file of a task to download; `view`: only a picture small enough to show in the list. */
  async taskFile(
    projectId: string,
    stored: string,
    view: boolean,
  ): Promise<{ name: string; mimeType: string; bytes: Buffer }> {
    const { workspace, name } = this.place(projectId, stored);
    const opened = await openFileUnder(
      this.deps.workspacesDir,
      workspace,
      `${TASK_ATTACHMENTS_DIR}/${stored}`,
    ).catch((error: unknown) => {
      if (isMissing(error) || error instanceof UnsafePathError) throw gone();
      throw error;
    });
    try {
      const mimeType = mimeTypeOf(name);
      if (view && !hasView(mimeType, opened.size)) throw gone();
      const bytes = await opened.handle.readFile();
      // Its name says that it is a picture; only its first bytes make it one.
      if (view && !matchesDeclaredType(mimeType, bytes)) throw gone();
      return { name, mimeType, bytes };
    } finally {
      await opened.handle.close();
    }
  }

  /** Deletes the file of a task. The task stays, and its text says that the file is gone. */
  async deleteTaskFile(projectId: string, stored: string): Promise<void> {
    const { workspace, name } = this.place(projectId, stored);
    const at = path.join(workspace, TASK_ATTACHMENTS_DIR, stored);
    const using = this.ticketsWithFiles().filter((x) => x.body.includes(at));
    const removed = await this.folder(workspace)
      .unlinkFile(stored)
      .catch((error: unknown) => {
        if (error instanceof UnsafePathError) throw gone();
        throw error;
      });
    if (!removed) throw gone();
    this.deps.tickets.forgetAttachment(
      using.map((x) => x.id),
      at,
      name,
    );
  }

  private place(projectId: string, stored: string): { workspace: string; name: string } {
    const project = this.deps.db
      .select({ path: projects.path })
      .from(projects)
      .where(eq(projects.id, projectId))
      .get();
    const name = STORED.exec(stored)?.[2];
    if (!project || !name) throw gone();
    return { workspace: project.path, name };
  }

  private folder(workspace: string): SafeRoot {
    const { workspacesDir } = this.deps;
    return new SafeRoot(
      workspacesDir,
      path.join(path.relative(workspacesDir, workspace), TASK_ATTACHMENTS_DIR),
    );
  }

  private ticketsWithFiles() {
    return this.deps.db
      .select({
        id: tickets.id,
        projectId: tickets.projectId,
        key: tickets.key,
        title: tickets.title,
        status: tickets.status,
        body: tickets.body,
      })
      .from(tickets)
      .where(like(tickets.body, `%/${TASK_ATTACHMENTS_DIR}/%`))
      .all();
  }

  private async ofProject(
    project: { id: string; name: string; path: string },
    naming: ReturnType<UploadService['ticketsWithFiles']>,
  ): Promise<Upload[]> {
    const dir = path.join(project.path, TASK_ATTACHMENTS_DIR);
    // An agent can put a link in its place: what lies elsewhere is no upload.
    const real = await realDirUnder(this.deps.workspacesDir, dir).catch(() => null);
    if (!real) return [];
    const names = await readdir(real).catch(() => []);
    const found = await Promise.all(
      names.map(async (stored): Promise<Upload | null> => {
        const parts = STORED.exec(stored);
        const info = parts && (await lstat(path.join(real, stored)).catch(() => null));
        if (!parts || !info?.isFile()) return null;
        const using = naming.filter((x) => x.body.includes(path.join(dir, stored)));
        const mimeType = mimeTypeOf(parts[2]!);
        return {
          url: `/api/uploads/tasks/${project.id}/${stored}`,
          name: parts[2]!,
          mimeType,
          sizeBytes: info.size,
          createdAt: new Date(Number(parts[1])).toISOString(),
          picture: hasView(mimeType, info.size),
          project: { id: project.id, name: project.name },
          from: {
            kind: 'task',
            tickets: using.map(({ id, projectId, key, title }) => ({ id, projectId, key, title })),
          },
          neededBy: using.filter((x) => x.status !== 'done').map((x) => x.key),
          proposed: false,
        };
      }),
    );
    return found.filter((upload) => upload !== null);
  }
}

const hasView = (mimeType: string, sizeBytes: number): boolean =>
  VIEW_TYPES.includes(mimeType) && sizeBytes <= VIEW_BYTES_MAX;
