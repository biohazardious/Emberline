/**
 * Which `settings` rows hold secrets, and where in their JSON value. Each entry maps a value's
 * secret strings with `f` (seal or open) and leaves everything else as it is.
 */
import { openSecret, sealSecret } from './box.js';

type Fn = (s: string) => string;

const fields =
  (...names: string[]) =>
  (v: unknown, f: Fn): unknown => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const out: Record<string, unknown> = { ...(v as Record<string, unknown>) };
    for (const n of names) if (typeof out[n] === 'string' && out[n]) out[n] = f(out[n] as string);
    return out;
  };

/** The values of every MCP server's `env` and `headers`. */
const mcpEnv = (v: unknown, f: Fn): unknown => {
  if (!v || typeof v !== 'object' || !Array.isArray((v as { mcpServers?: unknown }).mcpServers)) return v;
  const s = v as { mcpServers: Array<Record<string, unknown> | null> };
  const mapped = (values: unknown): unknown =>
    values && typeof values === 'object' && !Array.isArray(values)
      ? Object.fromEntries(Object.entries(values).map(([k, x]) => [k, typeof x === 'string' && x ? f(x) : x]))
      : values;
  return {
    ...s,
    mcpServers: s.mcpServers.map(
      (m) =>
        m && {
          ...m,
          ...(m.env ? { env: mapped(m.env) } : {}),
          ...(m.headers ? { headers: mapped(m.headers) } : {}),
        },
    ),
  };
};

export const SECRET_SETTINGS: Record<string, (v: unknown, f: Fn) => unknown> = {
  'factory.providerKeys': fields('anthropicApiKey', 'openaiApiKey', 'geminiApiKey'),
  // The address too: an ntfy topic or a Discord webhook address is all it takes to read or write there.
  'notifications.config': fields('url', 'token'),
  'notifications.vapid': fields('privateKey'),
  'updates.config': fields('githubToken'),
  'forge.config': fields('token'),
  'demo.tokenSecret': (v, f) => (typeof v === 'string' && v ? f(v) : v),
  'factory.settings': mcpEnv,
  'auth.secondStep': fields('secret'),
  // Signs the cookies of those who typed it.
  preview_password: fields('key'),
};

export const sealSetting = (key: string, v: unknown): unknown =>
  SECRET_SETTINGS[key] ? SECRET_SETTINGS[key](v, sealSecret) : v;

export const openSetting = (key: string, v: unknown): unknown =>
  SECRET_SETTINGS[key] ? SECRET_SETTINGS[key](v, openSecret) : v;
