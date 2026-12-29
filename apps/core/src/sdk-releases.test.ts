import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ProjectSdkVersionsResponse, SdkStatus } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setSetting } from './db/index.js';
import { projects } from './db/schema.js';
import { rmTemp } from './test-rm.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';
import { checkSdkReleases, installedSdkVersion, newerSdk, sdkReleases } from './toolchain/sdk-releases.js';
import { sdkVersionsPrompt } from './toolchain/sdk-versions.js';
import { UpdateService } from './updates/service.js';

const WRAPPERS = path.resolve(import.meta.dirname, '../../../packages/hook/wrappers');
const { EMBERLINE_TOOLS_DIR, EMBERLINE_SDK_COMMAND, PATH } = process.env;
const before = { EMBERLINE_TOOLS_DIR, EMBERLINE_SDK_COMMAND, PATH };

let dir: string;
let tools: string;
let script: string;

const executable = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o755 });
};
const sum = (kind: 'sha256' | 'sha512', file: string) =>
  createHash(kind).update(readFileSync(file)).digest('hex');

/** An archive that "downloads" as this version; its `dotnet` says which one it is. */
function publish(version: string, program = `#!/bin/bash\necho "${version} $* root=$DOTNET_ROOT"\n`): string {
  const files = path.join(dir, `files-${version}`);
  executable(path.join(files, 'dotnet'), program);
  mkdirSync(path.join(files, 'sdk', version), { recursive: true });
  const archive = path.join(dir, `dotnet-sdk-${version}-linux-x64.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', files, '.']);
  return `dotnet=${version}=${sum('sha512', archive)}`;
}
/** The same for a JDK, whose `java` also says what it was started with. */
function publishJdk(version: string): string {
  const major = version.split(/[.u+]/)[0]!;
  const files = path.join(dir, `files-jdk-${version}`);
  const name = major === '8' ? version.replace('-', '') : version.replace('+', '_');
  executable(path.join(files, 'jdk/bin/java'), `#!/bin/bash\necho "${major} $* home=$JAVA_HOME"\n`);
  writeFileSync(
    path.join(files, 'jdk/release'),
    `JAVA_VERSION="${version.split('+')[0]}"\nJAVA_RUNTIME_VERSION="${version}-LTS"\n`,
  );
  const archive = path.join(dir, `OpenJDK${major}U-jdk_x64_linux_hotspot_${name}.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', files, 'jdk']);
  return `jdk=${version}=${sum('sha256', archive)}`;
}
function publishMaven(version: string): string {
  const files = path.join(dir, `files-maven-${version}`);
  executable(path.join(files, 'maven/bin/mvn'), '#!/bin/bash\nexec "$JAVA_HOME/bin/java" maven\n');
  const archive = path.join(dir, `apache-maven-${version}-bin.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', files, 'maven']);
  return `maven=${version}=${sum('sha512', archive)}`;
}
const run = (...args: string[]) => {
  try {
    return { ok: true, output: execFileSync(script, args, { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    return { ok: false, output: stdout + stderr };
  }
};
const marker = (id: string) => installedSdkVersion(tools, id);
const dotnet = (cwd: string, env: Record<string, string> = {}) =>
  execFileSync(path.join(tools, 'bin/dotnet'), ['build'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  }).split(' ')[0];

const java = (cwd: string, program = 'java', env: Record<string, string> = {}, ...args: string[]) =>
  execFileSync(path.join(tools, 'bin', program), args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  }).trim();

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sdk-releases-'));
  tools = path.join(dir, 'ai-tools');
  const wrappers = path.join(dir, 'wrappers');
  // The real emberline-sdk, with a curl that takes the archives from the folder.
  executable(
    path.join(wrappers, 'curl'),
    `#!/bin/bash\nwhile [ "$1" != -o ]; do shift; done\ncp "${dir}/$(basename "$3")" "$2"\n`,
  );
  const real = readFileSync(path.join(WRAPPERS, 'emberline-sdk'), 'utf8');
  // The pinned version is one of the test's archives.
  const pinned = (part: string) => part.split('=')[2]!;
  executable(
    path.join(dir, 'emberline-sdk.sh'),
    real
      .replace(/^DOTNET_VERSION=.*/m, 'DOTNET_VERSION="10.0.405"')
      .replace(/^DOTNET_SHA512=.*/m, `DOTNET_SHA512="${pinned(publish('10.0.405'))}"`)
      .replace(/^JDK_VERSION=.*/m, 'JDK_VERSION="21.0.13+9"')
      .replace(/^JDK_SHA256=.*/m, `JDK_SHA256="${pinned(publishJdk('21.0.13+9'))}"`)
      .replace(/^MAVEN_VERSION=.*/m, 'MAVEN_VERSION="3.10.3"')
      .replace(/^MAVEN_SHA512=.*/m, `MAVEN_SHA512="${pinned(publishMaven('3.10.3'))}"`),
  );
  executable(
    path.join(wrappers, 'emberline-version'),
    readFileSync(path.join(WRAPPERS, 'emberline-version'), 'utf8'),
  );
  script = path.join(wrappers, 'emberline-sdk');
  executable(
    script,
    `#!/bin/bash\nEMBERLINE_TOOLS_DIR="${tools}" exec bash "${dir}/emberline-sdk.sh" "$@"\n`,
  );
  process.env.PATH = `${wrappers}:${PATH}`;
  process.env.EMBERLINE_TOOLS_DIR = tools;
  process.env.EMBERLINE_SDK_COMMAND = script;
});

afterEach(() => {
  for (const [name, value] of Object.entries(before))
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  rmTemp(dir);
});

describe('emberline-sdk', () => {
  it('installs a newer release, and a plain install does not take it back', () => {
    expect(run('install', 'dotnet').ok).toBe(true);
    expect(marker('dotnet')).toBe('10.0.405');
    expect(run('install-release', 'dotnet', publish('10.0.406')).ok).toBe(true);
    expect(marker('dotnet')).toBe('10.0.406');
    expect(run('install', 'dotnet').output).toContain('Kept .NET 10.0.406');
    expect(marker('dotnet')).toBe('10.0.406');
    // A list that is older than the pinned version does not bring an older one either.
    expect(run('uninstall', 'dotnet').ok).toBe(true);
    expect(run('install-release', 'dotnet', publish('10.0.401')).ok).toBe(true);
    expect(marker('dotnet')).toBe('10.0.405');
  });

  it('keeps the version that was there when the new one is damaged or does not start', () => {
    run('install', 'dotnet');
    publish('10.0.406');
    const wrong = run('install-release', 'dotnet', `dotnet=10.0.406=${'0'.repeat(128)}`);
    expect(wrong).toMatchObject({ ok: false, output: expect.stringContaining('checksum mismatch') });
    const broken = run('install-release', 'dotnet', publish('10.0.407', '#!/bin/bash\nexit 1\n'));
    expect(broken).toMatchObject({ ok: false, output: expect.stringContaining('as it was before') });
    expect(marker('dotnet')).toBe('10.0.405');
    expect(execFileSync(path.join(tools, 'sdk/dotnet/dotnet'), { encoding: 'utf8' })).toContain('10.0.405');
    expect(existsSync(path.join(tools, 'sdk/.tmp'))).toBe(false);
  });

  it('refuses what is not a release', () => {
    const sum = '0'.repeat(128);
    for (const [id, part] of [
      ['dotnet', `dotnet=../../evil=${sum}`],
      ['dotnet', 'dotnet=10.0.406=abc'],
      ['dotnet', `node=10.0.406=${sum}`],
      ['dotnet-11', `dotnet=12.0.100=${sum}`],
      ['dotnet-x', `dotnet=11.0.100=${sum}`],
      ['java-17', `jdk=18.0.2+1=${'0'.repeat(64)}`],
      ['java-17', `dotnet=17.0.100=${sum}`],
    ] as const)
      expect(run('install-release', id, part).ok).toBe(false);
    expect(run('install', 'dotnet-11').output).toContain('in Settings');
  });

  it('waits for a build that uses the SDK, and changes nothing when it does not end', async () => {
    run('install', 'dotnet');
    const program = path.join(tools, 'sdk/dotnet/builder');
    // Bash runs under any name; where one program holds all of coreutils, `sleep` does not.
    writeFileSync(program, readFileSync('/bin/bash'), { mode: 0o755 });
    const build = spawn(program, ['-c', 'read'], { stdio: ['pipe', 'ignore', 'ignore'] });
    try {
      await new Promise((resolve) => build.once('spawn', resolve));
      process.env.EMBERLINE_SDK_WAIT_SECONDS = '0';
      const part = publish('10.0.406');
      const busy = run('install-release', 'dotnet', part);
      expect(busy).toMatchObject({ ok: false, output: expect.stringContaining('still in use') });
      expect(busy.output).toContain('builder in ');
      expect(marker('dotnet')).toBe('10.0.405');
      process.env.EMBERLINE_SDK_WAIT_SECONDS = '20';
      const waiting = spawn(script, ['install-release', 'dotnet', part]);
      let output = '';
      waiting.stdout.on('data', (data) => (output += String(data)));
      await expect.poll(() => output, { timeout: 10_000 }).toContain('Waiting until this has finished');
      build.kill();
      expect(await new Promise((resolve) => waiting.once('close', resolve))).toBe(0);
      expect(marker('dotnet')).toBe('10.0.406');
    } finally {
      delete process.env.EMBERLINE_SDK_WAIT_SECONDS;
      build.kill();
    }
  });

  it('puts another .NET beside the first, and each project gets the one it needs', () => {
    run('install', 'dotnet');
    expect(existsSync(path.join(tools, 'bin/dotnet'))).toBe(false);
    expect(run('install-release', 'dotnet-11', publish('11.0.101')).ok).toBe(true);
    expect([marker('dotnet'), marker('dotnet-11')]).toEqual(['10.0.405', '11.0.101']);
    expect(run('list').output).toContain('11.0.101');

    const project = path.join(dir, 'project');
    mkdirSync(path.join(project, 'src/App'), { recursive: true });
    expect(dotnet(project)).toBe('10.0.405');
    expect(dotnet(project, { EMBERLINE_DOTNET: '11' })).toBe('11.0.101');
    // One that is not there any more does not stop the build.
    expect(dotnet(project, { EMBERLINE_DOTNET: '12' })).toBe('10.0.405');

    const target = (net: string) =>
      writeFileSync(
        path.join(project, 'src/App/App.csproj'),
        `<Project>\n  <TargetFramework>${net}</TargetFramework>\n</Project>\n`,
      );
    target('net10.0');
    expect(dotnet(project)).toBe('10.0.405');
    target('net48');
    expect(dotnet(project)).toBe('10.0.405');
    // One that is not there is built with a newer SDK.
    target('net9.0');
    expect(dotnet(project)).toBe('10.0.405');
    target('net11.0-windows');
    expect(dotnet(project)).toBe('11.0.101');
    expect(dotnet(project, { EMBERLINE_DOTNET: '10' })).toBe('10.0.405');

    writeFileSync(path.join(project, 'global.json'), '{\n  "sdk": {\n    "version": "10.0.100"\n  }\n}\n');
    expect(dotnet(path.join(project, 'src'), { EMBERLINE_DOTNET: '11' })).toBe('10.0.405');

    // Only the second one left, then none: `dotnet` is missing again, so a check installs it.
    run('uninstall', 'dotnet');
    expect(dotnet(dir)).toBe('11.0.101');
    run('uninstall', 'dotnet-11');
    expect(existsSync(path.join(tools, 'bin/dotnet'))).toBe(false);
  });

  it('does the same for Java, where every version shares one Maven', () => {
    expect(run('install-release', 'java-17', publishJdk('17.0.9+9')).ok).toBe(true);
    expect(run('install', 'java').ok).toBe(true);
    expect(run('install-release', 'java-8', publishJdk('8u514-b01')).ok).toBe(true);
    expect(run('install-release', 'java-25', publishJdk('25+36')).ok).toBe(true);
    expect(['java', 'java-8', 'java-17', 'java-25'].map(marker)).toEqual([
      'JDK 21.0.13+9, Maven 3.10.3',
      'JDK 8u514-b01',
      'JDK 17.0.9+9',
      'JDK 25+36',
    ]);

    const project = path.join(dir, 'project');
    const module = path.join(project, 'web');
    mkdirSync(module, { recursive: true });
    const major = (cwd = project, env = {}, program = 'java') => java(cwd, program, env).split(' ')[0];
    const write = (file: string, text: string) => writeFileSync(path.join(project, file), text);
    expect(major()).toBe('21');
    expect(java(project, 'mvn')).toBe(`21 maven home=${path.join(tools, 'sdk/jdk')}`);

    // Gradle may run on a newer Java than it builds for, not on an older one.
    const gradle = (version: string) => write('build.gradle.kts', `kotlin { jvmToolchain(${version}) }\n`);
    gradle('17');
    expect(major()).toBe('21');
    gradle('25');
    expect(major()).toBe('25');
    expect(java(project, 'java', {}, '-jar', 'gradle-wrapper.jar')).toContain(
      `installations.paths=${path.join(tools, 'sdk')}`,
    );

    // The module's version is in the pom above it.
    write('pom.xml', '<properties>\n<java.version>17</java.version></properties>');
    write('web/pom.xml', '<project><version>25</version></project>');
    expect(major(module, {}, 'mvn')).toBe('17');
    expect(major(dir)).toBe('17');
    write('pom.xml', '<maven.compiler.source>1.8</maven.compiler.source>');
    expect(major()).toBe('8');
    expect(major(project, { EMBERLINE_JAVA: '25' })).toBe('25');
    for (const [file, text] of [
      ['.tool-versions', 'nodejs 24.1.0\njava temurin-21.0.4+7\n'],
      ['.sdkmanrc', '# Enable auto-env\njava=17.0.9-tem\n'],
      ['.java-version', '1.8\n'],
    ] as const) {
      write(file, text);
      expect(major(module, { EMBERLINE_JAVA: '25' })).toBe(
        { '.t': '21', '.s': '17', '.j': '8' }[file.slice(0, 2)],
      );
    }

    // Maven stays for as long as there is a Java.
    run('uninstall', 'java');
    for (const id of ['java-8', 'java-25']) run('uninstall', id);
    expect(java(dir, 'mvn')).toContain('17 maven');
    run('uninstall', 'java-17');
    expect(['bin/java', 'bin/mvn', 'sdk/maven'].filter((file) => existsSync(path.join(tools, file)))).toEqual(
      [],
    );
  });
});

const NET = 'https://raw.githubusercontent.com/dotnet/core/main/release-notes';
const HASH = 'AB'.repeat(64);
const channel = (version: string, sdk: string, phase: string) => ({
  'channel-version': version,
  'latest-sdk': sdk,
  'support-phase': phase,
});
const releasesOf = (version: string) => ({
  releases: [
    {
      sdks: [
        {
          version,
          files: [
            { name: 'dotnet-sdk-linux-arm64.tar.gz', rid: 'linux-arm64', hash: 'x' },
            { name: 'dotnet-sdk-linux-x64.tar.gz', rid: 'linux-x64', hash: HASH },
          ],
        },
      ],
    },
  ],
});
const MAVEN = 'https://repo1.maven.org/maven2/org/apache/maven/apache-maven';
const adoptium = (major: number) =>
  `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse`;
const jdk = (name: string) => [{ release_name: name, binary: { package: { checksum: 'c'.repeat(64) } } }];
const lists = (): Record<string, unknown> => ({
  [`${NET}/releases-index.json`]: {
    'releases-index': [
      channel('12.0', '12.0.100-preview.1', 'preview'),
      channel('11.0', '11.0.101', 'active'),
      channel('10.0', '10.0.406', 'active'),
      channel('9.0', '9.0.321', 'eol'),
      channel('5.0', '5.0.408', 'eol'),
    ],
  },
  [`${NET}/11.0/releases.json`]: releasesOf('11.0.101'),
  [`${NET}/10.0/releases.json`]: releasesOf('10.0.406'),
  [`${NET}/9.0/releases.json`]: releasesOf('9.0.321'),
  'https://api.adoptium.net/v3/info/available_releases': {
    available_releases: [8, 17, 18, 21, 27],
    available_lts_releases: [8, 17, 21],
    most_recent_feature_release: 27,
  },
  [adoptium(8)]: jdk('jdk8u514-b01'),
  [adoptium(17)]: jdk('jdk-17.0.21.1+2'),
  [adoptium(18)]: jdk('jdk-18.0.2.1+1'),
  [adoptium(21)]: jdk('jdk-21.0.14+7'),
  [adoptium(27)]: jdk('jdk-27+35'),
  [`${MAVEN}/maven-metadata.xml`]:
    '<version>3.9.9</version><version>3.10.3</version><version>4.0.0-rc-7</version>',
  [`${MAVEN}/3.10.3/apache-maven-3.10.3-bin.tar.gz.sha512`]: 'd'.repeat(128),
  'https://storage.googleapis.com/flutter_infra_release/releases/releases_linux.json': {
    current_release: { stable: 'h' },
    releases: [{ hash: 'h', channel: 'stable', version: '3.50.5', sha256: 'e'.repeat(64) }],
  },
  'https://pypi.org/pypi/platformio/json': { info: { version: '6.2.1' } },
});
const answers = (routes: Record<string, unknown>) => async (url: string) => {
  const body = routes[url];
  return {
    ok: body !== undefined,
    status: body === undefined ? 404 : 200,
    json: async () => body,
    text: async () => String(body),
  };
};

describe('newerSdk', () => {
  it('compares each part of a version, the build last', () => {
    expect(newerSdk('10.0.406', '10.0.405')).toBe(true);
    expect(newerSdk('10.0.405', '10.0.405')).toBe(false);
    expect(newerSdk('10.0.405', '10.0.1000')).toBe(false);
    expect(newerSdk('JDK 21.0.13.1+2, Maven 3.10.3', 'JDK 21.0.13+9, Maven 3.10.3')).toBe(true);
    expect(newerSdk('JDK 21.0.13+9, Maven 3.10.3', 'JDK 21.0.13.1+2, Maven 3.10.3')).toBe(false);
    expect(newerSdk('JDK 21.0.13+9, Maven 3.10.4', 'JDK 21.0.13+9, Maven 3.10.3')).toBe(true);
  });
});

describe('the publishers and Emberline', () => {
  let t: TestApp;
  let ptydServer: PtydServer;
  let cookie: string;

  beforeEach(async () => {
    t = await createTestApp();
    ptydServer = new PtydServer({ socketPath: t.config.ptydSocket });
    await ptydServer.listen();
    t.ptyd.start();
    await t.ptyd.waitUntilConnected();
    cookie = await setupAndLogin(t.app);
  });
  afterEach(async () => {
    await ptydServer.close();
    await t.close();
  });

  const call = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await t.app.inject({
      method,
      url,
      headers: authHeaders(cookie),
      ...(payload ? { payload } : {}),
    });
    return { status: res.statusCode, body: res.json<T>() };
  };
  const sdk = async (id: string) =>
    (await call<{ sdks: SdkStatus[] }>('GET', '/api/toolchain/status')).body.sdks.find((s) => s.id === id);
  const install = async (id: string, action: 'install' | 'update') => {
    expect((await call('POST', `/api/toolchain/sdk/${id}/action`, { action })).status).toBe(200);
    await expect.poll(async () => (await sdk(id))?.installing, { timeout: 10_000 }).toBe(false);
  };

  it('reads versions and checksums, and keeps what it knew when a list cannot be read', async () => {
    expect(await checkSdkReleases(t.db, answers(lists()))).toEqual({});
    expect(sdkReleases(t.db)).toEqual({
      dotnet: { version: '10.0.406', parts: [`dotnet=10.0.406=${HASH.toLowerCase()}`] },
      'dotnet-11': { version: '11.0.101', parts: [`dotnet=11.0.101=${HASH.toLowerCase()}`] },
      'dotnet-9': {
        version: '9.0.321',
        parts: [`dotnet=9.0.321=${HASH.toLowerCase()}`],
        ended: true,
      },
      'java-8': { version: 'JDK 8u514-b01', parts: [`jdk=8u514-b01=${'c'.repeat(64)}`] },
      'java-17': { version: 'JDK 17.0.21.1+2', parts: [`jdk=17.0.21.1+2=${'c'.repeat(64)}`] },
      'java-18': {
        version: 'JDK 18.0.2.1+1',
        parts: [`jdk=18.0.2.1+1=${'c'.repeat(64)}`],
        ended: true,
      },
      'java-27': { version: 'JDK 27+35', parts: [`jdk=27+35=${'c'.repeat(64)}`] },
      java: {
        version: 'JDK 21.0.14+7, Maven 3.10.3',
        parts: [`jdk=21.0.14+7=${'c'.repeat(64)}`, `maven=3.10.3=${'d'.repeat(128)}`],
      },
      flutter: { version: '3.50.5', parts: [`flutter=3.50.5=${'e'.repeat(64)}`] },
      platformio: { version: '6.2.1', parts: ['platformio=6.2.1='] },
    });
    const known = sdkReleases(t.db);
    const errors = await checkSdkReleases(t.db, answers({}));
    expect(errors.dotnet).toBe('Could not read the list of releases: raw.githubusercontent.com answered 404');
    expect(sdkReleases(t.db)).toEqual(known);
    // One version that cannot be read does not keep the others back.
    const partly = await checkSdkReleases(t.db, answers({ ...lists(), [adoptium(18)]: undefined }));
    expect(Object.keys(partly)).toEqual(['java-18']);
    // A checksum that is none offers nothing.
    const odd = { ...lists(), 'https://pypi.org/pypi/platformio/json': { info: { version: '1; rm' } } };
    expect(Object.keys(await checkSdkReleases(t.db, answers(odd)))).toEqual(['platformio']);
  });

  it('offers a newer release in Updates and in Settings, and installs it', async () => {
    run('install', 'dotnet');
    setSetting(t.db, 'sdkReleases', {
      dotnet: { version: '10.0.406', parts: [publish('10.0.406')] },
      'dotnet-11': { version: '11.0.101', parts: [publish('11.0.101')] },
    });
    const updates = new UpdateService(t.db, { version: '1.0.0', toolsDir: tools, fetch: answers({}) });
    const failed = (await updates.check()).items.filter((item) => item.kind === 'sdk');
    expect(failed.map((item) => item.state)).toEqual(['error']);
    expect(await sdk('dotnet')).toMatchObject({ version: '10.0.405', latest: '10.0.406' });
    expect(await sdk('dotnet-11')).toMatchObject({
      label: '.NET 11 SDK',
      installed: false,
      line: { sdk: 'dotnet', major: 11, ended: false },
    });

    await install('dotnet', 'update');
    expect(await sdk('dotnet')).toMatchObject({ version: '10.0.406', latest: null });
    await install('dotnet-11', 'install');
    expect(await sdk('dotnet-11')).toMatchObject({ version: '11.0.101', latest: null });
  });

  it('lists only the installed versions, each with its newest release', async () => {
    run('install', 'dotnet');
    const updates = new UpdateService(t.db, { version: '1.0.0', toolsDir: tools, fetch: answers(lists()) });
    const items = async () => (await updates.get()).status.items.filter((item) => item.kind === 'sdk');
    await updates.check();
    expect(await items()).toMatchObject([
      { id: 'sdk:dotnet', installed: '10.0.405', latest: '10.0.406', state: 'update_available' },
    ]);
    run('install-release', 'java-17', publishJdk('17.0.9+9'));
    await updates.check();
    expect(await items()).toMatchObject([
      { id: 'sdk:java-17', name: 'Java 17', latest: 'JDK 17.0.21.1+2', state: 'update_available' },
      { id: 'sdk:dotnet' },
    ]);
    run('install-release', 'dotnet', publish('10.0.406'));
    expect((await items())[1]).toMatchObject({ installed: '10.0.406', state: 'up_to_date' });
  });

  it('starts what a person chose for a project in its folder, and only there', async () => {
    run('install', 'dotnet');
    const folder = path.join(t.config.workspacesDir, 'shop');
    mkdirSync(folder, { recursive: true });
    t.db
      .insert(projects)
      .values({
        id: 'shop',
        slug: 'shop',
        name: 'Shop',
        path: folder,
        status: 'ready',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as typeof projects.$inferInsert)
      .run();
    const url = '/api/projects/shop/sdk-versions';
    expect((await call('GET', url)).body).toEqual({ sdks: [] });
    expect(sdkVersionsPrompt(t.db)).toBeNull();
    run('install-release', 'dotnet-11', publish('11.0.101'));
    run('install-release', 'java-17', publishJdk('17.0.9+9'));
    run('install-release', 'java-25', publishJdk('25+36'));
    expect((await call('GET', url)).body).toEqual({
      sdks: [
        { sdk: 'java', major: null, usual: 25, installed: [17, 25] },
        { sdk: 'dotnet', major: null, usual: 10, installed: [10, 11] },
      ],
    });
    expect(sdkVersionsPrompt(t.db)).toMatch(/Java are installed \(17, 25\)[^]*SDKs are installed \(10, 11\)/);

    const started = async (cwd: string) =>
      (
        await t.ptyd.get().exec({
          file: '/bin/sh',
          args: ['-c', 'echo "$EMBERLINE_DOTNET $DOTNET_ROOT|$EMBERLINE_JAVA $JAVA_HOME"'],
          cwd,
        })
      ).stdout.trim();
    const saved = await call<ProjectSdkVersionsResponse>('PATCH', url, { sdk: 'dotnet', major: 11 });
    expect(saved.body.sdks[1]!.major).toBe(11);
    await call('PATCH', url, { sdk: 'java', major: 17 });
    expect(await started(folder)).toBe(`11 ${path.join(tools, 'sdk/dotnet-11')}|17`);
    expect(await started(t.config.workspacesDir)).not.toMatch(/dotnet-11|17/);
    await call('PATCH', url, { sdk: 'dotnet', major: null });
    expect(await started(folder)).toBe('|17');
    expect((await call('PATCH', url, { sdk: 'java', major: 'x' })).status).toBe(400);
    expect((await call('GET', '/api/projects/none/sdk-versions')).status).toBe(404);
  });
});
