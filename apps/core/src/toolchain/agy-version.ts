/**
 * agy is one binary with no package file beside it, so its version comes from `agy --version`, run in
 * the runner (core never runs a CLI itself). agy also updates itself during runs: the answer is kept
 * only while the file stays the same.
 */
import { statSync } from 'node:fs';
import path from 'node:path';
import { execCommand, runnerSystemCommand } from '../command-exec.js';
import { isVersion } from '../updates/versions.js';

const TIMEOUT_MS = 10_000;
/** A failed read (the runner was away) is tried again after this. */
const RETRY_MS = 30_000;

/** The release agy's installer and `agy update` fetch, per platform. */
const MANIFEST_URL = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests';

export function agyManifestUrl(arch: string = process.arch): string {
  return `${MANIFEST_URL}/linux_${arch === 'arm64' ? 'arm64' : 'amd64'}.json`;
}

const answers = new Map<string, { stamp: string; at: number; version: Promise<string | null> }>();

/** The installed version, null when agy does not say it, undefined when it is not installed. */
export async function installedAgyVersion(toolsDir: string): Promise<string | null | undefined> {
  const file = path.join(toolsDir, 'bin', 'agy');
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  const stamp = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  const known = answers.get(file);
  if (known?.stamp === stamp && ((await known.version) || Date.now() - known.at < RETRY_MS))
    return known.version;
  const version = askVersion(file);
  answers.set(file, { stamp, at: Date.now(), version });
  return version;
}

async function askVersion(file: string): Promise<string | null> {
  try {
    const result = await execCommand(
      runnerSystemCommand({ file, args: ['--version'], cwd: '/', timeoutMs: TIMEOUT_MS }),
    );
    const version = result.stdout.trim();
    return result.exitCode === 0 && isVersion(version) ? version : null;
  } catch {
    return null;
  }
}
