/**
 * The three programs that scan a project: Trivy, Gitleaks and Semgrep. They are not part of the image:
 * each is installed into the tools volume the first time it is needed, and brought up to date before a
 * scan. Core only reads there which version is in place; everything runs in the runner.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ScanTopic, UpdateItem } from '@emberline/protocol';
import { execCommand, lastWords, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { compareVersions, isVersion } from '../updates/versions.js';

export const SCANNER_IDS = ['trivy', 'gitleaks', 'semgrep'] as const;
export type ScannerId = (typeof SCANNER_IDS)[number];

export const SCANNER_NAMES: Record<ScannerId, string> = {
  trivy: 'Trivy',
  gitleaks: 'Gitleaks',
  semgrep: 'Semgrep',
};
export const SCANNER_OF: Record<ScanTopic, ScannerId> = {
  packages: 'trivy',
  keys: 'gitleaks',
  code: 'semgrep',
};

/** A release this young is left alone: one that was tampered with is usually found within days. */
const SETTLED_MS = 3 * 24 * 60 * 60_000;
const LATEST_FOR_MS = 12 * 60 * 60_000;
/** After a failed look the next one waits this long. */
const FAILED_FOR_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;

interface GithubSource {
  repository: string;
  /** The file of a release for this machine. */
  asset: (version: string, arm: boolean) => string;
}
const GITHUB: Partial<Record<ScannerId, GithubSource>> = {
  trivy: {
    repository: 'aquasecurity/trivy',
    asset: (version, arm) => `trivy_${version}_Linux-${arm ? 'ARM64' : '64bit'}.tar.gz`,
  },
  gitleaks: {
    repository: 'gitleaks/gitleaks',
    asset: (version, arm) => `gitleaks_${version}_linux_${arm ? 'arm64' : 'x64'}.tar.gz`,
  },
};

interface Release {
  version: string;
  /** Null for Semgrep, which pip gets and checks. */
  download: { url: string; sha256: string } | null;
}

/** $1: folder, $2: address, $3: checksum, $4: program. The mark is made last, so half an install never counts. */
const INSTALL_ARCHIVE = `set -eu
rm -rf -- "$1"; mkdir -p -- "$1/bin"
curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$1/archive" -- "$2"
echo "$3  $1/archive" | sha256sum -c --quiet -
tar -xzf "$1/archive" -C "$1/bin" --no-same-owner -- "$4"
rm -f -- "$1/archive"
"$1/bin/$4" --version >/dev/null 2>&1 || "$1/bin/$4" version >/dev/null
touch "$1/.ok"`;
/** $1: folder, $2: version. */
const INSTALL_SEMGREP = `set -eu
rm -rf -- "$1"; mkdir -p -- "$1"
HOME="$1/home" PIPX_HOME="$1/pipx" PIPX_BIN_DIR="$1/bin" PIP_NO_CACHE_DIR=1 pipx install --quiet "semgrep==$2"
rm -rf -- "$1/home"
touch "$1/.ok"`;
/** $1: folder of the scanner, $2: the version that stays. */
const REMOVE_OTHERS = 'cd "$1" && for d in */; do [ "$d" = "$2/" ] || rm -rf -- "./$d"; done';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ScannersOptions {
  toolsDir?: string;
  fetch?: FetchLike;
  now?: () => number;
}

export class Scanners {
  private readonly dir: string;
  private readonly fetch: FetchLike;
  private readonly now: () => number;
  private readonly latest = new Map<ScannerId, { at: number; release: Promise<Release> }>();
  /** One scan or install with a scanner at a time: they share its folder and its data. */
  private readonly using = new KeyedMutex();

  constructor(options: ScannersOptions = {}) {
    const tools = options.toolsDir ?? process.env.EMBERLINE_TOOLS_DIR ?? '/opt/ai-tools';
    this.dir = path.join(tools, 'scanners');
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? Date.now;
  }

  /** What a scanner keeps between its scans. */
  dataDir(id: ScannerId): string {
    return path.join(this.dir, `${id}-data`);
  }

  private folder(id: ScannerId, version: string): string {
    return path.join(this.dir, id, version);
  }

  installed(id: ScannerId): string | null {
    try {
      return (
        readdirSync(path.join(this.dir, id))
          .filter((name) => isVersion(name) && existsSync(path.join(this.folder(id, name), '.ok')))
          .sort(compareVersions)
          .at(-1) ?? null
      );
    } catch {
      return null;
    }
  }

  private newest(id: ScannerId): Promise<Release> {
    const known = this.latest.get(id);
    if (known && this.now() - known.at < LATEST_FOR_MS) return known.release;
    const entry = { at: this.now(), release: this.lookUp(id) };
    this.latest.set(id, entry);
    entry.release.catch(() => {
      entry.at = this.now() - LATEST_FOR_MS + FAILED_FOR_MS;
    });
    return entry.release;
  }

  private async json(url: string, from: string): Promise<unknown> {
    const res = await this.fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'emberline-update-check' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${from} answered ${res.status}`);
    return res.json();
  }

  /** The newest release that has been out for some days, or the newest of all when none has. */
  private settled<T extends { version: string; at: number }>(releases: T[]): T | undefined {
    const known = releases
      .filter((r) => /^\d+(?:\.\d+)+$/.test(r.version))
      .sort((a, b) => compareVersions(b.version, a.version));
    return known.find((r) => this.now() - r.at >= SETTLED_MS) ?? known[0];
  }

  private async lookUp(id: ScannerId): Promise<Release> {
    const source = GITHUB[id];
    if (!source) {
      const { releases = {} } = (await this.json(`https://pypi.org/pypi/${id}/json`, 'PyPI')) as {
        releases?: Record<string, { upload_time_iso_8601?: string; yanked?: boolean }[]>;
      };
      const found = this.settled(
        Object.entries(releases).flatMap(([version, files]) =>
          files.some((file) => !file.yanked)
            ? [{ version, at: Date.parse(files[0]?.upload_time_iso_8601 ?? '') || 0 }]
            : [],
        ),
      );
      if (!found) throw new Error('PyPI gave no version');
      return { version: found.version, download: null };
    }
    const list = (await this.json(
      `https://api.github.com/repos/${source.repository}/releases?per_page=20`,
      'GitHub',
    )) as {
      tag_name?: string;
      draft?: boolean;
      prerelease?: boolean;
      published_at?: string;
      assets?: { name?: string; browser_download_url?: string; digest?: string | null }[];
    }[];
    const found = this.settled(
      list.flatMap((release) => {
        if (release.draft || release.prerelease) return [];
        const version = (release.tag_name ?? '').replace(/^v/, '');
        const name = source.asset(version, process.arch === 'arm64');
        const asset = release.assets?.find((a) => a.name === name);
        const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
        const url = asset?.browser_download_url ?? '';
        // Without its checksum it could not be told from another file.
        if (!sha256 || !url.startsWith(`https://github.com/${source.repository}/releases/download/`))
          return [];
        return [{ version, at: Date.parse(release.published_at ?? '') || 0, download: { url, sha256 } }];
      }),
    );
    if (!found) throw new Error('GitHub gave no version');
    return { version: found.version, download: found.download };
  }

  private async install(id: ScannerId, { version, download }: Release): Promise<void> {
    const folder = this.folder(id, version);
    const sh = (script: string, ...args: string[]) =>
      execCommand(
        runnerSystemCommand({
          file: RUNNER_BIN.sh,
          args: ['-c', script, 'install', ...args],
          cwd: '/',
          timeoutMs: INSTALL_TIMEOUT_MS,
        }),
      );
    const made = await (download
      ? sh(INSTALL_ARCHIVE, folder, download.url, download.sha256, id)
      : sh(INSTALL_SEMGREP, folder, version));
    if (made.timedOut) throw new Error('it took too long');
    if (made.exitCode !== 0) throw new Error(lastWords(made) || `exit code ${made.exitCode}`);
    await sh(REMOVE_OTHERS, path.join(this.dir, id), version).catch(() => undefined);
  }

  /** The version in place after an update. One that cannot be updated stays as it is, unless `must`. */
  private async upToDate(id: ScannerId, must: boolean): Promise<string> {
    const have = this.installed(id);
    try {
      const release = await this.newest(id);
      if (have && compareVersions(release.version, have) <= 0) return have;
      await this.install(id, release);
      return release.version;
    } catch (error) {
      if (have && !must) return have;
      throw new Error(`${SCANNER_NAMES[id]} could not be installed: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }

  /** Runs `scan` with the scanner, installed or updated first where that is due. */
  use<T>(id: ScannerId, scan: (tool: { file: string; version: string }) => Promise<T>): Promise<T> {
    return this.using.run(id, async () => {
      const version = await this.upToDate(id, false);
      return scan({ file: path.join(this.folder(id, version), 'bin', id), version });
    });
  }

  async update(id: ScannerId): Promise<void> {
    await this.using.run(id, () => this.upToDate(id, true));
  }

  /** The installed ones, for the list of updates. */
  async updateItems(): Promise<UpdateItem[]> {
    const items = SCANNER_IDS.map(async (id): Promise<UpdateItem | null> => {
      const installed = this.installed(id);
      if (!installed) return null;
      const base = {
        id: `scanner:${id}`,
        kind: 'scanner' as const,
        name: SCANNER_NAMES[id],
        installed,
        note: null,
        provider: null,
        mcpId: null,
      };
      try {
        const { version } = await this.newest(id);
        return this.compared({ ...base, latest: version, state: 'unknown' });
      } catch (error) {
        return { ...base, latest: null, state: 'error', note: (error as Error).message };
      }
    });
    return (await Promise.all(items)).filter((item) => item !== null);
  }

  /** A listed scanner with the version that is in place now. */
  compared(item: UpdateItem): UpdateItem {
    const id = SCANNER_IDS.find((x) => item.id === `scanner:${x}`);
    const installed = id ? this.installed(id) : null;
    if (!installed || !item.latest) return { ...item, installed };
    const newer = compareVersions(item.latest, installed) > 0;
    return { ...item, installed, state: newer ? 'update_available' : 'up_to_date' };
  }
}
