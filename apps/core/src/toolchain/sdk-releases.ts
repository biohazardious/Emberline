/**
 * The newest releases of the project SDKs, from the lists their publishers keep, so that a newer one
 * need not wait for a release of Emberline. Only a version and the checksum its publisher states are
 * kept: `emberline-sdk` knows the addresses and checks each download. Nothing is installed from here.
 */
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { dotnetBesideMajor } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';

const SETTING = 'sdkReleases';
const REQUEST_TIMEOUT_MS = 30_000;

export interface SdkRelease {
  /** As `emberline-sdk` writes it once it is installed. */
  version: string;
  /** What `emberline-sdk install-release` takes: `<part>=<version>=<checksum>`. */
  parts: string[];
}

/** The lines Emberline is made for. A newer .NET goes beside this one; the Android tools need this Java. */
const DOTNET_MAJOR = 10;
const DOTNET_LISTS = 'https://raw.githubusercontent.com/dotnet/core/main/release-notes';
const JAVA_LIST =
  'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse';
const MAVEN = 'https://repo1.maven.org/maven2/org/apache/maven/apache-maven';
const FLUTTER_LIST = 'https://storage.googleapis.com/flutter_infra_release/releases/releases_linux.json';
const PLATFORMIO_LIST = 'https://pypi.org/pypi/platformio/json';

/** The SDKs whose publisher states a checksum. */
export const FOLLOWED_SDKS = ['java', 'dotnet', 'platformio', 'flutter'] as const;

type Fetch = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export const sdkReleases = (db: Db): Record<string, SdkRelease> =>
  getSetting<Record<string, SdkRelease>>(db, SETTING) ?? {};

/** The version `emberline-sdk` noted after a successful install. Agents can write there too. */
export function installedSdkVersion(toolsDir: string, id: string): string | null {
  let file: number | undefined;
  try {
    // Never a link, and never waiting at a pipe.
    file = openSync(
      path.join(toolsDir, 'sdk', '.installed', id),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const { size } = fstatSync(file);
    if (!fstatSync(file).isFile() || size > 1024) return null;
    return readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

/** Each .NET beside the first one that is installed or can be, the oldest first. */
export function dotnetIds(db: Db, toolsDir: string): string[] {
  let installed: string[] = [];
  try {
    installed = readdirSync(path.join(toolsDir, 'sdk', '.installed'));
  } catch {
    // Nothing was installed yet.
  }
  return [...new Set([...installed, ...Object.keys(sdkReleases(db))])]
    .filter((id) => dotnetBesideMajor(id) !== null)
    .sort((a, b) => dotnetBesideMajor(a)! - dotnetBesideMajor(b)!);
}

/** Whether `latest` has a newer part than `installed`; both as in "JDK 21.0.13.1+2, Maven 3.10.3". */
export function newerSdk(latest: string, installed: string): boolean {
  // What follows a + counts only when everything before it is equal.
  const parts = (text: string) =>
    text.split(', ').map((part) => part.split('+').map((v) => (v.match(/\d+/g) ?? []).map(Number)));
  const old = parts(installed);
  return parts(latest).some((sections, i) => {
    for (const [j, numbers] of sections.entries()) {
      const others = old[i]?.[j] ?? [];
      for (let k = 0; k < Math.max(numbers.length, others.length); k++) {
        const difference = (numbers[k] ?? 0) - (others[k] ?? 0);
        if (difference !== 0) return difference > 0;
      }
    }
    return false;
  });
}

/** A value from a publisher's list; a list that changed its form offers nothing rather than something odd. */
function matching(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value === 'string' && pattern.test(value)) return value;
  throw new Error(`its publisher's list names no ${what}`);
}
const VERSION = /^\d+(\.\d+)+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SHA512 = /^[0-9a-f]{128}$/;

type Lists = {
  json: <T>(url: string) => Promise<T>;
  text: (url: string) => Promise<string>;
};

interface DotnetChannel {
  'channel-version': string;
  'latest-sdk': string;
  'support-phase': string;
}
interface DotnetSdk {
  version: string;
  files: { name: string; rid?: string; hash: string }[];
}

async function dotnetRelease({ json }: Lists, channel: DotnetChannel): Promise<SdkRelease> {
  const name = matching(channel['channel-version'], /^\d+\.\d+$/, 'version');
  const version = matching(channel['latest-sdk'], VERSION, 'version');
  const { releases } = await json<{ releases: { sdk?: DotnetSdk; sdks?: DotnetSdk[] }[] }>(
    `${DOTNET_LISTS}/${name}/releases.json`,
  );
  const archive = releases
    .flatMap((release) => release.sdks ?? (release.sdk ? [release.sdk] : []))
    .find((sdk) => sdk.version === version)
    ?.files.find((file) => file.rid === 'linux-x64' && file.name.endsWith('.tar.gz'));
  return {
    version,
    parts: [`dotnet=${version}=${matching(archive?.hash.toLowerCase(), SHA512, 'checksum')}`],
  };
}

async function dotnet(lists: Lists): Promise<Record<string, SdkRelease>> {
  const index = await lists.json<{ 'releases-index': DotnetChannel[] }>(
    `${DOTNET_LISTS}/releases-index.json`,
  );
  const major = (channel: DotnetChannel) => Number.parseInt(channel['channel-version'], 10);
  // A preview is not for projects yet, and one without support is no longer.
  const offered = index['releases-index'].filter(
    (channel) =>
      major(channel) === DOTNET_MAJOR ||
      (major(channel) > DOTNET_MAJOR && ['active', 'maintenance'].includes(channel['support-phase'])),
  );
  return Object.fromEntries(
    await Promise.all(
      offered.map(async (channel) => [
        major(channel) === DOTNET_MAJOR ? 'dotnet' : `dotnet-${major(channel)}`,
        await dotnetRelease(lists, channel),
      ]),
    ),
  ) as Record<string, SdkRelease>;
}

async function java({ json, text }: Lists): Promise<Record<string, SdkRelease>> {
  const [builds, metadata] = await Promise.all([
    json<{ release_name: string; binary: { package: { checksum: string } } }[]>(JAVA_LIST),
    text(`${MAVEN}/maven-metadata.xml`),
  ]);
  const jdk = matching(builds[0]?.release_name.replace(/^jdk-/, ''), /^21(\.\d+)+\+[\d.]+$/, 'version');
  const sha256 = matching(builds[0]?.binary.package.checksum, SHA256, 'checksum');
  // Stays on Maven 3, as the pinned one does.
  const maven = [...metadata.matchAll(/<version>(3\.\d+\.\d+)</g)]
    .map((match) => match[1]!)
    .reduce((a, b) => (newerSdk(b, a) ? b : a), '');
  matching(maven, VERSION, 'version');
  const sum = await text(`${MAVEN}/${maven}/apache-maven-${maven}-bin.tar.gz.sha512`);
  const sha512 = matching(sum.trim().split(/\s/)[0], SHA512, 'checksum');
  return {
    java: {
      version: `JDK ${jdk}, Maven ${maven}`,
      parts: [`jdk=${jdk}=${sha256}`, `maven=${maven}=${sha512}`],
    },
  };
}

async function flutter({ json }: Lists): Promise<Record<string, SdkRelease>> {
  const { current_release, releases } = await json<{
    current_release: { stable: string };
    releases: { hash: string; channel: string; version: string; sha256: string }[];
  }>(FLUTTER_LIST);
  const stable = releases.find((r) => r.hash === current_release.stable && r.channel === 'stable');
  const version = matching(stable?.version, VERSION, 'version');
  return {
    flutter: { version, parts: [`flutter=${version}=${matching(stable?.sha256, SHA256, 'checksum')}`] },
  };
}

async function platformio({ json }: Lists): Promise<Record<string, SdkRelease>> {
  const { info } = await json<{ info: { version: string } }>(PLATFORMIO_LIST);
  const version = matching(info.version, VERSION, 'version');
  // pip checks its downloads against PyPI's checksums itself.
  return { platformio: { version, parts: [`platformio=${version}=`] } };
}

const SOURCES: Record<(typeof FOLLOWED_SDKS)[number], (lists: Lists) => Promise<Record<string, SdkRelease>>> =
  { java, dotnet, platformio, flutter };

/**
 * Reads every list and keeps the releases. One that cannot be read keeps what was known; what went
 * wrong is returned by SDK.
 */
export async function checkSdkReleases(db: Db, fetch: Fetch): Promise<Record<string, string>> {
  const answer = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return res;
  };
  const lists: Lists = {
    json: async <T>(url: string) => (await (await answer(url)).json()) as T,
    text: async (url) => (await answer(url)).text(),
  };
  const found: Record<string, SdkRelease> = {};
  const errors: Record<string, string> = {};
  await Promise.all(
    FOLLOWED_SDKS.map(async (id) => {
      try {
        Object.assign(found, await SOURCES[id](lists));
      } catch (err) {
        errors[id] = `Could not read the list of releases: ${(err as Error).message}`;
      }
    }),
  );
  setSetting(db, SETTING, { ...sdkReleases(db), ...found });
  return errors;
}
