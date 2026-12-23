#!/usr/bin/env node
/**
 * emberline-browser-mcp: Playwright's MCP server on the runner's shared Chromium. For the agents whose
 * CLIs have no hooks of their own (Antigravity, Codex, Copilot, OpenCode) its steps go to core, so they
 * show on the run's page and in Code, Browser. Claude Code's hooks tell core themselves: it starts this
 * with `--no-report`, and only for a run that has the browser tools.
 *
 * Without a run, or in a run whose role has the browser tools off, it serves no tools: Antigravity
 * reads one MCP config for all its sessions, so the server itself has to know.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BrowserCallWatch, savedAside } from './browser-proxy.js';
import { toolReporter } from './report.js';
import { findRunEnv } from './run-env.js';

const reports = !process.argv.includes('--no-report');
const env = reports ? findRunEnv() : process.env;

async function serveNothing(): Promise<void> {
  const server = new Server({ name: 'emberline-browser', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
  await server.connect(new StdioServerTransport());
}

function serveBrowser(): void {
  const report = reports ? toolReporter(env) : null;
  const watch = report && new BrowserCallWatch(report);
  // Never committed. Playwright makes it only for the names it chooses itself.
  const saved = path.resolve('.emberline/browser');
  try {
    mkdirSync(saved, { recursive: true });
  } catch {
    // Saving then fails with Playwright's own words.
  }
  const child = spawn(
    'playwright-mcp',
    // Isolated: a page and cookies of the run's own. Without it, runs at work at the same time drive one
    // page and share its sign-in.
    ['--cdp-endpoint', 'http://127.0.0.1:9222', '--isolated', '--output-dir', saved],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  child.stdin.on('error', () => undefined);
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      watch?.fromClient(line);
      child.stdin.write(`${savedAside(line, saved)}\n`);
    })
    .on('close', () => child.stdin.end());
  createInterface({ input: child.stdout }).on('line', (line) => {
    watch?.fromServer(line);
    process.stdout.write(`${line}\n`);
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal));
  child.on('error', (error) => {
    process.stderr.write(`emberline-browser-mcp: ${error.message}\n`);
    process.exit(1);
  });
  child.on('close', (code) => void Promise.resolve(report?.done()).then(() => process.exit(code ?? 1)));
}

if (!reports || (env.EMBERLINE_RUN_ID && env.EMBERLINE_BROWSER_TOOLS === '1')) serveBrowser();
else
  serveNothing().catch((error: unknown) => {
    process.stderr.write(`emberline-browser-mcp: ${String(error)}\n`);
    process.exit(1);
  });
