/**
 * What the adapters share for a run on a model server of the user's own. Everything is set for that
 * run alone: a CLI's own settings, its login and its subscription runs stay as they are, and nothing
 * of them reaches the server.
 */
import type { HookPayloadLike, TransientErrorInfo } from './limits.js';
import type { ProviderAdapter } from './provider.js';

/** The model server one run works on. */
export interface LocalEndpoint {
  /** `http(s)://host[:port][/path]`, without `/v1`. */
  baseUrl: string;
  /** The server's own key; {@link NO_KEY} when it asks for none. Never a provider's. */
  key: string;
  /** The server's name for the model. */
  model: string;
  contextTokens: number | null;
}

/** Sent in place of a key: a CLI without one would look for a login of its own. */
export const NO_KEY = 'emberline-local';

/** A run's prompt and answer fit in this when the server does not say how much context it gives. */
export const DEFAULT_CONTEXT_TOKENS = 32_768;

/** How many tokens of one answer to allow within `contextTokens`. */
export const outputTokens = (contextTokens: number): number =>
  Math.max(1024, Math.min(8192, Math.floor(contextTokens / 4)));

/** Every key a CLI would take for a cloud provider, emptied. */
export const NO_CLOUD_KEYS: Readonly<Record<string, string>> = {
  ANTHROPIC_API_KEY: '',
  ANTHROPIC_AUTH_TOKEN: '',
  CLAUDE_CODE_OAUTH_TOKEN: '',
  OPENAI_API_KEY: '',
  CODEX_API_KEY: '',
  GEMINI_API_KEY: '',
  GOOGLE_API_KEY: '',
  GOOGLE_GENERATIVE_AI_API_KEY: '',
  OPENROUTER_API_KEY: '',
  DEEPSEEK_API_KEY: '',
  GROQ_API_KEY: '',
  MISTRAL_API_KEY: '',
  XAI_API_KEY: '',
};

/**
 * Shell that makes `$EMBERLINE_LOCAL_DIR`, a folder for the run's own CLI state in the worktree's git
 * directory: outside the files git sees, there for the next start of the run, and gone with the
 * worktree. In no repository it is a folder of its own that is not kept.
 */
export const LOCAL_DIR_SETUP =
  'EMBERLINE_LOCAL_DIR="$(git rev-parse --absolute-git-dir 2>/dev/null || mktemp -d)/emberline-local"; mkdir -p "$EMBERLINE_LOCAL_DIR"; ';

/** How the CLIs, node, Python and Rust say that a server is not there. */
const UNREACHABLE =
  /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|connection (?:refused|reset|error|closed)|unable to connect|cannot (?:connect|reach)|could ?n[o']t (?:connect|reach)|failed to connect|error sending request|fetch failed|stream disconnected|request timed out|APIConnectionError|\b50[234]\b/i;
/** A server that is full says so and is asked again later, like one that is away. */
const BUSY = /\b429\b|too many requests|server (?:is )?(?:busy|overloaded)|maximum pending requests/i;

/** A failure of the server and not of the run, which is worth trying again; undefined for any other. */
export function localErrorFromHook(event: string, payload: HookPayloadLike): TransientErrorInfo | undefined {
  if (event !== 'StopFailure') return undefined;
  const text = [payload.message, payload.reason, payload.error, payload.error_details]
    .filter((part): part is string => typeof part === 'string')
    .join(' ');
  if (UNREACHABLE.test(text)) return { message: 'The model server stopped answering' };
  if (BUSY.test(text)) return { message: 'The model server is busy' };
  return undefined;
}

/**
 * `adapter` for a run on a model server: what the server says is never read as a usage limit of a
 * subscription, so a local run neither pauses the cloud's lanes nor waits for one of their resets.
 */
export function onLocalEndpoint(adapter: ProviderAdapter): ProviderAdapter {
  return {
    ...adapter,
    nextState: (current, event, payload, options) => {
      const next = adapter.nextState(current, event, payload, options);
      if (next !== 'rate_limited') return next;
      return event === 'StopFailure' ? 'failed' : undefined;
    },
    rateLimitFromHook: () => undefined,
    rateLimitFromScreen: () => undefined,
    transientErrorFromHook: localErrorFromHook,
  };
}
