#!/usr/bin/env node
/**
 * emberline-tools-mcp: the MCP servers a person added in Settings, for the agents whose CLIs each want
 * them written down in another way (Antigravity, Codex, Copilot, OpenCode). It connects to the servers of
 * its run and serves the tools of all as its own, so no key of one stands on a command line or in a file.
 * Claude Code gets the servers themselves.
 *
 * The servers are in `EMBERLINE_MCP_SERVERS`, as JSON. Without a run, or with none, it serves no tools:
 * Antigravity reads one MCP config for all its sessions.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { toolReporter } from './report.js';
import { findRunEnv } from './run-env.js';
import { connectAll, createToolsServer, serversOf } from './tools-proxy.js';

const log = (message: string) => process.stderr.write(`emberline-tools-mcp: ${message}\n`);
const env = findRunEnv();

const connected = connectAll(serversOf(env.EMBERLINE_MCP_SERVERS), log);
const server = createToolsServer(connected, toolReporter(env));

const stop = () =>
  void connected
    .then((all) => Promise.allSettled(all.map(({ client }) => client.close())))
    .finally(() => process.exit(0));
server.onclose = stop;
process.stdin.on('end', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);

server.connect(new StdioServerTransport()).catch((error: unknown) => {
  log(String(error));
  process.exit(1);
});
