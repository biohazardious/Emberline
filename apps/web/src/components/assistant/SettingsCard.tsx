import {
  ASSISTANT_OPTIONAL_FIELDS,
  ASSISTANT_SETTING_SCOPE,
  type AssistantChange,
  type AssistantChangeYes,
  type AssistantMessage,
  FORGE_SCOPE_HINTS,
  type ForgeProvider,
  type Project,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { isPlainHttpServer } from '../../forgeAccounts';
import { forgetKept, useKept } from '../../hooks/useKept';
import { language, t, tServer } from '../../i18n';
import { SHARED_KEY_HINT } from '../../sshKeys';
import { SETTINGS_SECTIONS, settingsPath } from '../settings/sections';
import { SshKeyLine } from '../SshKeyLine';
import { Disclosure } from '../ui/Disclosure';
import { Select } from '../ui/Select';
import { changeTitle, fieldLabel, PAGE_OF, valueText } from './settingWords';

type Yes = AssistantChangeYes;
type Added = Extract<AssistantChange, { kind: 'add' }>;

/** What still has to be filled in before the change can be applied. */
function complete(change: AssistantChange, yes: Yes): boolean {
  if (change.kind !== 'add' && change.kind !== 'tool') return true;
  if (change.secrets.some((s) => !s.optional && !yes.secrets?.[s.name]?.trim())) return false;
  if (change.kind === 'tool') return true;
  const spare = ASSISTANT_OPTIONAL_FIELDS[change.what] ?? [];
  const value = (name: string) => (yes.fields?.[name] ?? change.fields[name] ?? '').trim();
  return (
    change.what === 'sdk' ||
    (Object.keys(change.fields).every((name) => spare.includes(name) || value(name)) &&
      (change.what !== 'git_account' || !isPlainHttpServer(value('url')) || yes.allowHttp === true))
  );
}

/** What a change means beyond its name, in one or two sentences. */
function meaning(change: AssistantChange): string | null {
  if (change.kind === 'setting' && change.setting === 'merge')
    return change.to === 'off'
      ? t(
          'Agents still save their work in their own copy of the project. Nothing reaches main before you merge it.',
        )
      : t('Finished work goes into main by itself once its checks pass.');
  if (change.kind === 'setting' && change.setting === 'local_only')
    return t('Only you can turn this off again, in the settings of the project.');
  if (change.kind === 'tool' && change.runs && change.on)
    return t('Agents can use it. It runs: {command}', { command: change.runs });
  if (change.kind !== 'add') return null;
  switch (change.what) {
    case 'git_account':
      return tServer(FORGE_SCOPE_HINTS[change.choice as ForgeProvider] ?? '');
    case 'repository':
      return change.choice && t('Replaces {url}.', { url: change.choice });
    case 'ssh_key':
      return change.exists
        ? t('There is one already. It stays as it is.')
        : t('Emberline makes the key itself. You then copy its public half to your Git server.');
    case 'mcp_server':
      return t('Every agent can use it, so add only what you trust.');
    case 'custom_sdk':
      return t('Every agent and check can use its programs, so add only what you trust.');
    case 'server':
      return t('Emberline makes a key for it. You then copy its public half to the server.');
    default:
      return null;
  }
}

function Fields({
  change,
  yes,
  busy,
  onChange,
}: {
  change: Extract<AssistantChange, { kind: 'add' | 'tool' }>;
  yes: Yes;
  busy: boolean;
  onChange: (patch: Partial<Yes>) => void;
}) {
  const what = change.kind === 'add' ? change.what : 'mcp_server';
  const fields = change.kind === 'add' && change.what !== 'sdk' ? Object.entries(change.fields) : [];
  const url = change.kind === 'add' ? (yes.fields?.url ?? change.fields.url ?? '') : '';
  return (
    <>
      {fields.map(([name, given]) => {
        const { label, example } = fieldLabel(what, name);
        const value = yes.fields?.[name] ?? given;
        const guessed = change.kind === 'add' && change.unsaid.includes(name) && value === given;
        return (
          <label key={name} className="field">
            <span>{label}</span>
            <input
              className="input"
              value={value}
              placeholder={example}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => onChange({ fields: { ...yes.fields, [name]: e.target.value } })}
            />
            {guessed && (
              <span className="assistant-guess small">
                {t('You did not write this: the assistant filled it in. Check that it is right.')}
              </span>
            )}
          </label>
        );
      })}
      {change.secrets.map(({ name, optional }) => {
        const { label } = fieldLabel(what, name);
        return (
          <label key={name} className="field">
            <span>{optional ? t('{field} (optional)', { field: label }) : label}</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={yes.secrets?.[name] ?? ''}
              disabled={busy}
              onChange={(e) => onChange({ secrets: { ...yes.secrets, [name]: e.target.value } })}
            />
          </label>
        );
      })}
      {change.secrets.length > 0 && (
        <p className="muted small">
          {t('What you enter here goes straight to Emberline. The assistant does not see it.')}
        </p>
      )}
      {change.kind === 'add' && change.what === 'git_account' && isPlainHttpServer(url) && (
        <label className="assistant-yes">
          <input
            type="checkbox"
            checked={yes.allowHttp === true}
            disabled={busy}
            onChange={(e) => onChange({ allowHttp: e.target.checked })}
          />
          <span>{t('This address has no encryption (http). Send the token to it all the same.')}</span>
        </label>
      )}
    </>
  );
}

/** What is left to do for the person after something was added. */
function Afterwards({ change }: { change: Added }) {
  const page = PAGE_OF[change.what];
  return (
    <>
      {change.publicKey && <SshKeyLine publicKey={change.publicKey} />}
      {change.what === 'ssh_key' && (
        <Disclosure label={t('Where to add this key')}>{SHARED_KEY_HINT}</Disclosure>
      )}
      {change.what === 'server' && (
        <p className="muted small">
          {t('Add this line to ~/.ssh/authorized_keys on the server. Then check the connection in Settings.')}
        </p>
      )}
      {(change.what === 'sdk' || change.what === 'custom_sdk') && (
        <p className="muted small">{t('It is being installed. This can take a few minutes.')}</p>
      )}
      {page && <Link href={settingsPath(page)}>{t('Open settings')}</Link>}
    </>
  );
}

/** Settings the assistant proposes to change, and things to add. One press applies what is ticked. */
export function SettingsCard({
  message,
  projects,
  onChanged,
}: {
  message: AssistantMessage;
  projects: readonly Project[];
  onChanged: (message: AssistantMessage) => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // What is typed here outlives the closed chat.
  const [said, setSaid] = useKept<Record<number, Omit<Partial<Yes>, 'secrets'>>>(message.id, 'said', {});
  // A token or password does not.
  const [secrets, setSecrets] = useState<Record<number, Yes['secrets']>>({});
  /** Pressed on this page: an older card says nothing about the language of today. */
  const [pressed, setPressed] = useState(
    // Without a press, in Half or Full auto, it changed just now.
    () => Date.now() - Date.parse(message.createdAt) < 600_000,
  );
  const { proposal, decision } = message;
  useEffect(() => {
    if (decision !== 'open') forgetKept(message.id);
  }, [decision, message.id]);
  if (proposal?.kind !== 'settings') return null;
  const { changes, pages } = proposal;
  const isOpen = decision === 'open' && !message.gone;
  const yesOf = (i: number): Yes => ({
    use: true,
    ...said[i],
    ...(secrets[i] && { secrets: secrets[i] }),
  });
  const chosen = changes.filter((change, i) => change.state === 'open' && yesOf(i).use);
  const ready =
    chosen.length > 0 &&
    changes.every((change, i) => change.state !== 'open' || !yesOf(i).use || complete(change, yesOf(i)));
  const several = changes.filter((change) => change.state === 'open').length > 1;
  const projectName = (projectId: string) =>
    projects.find((p) => p.id === projectId)?.name ?? t('Deleted project');

  const send = async (what: 'start' | 'dismiss', body: object = {}) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await api<AssistantMessage>(`/api/assistant/messages/${message.id}/${what}`, 'POST', body);
      onChanged(next);
      if (what === 'start') {
        setPressed(true);
        // What was typed is used up; what failed is asked for again by its own fields.
        if (next.decision === 'started') {
          setSaid({});
          setSecrets({});
        }
        // Every page shows the settings as they are now; for another language it offers to reload.
        void client.invalidateQueries();
      }
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };

  const links = pages.map((page) => (
    <Link key={page} href={settingsPath(page)}>
      {t('Open Settings: {page}', { page: SETTINGS_SECTIONS.find((s) => s.id === page)?.label ?? page })}
    </Link>
  ));
  if (changes.length === 0) return links.length > 0 ? <p className="assistant-links">{links}</p> : null;
  return (
    <section className="assistant-card" data-decision={decision} aria-labelledby={id}>
      <h3 id={id}>
        {isOpen || message.gone
          ? t('Proposed changes')
          : decision === 'dismissed'
            ? t('Turned down')
            : t('Changed')}
      </h3>
      <ul className="assistant-changes">
        {changes.map((change, i) => {
          const yes = yesOf(i);
          const set = ({ secrets: typed, ...patch }: Partial<Yes>) => {
            if (typed) setSecrets((all) => ({ ...all, [i]: typed }));
            else setSaid((all) => ({ ...all, [i]: { ...all[i], ...patch } }));
          };
          const active = isOpen && change.state === 'open';
          const title = changeTitle(change, projectName);
          const both = change.kind === 'setting' && ASSISTANT_SETTING_SCOPE[change.setting] === 'both';
          // In the chat of a group there is one line for each of its projects.
          const scope =
            change.kind === 'setting'
              ? yes.projectId === undefined
                ? change.projectId
                : yes.projectId
              : null;
          const before =
            change.kind === 'setting'
              ? valueText(change.setting, change.now?.[scope ?? ''] ?? change.from)
              : change.kind === 'agent'
                ? change.from
                : change.kind === 'tool'
                  ? change.on
                    ? t('Off')
                    : t('On')
                  : null;
          const after =
            change.kind === 'setting'
              ? valueText(change.setting, change.to)
              : change.kind === 'agent'
                ? change.to
                : change.kind === 'tool'
                  ? change.on
                    ? t('On')
                    : t('Off')
                  : null;
          const differing =
            change.kind === 'setting' && scope === null
              ? projects.filter((p) => change.differing?.includes(p.id)).map((p) => p.name)
              : [];
          const note = meaning(change);
          return (
            <li key={i} data-state={change.state}>
              {active && several ? (
                <label className="assistant-yes">
                  <input
                    type="checkbox"
                    checked={yes.use}
                    disabled={busy}
                    onChange={(e) => set({ use: e.target.checked })}
                  />
                  <span className="assistant-task">{title}</span>
                </label>
              ) : (
                <p className="assistant-task">{title}</p>
              )}
              {after !== null && (
                <p className="assistant-values">
                  {before && (
                    <>
                      <span className="sr-only">{t('Before:')} </span>
                      <span className="muted">{before}</span>
                      <span className="assistant-arrow" aria-hidden="true">
                        →
                      </span>
                    </>
                  )}
                  <span className="sr-only">{t('After:')} </span>
                  <strong>{after}</strong>
                </p>
              )}
              {both && active && !(message.groupId && change.projectId) ? (
                <label className="field">
                  <span>{t('Where')}</span>
                  <Select
                    className="input"
                    value={scope ?? ''}
                    disabled={busy}
                    onChange={(value) => set({ projectId: value || null })}
                  >
                    <option value="">{t('All projects')}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : (
                change.kind === 'setting' &&
                (both || scope !== null) && (
                  <p className="muted small">
                    {scope === null ? t('All projects') : t('In {project}', { project: projectName(scope) })}
                  </p>
                )
              )}
              {active && differing.length > 0 && (
                <p className="muted small">
                  {t('Also for the projects with a setting of their own: {names}', {
                    names: differing.join(', '),
                  })}
                </p>
              )}
              {change.state !== 'left_out' && note && !(change.kind === 'add' && change.state === 'done') && (
                <p className="muted small">{note}</p>
              )}
              {active && yes.use && (change.kind === 'add' || change.kind === 'tool') && (
                <Fields change={change} yes={yes} busy={busy} onChange={set} />
              )}
              {pressed &&
                change.kind === 'setting' &&
                change.setting === 'language' &&
                change.state === 'done' &&
                change.to !== language && (
                  <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
                    {t('Reload')}
                  </button>
                )}
              {change.kind === 'add' && change.state === 'done' && <Afterwards change={change} />}
              {change.state === 'left_out' && (
                <p className="muted small">
                  {change.error ? `${t('Left out')}: ${tServer(change.error)}` : t('Left out')}
                </p>
              )}
              {change.state === 'done' && isOpen && <p className="muted small">{t('Done')}</p>}
              {active && change.error && (
                <p className="form-error" role="alert">
                  {tServer(change.error)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {links.length > 0 && <p className="assistant-links">{links}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {isOpen && (
        <div className="assistant-card-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void send('dismiss')}
          >
            {t('No, thanks')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || !ready}
            onClick={() =>
              void send('start', {
                changes: changes.map((_, i) => yesOf(i)),
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              })
            }
          >
            {busy ? t('Applying…') : t('Apply')}
          </button>
        </div>
      )}
    </section>
  );
}
