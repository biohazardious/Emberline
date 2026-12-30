import type { McpServerEntry, McpServerTransport, SkillPluginEntry } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { useKeptForm } from '../../keptDrafts';
import { HelpHint } from '../ui/HelpHint';
import { SaveBar } from '../ui/SaveBar';
import { McpServerRow, parseEnvLines } from './automation/McpServerRow';
import './settings-sections.css';
import { isMcpDraftDirty, mcpDraftFrom } from './settingsDraft';
import { SkillPluginsSection } from './SkillPluginsSection';
import type { SettingsForm } from './useSettingsForm';
import { Select } from '../ui/Select';
import { t, tx } from '../../i18n';

/** The tools and instructions agents get. Edited as a whole, then saved. */
export function McpPluginsSection({ form: { settings, save, drafts, setDraft } }: { form: SettingsForm }) {
  const [saving, setSaving] = useState(false);
  const current = drafts.tools ?? mcpDraftFrom(settings);
  const { mcpServers: servers, skillPlugins: skills } = current;
  const dirty = isMcpDraftDirty(current, settings);
  const onChangeMcpServers = (mcpServers: McpServerEntry[]) =>
    setDraft({ tools: { ...current, mcpServers } });
  const onChangeSkillPlugins = (skillPlugins: SkillPluginEntry[]) =>
    setDraft({ tools: { ...current, skillPlugins } });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    if (await save(current)) setDraft({ tools: null });
    setSaving(false);
  };
  const mcp = useKeptForm('settings/mcp_plugins/new-server', {
    mcpId: '',
    mcpName: '',
    mcpDesc: '',
    mcpTransport: 'stdio' as McpServerTransport,
    mcpCommand: 'npx',
    mcpArgs: '-y @modelcontextprotocol/server-everything',
    mcpUrl: '',
  });
  // Variables often hold a key, so they go with the page.
  const [mcpEnv, setMcpEnv] = useState('');
  const { mcpId, mcpName, mcpDesc, mcpTransport, mcpCommand, mcpArgs, mcpUrl } = mcp.values;
  const [showAddMcp, setShowAddMcp] = useState(mcp.dirty);
  const closeAddMcp = () => {
    mcp.forget();
    setMcpEnv('');
    setShowAddMcp(false);
  };

  const toggleMcpEnabled = (id: string) => {
    onChangeMcpServers(servers.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  };

  const updateMcpServer = (id: string, patch: Partial<McpServerEntry>) => {
    onChangeMcpServers(servers.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeCustomMcp = (id: string) => {
    onChangeMcpServers(servers.filter((s) => s.id !== id));
  };

  const handleCreateCustomMcp = () => {
    const cleanName = mcpName.trim();
    if (!cleanName) return;
    const slug =
      (mcpId.trim() || cleanName)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || `custom-mcp-${Date.now()}`;

    const entry: McpServerEntry = {
      id: slug,
      name: cleanName,
      description: mcpDesc.trim() || t('Custom user-configured MCP tool server.'),
      icon: '🔌',
      transport: mcpTransport,
      command: mcpTransport === 'stdio' ? mcpCommand.trim() : '',
      args: mcpTransport === 'stdio' ? mcpArgs.trim().split(/\s+/).filter(Boolean) : [],
      url: mcpTransport !== 'stdio' ? mcpUrl.trim() || null : null,
      env: parseEnvLines(mcpEnv),
      enabled: true,
      builtIn: false,
      personas: [],
      projects: [],
    };

    onChangeMcpServers([...servers.filter((s) => s.id !== slug), entry]);
    closeAddMcp();
  };

  const activeMcpCount = servers.filter((s) => s.enabled).length;

  return (
    <form onSubmit={(e) => void submit(e)} className="settings-stack">
      <section className="settings-group" aria-labelledby="mcp-servers-heading">
        <header className="settings-group-head settings-group-head-split">
          <div className="settings-group-title-row">
            <h2 id="mcp-servers-heading">{t('MCP servers')}</h2>
            <span className="badge">
              {t('{activeMcpCount} of {count} on', { activeMcpCount, count: servers.length })}
            </span>
            <HelpHint topic={t('MCP servers')}>
              {tx(
                'Active MCP servers are wired into <code>--mcp-config</code> and pre-authorized in autonomous runs.',
                { code: <code /> },
              )}
            </HelpHint>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showAddMcp}
            onClick={() => (showAddMcp ? closeAddMcp() : setShowAddMcp(true))}
          >
            {showAddMcp ? t('Cancel') : t('Add server')}
          </button>
        </header>

        {showAddMcp && (
          <div className="settings-add-box">
            <div className="settings-field-grid">
              <label className="field">
                <span>{t('Server name')}</span>
                <input
                  type="text"
                  className="input"
                  placeholder={t('Stripe')}
                  value={mcpName}
                  onChange={(e) => mcp.set({ mcpName: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{t('Server ID')}</span>
                <input
                  type="text"
                  className="input mono"
                  placeholder="stripe-mcp"
                  value={mcpId}
                  onChange={(e) => mcp.set({ mcpId: e.target.value })}
                />
              </label>
              <label className="field">
                <span>{t('Transport')}</span>
                <Select
                  className="input"
                  value={mcpTransport}
                  onChange={(chosen) => mcp.set({ mcpTransport: chosen as McpServerTransport })}
                >
                  <option value="stdio">{t('stdio')}</option>
                  <option value="sse">{t('sse')}</option>
                  <option value="http">{t('http')}</option>
                </Select>
              </label>
            </div>

            {mcpTransport === 'stdio' ? (
              <div className="settings-stdio-grid">
                <label className="field">
                  <span>{t('Command')}</span>
                  <input
                    type="text"
                    className="input mono"
                    placeholder={t('npx')}
                    value={mcpCommand}
                    onChange={(e) => mcp.set({ mcpCommand: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>{t('Arguments')}</span>
                  <input
                    type="text"
                    className="input mono"
                    placeholder={t('-y @upstash/context7-mcp')}
                    value={mcpArgs}
                    onChange={(e) => mcp.set({ mcpArgs: e.target.value })}
                  />
                </label>
              </div>
            ) : (
              <label className="field">
                <span>{t('Endpoint URL')}</span>
                <input
                  type="url"
                  className="input mono"
                  placeholder="http://localhost:8080/mcp"
                  value={mcpUrl}
                  onChange={(e) => mcp.set({ mcpUrl: e.target.value })}
                />
              </label>
            )}

            <label className="field">
              <span>{t('Environment variables')}</span>
              <textarea
                className="input mono"
                rows={2}
                placeholder="KEY=value"
                value={mcpEnv}
                onChange={(e) => setMcpEnv(e.target.value)}
              />
            </label>

            <label className="field">
              <span>{t('Description')}</span>
              <input
                type="text"
                className="input"
                placeholder={t('Tools provided to agents')}
                value={mcpDesc}
                onChange={(e) => mcp.set({ mcpDesc: e.target.value })}
              />
            </label>

            <div className="settings-form-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCreateCustomMcp}
                disabled={!mcpName.trim()}
              >
                {t('Add server')}
              </button>
            </div>
          </div>
        )}

        {servers.length === 0 ? (
          <p className="muted small">{t('No MCP tool servers registered yet.')}</p>
        ) : (
          <div className="settings-group-rows">
            {servers.map((srv) => (
              <McpServerRow
                key={srv.id}
                server={srv}
                onToggleEnabled={toggleMcpEnabled}
                onUpdate={updateMcpServer}
                onRemove={removeCustomMcp}
              />
            ))}
          </div>
        )}
      </section>

      <SkillPluginsSection skills={skills} onChangeSkillPlugins={onChangeSkillPlugins} />

      <SaveBar dirty={dirty} saving={saving} onDiscard={() => setDraft({ tools: null })} />
    </form>
  );
}
