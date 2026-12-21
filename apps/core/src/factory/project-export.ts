/** A project's archive: its files without git's data and installed packages. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function exportProjectTarGz(workspacePath: string): Promise<Buffer> {
  // S19: a private directory per export; a shared timestamped name collided for concurrent exports.
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'emberline-export-'));
  const tmpFile = path.join(tmpDir, 'export.tar.gz');
  try {
    // The one local process core still starts: the image's own tar only reads files (symlinks are
    // archived as links, never followed), so nothing from the workspace executes.
    await execFileAsync(
      'tar',
      ['-czf', tmpFile, '--exclude=.git', '--exclude=node_modules', '--exclude=.emberline', '.'],
      { cwd: workspacePath, timeout: 60_000 },
    );
    return await readFile(tmpFile);
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
