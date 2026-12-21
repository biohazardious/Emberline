import {
  type AgentId,
  type AgentModelId,
  type AgentPersona,
  getModelsForProvider,
  modelLabel,
  type PermissionMode,
  type Project,
  type Run,
} from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../api';
import { modelAfterAgentChange } from '../runFormModel';
import { modeHint, PermissionModePicker } from './PermissionModePicker';
import { PersonaPicker, TaskTemplateBar } from './PersonaBadge';
import { Disclosure } from './ui/Disclosure';
import '../pages/dashboard-ux.css';

/** Starts one agent in a project, without a ticket. */
export function StartRunForm({
  project,
  initialPersona = 'coder',
  initialPrompt = '',
  onStarted,
  onCancel,
}: {
  project: Project;
  initialPersona?: AgentPersona;
  initialPrompt?: string;
  onStarted: (run: Run) => void;
  onCancel: () => void;
}) {
  const [agent, setAgent] = useState<AgentId>('claude');
  const [model, setModel] = useState<AgentModelId>('auto');
  const [persona, setPersona] = useState<AgentPersona>(initialPersona);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [mode, setMode] = useState<PermissionMode>('default');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onStarted(
        await api<Run>('/api/runs', 'POST', {
          projectId: project.id,
          agent,
          model,
          persona,
          prompt,
          permissionMode: mode,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const agentName =
    agent === 'antigravity'
      ? 'Antigravity'
      : agent === 'copilot'
        ? 'Copilot'
        : agent === 'codex'
          ? 'Codex'
          : agent === 'aider'
            ? 'Aider'
            : 'Claude';

  return (
    <form className="run-form" onSubmit={(e) => void submit(e)}>
      <div className="run-form-persona-row">
        <span className="muted mono">Persona:</span>
        <PersonaPicker value={persona} onChange={setPersona} />
      </div>

      <textarea
        id="run-prompt"
        className="input"
        rows={3}
        placeholder={`What should ${agentName} do in ${project.name}? (optional, leave empty for an interactive session)`}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit(e);
        }}
      />

      <div className="run-form-foot">
        <Disclosure label="Advanced">
          <div className="run-form-advanced-stack">
            <TaskTemplateBar
              onSelect={(tpl) => {
                setPersona(tpl.persona);
                setMode(tpl.permissionMode);
                setPrompt(tpl.promptTemplate);
              }}
            />
            <div className="run-form-overrides-row">
              <div className="segmented" role="radiogroup" aria-label="CLI Agent">
                {(['claude', 'antigravity', 'copilot', 'codex', 'aider'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={agent === a}
                    className={agent === a ? 'active' : ''}
                    onClick={() => {
                      setAgent(a);
                      setModel(modelAfterAgentChange(a, model));
                    }}
                  >
                    {a === 'claude'
                      ? 'Claude'
                      : a === 'antigravity'
                        ? 'Antigravity'
                        : a === 'copilot'
                          ? 'Copilot'
                          : a === 'codex'
                            ? 'Codex'
                            : 'Aider'}
                  </button>
                ))}
              </div>
              <select
                className="input mono run-form-model-select"
                aria-label="Model"
                value={model}
                onChange={(e) => setModel(e.target.value as AgentModelId)}
              >
                <option value="auto">Auto (match persona rank)</option>
                {getModelsForProvider(agent).map((m) => (
                  <option key={m.id} value={m.id}>
                    {modelLabel(agent, m.id)}
                  </option>
                ))}
              </select>
              <PermissionModePicker value={mode} onChange={setMode} />
            </div>
            <p className="muted run-form-hint">{modeHint(mode)}. Runs on a new branch in its own worktree.</p>
          </div>
        </Disclosure>

        <div className="actions">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button id="run-start" type="submit" className="btn btn-sm btn-primary" disabled={busy}>
            {busy ? 'Starting…' : 'Start'}
          </button>
        </div>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
