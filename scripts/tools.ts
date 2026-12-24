/**
 * The tools Emberline pins to one version, most of them with a checksum against tampered downloads.
 * Run before every release: `check` lists the ones with a newer stable version (exit 1), `update`
 * writes the new versions, downloading each file to take its checksum.
 *
 *   node scripts/tools.ts [check]
 *   node scripts/tools.ts update [name...]
 *
 * Needs git and the internet. Behind a proxy, set NODE_USE_ENV_PROXY=1.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

interface Download {
  url: string;
  /** sha256 unless the publisher names only a sha512. */
  algorithm?: 'sha256' | 'sha512';
  /** Finds the file's checksum: its first group is what comes before the checksum. */
  sha: RegExp;
  /** A page of the publisher that must name the checksum, where there is one. */
  proof?: string;
}

export interface Tool {
  name: string;
  file: string;
  /** Finds the version: the first group is what comes before it, the second the version. */
  version: RegExp;
  latest: () => Promise<string>;
  downloads?: (version: string) => Download[];
}

const DOCKERFILE = 'Dockerfile';
const SDK = 'packages/hook/wrappers/emberline-sdk';
const SHA = '[0-9a-f]{64}';

/** Orders versions by their numbers: 1.10 comes after 1.9, and 21.0.13.1+2 after 21.0.13+9. */
export function compareVersions(a: string, b: string): number {
  // What follows a + counts only when everything before it is equal.
  const parts = (v: string) => v.split('+').map((part) => (part.match(/\d+/g) ?? []).map(Number));
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const [x, y] = [left[i] ?? [], right[i] ?? []];
    for (let j = 0; j < Math.max(x.length, y.length); j++) {
      const difference = (x[j] ?? 0) - (y[j] ?? 0);
      if (difference !== 0) return difference;
    }
  }
  return 0;
}

/** The highest of the first groups `pattern` (global) finds; throws when it finds none. */
export function newest(text: string, pattern: RegExp): string {
  const found = [...text.matchAll(pattern)].map((match) => match[1]!).sort(compareVersions);
  const last = found.at(-1);
  if (last === undefined) throw new Error(`no version matches ${pattern}`);
  return last;
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}
const text = async (url: string) => (await get(url)).text();
const json = async <T>(url: string) => (await (await get(url)).json()) as T;

async function tags(repository: string, pattern: RegExp): Promise<string> {
  const { stdout } = await promisify(execFile)(
    'git',
    ['ls-remote', '--tags', '--refs', `https://github.com/${repository}`],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return newest(stdout, pattern);
}

const npm = <T>(name: string) => json<T>(`https://registry.npmjs.org/${name}`);

/** One file of an npm package's tarball. */
export function fileInTar(tar: Buffer, name: string): string {
  for (let at = 0; at + 512 <= tar.length;) {
    const field = (start: number, length: number) =>
      tar
        .toString('utf8', at + start, at + start + length)
        .split('\0')[0]!
        .trim();
    const size = parseInt(field(124, 12), 8) || 0;
    if (field(0, 100) === name) return tar.toString('utf8', at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`the package has no ${name}`);
}

/** The Chromium that the newest Playwright MCP was made for. */
async function playwrightChromium(): Promise<string> {
  const mcp = await npm<{ dependencies: Record<string, string> }>('@playwright/mcp/latest');
  const core = await npm<{ dist: { tarball: string } }>(
    `playwright-core/${mcp.dependencies['playwright-core']}`,
  );
  const tar = gunzipSync(await (await get(core.dist.tarball)).arrayBuffer());
  const { browsers } = JSON.parse(fileInTar(tar, 'package/browsers.json')) as {
    browsers: { name: string; browserVersion: string }[];
  };
  const chromium = browsers.find((browser) => browser.name === 'chromium');
  if (!chromium) throw new Error('playwright-core names no Chromium');
  return chromium.browserVersion;
}

const ANDROID_REPOSITORY = 'https://dl.google.com/android/repository/repository2-3.xml';
const MAVEN = 'https://repo1.maven.org/maven2/org/apache/maven/apache-maven';
const DOTNET_RELEASES = 'https://raw.githubusercontent.com/dotnet/core/main/release-notes/10.0/releases.json';
const FLUTTER_RELEASES = 'https://storage.googleapis.com/flutter_infra_release/releases';

/** The newest stable version of an Android SDK package: previews have a suffix, or are not numbers. */
const androidPackage = async (name: string) =>
  newest(await text(ANDROID_REPOSITORY), new RegExp(`<remotePackage path="${name}(\\d+(?:\\.\\d+)*)"`, 'g'));

const variable = (name: string) => new RegExp(`^((?:ARG )?${name}="?)([^"\\s]+)`, 'm');
const shaVariable = (name: string) => new RegExp(`^((?:ARG )?${name}="?)${SHA}`, 'm');
const sha512Variable = (name: string) => new RegExp(`^(${name}=")[0-9a-f]{128}`, 'm');
/** A checksum in the Docker CLI's `case`, which has one block for each architecture. */
const shaInCase = (arch: string, name: string) =>
  new RegExp(`(\\b${arch}\\) arch=(?:(?!;;)[^])*?\\b${name}=)${SHA}`);

export const TOOLS: Tool[] = [
  {
    name: 'docker-cli',
    file: DOCKERFILE,
    version: variable('DOCKER_CLI_VERSION'),
    latest: async () =>
      newest(
        await text('https://download.docker.com/linux/static/stable/x86_64/'),
        /"docker-(\d+\.\d+\.\d+)\.tgz"/g,
      ),
    downloads: (v) =>
      (['amd64 x86_64', 'arm64 aarch64'] as const).map((pair) => {
        const [arch, machine] = pair.split(' ') as [string, string];
        return {
          url: `https://download.docker.com/linux/static/stable/${machine}/docker-${v}.tgz`,
          sha: shaInCase(arch, 'cli_sha'),
        };
      }),
  },
  {
    name: 'docker-compose',
    file: DOCKERFILE,
    version: variable('DOCKER_COMPOSE_VERSION'),
    latest: () => tags('docker/compose', /refs\/tags\/v(\d+\.\d+\.\d+)$/gm),
    downloads: (v) =>
      (['amd64 x86_64', 'arm64 aarch64'] as const).map((pair) => {
        const [arch, machine] = pair.split(' ') as [string, string];
        const url = `https://github.com/docker/compose/releases/download/v${v}/docker-compose-linux-${machine}`;
        return { url, sha: shaInCase(arch, 'compose_sha'), proof: `${url}.sha256` };
      }),
  },
  {
    name: 'docker-buildx',
    file: DOCKERFILE,
    version: variable('DOCKER_BUILDX_VERSION'),
    latest: () => tags('docker/buildx', /refs\/tags\/v(\d+\.\d+\.\d+)$/gm),
    downloads: (v) =>
      ['amd64', 'arm64'].map((arch) => {
        const release = `https://github.com/docker/buildx/releases/download/v${v}`;
        return {
          url: `${release}/buildx-v${v}.linux-${arch}`,
          sha: shaInCase(arch, 'buildx_sha'),
          proof: `${release}/checksums.txt`,
        };
      }),
  },
  {
    name: 'playwright-mcp',
    file: DOCKERFILE,
    version: variable('PLAYWRIGHT_MCP_VERSION'),
    latest: async () => (await npm<{ version: string }>('@playwright/mcp/latest')).version,
  },
  {
    name: 'fallback-chromium',
    file: DOCKERFILE,
    version: variable('PLAYWRIGHT_CHROMIUM_VERSION'),
    latest: playwrightChromium,
    // Chrome for Testing's own bucket; Playwright's CDN, which the image uses, serves the same files.
    downloads: (v) =>
      (['linux64 AMD64', 'linux-arm64 ARM64'] as const).map((pair) => {
        const [platform, arch] = pair.split(' ') as [string, string];
        return {
          url: `https://storage.googleapis.com/chrome-for-testing-public/${v}/${platform}/chrome-${platform}.zip`,
          sha: shaVariable(`PLAYWRIGHT_CHROMIUM_SHA256_${arch}`),
        };
      }),
  },
  {
    name: 'gitleaks',
    file: '.github/workflows/ci.yml',
    version: /(zricethezav\/gitleaks:v)(\d+\.\d+\.\d+)/,
    latest: () => tags('gitleaks/gitleaks', /refs\/tags\/v(\d+\.\d+\.\d+)$/gm),
  },
  {
    name: 'platformio',
    file: SDK,
    version: variable('PLATFORMIO_VERSION'),
    latest: async () =>
      (await json<{ info: { version: string } }>('https://pypi.org/pypi/platformio/json')).info.version,
  },
  {
    // Stays on Java 21, which the Android tools and Gradle support; a new line is a decision.
    name: 'java',
    file: SDK,
    version: variable('JDK_VERSION'),
    latest: () => tags('adoptium/temurin21-binaries', /refs\/tags\/jdk-(21[\d.]*\+[\d.]+)$/gm),
    downloads: (v) => {
      const url = `https://github.com/adoptium/temurin21-binaries/releases/download/jdk-${v.replace('+', '%2B')}/OpenJDK21U-jdk_x64_linux_hotspot_${v.replace('+', '_')}.tar.gz`;
      return [{ url, sha: shaVariable('JDK_SHA256'), proof: `${url}.sha256.txt` }];
    },
  },
  {
    // Stays on Maven 3; 4 is a decision.
    name: 'maven',
    file: SDK,
    version: variable('MAVEN_VERSION'),
    latest: async () => newest(await text(`${MAVEN}/maven-metadata.xml`), /<version>(3\.\d+\.\d+)</g),
    downloads: (v) => {
      const url = `${MAVEN}/${v}/apache-maven-${v}-bin.tar.gz`;
      return [{ url, algorithm: 'sha512', sha: sha512Variable('MAVEN_SHA512'), proof: `${url}.sha512` }];
    },
  },
  {
    // Stays on .NET 10, the line with long support; a new line is a decision.
    name: 'dotnet',
    file: SDK,
    version: variable('DOTNET_VERSION'),
    latest: async () => (await json<{ 'latest-sdk': string }>(DOTNET_RELEASES))['latest-sdk'],
    downloads: (v) => [
      {
        url: `https://builds.dotnet.microsoft.com/dotnet/Sdk/${v}/dotnet-sdk-${v}-linux-x64.tar.gz`,
        algorithm: 'sha512',
        sha: sha512Variable('DOTNET_SHA512'),
        proof: DOTNET_RELEASES,
      },
    ],
  },
  {
    name: 'android-cmdline-tools',
    file: SDK,
    version: variable('ANDROID_CMDLINE_TOOLS_VERSION'),
    latest: async () => {
      const latest = /path="cmdline-tools;latest"[^]*?commandlinetools-linux-(\d+)_latest\.zip/g;
      return newest(await text(ANDROID_REPOSITORY), latest);
    },
    downloads: (v) => [
      {
        url: `https://dl.google.com/android/repository/commandlinetools-linux-${v}_latest.zip`,
        sha: shaVariable('ANDROID_CMDLINE_TOOLS_SHA256'),
      },
    ],
  },
  {
    name: 'android-platform',
    file: SDK,
    version: /("platforms;android-)([\d.]+)/,
    latest: () => androidPackage('platforms;android-'),
  },
  {
    name: 'android-build-tools',
    file: SDK,
    version: /("build-tools;)([\d.]+)/,
    latest: () => androidPackage('build-tools;'),
  },
  {
    name: 'flutter',
    file: SDK,
    version: variable('FLUTTER_VERSION'),
    latest: async () => {
      const list = await json<{
        current_release: { stable: string };
        releases: { hash: string; channel: string; version: string }[];
      }>(`${FLUTTER_RELEASES}/releases_linux.json`);
      const stable = list.releases.find(
        (release) => release.hash === list.current_release.stable && release.channel === 'stable',
      );
      if (!stable) throw new Error('the list names no current stable release');
      return stable.version;
    },
    downloads: (v) => [
      {
        url: `${FLUTTER_RELEASES}/stable/linux/flutter_linux_${v}-stable.tar.xz`,
        sha: shaVariable('FLUTTER_SHA256'),
        proof: `${FLUTTER_RELEASES}/releases_linux.json`,
      },
    ],
  },
  {
    name: 'esp-qemu',
    file: SDK,
    version: variable('QEMU_VERSION'),
    latest: () => tags('espressif/qemu', /refs\/tags\/(esp-develop-[\d.]+-\d+)$/gm),
    downloads: (v) =>
      ['xtensa', 'riscv32'].flatMap((target) =>
        ['x86_64', 'aarch64'].map((machine) => ({
          url: `https://github.com/espressif/qemu/releases/download/${v}/qemu-${target}-softmmu-${v.replaceAll('-', '_')}-${machine}-linux-gnu.tar.xz`,
          sha: shaVariable(
            `QEMU_${target === 'xtensa' ? 'XTENSA' : 'RISCV'}_${machine === 'x86_64' ? 'X64' : 'ARM64'}_SHA256`,
          ),
        })),
      ),
  },
];

export function currentVersion(root: string, tool: Tool): string {
  const version = tool.version.exec(readFileSync(path.join(root, tool.file), 'utf8'))?.[2];
  if (version === undefined) throw new Error(`${tool.file} names no version`);
  return version;
}

async function checksum(url: string, algorithm: string): Promise<string> {
  const { body } = await get(url);
  if (!body) throw new Error(`${url} is empty`);
  const hash = createHash(algorithm);
  for await (const chunk of body) hash.update(chunk);
  return hash.digest('hex');
}

/** Writes a version and its checksums, or nothing when a download or its proof fails. */
export async function updateTool(root: string, tool: Tool, version: string): Promise<void> {
  const changes: [RegExp, string][] = [[tool.version, version]];
  for (const { url, algorithm = 'sha256', sha, proof } of tool.downloads?.(version) ?? []) {
    const sum = await checksum(url, algorithm);
    if (proof && !(await text(proof)).includes(sum))
      throw new Error(`${proof} does not name the ${algorithm} of ${url} (${sum})`);
    changes.push([sha, sum]);
  }
  const file = path.join(root, tool.file);
  let content = readFileSync(file, 'utf8');
  for (const [pattern, value] of changes) {
    if (!pattern.test(content)) throw new Error(`${tool.file} has nothing that matches ${pattern}`);
    content = content.replace(pattern, (_match, before: string) => before + value);
  }
  writeFileSync(file, content);
}

async function main(): Promise<number> {
  const root = path.resolve(import.meta.dirname, '..');
  const [command = 'check', ...names] = process.argv.slice(2);
  const unknown = names.filter((name) => !TOOLS.some((tool) => tool.name === name));
  if (!['check', 'update'].includes(command) || unknown.length > 0) {
    console.error(
      `Usage: node scripts/tools.ts [check | update] [name...]\nNames: ${TOOLS.map((t) => t.name).join(', ')}`,
    );
    return 2;
  }
  const chosen = TOOLS.filter((tool) => names.length === 0 || names.includes(tool.name));
  const answers = await Promise.allSettled(chosen.map((tool) => tool.latest()));
  let open = 0;
  let failed = 0;
  // One after the other: two tools may share a file.
  for (const [i, tool] of chosen.entries()) {
    const label = tool.name.padEnd(22);
    try {
      const answer = answers[i]!;
      if (answer.status === 'rejected') throw answer.reason;
      const current = currentVersion(root, tool);
      if (compareVersions(answer.value, current) <= 0) {
        console.log(`${label} ${current}`);
      } else if (command === 'update') {
        await updateTool(root, tool, answer.value);
        console.log(`${label} ${current} -> ${answer.value} (written)`);
      } else {
        open++;
        console.log(`${label} ${current} -> ${answer.value}`);
      }
    } catch (error) {
      failed++;
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
      console.error(
        `${label} not checked: ${error instanceof Error ? error.message : String(error)}${cause}`,
      );
    }
  }
  if (open > 0) console.log(`\n${open} with a newer version. Write them with: pnpm tools update`);
  return open + failed > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main();
}
