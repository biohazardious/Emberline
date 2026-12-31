import type { WorkspaceFolder } from '@emberline/protocol';
import type { Dispatch } from 'react';
import { Disclosure } from '../ui/Disclosure';
import { FirstVersion } from './FirstVersion';
import { RepoSshKey } from './RepoSshKey';
import { NameField } from './StepType';
import {
  branchProblem,
  needsFirstVersion,
  urlProblem,
  type WizardAction,
  type WizardDraft,
  type WizardSource,
  type WizardState,
} from './wizardLogic';
import { t } from '../../i18n';

const SOURCES: { id: WizardSource; label: string; hint: string; details: string }[] = [
  {
    id: 'preset',
    label: t('New from a preset'),
    hint: t('Pick a project type and stack.'),
    details: t('Generates PROJECT.md, CLAUDE.md, .emberline/worktree.yml and starter tickets.'),
  },
  {
    id: 'import_url',
    label: t('Import a Git URL'),
    hint: t('Clone an existing repository.'),
    details: t('Clones over HTTPS (forge account) or SSH, inspects the stack and suggests project files.'),
  },
  {
    id: 'import_folder',
    label: t('Use a folder in workspaces'),
    hint: t('Register an existing workspace folder.'),
    details: t(
      'Uses the folder in place without copying or moving files. A new one can get its version history here.',
    ),
  },
  {
    id: 'blank',
    label: t('Blank'),
    hint: t('Start from a vision only.'),
    details: t('Creates project docs and lets the agent propose the technology stack.'),
  },
];

export function StepStart({
  state,
  dispatch,
  hasFolders,
  foldersError,
  onRetryFolders,
  savedDraft,
  onRestore,
  onDismissDraft,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  /** "Use a folder" is offered only when the workspaces directory has one to use. */
  hasFolders: boolean;
  /** Why it is not known whether there is one. */
  foldersError: string | undefined;
  onRetryFolders: () => void;
  savedDraft: WizardDraft | null;
  onRestore: () => void;
  onDismissDraft: () => void;
}) {
  const sources = SOURCES.filter((s) => s.id !== 'import_folder' || hasFolders);
  return (
    <div className="wizard-step">
      {savedDraft && (
        <div className="wizard-draft" role="status">
          <span>
            {savedDraft.name.trim()
              ? t('You closed a wizard for “{name}” before finishing it.', { name: savedDraft.name.trim() })
              : t('You closed a wizard before finishing it.')}
          </span>
          <div className="actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={onRestore}>
              {t('Restore draft')}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onDismissDraft}>
              {t('Discard it')}
            </button>
          </div>
        </div>
      )}
      <fieldset className="wizard-fieldset">
        <legend className="wizard-legend">{t('How do you want to start?')}</legend>
        <div className="wizard-cards wizard-cards-2">
          {sources.map((s) => (
            <label key={s.id} className="wizard-card">
              <input
                type="radio"
                name="wizard-source"
                value={s.id}
                checked={state.source === s.id}
                disabled={state.importProjectId !== null}
                data-autofocus={state.source === s.id ? '' : undefined}
                onChange={() => dispatch({ type: 'source', source: s.id })}
              />
              <span className="wizard-card-title">{s.label}</span>
              <span className="wizard-card-hint">{s.hint}</span>
            </label>
          ))}
        </div>
        {foldersError && (
          <p className="form-error" role="alert">
            {t('The folders in workspaces could not be read, so none is offered here: {error}', {
              error: foldersError,
            })}{' '}
            <button type="button" className="btn btn-sm" onClick={onRetryFolders}>
              {t('Try again')}
            </button>
          </p>
        )}
        <Disclosure label={t('Details')}>
          <dl className="wizard-preset-details">
            {sources.map((s) => (
              <div key={s.id}>
                <dt>{s.label}</dt>
                <dd>{s.details}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      </fieldset>
    </div>
  );
}

/** Import: the repository URL and branch, or the workspace folder; Next registers the project. */
export function StepRepo({
  state,
  dispatch,
  folders,
  onFirstVersion,
  runnerDown,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  folders: WorkspaceFolder[];
  /** A folder got its version history. */
  onFirstVersion: () => void;
  runnerDown: boolean;
}) {
  if (state.source === 'import_folder') {
    return (
      <div className="wizard-step">
        <fieldset className="wizard-fieldset">
          <legend className="wizard-legend">{t('Folder in the workspaces directory')}</legend>
          <p className="muted small">{t('Registered in place: nothing is copied or moved.')}</p>
          <div className="wizard-cards wizard-cards-2">
            {folders.map((f, i) => (
              <label key={f.name} className="wizard-card">
                <input
                  type="radio"
                  name="wizard-folder"
                  value={f.name}
                  checked={state.folder === f.name}

                  data-autofocus={state.folder === f.name || (!state.folder && i === 0) ? '' : undefined}
                  onChange={() => dispatch({ type: 'field', field: 'folder', value: f.name })}
                />
                <span className="wizard-card-title mono">{f.name}</span>
                <span className="wizard-card-hint">
                  {f.isGitRepo
                    ? f.hasRemote
                      ? t('Git repository with a remote')
                      : t('Local git repository')
                    : t('No version history yet')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {needsFirstVersion(state, folders) && (
          <FirstVersion key={state.folder} folder={state.folder} onSaved={onFirstVersion} />
        )}
        {state.folder && <NameField state={state} dispatch={dispatch} />}
      </div>
    );
  }

  const url = state.repoUrl.trim() ? urlProblem(state.repoUrl) : null;
  const branch = state.defaultBranch.trim() ? branchProblem(state.defaultBranch) : null;
  return (
    <div className="wizard-step">
      <div className="field">
        <label htmlFor="wizard-repo-url">{t('Git URL')}</label>
        <input
          id="wizard-repo-url"
          className="input mono"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('https://github.com/owner/repo.git or git@github.com:owner/repo.git')}
          value={state.repoUrl}
          aria-invalid={url ? true : undefined}
          aria-describedby="wizard-repo-url-hint"
          data-autofocus=""
          onChange={(e) => dispatch({ type: 'field', field: 'repoUrl', value: e.target.value })}
        />
        <p id="wizard-repo-url-hint" className={url ? 'form-error' : 'muted small'}>
          {url ?? t('HTTPS uses your forge account; SSH uses an Emberline key.')}
        </p>
      </div>
      <RepoSshKey state={state} dispatch={dispatch} />
      <NameField state={state} dispatch={dispatch} />
      <div className="field">
        <label htmlFor="wizard-repo-branch">{t('Default branch')}</label>
        <input
          id="wizard-repo-branch"
          className="input mono"
          autoComplete="off"
          spellCheck={false}
          value={state.defaultBranch}
          placeholder={t('The repository’s default branch')}
          aria-invalid={branch ? true : undefined}
          aria-describedby="wizard-repo-branch-hint"
          onChange={(e) => dispatch({ type: 'field', field: 'defaultBranch', value: e.target.value })}
        />
        <p id="wizard-repo-branch-hint" className={branch ? 'form-error' : 'muted small'}>
          {branch ?? t('Leave empty to use the remote default branch.')}
        </p>
      </div>
      {runnerDown && (
        <p className="banner banner-warn" role="status">
          {t('The runner is not connected. Cloning runs in the runner, so it has to be up first.')}
        </p>
      )}
    </div>
  );
}
