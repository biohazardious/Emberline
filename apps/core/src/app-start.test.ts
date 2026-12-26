import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectAppStart, START_SCRIPT } from './runs/app-start.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'app-start-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const files = (all: Record<string, string>) => {
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
};
const WEB = '<Project Sdk="Microsoft.NET.Sdk.Web">';
const scripts = (dev: string) => JSON.stringify({ scripts: { dev } });

describe('how an app is started', () => {
  it('finds the .NET web project, not its tests or a library, and listens for other devices', () => {
    files({
      'Time.sln': '',
      'src/Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">',
      'src/Time Api/Time.Api.csproj': WEB,
      'src/Api.Tests/Api.Tests.csproj': WEB,
    });
    const app = detectAppStart(dir)!;
    expect(app).toMatchObject({ sdk: 'dotnet', pages: false });
    expect(app.build).toEqual(["dotnet build 'src/Time Api/Time.Api.csproj'"]);
    expect(app.command).toContain('ASPNETCORE_URLS="http://0.0.0.0:$PORT"');
    expect(app.command).toContain('--no-launch-profile');
  });

  it.each([
    ['Express', { express: '5' }, {}, false],
    ['NestJS', { '@nestjs/core': '11' }, {}, false],
    ['Express with React', { express: '5', react: '19' }, {}, true],
    ['Express with plain pages', { express: '5' }, { 'public/index.html': '<p>' }, true],
  ])('knows whether %s has pages to build', (_, dependencies, more, pages) => {
    files({ 'package.json': JSON.stringify({ scripts: { start: 'node .' }, dependencies }), ...more });
    expect(detectAppStart(dir)).toMatchObject({ command: 'npm run start', pages });
  });

  it.each([
    ['vite', 'vite', 'npm run dev -- --host 0.0.0.0 --port "$PORT" --strictPort'],
    ['a server of its own', 'node server.mjs', 'npm run dev'],
  ])('starts the script of %s', (_, dev, command) => {
    files({ 'package.json': scripts(dev) });
    expect(detectAppStart(dir)).toMatchObject({ command, pages: true, install: [expect.any(String)] });
  });

  it.each([
    ['FastAPI', { 'app/main.py': 'from fastapi import FastAPI\napi = FastAPI()\n' }, 'uvicorn app.main:api'],
    ['Flask', { 'app.py': 'app = Flask(__name__)\n' }, 'flask --app app:app run'],
    ['Go', { 'go.mod': 'module x', 'main.go': 'package main\n' }, 'go run .'],
    ['Spring Boot', { 'pom.xml': '<artifactId>spring-boot-starter</artifactId>' }, 'spring-boot:run'],
    ['plain pages', { 'index.html': '<p>' }, 'http.server "$PORT" --bind 0.0.0.0'],
  ])('starts %s', (_, all: Record<string, string>, part) => {
    files(all);
    expect(detectAppStart(dir)?.command).toContain(part);
  });

  it('prefers the script an agent wrote, and follows no link', () => {
    files({ 'package.json': scripts('vite'), [START_SCRIPT]: 'exec ./run' });
    expect(detectAppStart(dir)?.command).toBe(`bash ${START_SCRIPT}`);
    rmSync(path.join(dir, START_SCRIPT));
    rmSync(path.join(dir, 'package.json'));
    expect(detectAppStart(dir)).toBeNull();
    symlinkSync('/etc/hostname', path.join(dir, START_SCRIPT));
    expect(detectAppStart(dir)).toBeNull();
  });
});
