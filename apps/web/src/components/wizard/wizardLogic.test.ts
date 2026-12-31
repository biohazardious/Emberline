import { getPreset, type ProjectDetectResponse } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildAdoptBody,
  buildCreateBody,
  cloneFailedText,
  buildCreateBodyWithFiles,
  buildPreviewBody,
  canVisit,
  choiceHint,
  draftOf,
  needsFirstVersion,
  ignoredFile,
  initialWizardState,
  isNameConflict,
  isDirty,
  isStepLocked,
  isStepValid,
  mergeDefaults,
  nameProblem,
  parseDraft,
  presetChoices,
  previousStep,
  repoNameFromUrl,
  repoNextLabel,
  importWaitHint,
  sshKeyStepProblem,
  stepProblem,
  stepsFor,
  stripUrlCredentials,
  visionProblem,
  type WizardAction,
  type WizardState,
  wizardReducer,
  worktreeYmlImportNote,
  stackLine,
} from './wizardLogic';

const run = (actions: WizardAction[], from: WizardState = initialWizardState()) =>
  actions.reduce(wizardReducer, from);

/** A new project with a valid name, type and a concrete preset, standing on the type step. */
const typed = () =>
  run([
    { type: 'source', source: 'preset' },
    { type: 'go', step: 'type' },
    { type: 'field', field: 'name', value: 'Shop' },
    { type: 'appType', appType: 'web_saas' },
    { type: 'preset', presetId: 'web-react-fastify' },
  ]);

const VISION = 'An order portal for a small bakery and its regulars.';

const detectResponse = (o: Partial<ProjectDetectResponse['detected']> = {}): ProjectDetectResponse => ({
  detected: {
    appType: 'web_saas',
    choices: { frontend: 'react-vite', backend: 'flask-nonexistent' },
    commands: { setup: [], services: [] },
    files: { projectMd: false, claudeMd: true, agentsMd: false, worktreeYml: false },
    worktreeYml: null,
    ignored: { projectMd: false, claudeMd: false, worktreeYml: false },
    ...o,
  },
  suggestions: { projectMd: '# P', worktreeYml: 'version: 1\n' },
});

describe('stepsFor', () => {
  it('lists the steps of each flow', () => {
    expect(stepsFor(null)).toEqual(['start', 'type', 'stack', 'factory', 'summary']);
    expect(stepsFor('preset')).toEqual(['start', 'type', 'stack', 'factory', 'summary']);
    expect(stepsFor('blank')).toEqual(['start', 'type', 'stack', 'factory', 'summary']);
    expect(stepsFor('import_url')).toEqual(['start', 'repo', 'import', 'stack', 'factory', 'summary']);
    expect(stepsFor('import_folder')).toEqual(['start', 'repo', 'import', 'stack', 'factory', 'summary']);
  });
});

describe('per-step validation', () => {
  it('starts with the first way chosen, so that Next works at once', () => {
    const s = initialWizardState();
    expect(s.source).toBe('preset');
    expect(isStepValid(s, 'start')).toBe(true);
  });

  it('needs a name with a letter or digit, a type and a preset for new projects', () => {
    const s = run([{ type: 'source', source: 'preset' }]);
    expect(stepProblem(s, 'type')).toMatch(/name/i);
    const named = wizardReducer(s, { type: 'field', field: 'name', value: 'Shop' });
    expect(stepProblem(named, 'type')).toMatch(/type/i);
    expect(isStepValid(typed(), 'type')).toBe(true);
    expect(nameProblem('  ')).not.toBeNull();
    expect(nameProblem('!!!')).not.toBeNull();
    expect(nameProblem('x'.repeat(81))).not.toBeNull();
    expect(nameProblem('Şirket')).toBeNull();
  });

  it('picks the Auto preset of a type by default and refuses a preset of another type', () => {
    const s = run([{ type: 'appType', appType: 'web_saas' }], typed());
    expect(s.presetId).toBe('web-react-fastify');
    const fresh = run([
      { type: 'source', source: 'preset' },
      { type: 'appType', appType: 'static_site' },
    ]);
    expect(fresh.presetId).toBe('auto-static_site');
    expect(fresh.choices.frontend).toBe('agent');
    expect(fresh.choices.auth).toBe('agent');
    const retyped = wizardReducer(typed(), { type: 'appType', appType: 'fullstack' });
    expect(retyped.presetId).toBe('auto-fullstack');
    const wrong = { ...typed(), presetId: 'static-plain' };
    expect(stepProblem(wrong, 'type')).toMatch(/preset/i);
  });

  it('Auto needs a vision of at least 20 characters (trimmed) on the type step', () => {
    const auto = run([{ type: 'preset', presetId: 'auto-web_saas' }], typed());
    expect(stepProblem(auto, 'type')).toMatch(/vision/i);
    const short = wizardReducer(auto, { type: 'field', field: 'vision', value: `   ${'x'.repeat(19)}   ` });
    expect(visionProblem(short)).toMatch(/20 characters/);
    expect(stepProblem(short, 'type')).toMatch(/vision/i);
    const ok = wizardReducer(auto, { type: 'field', field: 'vision', value: 'x'.repeat(20) });
    expect(stepProblem(ok, 'type')).toBeNull();
    // a concrete preset keeps the vision optional
    expect(visionProblem(typed())).toBeNull();
    expect(stepProblem(typed(), 'type')).toBeNull();
  });

  it('a stack with three or more primary dimensions left to the agent needs the vision too', () => {
    const two = run(
      [
        { type: 'choice', dimension: 'frontend', value: 'agent' },
        { type: 'choice', dimension: 'backend', value: 'agent' },
      ],
      typed(),
    );
    expect(stepProblem(two, 'stack')).toBeNull();
    const three = wizardReducer(two, { type: 'choice', dimension: 'deploy', value: 'agent' });
    expect(stepProblem(three, 'stack')).toMatch(/vision/i);
    expect(stepProblem(three, 'type')).toMatch(/vision/i);
    expect(
      stepProblem(wizardReducer(three, { type: 'field', field: 'vision', value: VISION }), 'stack'),
    ).toBeNull();
    // a blank project leaves everything to the agent
    const blank = run([
      { type: 'source', source: 'blank' },
      { type: 'field', field: 'name', value: 'Lab' },
    ]);
    expect(stepProblem(blank, 'type')).toMatch(/vision/i);
  });

  it('imports never need the vision for Auto reasons', () => {
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'detected', detect: detectResponse() },
    ]);
    expect(visionProblem(s)).toBeNull();
  });

  it('validates the import URL with the protocol schema and needs a branch', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'go', step: 'repo' },
      { type: 'field', field: 'repoUrl', value: 'ftp://example.com/x.git' },
    ]);
    expect(stepProblem(s, 'repo')).toMatch(/url/i);
    const ok = wizardReducer(s, {
      type: 'field',
      field: 'repoUrl',
      value: 'https://github.com/acme/shop.git',
    });
    expect(isStepValid(ok, 'repo')).toBe(true);
    expect(stepProblem({ ...ok, defaultBranch: '-bad' }, 'repo')).toMatch(/branch/i);
  });

  it('needs a folder for a folder import', () => {
    const s = run([{ type: 'source', source: 'import_folder' }]);
    expect(stepProblem(s, 'repo')).toMatch(/folder/i);
    const picked = wizardReducer(s, { type: 'field', field: 'folder', value: 'old-app' });
    expect(isStepValid(picked, 'repo')).toBe(true);
  });

  it('is invalid on the import step until detection finished', () => {
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
    ]);
    expect(isStepValid(s, 'import')).toBe(false);
    expect(isStepValid(wizardReducer(s, { type: 'detected', detect: detectResponse() }), 'import')).toBe(
      true,
    );
  });

  it('refuses an empty or multi-line Other choice on the stack step', () => {
    const s = typed();
    expect(isStepValid(s, 'stack')).toBe(true);
    const blank = wizardReducer(s, { type: 'choice', dimension: 'frontend', value: { other: '  ' } });
    expect(stepProblem(blank, 'stack')).toMatch(/frontend/i);
    const multi = wizardReducer(s, { type: 'choice', dimension: 'frontend', value: { other: 'a\nb' } });
    expect(isStepValid(multi, 'stack')).toBe(false);
    const ok = wizardReducer(s, { type: 'choice', dimension: 'frontend', value: { other: 'Elm' } });
    expect(isStepValid(ok, 'stack')).toBe(true);
  });

  it('needs a vision to start the factory on an imported project', () => {
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'detected', detect: detectResponse() },
      { type: 'field', field: 'startFactory', value: true },
    ]);
    expect(stepProblem(s, 'factory')).toMatch(/vision/i);
    expect(
      isStepValid(wizardReducer(s, { type: 'field', field: 'vision', value: 'Add a cart' }), 'factory'),
    ).toBe(true);
    expect(
      isStepValid(wizardReducer(s, { type: 'field', field: 'startFactory', value: false }), 'factory'),
    ).toBe(true);
  });
});

describe('rail reachability', () => {
  it('only offers the start step on a fresh wizard', () => {
    const s = initialWizardState();
    expect(canVisit(s, 'start')).toBe(true);
    expect(canVisit(s, 'type')).toBe(false);
    expect(canVisit(s, 'summary')).toBe(false);
  });

  it('never jumps forward to a step that was not reached, even when the steps before it are valid', () => {
    const s = typed();
    expect(canVisit(s, 'stack')).toBe(false);
    expect(canVisit(s, 'summary')).toBe(false);
  });

  it('goes back freely and forward again only up to the furthest step while the steps before are valid', () => {
    const at = run(
      [
        { type: 'go', step: 'stack' },
        { type: 'go', step: 'factory' },
        { type: 'go', step: 'type' },
      ],
      typed(),
    );
    expect(at.step).toBe('type');
    expect(canVisit(at, 'start')).toBe(true);
    expect(canVisit(at, 'factory')).toBe(true);
    expect(canVisit(at, 'summary')).toBe(false);
    const broken = wizardReducer(at, { type: 'field', field: 'name', value: '' });
    expect(canVisit(broken, 'stack')).toBe(false);
    expect(canVisit(broken, 'start')).toBe(true);
  });

  it('ignores a go to a step it cannot visit', () => {
    const s = initialWizardState();
    expect(wizardReducer(s, { type: 'go', step: 'summary' }).step).toBe('start');
  });

  it('locks the steps before an import once the project exists', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'go', step: 'repo' },
      { type: 'field', field: 'repoUrl', value: 'https://github.com/acme/shop.git' },
      { type: 'importCreated', projectId: 'p1' },
    ]);
    expect(s.step).toBe('import');
    expect(isStepLocked(s, 'start')).toBe(true);
    expect(isStepLocked(s, 'repo')).toBe(true);
    expect(canVisit(s, 'repo')).toBe(false);
    const detected = wizardReducer(s, { type: 'detected', detect: detectResponse() });
    expect(detected.step).toBe('stack');
    expect(isStepLocked(detected, 'import')).toBe(true);
    expect(previousStep(detected)).toBeNull();
  });

  it('leaves files the repository ignores unticked, and ticking one stays possible', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'go', step: 'repo' },
      { type: 'field', field: 'repoUrl', value: 'https://github.com/acme/shop.git' },
      { type: 'importCreated', projectId: 'p1' },
    ]);
    const detect = detectResponse({ ignored: { projectMd: false, claudeMd: false, worktreeYml: true } });
    const detected = wizardReducer(s, { type: 'detected', detect });
    expect(detected.write).toEqual(['projectMd']);
    expect(ignoredFile(detect, 'worktreeYml')).toBe(true);
    expect(ignoredFile(detect, 'projectMd')).toBe(false);
    const ticked = wizardReducer(detected, { type: 'write', file: 'worktreeYml', on: true });
    expect(ticked.write).toEqual(['projectMd', 'worktreeYml']);
  });

  it('returns to the repository step when an import is cancelled', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'go', step: 'repo' },
      { type: 'field', field: 'repoUrl', value: 'https://github.com/acme/shop.git' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'importCancelled' },
    ]);
    expect(s.step).toBe('repo');
    expect(s.importProjectId).toBeNull();
    expect(canVisit(s, 'start')).toBe(true);
  });
});

describe('dirty-dimension merge', () => {
  it('fills every dimension from the preset, unset ones as "agent"', () => {
    const c = presetChoices(getPreset('custom-blank')!);
    expect(c.frontend).toBe('agent');
    expect(c.styling).toBe('agent');
    expect(presetChoices(getPreset('static-plain')!).frontend).toBe('plain-html');
  });

  it('replaces untouched dimensions with the new defaults', () => {
    const out = mergeDefaults({ frontend: 'react-vite' }, [], { frontend: 'plain-html' }, 'static_site');
    expect(out.choices.frontend).toBe('plain-html');
  });

  it('keeps an edited dimension that is valid for the new type', () => {
    const out = mergeDefaults(
      { deploy: 'docker-compose' },
      ['deploy'],
      { deploy: 'static-hosting' },
      'web_saas',
    );
    expect(out.choices.deploy).toBe('docker-compose');
    expect(out.dirty).toEqual(['deploy']);
  });

  it('drops an edited option id that does not apply to the new type', () => {
    const out = mergeDefaults(
      { frontend: 'nextjs' },
      ['frontend'],
      { frontend: 'plain-html' },
      'static_site',
    );
    expect(out.choices.frontend).toBe('plain-html');
    expect(out.dirty).toEqual([]);
  });

  it('always keeps an edited none, agent or Other', () => {
    const out = mergeDefaults(
      { frontend: 'none', backend: 'agent', database: { other: 'DuckDB' } },
      ['frontend', 'backend', 'database'],
      { frontend: 'plain-html', backend: 'fastify', database: 'sqlite-drizzle' },
      'static_site',
    );
    expect(out.choices).toMatchObject({ frontend: 'none', backend: 'agent', database: { other: 'DuckDB' } });
  });

  it('keeps edited dimensions across a type change and a preset change in the reducer', () => {
    const edited = wizardReducer(typed(), { type: 'choice', dimension: 'auth', value: 'none' });
    expect(edited.dirty).toEqual(['auth']);
    const retyped = wizardReducer(edited, { type: 'appType', appType: 'fullstack' });
    expect(retyped.presetId).toBe('auto-fullstack');
    expect(retyped.choices.auth).toBe('none');
    expect(retyped.choices.frontend).toBe('agent');
    const represet = wizardReducer(retyped, { type: 'preset', presetId: 'fullstack-nextjs' });
    expect(represet.choices.frontend).toBe('nextjs');
    expect(represet.choices.auth).toBe('none');
  });

  it('prefills an import from detection, replacing unknown or foreign options with "agent"', () => {
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'detected', detect: detectResponse() },
    ]);
    expect(s.appType).toBe('web_saas');
    expect(s.choices.frontend).toBe('react-vite');
    expect(s.choices.backend).toBe('agent');
    expect(s.choices.deploy).toBe('agent');
    expect(s.dirty).toEqual([]);
    // Only missing files with a suggestion are ticked by default.
    expect(s.write).toEqual(['projectMd', 'worktreeYml']);
  });
});

describe('choice hints', () => {
  it('names what the selected option is best for, and explains none, agent and Other', () => {
    expect(choiceHint('frontend', 'astro')).toMatch(/static HTML/i);
    expect(choiceHint('frontend', 'agent')).toBe('The Bootstrap agent decides from your vision.');
    expect(choiceHint('frontend', undefined)).toBe('The Bootstrap agent decides from your vision.');
    expect(choiceHint('database', 'none')).toBe("This project won't have one.");
    expect(choiceHint('database', { other: 'DuckDB' })).toMatch(/as you describe/i);
    expect(choiceHint('frontend', 'no-such-option')).toBe('');
  });
});

describe('body building', () => {
  it('builds a new-project body from the preset flow', () => {
    const s = run(
      [
        { type: 'field', field: 'vision', value: '  A shop  ' },
        { type: 'choice', dimension: 'database', value: { other: ' DuckDB ' } },
        { type: 'gate', key: 'antiSlopGate', choice: 'off' },
        { type: 'gate', key: 'secretGuardGate', choice: 'on' },
        { type: 'gate', key: 'secretGuardGate', choice: 'inherit' },
        { type: 'field', field: 'startFactory', value: false },
      ],
      typed(),
    );
    const body = buildCreateBody(s);
    expect(body).toMatchObject({
      name: 'Shop',
      source: 'new',
      mode: 'wizard',
      appType: 'web_saas',
      presetId: 'web-react-fastify',
      vision: 'A shop',
      startFactory: false,
      defaultBranch: 'main',
      gates: { antiSlopGate: false },
      techStack: { versionPolicy: 'Latest Stable / LTS' },
    });
    expect(body.choices?.database).toEqual({ other: 'DuckDB' });
    expect(body.choices?.frontend).toBe('react-vite');
    expect('referenceDocs' in body).toBe(false);
    expect('repoUrl' in body).toBe(false);
  });

  it('builds a blank project as the custom-blank preset', () => {
    const s = run([
      { type: 'source', source: 'blank' },
      { type: 'field', field: 'name', value: 'Lab' },
    ]);
    expect(s.appType).toBe('custom');
    expect(buildCreateBody(s)).toMatchObject({
      source: 'new',
      appType: 'custom',
      presetId: 'custom-blank',
      startFactory: true,
    });
  });

  it('builds an import_url body with the branch and an import_folder body with the folder', () => {
    const url = run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: ' https://github.com/acme/shop.git ' },
      { type: 'field', field: 'defaultBranch', value: 'develop' },
    ]);
    expect(url.name).toBe('shop');
    expect(buildCreateBody(url)).toEqual({
      name: 'shop',
      source: 'import_url',
      repoUrl: 'https://github.com/acme/shop.git',
      defaultBranch: 'develop',
    });

    const folder = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
    ]);
    expect(folder.name).toBe('old-app');
    expect(buildCreateBody(folder)).toEqual({ name: 'old-app', source: 'import_folder', folder: 'old-app' });
  });

  it("a URL import's branch starts empty (the repository's default) and is sent only when typed", () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: 'https://github.com/acme/shop.git' },
    ]);
    expect(s.defaultBranch).toBe('');
    expect(isStepValid(s, 'repo')).toBe(true);
    expect(buildCreateBody(s)).toEqual({
      name: 'shop',
      source: 'import_url',
      repoUrl: 'https://github.com/acme/shop.git',
    });
    expect(buildCreateBody({ ...s, defaultBranch: '  ' })).not.toHaveProperty('defaultBranch');
    // A new project starts on main again.
    expect(wizardReducer(s, { type: 'source', source: 'preset' }).defaultBranch).toBe('main');
    // A branch typed before is kept either way.
    const typedBranch = run([{ type: 'field', field: 'defaultBranch', value: 'trunk' }]);
    expect(wizardReducer(typedBranch, { type: 'source', source: 'import_url' }).defaultBranch).toBe('trunk');
  });

  it("a URL import's draft from 0.6.0 (always `main`) restores an empty branch: the repository's default", () => {
    const raw = JSON.stringify({
      v: 1,
      step: 'repo',
      source: 'import_url',
      repoUrl: 'https://github.com/acme/shop.git',
      name: 'shop',
      defaultBranch: 'main',
    });
    const restored = wizardReducer(initialWizardState(), { type: 'restore', draft: parseDraft(raw)! });
    expect(restored.defaultBranch).toBe('');
    expect(buildCreateBody(restored)).not.toHaveProperty('defaultBranch');
    const typed = JSON.stringify({
      v: 1,
      source: 'import_url',
      repoUrl: 'https://github.com/acme/shop.git',
      defaultBranch: 'develop',
    });
    expect(
      wizardReducer(initialWizardState(), { type: 'restore', draft: parseDraft(typed)! }).defaultBranch,
    ).toBe('develop');
    const fresh = JSON.stringify({ v: 1, source: 'preset', defaultBranch: 'main' });
    expect(
      wizardReducer(initialWizardState(), { type: 'restore', draft: parseDraft(fresh)! }).defaultBranch,
    ).toBe('main');
    // A draft written since 0.6.1 (v: 2) keeps a `main` the person typed.
    const typedMain = run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: 'https://github.com/acme/shop.git' },
      { type: 'field', field: 'defaultBranch', value: 'main' },
    ]);
    const saved = draftOf(typedMain)!;
    expect(saved.v).toBe(2);
    const back = wizardReducer(initialWizardState(), {
      type: 'restore',
      draft: parseDraft(JSON.stringify(saved))!,
    });
    expect(back.defaultBranch).toBe('main');
    expect(buildCreateBody(back)).toMatchObject({ defaultBranch: 'main' });
  });

  it('says why a clone failed in a plain sentence, never "exit 0"', () => {
    expect(cloneFailedText(128)).toBe('The clone failed (exit 128).');
    expect(cloneFailedText(null)).toBe('The clone failed.');
    expect(cloneFailedText(0)).toBe('The clone failed.');
    expect(cloneFailedText(0, '"v1.0" is a tag, not a branch.')).toBe('"v1.0" is a tag, not a branch.');
  });

  it('follows the URL or folder with the name until the person types one', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: 'git@github.com:acme/shop.git' },
      { type: 'field', field: 'repoUrl', value: 'git@github.com:acme/store.git' },
    ]);
    expect(s.name).toBe('store');
    const typedName = run(
      [
        { type: 'field', field: 'name', value: 'Mine' },
        { type: 'field', field: 'repoUrl', value: 'https://x.org/a/other' },
      ],
      s,
    );
    expect(typedName.name).toBe('Mine');
    expect(repoNameFromUrl('https://github.com/acme/shop.git/')).toBe('shop');
    expect(repoNameFromUrl('')).toBe('');
  });

  it('builds an adopt body: ticked missing files, gates, factory and vision', () => {
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'detected', detect: detectResponse() },
      { type: 'write', file: 'worktreeYml', on: false },
      { type: 'field', field: 'startFactory', value: true },
      { type: 'field', field: 'vision', value: 'Add a cart' },
      { type: 'gate', key: 'crossProviderCritic', choice: 'on' },
    ]);
    expect(buildAdoptBody(s)).toEqual({
      appType: 'web_saas',
      choices: expect.objectContaining({ frontend: 'react-vite', backend: 'agent' }),
      gates: { crossProviderCritic: true },
      write: ['projectMd'],
      startFactory: true,
      vision: 'Add a cart',
      approveWorktreeYml: false,
    });
  });

  it('approves the repository worktree.yml by its sha256 only when it is approvable and never also writes one', () => {
    const sha = 'c'.repeat(64);
    const own = {
      content: 'version: 1\n',
      sha256: sha,
      errors: [],
      notCommitted: false,
      workingTreeDiffers: false,
    };
    const detect = detectResponse({
      files: { projectMd: false, claudeMd: false, agentsMd: false, worktreeYml: true },
      worktreeYml: own,
    });
    const s = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
      { type: 'detected', detect },
      { type: 'write', file: 'worktreeYml', on: true },
      { type: 'approveWorktreeYml', on: true },
    ]);
    const body = buildAdoptBody(s);
    expect(body.approveWorktreeYml).toBe(true);
    expect(body.worktreeYmlSha256).toBe(sha);
    expect(body.write).not.toContain('worktreeYml');

    const broken = { ...detect, detected: { ...detect.detected, worktreeYml: { ...own, errors: ['bad'] } } };
    const s2 = run(
      [
        { type: 'detected', detect: broken },
        { type: 'approveWorktreeYml', on: true },
      ],
      {
        ...s,
        approveWorktreeYml: false,
      },
    );
    expect(buildAdoptBody(s2).approveWorktreeYml).toBe(false);
    expect('worktreeYmlSha256' in buildAdoptBody(s2)).toBe(false);
  });
});

describe('drafts', () => {
  it('has nothing to keep for a fresh wizard or an import that already created its project', () => {
    expect(isDirty(initialWizardState())).toBe(false);
    expect(draftOf(initialWizardState())).toBeNull();
    const imported = run([
      { type: 'source', source: 'import_folder' },
      { type: 'field', field: 'folder', value: 'old-app' },
      { type: 'importCreated', projectId: 'p1' },
    ]);
    expect(isDirty(imported)).toBe(true);
    expect(draftOf(imported)).toBeNull();
  });

  it('round-trips a draft and restores it into the reducer', () => {
    const s = run(
      [
        { type: 'go', step: 'stack' },
        { type: 'choice', dimension: 'auth', value: { other: 'Passkeys' } },
      ],
      typed(),
    );
    const raw = JSON.stringify(draftOf(s));
    const draft = parseDraft(raw);
    expect(draft).not.toBeNull();
    const restored = wizardReducer(initialWizardState(), { type: 'restore', draft: draft! });
    expect(restored.name).toBe('Shop');
    expect(restored.step).toBe('stack');
    expect(restored.choices.auth).toEqual({ other: 'Passkeys' });
    expect(restored.dirty).toEqual(['auth']);
    expect(canVisit(restored, 'type')).toBe(true);
  });

  it('ignores a corrupt or foreign draft', () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft('{not json')).toBeNull();
    expect(parseDraft('[]')).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 99, name: 'x' }))).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 1, name: 42 }))).toBeNull();
  });

  it('drops invalid fields of a draft and clamps its step to one it can reach', () => {
    const draft = parseDraft(
      JSON.stringify({
        v: 1,
        step: 'summary',
        source: 'preset',
        name: 'Shop',
        appType: 'not-a-type',
        presetId: 'web-react-fastify',
        choices: { frontend: { other: 'x\ny' }, auth: 'none' },
        dirty: ['auth', 'nope'],
        gates: { antiSlopGate: 'yes' },
      }),
    );
    expect(draft).not.toBeNull();
    const restored = wizardReducer(initialWizardState(), { type: 'restore', draft: draft! });
    expect(restored.appType).toBeNull();
    expect(restored.presetId).toBeNull();
    expect(restored.gates).toEqual({});
    expect(restored.dirty).toEqual(['auth']);
    expect(restored.step).toBe('type');
  });
});

describe('credentials never reach the draft', () => {
  it('strips userinfo from scheme URLs and keeps an ssh user name', () => {
    expect(stripUrlCredentials('https://user:ghp_secret@github.com/acme/shop.git')).toBe(
      'https://github.com/acme/shop.git',
    );
    expect(stripUrlCredentials('https://ghp_secret@github.com/acme/shop.git')).toBe(
      'https://github.com/acme/shop.git',
    );
    expect(stripUrlCredentials('ssh://git:pw@host.example/acme/shop.git')).toBe(
      'ssh://git@host.example/acme/shop.git',
    );
    expect(stripUrlCredentials('ssh://git@host.example/acme/shop.git')).toBe(
      'ssh://git@host.example/acme/shop.git',
    );
    expect(stripUrlCredentials('git@github.com:acme/shop.git')).toBe('git@github.com:acme/shop.git');
    // A query or fragment may hold a token: it goes.
    expect(stripUrlCredentials('https://github.com/a/b?x=a@b')).toBe('https://github.com/a/b');
    expect(stripUrlCredentials('https://github.com/acme/shop.git')).toBe('https://github.com/acme/shop.git');
  });

  it('keeps no part of a password, whatever it holds (hostile addresses)', () => {
    const SECRET = /S3C|R3T|p@ss|ss@|t0k/;
    for (const [raw, kept] of [
      // `@`, `:`, `/`, quotes and whitespace in the password; a query token.
      ['https://u:S3C@R3T@github.com/acme/shop.git', 'https://github.com/acme/shop.git'],
      ['https://u:S3C:R3T@github.com/acme/shop.git', 'https://github.com/acme/shop.git'],
      ['https://u:S3C/R3T@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ["https://u:S3C'R3T@github.com/acme/shop.git", 'https://github.com/acme/shop.git'],
      ['https://github.com/acme/shop.git?private_token=t0k#t0k', 'https://github.com/acme/shop.git'],
      ['ssh://git:S3C@R3T@host.example/acme/shop.git', 'ssh://git@host.example/acme/shop.git'],
      ['ssh+git://u:S3C@R3T@host.example/acme/shop.git', 'ssh+git://host.example/acme/shop.git'],
      // Not readable as a URL (a space in the host): everything up to the last `@`, *** in its place.
      ['https://u:S3C R3T@host example/o/r', 'https://***@host example/o/r'],
      ['https://u:S3C\tR3T@h\u00a0x/o/r?t0k', 'https://***@h\u00a0x/o/r'],
      // scp-like: from the first `:` to the last `@`.
      ['alice:S3C@R3T@host.example:acme/shop.git', 'alice:***@host.example:acme/shop.git'],
      ['alice:p@ss@host.example:acme/shop.git', 'alice:***@host.example:acme/shop.git'],
      ['alice:S3C/R3T@host.example:acme/shop.git', 'alice:***@host.example:acme/shop.git'],
      ['alice:S3C R3T@host.example/acme/shop.git', 'alice:***@host.example/acme/shop.git'],
      ['me@corp.com:S3C@R3T@host.example:o/r', 'me@corp.com:***@host.example:o/r'],
      ['host.example:S3C@x.example', 'host.example:***@x.example'],
      // A password starting with digits and then `/`, `?` or `#` reads as a port.
      ['https://u:2024/S3C@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ['https://u:123?S3C@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ['https://u:9#S3C@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ['https://u:2024/S3C@[::1]:8443/o', 'https://***@[::1]:8443/o'],
      ['ssh://git:#S3C@host.example:2222/o/r.git', 'ssh://***@host.example:2222/o/r.git'],
      // Indistinguishable from the form above (a port, an `@` in the path): stored cut too, never
      // as another address (`https://v2.git`).
      ['https://host.example:8443/acme/shop@v2.git', 'https://***@v2.git'],
      ['gitea:team/app@v2.git', 'gitea:***@v2.git'],
      // A `\\` ends the parser's user info and host; git sends it as part of the user info.
      ['https://u:2024\\S3C@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ['https://alice:R3T@b\\S3C@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
      ['https://S3C\\R3T@github.com/acme/shop.git', 'https://***@github.com/acme/shop.git'],
    ] as const) {
      const stripped = stripUrlCredentials(raw);
      expect(stripped, raw).not.toMatch(SECRET);
      expect(stripped, raw).toBe(kept);
    }
    // Nothing to hide: as it was.
    for (const raw of [
      'git@github.com:acme/shop.git',
      'https://github.com/acme/shop.git',
      'ssh://git@h/o/r',
      'https://host.example/acme/shop@v2.git',
    ])
      expect(stripUrlCredentials(raw)).toBe(raw);
  });

  it('keeps no part of a generated hostile password (seeded, thousands of cases)', () => {
    let a = 20261023;
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const MARKERS = 'QXZJKVW';
    const HOSTILE = [
      ...' \t\u00a0\u2003',
      ...`'"\`\u2018\u2019\u201c\u201d\u00ab\u00bb\u2039\u203a`,
      ...':/@#?\\0123456789abcdefgh',
    ];
    const pick = (chars: readonly string[] | string) => chars[Math.floor(next() * chars.length)]!;
    for (let n = 0; n < 3000; n++) {
      const chars = Array.from({ length: 3 + Math.floor(next() * 12) }, () => pick(HOSTILE));
      chars[0] = pick(MARKERS);
      chars[chars.length - 1] = pick(MARKERS);
      chars[1 + Math.floor(next() * (chars.length - 2))] = pick(MARKERS);
      if (next() < 0.3) chars.unshift(pick(HOSTILE));
      const pw = chars.join('');
      for (const raw of [
        `https://u:${pw}@github.com/acme/shop.git`,
        `ssh://git:${pw}@host.example:2222/o/r.git`,
        `alice:${pw}@host.example:o/r.git`,
        `me@corp.com:${pw}@host.example:o/r.git`,
        `https://u:2024/${pw}@github.com/o`,
        `https://u:2024/${pw}@[::1]:8443/o`,
        `https://u:${pw}@github.com/o/r@v2.git`,
        `https://${pw.replace(/[:/?#@]/g, '')}@github.com/o`,
      ]) {
        const stored = stripUrlCredentials(raw);
        if (/[QXZJKVW]/.test(stored))
          throw new Error(`leak: ${JSON.stringify(raw)} → ${JSON.stringify(stored)}`);
      }
    }
  });

  it('saves and restores the repository URL without its token', () => {
    const s = run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: 'https://me:tok@github.com/acme/shop.git' },
    ]);
    expect(s.repoUrl).toContain('tok');
    const raw = JSON.stringify(draftOf(s));
    expect(raw).not.toContain('tok');
    expect(draftOf(s)?.repoUrl).toBe('https://github.com/acme/shop.git');
    const planted = JSON.stringify({
      v: 1,
      source: 'import_url',
      repoUrl: 'https://me:tok@github.com/x.git',
    });
    expect(parseDraft(planted)?.repoUrl).toBe('https://github.com/x.git');
  });
});

describe('import helpers', () => {
  it('asks for a first version only of a chosen folder without version history', () => {
    const f = (isGitRepo: boolean) => ({ name: 'a', path: '/w/a', isGitRepo, hasRemote: false });
    const chosen = { ...initialWizardState(), source: 'import_folder' as const, folder: 'a' };
    expect(needsFirstVersion(chosen, [f(true)])).toBe(false);
    expect(needsFirstVersion(chosen, [f(false)])).toBe(true);
    expect(needsFirstVersion({ ...chosen, folder: '' }, [f(false)])).toBe(false);
    expect(needsFirstVersion({ ...chosen, source: 'blank' }, [f(false)])).toBe(false);
  });

  it('puts a 409 on the name field only for a taken name or an existing directory', () => {
    expect(isNameConflict({ status: 409, code: 'name_taken' })).toBe(true);
    expect(isNameConflict({ status: 409, code: 'directory_exists' })).toBe(true);
    expect(isNameConflict({ status: 409, code: 'being_created' })).toBe(false);
    expect(isNameConflict({ status: 409, code: 'conflict' })).toBe(false);
    expect(isNameConflict({ status: 400, code: 'name_taken' })).toBe(false);
    expect(isNameConflict(new Error('a project with slug "x" already exists'))).toBe(false);
  });
});

describe('worktreeYmlImportNote', () => {
  const base = (o: Partial<WizardState>): WizardState => ({
    ...initialWizardState(),
    source: 'import_folder',
    ...o,
  });

  it('says the generated worktree.yml is approved and its setup may run the repo install scripts', () => {
    const note = worktreeYmlImportNote(base({ detect: detectResponse(), write: ['worktreeYml'] }));
    expect(note).toContain('generated .emberline/worktree.yml is approved');
    expect(note).toContain("may run the repository's own install scripts");
  });

  it("says the same of the repository's own file when it is approved", () => {
    const own = {
      content: 'version: 1\n',
      sha256: 'a'.repeat(64),
      errors: [],
      notCommitted: false,
      workingTreeDiffers: false,
    };
    const detect = detectResponse({
      files: { projectMd: false, claudeMd: true, agentsMd: false, worktreeYml: true },
      worktreeYml: own,
    });
    const note = worktreeYmlImportNote(base({ detect, approveWorktreeYml: true }));
    expect(note).toContain("repository's .emberline/worktree.yml is approved");
    expect(note).toContain('install scripts');
    expect(worktreeYmlImportNote(base({ detect, approveWorktreeYml: false }))).toBeNull();
  });

  it('nothing when no worktree.yml gets approved', () => {
    expect(worktreeYmlImportNote(base({ detect: detectResponse(), write: [] }))).toBeNull();
  });
});

describe('reference material state', () => {
  const typed = (): WizardState => {
    let s = wizardReducer(initialWizardState(), { type: 'source', source: 'preset' });
    s = wizardReducer(s, { type: 'field', field: 'name', value: 'Shop' });
    s = wizardReducer(s, { type: 'appType', appType: 'static_site' });
    return wizardReducer(s, {
      type: 'field',
      field: 'vision',
      value: 'A shop for handmade mugs and plates.',
    });
  };
  const m = {
    id: 'm1',
    file: new Blob(['x']),
    name: 'a.png',
    sizeBytes: 1,
    mimeType: 'image/png',
    kind: 'image' as const,
  };

  it('adds and removes files; a core error is cleared by either', () => {
    let s = wizardReducer(typed(), { type: 'materialsError', message: 'a.png is not a PNG file.' });
    s = wizardReducer(s, { type: 'materialsAdded', materials: [m] });
    expect(s.materials).toEqual([m]);
    expect(s.materialsError).toBeNull();
    s = wizardReducer(s, { type: 'materialsError', message: 'x' });
    s = wizardReducer(s, { type: 'materialRemoved', id: 'm1' });
    expect(s.materials).toEqual([]);
    expect(s.materialsError).toBeNull();
  });
  it('a bad link line keeps the Type step from being valid', () => {
    const s = wizardReducer(typed(), {
      type: 'field',
      field: 'referenceUrlsText',
      value: 'https://ok.example\nnot a link',
    });
    expect(stepProblem(s, 'type')).toBe('Line 2: Use a link that starts with http:// or https://.');
    expect(
      stepProblem(
        wizardReducer(s, { type: 'field', field: 'referenceUrlsText', value: 'https://ok.example note' }),
        'type',
      ),
    ).toBeNull();
  });
});

describe('reference material: bodies and draft', () => {
  const bytes = new TextEncoder().encode('SECRET-BYTES');
  const m = {
    id: 'm1',
    file: new Blob([bytes]),
    name: 'a.png',
    sizeBytes: bytes.length,
    mimeType: 'image/png',
    kind: 'image' as const,
  };
  const withMaterial = (): WizardState => {
    let s = wizardReducer(initialWizardState(), { type: 'source', source: 'preset' });
    s = wizardReducer(s, { type: 'field', field: 'name', value: 'Shop' });
    s = wizardReducer(s, { type: 'appType', appType: 'static_site' });
    s = wizardReducer(s, { type: 'materialsAdded', materials: [m] });
    return wizardReducer(s, {
      type: 'field',
      field: 'referenceUrlsText',
      value: 'https://example.com/app like this one',
    });
  };

  it('create body: links parsed, no files; preview body: file metadata, never bytes', () => {
    const s = withMaterial();
    expect(buildCreateBody(s)).toMatchObject({
      referenceUrls: [{ url: 'https://example.com/app', note: 'like this one' }],
    });
    expect(buildCreateBody(s)).not.toHaveProperty('materials');
    const preview = buildPreviewBody(s);
    expect(preview.materials).toEqual([{ name: 'a.png', mimeType: 'image/png', sizeBytes: bytes.length }]);
    expect(JSON.stringify(preview)).not.toContain(Buffer.from(bytes).toString('base64'));
  });
  it('the create request carries the bytes as base64', async () => {
    const body = await buildCreateBodyWithFiles(withMaterial());
    expect(body.materials).toEqual([
      { name: 'a.png', mimeType: 'image/png', dataBase64: Buffer.from(bytes).toString('base64') },
    ]);
  });
  it('imports never send material', async () => {
    let s = withMaterial();
    s = { ...s, source: 'import_folder', folder: 'old-app' };
    expect(buildCreateBody(s)).toEqual({ name: 'Shop', source: 'import_folder', folder: 'old-app' });
    expect(await buildCreateBodyWithFiles(s)).toEqual({
      name: 'Shop',
      source: 'import_folder',
      folder: 'old-app',
    });
  });
  it('the draft keeps the links and the file names, never the bytes; restoring asks to add the files again', () => {
    const raw = JSON.stringify(draftOf(withMaterial()));
    expect(raw).not.toContain('SECRET-BYTES');
    expect(raw).not.toContain(Buffer.from(bytes).toString('base64'));
    const draft = parseDraft(raw)!;
    expect(draft.referenceUrlsText).toBe('https://example.com/app like this one');
    expect(draft.materialNames).toEqual(['a.png']);
    const restored = wizardReducer(initialWizardState(), { type: 'restore', draft });
    expect(restored.materials).toEqual([]);
    expect(restored.materialsNotKept).toEqual(['a.png']);
    expect(restored.referenceUrlsText).toBe('https://example.com/app like this one');
    // A second reload before re-adding still remembers the name.
    expect(draftOf(restored)?.materialNames).toEqual(['a.png']);
  });
  it('dismissing the not-kept notice clears it and the draft stops writing the names back', () => {
    const draft = parseDraft(JSON.stringify(draftOf(withMaterial())))!;
    let restored = wizardReducer(initialWizardState(), { type: 'restore', draft });
    restored = wizardReducer(restored, { type: 'materialsNotKeptDismissed' });
    expect(restored.materialsNotKept).toEqual([]);
    expect(draftOf(restored)?.materialNames).toEqual([]);
  });
  it('a link error is kept apart from a file error and clears when the links change', () => {
    let s = wizardReducer(withMaterial(), { type: 'materialsError', message: 'Use a link.', field: 'links' });
    expect(s.linksError).toBe('Use a link.');
    expect(s.materialsError).toBeNull();
    s = wizardReducer(s, { type: 'field', field: 'referenceUrlsText', value: 'https://example.com' });
    expect(s.linksError).toBeNull();
  });
  it('an older draft without the new fields still parses; junk names are dropped', () => {
    const old = JSON.parse(JSON.stringify(draftOf(withMaterial()))) as Record<string, unknown>;
    delete old.referenceUrlsText;
    delete old.materialNames;
    expect(parseDraft(JSON.stringify(old))).toMatchObject({ referenceUrlsText: '', materialNames: [] });
    expect(
      parseDraft(JSON.stringify({ ...old, materialNames: ['ok.png', 42, '', 'x'.repeat(300)] }))
        ?.materialNames,
    ).toEqual(['ok.png']);
    expect(parseDraft(JSON.stringify({ ...old, referenceUrlsText: 7 }))).toBeNull();
  });
});

describe('ssh key on the Repository step (Ruling 21)', () => {
  const sshImport = (url = 'git@github.com:acme/shop.git'): WizardState => ({
    ...run([
      { type: 'source', source: 'import_url' },
      { type: 'field', field: 'repoUrl', value: url },
    ]),
    step: 'repo',
  });
  const shared = {
    key: {
      publicKey: 'ssh-ed25519 AAAA emberline',
      fingerprint: 'SHA256:s',
      createdAt: new Date(),
      algorithm: 'ed25519' as const,
    },
  };

  it('uses the shared key by default and sends sshKeyChoice only for its own key on an ssh address', () => {
    const s = sshImport();
    expect(s.sshKeyChoice).toBe('shared');
    expect(buildCreateBody(s)).not.toHaveProperty('sshKeyChoice');
    const own = wizardReducer(s, { type: 'sshKeyChoice', choice: 'own' });
    expect(buildCreateBody(own)).toEqual({
      name: 'shop',
      source: 'import_url',
      repoUrl: 'git@github.com:acme/shop.git',
      sshKeyChoice: 'own',
    });
    // An https address never asks for a key: the choice is not sent.
    const https = wizardReducer(own, {
      type: 'field',
      field: 'repoUrl',
      value: 'https://github.com/acme/shop.git',
    });
    expect(buildCreateBody(https)).not.toHaveProperty('sshKeyChoice');
  });

  it('blocks the clone with the shared key while there is none, never its own key or https', () => {
    const s = sshImport();
    expect(sshKeyStepProblem(s, undefined)).toBe('Checking the SSH key…');
    expect(sshKeyStepProblem(s, { key: null })).toBe(
      'Create a shared key, or use a key for this project only.',
    );
    expect(sshKeyStepProblem(s, shared)).toBeNull();
    expect(
      sshKeyStepProblem(wizardReducer(s, { type: 'sshKeyChoice', choice: 'own' }), { key: null }),
    ).toBeNull();
    expect(sshKeyStepProblem(sshImport('https://github.com/acme/shop.git'), { key: null })).toBeNull();
    expect(sshKeyStepProblem({ ...s, step: 'start' }, { key: null })).toBeNull();
  });

  it('names the Next button after what it does', () => {
    const s = sshImport();
    expect(repoNextLabel(s)).toBe('Clone');
    expect(repoNextLabel(wizardReducer(s, { type: 'sshKeyChoice', choice: 'own' }))).toBe('Create the key');
    expect(repoNextLabel({ ...s, source: 'import_folder' })).toBe('Use this folder');
  });

  it('a reset or a restored draft starts with the shared key again', () => {
    const own = wizardReducer(sshImport(), { type: 'sshKeyChoice', choice: 'own' });
    expect(wizardReducer(own, { type: 'reset' }).sshKeyChoice).toBe('shared');
  });
});

describe('the import step while its own key is awaited (Ruling 23)', () => {
  it('says what is awaited instead of the inspection', () => {
    const s: WizardState = { ...initialWizardState(), source: 'import_url', step: 'import' };
    expect(importWaitHint(s, true)).toBe('Add the key to the repository, then select Clone now.');
    expect(importWaitHint(s, false)).toBeNull();
    expect(importWaitHint({ ...s, step: 'stack' }, true)).toBeNull();
  });
});

describe('stackLine', () => {
  const found = {
    frontend: 'agent',
    deploy: 'docker-compose',
    language: 'typescript-node',
    testing: { other: 'Vitest' },
  } as const;

  it('names all an import found, its language first', () => {
    expect(stackLine(found, true)).toMatch(/^TypeScript.*, Docker Compose.*, Vitest$/);
  });

  it('names only the main choices of a new project', () => {
    expect(stackLine(found, false)).toMatch(/^Docker Compose[^,]*$/);
    expect(stackLine({ frontend: 'agent' }, true)).toBe('Agent decides stack');
  });
});
