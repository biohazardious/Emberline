#!/usr/bin/env node
/**
 * emberline-browser-mcp: Playwright's MCP server on the runner's shared Chromium, for the agents whose
 * CLIs have no hooks of their own (Antigravity, Codex, Copilot, OpenCode). Its steps go to core, so
 * they show on the run's page and in Code, Browser.
 *
 * Without a run, or in a run whose role has the browser tools off, it serves no tools: Antigravity
 * reads one MCP config for all its sessions, so the server itself has to know.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BrowserCallWatch } from './browser-proxy.js';
import { toolReporter } from './report.js';
import { findRunEnv } from './run-env.js';

const env = findRunEnv();

async function serveNothing(): Promise<void> {
  const server = new Server({ name: 'emberline-browser', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
  await server.connect(new StdioServerTransport());
}

function serveBrowser(): void {
  const report = toolReporter(env);
  const watch = new BrowserCallWatch(report);
  const child = spawn(
    'playwright-mcp',
    // As in adapter-claude's settings.ts: a page and cookies of the run's own.
    ['--cdp-endpoint', 'http://127.0.0.1:9222', '--isolated', '--output-dir', './.emberline/browser'],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  child.stdin.on('error', () => undefined);
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      watch.fromClient(line);
      child.stdin.write(`${line}\n`);
    })
    .on('close', () => child.stdin.end());
  createInterface({ input: child.stdout }).on('line', (line) => {
    watch.fromServer(line);
    process.stdout.write(`${line}\n`);
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(signal));
  child.on('error', (error) => {
    process.stderr.write(`emberline-browser-mcp: ${error.message}\n`);
    process.exit(1);
  });
  child.on('close', (code) => void report.done().then(() => process.exit(code ?? 1)));
}

if (env.EMBERLINE_RUN_ID && env.EMBERLINE_BROWSER_TOOLS === '1') serveBrowser();
else
  serveNothing().catch((error: unknown) => {
    process.stderr.write(`emberline-browser-mcp: ${String(error)}\n`);
    process.exit(1);
  });
