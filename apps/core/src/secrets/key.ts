/**
 * Where the secrets key comes from: EMBERLINE_SECRETS_KEY, else a `secrets.key` file (created 0600 when
 * allowed). The file lies in the key folder (EMBERLINE_SECRETS_KEY_DIR, `/keys` in the image) when a
 * volume of its own is mounted there, so that a copy of the data does not hold the key to it; else in
 * the data folder, as before 0.29.0.
 */
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import { SecretsKeyError } from './box.js';

export const SECRETS_KEY_ENV = 'EMBERLINE_SECRETS_KEY';
export const SECRETS_KEY_DIR_ENV = 'EMBERLINE_SECRETS_KEY_DIR';
export const SECRETS_KEY_FILE = 'secrets.key';
/** Left in the data folder once the key moved out of it, for whoever looks for it there. */
export const KEY_MOVED_FILE = 'secrets.key.moved.txt';

/** Whether something is mounted at exactly `dir`: a folder of the container itself is gone with it. */
export function isMounted(dir: string, mountinfo = '/proc/self/mountinfo'): boolean {
  try {
    const at = path.resolve(dir);
    return readFileSync(mountinfo, 'utf8')
      .split('\n')
      .some((line) => line.split(' ')[4] === at);
  } catch {
    return false;
  }
}

/** 32 bytes in standard base64 (`openssl rand -base64 32`), or null. */
function decodeKey(text: string): Buffer | null {
  return /^[A-Za-z0-9+/]{43}=$/.test(text) ? Buffer.from(text, 'base64') : null;
}

const errorCode = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? 'an error';

function fsyncPath(target: string, flags: string): void {
  const fd = openSync(target, flags);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** `link` errors that mean the volume has no hard links (SMB/CIFS, some FUSE mounts). */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS']);
/** Directory fsync errors from such volumes; the key file itself is synced already. */
const NO_DIRECTORY_FSYNC = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EISDIR']);

/** The filesystem calls {@link createKeyFile} publishes a key with; tests replace them. */
export interface KeyFileOps {
  link(from: string, to: string): void;
  rename(from: string, to: string): void;
  exists(file: string): boolean;
  fsyncDir(dir: string): void;
}

export const NODE_KEY_FILE_OPS: KeyFileOps = {
  link: linkSync,
  rename: renameSync,
  exists: existsSync,
  fsyncDir: (dir) => fsyncPath(dir, 'r'),
};

/**
 * Writes a new key durably before anything is sealed with it: a 0600 temp file in the same
 * directory, synced, then hard-linked into place (fails when `file` exists, so a key is never
 * replaced), then the directory synced. A temp file left by a crash is never read as the key.
 * On a volume without hard links (SMB/CIFS, some FUSE mounts) the synced temp file is renamed into
 * place once no key exists, then read back; the directory sync is best effort there.
 */
export function createKeyFile(file: string, key: Buffer, ops: KeyFileOps = NODE_KEY_FILE_OPS): void {
  const tmp = `${file}.tmp`;
  const text = `${key.toString('base64')}\n`;
  let linked = true;
  rmSync(tmp, { force: true });
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, 0o600); // the mode above is filtered by the umask
    try {
      ops.link(tmp, file);
    } catch (error) {
      if (!NO_HARD_LINKS.has(errorCode(error))) throw error;
      // Known window, accepted: rename replaces its target. A key another start creates after the
      // check below is replaced, and if that start already read its own key back it goes on sealing
      // with a key that is no longer on disk. The read-back only catches a rename that lands after
      // ours. Two cores on one /data volume are not supported, so only that setup can hit this.
      if (ops.exists(file)) throw Object.assign(new Error(`${file} already exists`), { code: 'EEXIST' });
      ops.rename(tmp, file);
      linked = false;
      if (readFileSync(file, 'utf8') !== text) {
        throw Object.assign(new Error(`${file} was replaced by another start`), { code: 'EEXIST' });
      }
    }
  } finally {
    rmSync(tmp, { force: true });
  }
  try {
    ops.fsyncDir(path.dirname(file));
  } catch (error) {
    if (linked || !NO_DIRECTORY_FSYNC.has(errorCode(error))) throw error;
  }
}

/** The key in `file`, limited to its owner; throws when it is none. */
function readKeyFile(file: string): Buffer {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new SecretsKeyError(`${file} could not be read (${errorCode(error)})`);
  }
  const key = decodeKey(text.trim());
  if (!key) throw new SecretsKeyError(`${file} does not hold 32 bytes of base64`);
  try {
    if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
  } catch (error) {
    throw new SecretsKeyError(`${file} could not be limited to mode 0600 (${errorCode(error)})`);
  }
  return key;
}

export interface SecretsKeyOptions {
  env: NodeJS.ProcessEnv;
  dataDir: string;
  allowCreate: boolean;
  /** Whether a key opens what is stored; asked only when there are two different ones. */
  opens?: (key: Buffer) => boolean;
  mounted?: (dir: string) => boolean;
}

export function loadSecretsKey({
  env,
  dataDir,
  allowCreate,
  opens = () => true,
  mounted = isMounted,
}: SecretsKeyOptions): {
  key: Buffer;
  source: 'env' | 'file' | 'created';
  file: string;
  /** Where the key file belongs instead of the data folder ({@link moveKeyFile}, once it is proven). */
  moveTo?: string;
} {
  const inData = path.join(dataDir, SECRETS_KEY_FILE);
  const fromEnv = env[SECRETS_KEY_ENV]?.trim();
  if (fromEnv) {
    const key = decodeKey(fromEnv);
    if (!key)
      throw new SecretsKeyError(`${SECRETS_KEY_ENV} is not 32 bytes of base64 (openssl rand -base64 32)`);
    return { key, source: 'env', file: inData };
  }
  const keyDir = env[SECRETS_KEY_DIR_ENV]?.trim();
  const apart = keyDir && mounted(keyDir) ? path.join(keyDir, SECRETS_KEY_FILE) : null;
  const old = existsSync(inData) ? readKeyFile(inData) : null;
  if (apart && existsSync(apart)) {
    const key = readKeyFile(apart);
    // The same one is there when a start was cut off while it moved the key. Another one was put there
    // by a person, with an older backup for example, and counts when only it opens what is stored.
    if (old && !old.equals(key) && !opens(key) && opens(old))
      return { key: old, source: 'file', file: inData };
    return { key, source: 'file', file: apart, ...(old?.equals(key) ? { moveTo: apart } : {}) };
  }
  if (old) return { key: old, source: 'file', file: inData, ...(apart ? { moveTo: apart } : {}) };
  if (!allowCreate) {
    throw new SecretsKeyError(
      `no ${SECRETS_KEY_ENV} and no ${apart ?? inData}, but the database holds encrypted secrets${
        existsSync(path.join(dataDir, KEY_MOVED_FILE)) ? ` (see ${path.join(dataDir, KEY_MOVED_FILE)})` : ''
      }`,
      { keyLost: true },
    );
  }
  const key = randomBytes(32);
  // A key folder that core may not write is as good as none.
  for (const file of apart ? [apart, inData] : [inData]) {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      createKeyFile(file, key);
      return { key, source: 'created', file };
    } catch (error) {
      if (file === inData) throw new SecretsKeyError(`${file} could not be created (${errorCode(error)})`);
    }
  }
  throw new SecretsKeyError('no place for the key');
}

/**
 * Moves the proven key out of the data folder: the new file is durable and read back before the old one
 * goes. Returns false, with the old one in place, when the key folder can't be written.
 */
export function moveKeyFile(key: Buffer, dataDir: string, to: string): boolean {
  const from = path.join(dataDir, SECRETS_KEY_FILE);
  try {
    if (!existsSync(to)) createKeyFile(to, key);
    if (!readKeyFile(to).equals(key)) return false;
    writeFileSync(
      path.join(dataDir, KEY_MOVED_FILE),
      `The key of the stored secrets is no longer in this folder but in ${to}, in a volume of its own.\n` +
        `Before you go back to an Emberline older than 0.29.0, copy it here as ${SECRETS_KEY_FILE}.\n`,
    );
    rmSync(from);
    return true;
  } catch {
    return false;
  }
}
