import { type FactorySettings, type McpServerEntry, SAVED_VALUE } from '@emberline/protocol';
import { badRequest } from '../errors.js';

/** The settings as the API shows them: the `env` values of MCP servers are API keys and never leave core. */
export function settingsView(settings: FactorySettings): FactorySettings {
  return {
    ...settings,
    mcpServers: settings.mcpServers.map((server) => ({
      ...server,
      env: Object.fromEntries(
        Object.entries(server.env).map(([name, value]) => [name, value ? SAVED_VALUE : value]),
      ),
    })),
  };
}

/** The servers as a person sent them, with every value they left as shown taken from the saved ones. */
export function withSavedValues(
  sent: readonly McpServerEntry[],
  saved: readonly McpServerEntry[],
): McpServerEntry[] {
  return sent.map((server) => {
    const kept = saved.find((s) => s.id === server.id)?.env ?? {};
    return {
      ...server,
      env: Object.fromEntries(
        Object.entries(server.env).map(([name, value]) => {
          if (value !== SAVED_VALUE) return [name, value];
          if (!kept[name]) throw badRequest(`Enter the value of ${name} for ${server.name} again.`);
          return [name, kept[name]];
        }),
      ),
    };
  });
}
