/**
 * Installs the SDK that a program in a project asks for. Such a program may not change the runner's
 * tools, so `emberline-sdk install <id>` leaves a file in the project's home and waits; core then
 * installs what Settings would: only SDKs Emberline knows, at versions it pins and checks.
 *
 * `<home>/.emberline-sdk/<id>.ask` is the question, `<id>.done` the answer: the exit code on the first
 * line, what to say below it. The folder is the agents', so nothing in it is read but names, and an
 * answer is only ever written to a new file.
 */
import { lstatSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SdkId } from '@emberline/protocol';
import type { PtydBridge } from '../ptyd-bridge.js';
import { homesDir } from '../project-home.js';
import type { ToolchainService } from './service.js';

const POLL_MS = 2_000;
const FOLDER = '.emberline-sdk';

interface Request {
  folder: string;
  id: SdkId;
}

const isFolder = (folder: string) => lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() === true;

function asked(root: string): Request[] {
  const homes = homesDir(root);
  if (!isFolder(homes)) return [];
  return readdirSync(homes).flatMap((home) => {
    const folder = path.join(homes, home, FOLDER);
    try {
      if (!isFolder(path.join(homes, home)) || !isFolder(folder)) return [];
      return readdirSync(folder).flatMap((name) => {
        const id = SdkId.safeParse(/^(.+)\.ask$/.exec(name)?.[1]);
        return id.success ? [{ folder, id: id.data }] : [];
      });
    } catch {
      return [];
    }
  });
}

export class SdkRequests {
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly toolchain: Pick<ToolchainService, 'executeSdkAction' | 'getSdkStatuses'>,
    private readonly ptyd: Pick<PtydBridge, 'status' | 'get'>,
    private readonly workspacesDir: string,
    private readonly pollMs = POLL_MS,
  ) {}

  start(): void {
    this.timer ??= setInterval(() => void this.look(), this.pollMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Answers the first question there is; the others wait, as two installs at once do anywhere. */
  async look(): Promise<void> {
    if (this.busy || this.ptyd.status !== 'connected') return;
    this.busy = true;
    try {
      const [first, ...rest] = asked(this.workspacesDir);
      if (!first) return;
      const result = await this.install(first.id);
      // Busy with another install: asked again the next time.
      if (!result) return;
      for (const request of [first, ...rest.filter((other) => other.id === first.id)])
        this.answer(request, result);
    } catch {
      // The runner went away: the question is still there when it is back.
    } finally {
      this.busy = false;
    }
  }

  private async install(id: SdkId): Promise<{ code: number; text: string } | null> {
    const status = (await this.toolchain.getSdkStatuses()).find((sdk) => sdk.id === id);
    if (status?.installing) return null;
    if (status?.installed) return { code: 0, text: `${id} is there.` };
    let session: string;
    try {
      session = (await this.toolchain.executeSdkAction(id, { action: 'install' })).terminal.id;
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 409) return null;
      return { code: 1, text: error instanceof Error ? error.message : String(error) };
    }
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
      const info = (await this.ptyd.get().list()).sessions.find((s) => s.id === session);
      if (info?.status === 'running') continue;
      const code = info?.exitCode ?? 1;
      return {
        code,
        text:
          code === 0
            ? `Installed ${id}.`
            : `Installing ${id} failed. Settings, under Project SDKs, shows more.`,
      };
    }
  }

  private answer({ folder, id }: Request, { code, text }: { code: number; text: string }): void {
    try {
      const done = path.join(folder, `${id}.done`);
      rmSync(done, { force: true });
      writeFileSync(done, `${code}\n${text}\n`, { flag: 'wx' });
      rmSync(path.join(folder, `${id}.ask`), { force: true });
    } catch {
      // The project was deleted, or its disk is full: the program gives up by itself.
    }
  }
}
