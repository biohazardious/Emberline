import { type EndpointApi, type EndpointKind, EndpointModel, MIN_CONTEXT_TOKENS } from '@emberline/protocol';
import { z } from 'zod';
import { execCommand, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { BLOCKED_NETWORKS, isLoopback } from './address.js';
import { PROBE_SCRIPT } from './probe-script.js';

/** Loading a large model into memory is part of its first answer. */
const TOOL_TIMEOUT_MS = 150_000;

const ProbeResult = z.object({
  reachable: z.boolean(),
  code: z.string().nullable(),
  status: z.number().nullable(),
  apis: z.array(z.enum(['chat', 'responses', 'messages'])),
  models: z.array(EndpointModel.omit({ toolApis: true })),
  tools: z
    .object({ ok: z.array(z.enum(['chat', 'responses', 'messages'])), detail: z.string().nullable() })
    .nullable(),
});
export type ProbeResult = z.infer<typeof ProbeResult>;

export interface ProbeTarget {
  baseUrl: string;
  kind: EndpointKind;
  apiKey: string | null;
}

/** Asks the endpoint from the runner. Never throws for what the endpoint does; only when the runner cannot ask. */
export async function probeEndpoint(
  target: ProbeTarget,
  options: { model?: string; pingOnly?: boolean } = {},
): Promise<ProbeResult> {
  const result = await execCommand(
    runnerSystemCommand({
      file: RUNNER_BIN.node,
      args: ['-e', PROBE_SCRIPT],
      cwd: '/',
      env: {
        EMBERLINE_PROBE: JSON.stringify({
          baseUrl: target.baseUrl,
          kind: target.kind,
          key: target.apiKey,
          model: options.model ?? null,
          pingOnly: options.pingOnly ?? false,
          blockedNetworks: BLOCKED_NETWORKS,
          toolTimeoutMs: TOOL_TIMEOUT_MS,
        }),
      },
      timeoutMs: options.model ? 3 * TOOL_TIMEOUT_MS + 60_000 : options.pingOnly ? 15_000 : 120_000,
    }),
  );
  try {
    return ProbeResult.parse(JSON.parse(result.stdout));
  } catch {
    const code = result.timedOut ? 'ETIMEDOUT' : 'EMBERLINE_PROBE_FAILED';
    return { reachable: false, code, status: null, apis: [], models: [], tools: null };
  }
}

/** Why the endpoint cannot be used, and what to do about it; null when it answers. */
export function unreachableReason(
  target: Pick<ProbeTarget, 'baseUrl' | 'apiKey'>,
  probe: Pick<ProbeResult, 'reachable' | 'code' | 'status'>,
): string | null {
  if (probe.reachable) return null;
  if (probe.code === 'EMBERLINE_REFUSED')
    return 'Emberline does not connect to that address: it belongs to a cloud provider or to no single machine.';
  if (probe.code === 'EMBERLINE_REDIRECT')
    return 'The server sends the request on to another address. Enter the address it really runs on.';
  if (probe.status === 401 || probe.status === 403)
    return target.apiKey
      ? 'The server refuses the key. Check it and save it again.'
      : 'The server asks for a key. Add it and test again.';
  if (probe.code === 'EMBERLINE_NOT_A_MODEL_SERVER')
    return `Something answers there, but it does not list models at ${target.baseUrl}/v1/models. Check the port.`;
  // Before the plain network errors: from inside the container this address can hardly be right.
  if (isLoopback(target.baseUrl))
    return 'Agents run in a container, and there localhost is the container itself, not your computer. Use the address of the computer on your network, such as http://192.168.1.20:11434, and let the server listen on the network (for Ollama, OLLAMA_HOST=0.0.0.0).';
  if (probe.code === 'ENOTFOUND' || probe.code === 'EAI_AGAIN')
    return 'That name is not known where the agents run. Use the IP address of the computer instead.';
  if (probe.code === 'ECONNREFUSED')
    return 'The computer answers, but nothing listens on that port. Start the server, check the port, and let it listen on the network, not only on its own localhost.';
  if (probe.code?.startsWith('ERR_TLS') || /CERT|SELF_SIGNED/.test(probe.code ?? ''))
    return 'The certificate of the server is not trusted where the agents run. Add the authority that signed it in Settings, under Certificates.';
  return 'The server does not answer. Check that the computer is on, that the address is right and that a firewall lets the port through.';
}

/** What a person should know about a model that answers but will not work well; null when all is well. */
export function modelProblem(
  model: { name: string; contextTokens: number | null },
  tools: { ok: readonly EndpointApi[]; detail: string | null } | null,
  kind: EndpointKind,
): string | null {
  if (tools && tools.ok.length === 0) {
    const why = tools.detail ? ` The server said: ${tools.detail.trim()}` : '';
    return `${model.name} did not call a tool when asked to, so it cannot edit files. Agents are not offered it, except Aider, which needs no tools.${why}`;
  }
  if (model.contextTokens !== null && model.contextTokens < MIN_CONTEXT_TOKENS) {
    const how =
      kind === 'ollama'
        ? ' Set OLLAMA_CONTEXT_LENGTH=65536 on the server and restart it.'
        : ' Load it with a longer context.';
    return `${model.name} works with ${Math.round(model.contextTokens / 1000)}k tokens of context. Below 64k an agent forgets its task while it works.${how}`;
  }
  return null;
}
