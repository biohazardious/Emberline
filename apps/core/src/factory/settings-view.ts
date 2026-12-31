import { type FactorySettings, type McpServerEntry, SAVED_VALUE } from '@emberline/protocol';
import { badRequest } from '../errors.js';

type Values = Record<string, string>;

const shown = (values: Values): Values =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value ? SAVED_VALUE : value]));

/** The settings as the API shows them: MCP servers' `env` and `headers` hold API keys and never leave core. */
export function settingsView(settings: FactorySettings): FactorySettings {
  return {
    ...settings,
    mcpServers: settings.mcpServers.map((server) => ({
      ...server,
      env: shown(server.env),
      headers: shown(server.headers),
    })),
  };
}

/**
 * The servers as a person sent them, with every value they left as shown taken from the saved ones. A
 * server that got another address gets no saved header: the key would go to someone else.
 */
export function withSavedValues(
  sent: readonly McpServerEntry[],
  saved: readonly McpServerEntry[],
): McpServerEntry[] {
  return sent.map((server) => {
    const before = saved.find((s) => s.id === server.id);
    const filled = (values: Values, kept: Values = {}): Values =>
      Object.fromEntries(
        Object.entries(values).map(([name, value]) => {
          if (value !== SAVED_VALUE) return [name, value];
          if (!kept[name]) throw badRequest(`Enter the value of ${name} for ${server.name} again.`);
          return [name, kept[name]];
        }),
      );
    return {
      ...server,
      env: filled(server.env, before?.env),
      headers: filled(server.headers, sameOrigin(server.url, before?.url) ? before?.headers : undefined),
    };
  });
}

function sameOrigin(a: string | null, b: string | null | undefined): boolean {
  if (!a || !b || !URL.canParse(a) || !URL.canParse(b)) return a === b;
  return new URL(a).origin === new URL(b).origin;
}
