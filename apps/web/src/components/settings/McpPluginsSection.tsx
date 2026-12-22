import type { McpServerEntry, McpServerTransport, SkillPluginEntry } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { HelpHint } from '../ui/HelpHint';
import { SaveBar } from '../ui/SaveBar';
import { McpServerRow, parseEnvLines } from './automation/McpServerRow';
import './settings-sections.css';
import { isMcpDraftDirty, mcpDraftFrom } from './settingsDraft';
import { SkillPluginsSection } from './SkillPluginsSection';
import type { SettingsForm } from './useSettingsForm';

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
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpId, setMcpId] = useState('');
  const [mcpName, setMcpName] = useState('');
  const [mcpDesc, setMcpDesc] = useState('');
  const [mcpTransport, setMcpTransport] = useState<McpServerTransport>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y @modelcontextprotocol/server-everything');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpEnv, setMcpEnv] = useState('');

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
      description: mcpDesc.trim() || 'Custom user-configured MCP tool server.',
      icon: '🔌',
      transport: mcpTransport,
      command: mcpTransport === 'stdio' ? mcpCommand.trim() : '',
      args: mcpTransport === 'stdio' ? mcpArgs.trim().split(/\s+/).filter(Boolean) : [],
      url: mcpTransport !== 'stdio' ? mcpUrl.trim() || null : null,
      env: parseEnvLines(mcpEnv),
      enabled: true,
      builtIn: false,
      personas: [],
    };

    onChangeMcpServers([...servers.filter((s) => s.id !== slug), entry]);
    setMcpId('');
    setMcpName('');
    setMcpDesc('');
    setMcpEnv('');
    setShowAddMcp(false);
  };

  const activeMcpCount = servers.filter((s) => s.enabled).length;

  return (
    <form onSubmit={(e) => void submit(e)} className="settings-stack">
      <section className="settings-group" aria-labelledby="mcp-servers-heading">
        <header className="settings-group-head settings-group-head-split">
          <div className="settings-group-title-row">
            <h2 id="mcp-servers-heading">MCP servers</h2>
            <span className="badge mono">
              {activeMcpCount} of {servers.length} on
            </span>
            <HelpHint topic="MCP servers">
              Active MCP servers are wired into <code>--mcp-config</code> and pre-authorized in autonomous
              runs.
            </HelpHint>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showAddMcp}
            onClick={() => setShowAddMcp((v) => !v)}
          >
            {showAddMcp ? 'Cancel' : 'Add server'}
          </button>
        </header>

        {showAddMcp && (
          <div className="settings-add-box">
            <div className="settings-field-grid">
              <label className="field">
                <span>Server name</span>
                <input
                  type="text"
                  className="input"
                  placeholder="Stripe"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Server ID</span>
                <input
                  type="text"
                  className="input mono"
                  placeholder="stripe-mcp"
                  value={mcpId}
                  onChange={(e) => setMcpId(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Transport</span>
                <select
                  className="input"
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as McpServerTransport)}
                >
                  <option value="stdio">stdio</option>
                  <option value="sse">sse</option>
                  <option value="http">http</option>
                </select>
              </label>
            </div>

            {mcpTransport === 'stdio' ? (
              <div className="settings-stdio-grid">
                <label className="field">
                  <span>Command</span>
                  <input
                    type="text"
                    className="input mono"
                    placeholder="npx"
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Arguments</span>
                  <input
                    type="text"
                    className="input mono"
                    placeholder="-y @upstash/context7-mcp"
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                  />
                </label>
              </div>
            ) : (
              <label className="field">
                <span>Endpoint URL</span>
                <input
                  type="url"
                  className="input mono"
                  placeholder="http://localhost:8080/mcp"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                />
              </label>
            )}

            <label className="field">
              <span>Environment variables</span>
              <textarea
                className="input mono"
                rows={2}
                placeholder="KEY=value"
                value={mcpEnv}
                onChange={(e) => setMcpEnv(e.target.value)}
              />
            </label>

            <label className="field">
              <span>Description</span>
              <input
                type="text"
                className="input"
                placeholder="Tools provided to agents"
                value={mcpDesc}
                onChange={(e) => setMcpDesc(e.target.value)}
              />
            </label>

            <div className="settings-form-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCreateCustomMcp}
                disabled={!mcpName.trim()}
              >
                Add server
              </button>
            </div>
          </div>
        )}

        {servers.length === 0 ? (
          <p className="muted small">No MCP tool servers registered yet.</p>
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
