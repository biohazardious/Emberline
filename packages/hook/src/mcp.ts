#!/usr/bin/env node
/**
 * emberline-mcp: stdio MCP server exposing Emberline's own tools to the agents' CLIs.
 *
 * Claude Code gets all of them. On startup the server then checks in with core
 * (`POST /api/internal/runs/:id/completion-tool`), so the completion gate only waits for
 * `ticket_complete` in runs whose agent actually has it. With `--cli` it serves the CLIs that end
 * with their turn: they need no `ticket_complete`, and their calls are reported from here, because
 * they have no hooks.
 *
 * Env (set by Emberline on the CLI process, passed through the MCP config or found on that process):
 *   EMBERLINE_RUN_ID, EMBERLINE_HOOK_TOKEN, EMBERLINE_CORE_URL
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { announceCompletionTool, createEmberlineMcpServer } from './mcp-server.js';
import { toolReporter } from './report.js';
import { findRunEnv } from './run-env.js';

const cli = process.argv.includes('--cli');
const env = cli ? findRunEnv() : process.env;

createEmberlineMcpServer(env, cli ? { report: toolReporter(env) } : undefined)
  .connect(new StdioServerTransport())
  // Connected: the CLI has the tool now. The check-in is best effort and never throws.
  .then(() => (cli ? undefined : announceCompletionTool()))
  .catch((err: unknown) => {
    process.stderr.write(`emberline-mcp: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
