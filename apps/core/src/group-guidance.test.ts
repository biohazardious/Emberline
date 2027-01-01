import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import {
  GROUP_INSTRUCTIONS_MAX,
  type GroupGuidance,
  type ProjectGroup,
  type ProjectSkills,
  SKILLS_MAX,
  withoutProjectSummary,
} from '@emberline/protocol';
import { PLAN_ONLY } from '@emberline/adapter-opencode';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectSkills } from './db/schema.js';
import { currentInstructions, instructionsText } from './project-groups/guidance.js';
import { currentSkills, placeSkills, skillsText } from './skills/store.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
let group: ProjectGroup;
let project: { id: string; path: string };

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const guide = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest = '', payload?: object) =>
  api(method, `/api/project-groups/${group.id}/guidance${rest}`, payload);
const upload = async (...files: [string, string][]): Promise<GroupGuidance> =>
  (await guide('POST', '/files', { files: files.map(([name, content]) => ({ name, content })) })).json();
const addSkills = (files: Record<string, string | Buffer>, replace?: boolean) =>
  guide('POST', '/skills', {
    replace,
    files: Object.entries(files).map(([p, text]) => ({
      path: p,
      dataBase64: Buffer.from(text).toString('base64'),
    })),
  });
const skill = (name: string, description = `Use for ${name}`) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nSteps of ${name}.\n`;
const told = () =>
  [
    instructionsText(currentInstructions(t.db, project.id)),
    skillsText(currentSkills(t.db, project.id), project.path),
  ]
    .filter(Boolean)
    .join('\n\n');

beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
  project = (await api('POST', '/api/projects', { name: 'Backend', initGit: false })).json().project;
  group = (await api('POST', '/api/project-groups', { name: 'Shop', projectIds: [project.id] })).json();
});
afterEach(() => t.close());

describe('instruction files of a group', () => {
  it('are told as they are, in order, while they are on, and end where the task ends', async () => {
    expect(told()).toBe('');
    const { files } = await upload(
      ['style.md', 'Tabs, not spaces.'],
      ['api.md', '# API\n\nPrices in cents.'],
    );
    expect(files.map((f) => [f.name, f.enabled])).toEqual([
      ['style.md', true],
      ['api.md', true],
    ]);
    const text = told();
    expect(text).toContain('Each is here in full; the project has no such file to open.');
    expect(text).toContain('### style.md\n\nTabs, not spaces.\n\n### api.md\n\n# API\n\nPrices in cents.');
    expect(withoutProjectSummary(`My task\n\n${text}\n\nWrite in Turkish.`)).toBe('My task');
    expect(withoutProjectSummary(`My task\n\n${PLAN_ONLY}`)).toBe('My task');

    await guide('PATCH', `/files/${files[0]!.id}`, { enabled: false });
    await guide('PATCH', `/files/${files[1]!.id}`, { name: 'rules.md', content: 'Euros.' });
    expect(told()).not.toContain('Tabs');
    expect(told()).toContain('### rules.md\n\nEuros.');
    await guide('DELETE', `/files/${files[1]!.id}`);
    expect(told()).toBe('');
    expect((await guide('PATCH', '/files/none', { enabled: true })).statusCode).toBe(404);
  });

  it('are replaced by an upload with the same name, and refuse a name that is taken', async () => {
    const { files } = await upload(['a.md', 'one'], ['b.md', 'two']);
    const again = await upload(['a.md', 'three']);
    expect(again.files.map((f) => [f.id, f.content])).toEqual([
      [files[0]!.id, 'three'],
      [files[1]!.id, 'two'],
    ]);
    expect((await guide('PATCH', `/files/${files[1]!.id}`, { name: 'a.md' })).statusCode).toBe(409);
    expect((await guide('POST', '/files', { files: [{ name: '../a.md', content: '' }] })).statusCode).toBe(
      400,
    );
  });

  it('never get longer together than the limit: one that does not fit comes in switched off', async () => {
    const long = 'x'.repeat(GROUP_INSTRUCTIONS_MAX - 10);
    const { files } = await upload(['a.md', long], ['b.md', 'y'.repeat(11)]);
    expect(files.map((f) => f.enabled)).toEqual([true, false]);
    const [a, b] = files as [(typeof files)[0], (typeof files)[0]];
    expect((await guide('PATCH', `/files/${b.id}`, { enabled: true })).json()).toMatchObject({
      error: 'instructions_too_long',
    });
    expect((await guide('PATCH', `/files/${b.id}`, { content: 'short', enabled: true })).statusCode).toBe(
      200,
    );
    expect((await guide('PATCH', `/files/${a.id}`, { content: `${long}123456` })).statusCode).toBe(409);
    expect((await guide('PATCH', `/files/${a.id}`, { content: 'z' })).statusCode).toBe(200);
  });
});

describe('skills of a group', () => {
  it('come from every folder with a SKILL.md, and only name and description are told', async () => {
    const res = await addSkills({
      'mine/pdf/SKILL.md': skill('pdf', '"Fill in: PDF forms"'),
      'mine/pdf/scripts/fill.sh': '#!/bin/sh\necho hi\n',
      'mine/pdf/examples/other/SKILL.md': skill('inner'),
      'mine/Release Notes/SKILL.md': '---\ndescription: >\n  Write\n  release notes\n---\nHow.',
    });
    expect(res.statusCode).toBe(200);
    const { skills } = res.json() as GroupGuidance;
    expect(skills.map((s) => [s.name, s.description, s.files.length])).toEqual([
      ['pdf', 'Fill in: PDF forms', 3],
      ['release-notes', 'Write release notes', 1],
    ]);
    expect(told()).toContain(
      '- `.emberline/group/skills/pdf/SKILL.md`: Fill in: PDF forms\n- `.emberline/group/skills/release-notes/SKILL.md`: Write release notes',
    );
    expect(told()).not.toContain('Steps of pdf');
    // Agents looked for a skill's other files in the project, and git keeps their search from finding them.
    expect(told()).toContain('`x/y.txt` in the first one is `.emberline/group/skills/pdf/x/y.txt`');
    expect(told()).toContain('A search does not list them');
    expect((await guide('GET', `/skills/${skills[0]!.id}`)).json()).toMatchObject({
      text: skill('pdf', '"Fill in: PDF forms"'),
    });
    await guide('PATCH', `/skills/${skills[0]!.id}`, { enabled: false });
    expect(told()).not.toContain('pdf');
    // The same name again takes its place and stays off.
    const refused = await addSkills({ 'SKILL.md': skill('pdf', 'New') });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'skills_exist', names: ['pdf'] });
    const again = (await addSkills({ 'SKILL.md': skill('pdf', 'New') }, true)).json() as GroupGuidance;
    expect(again.skills[0]).toMatchObject({ id: skills[0]!.id, description: 'New', enabled: false });
    expect(again.skills[0]!.files).toHaveLength(1);
    await guide('DELETE', `/skills/${skills[1]!.id}`);
    expect(told()).toBe('');
  });

  it('can be edited: a new SKILL.md brings its name and description, and the other files stay', async () => {
    const { skills } = (
      await addSkills({ 'pdf/SKILL.md': skill('pdf'), 'pdf/a.txt': 'a', 'x/SKILL.md': skill('x') })
    ).json() as GroupGuidance;
    const url = `/skills/${skills[0]!.id}`;
    const text = skill('forms', 'For forms');
    const res = await guide('PATCH', url, { text });
    expect(res.statusCode).toBe(200);
    expect((res.json() as GroupGuidance).skills[0]).toMatchObject({
      id: skills[0]!.id,
      name: 'forms',
      description: 'For forms',
      enabled: true,
      files: [
        { path: 'a.txt', sizeBytes: 1 },
        { path: 'SKILL.md', sizeBytes: text.length },
      ],
    });
    expect((await guide('GET', url)).json()).toEqual({ text });
    expect((await guide('PATCH', url, { text: skill('x') })).json()).toMatchObject({ error: 'name_taken' });
    const broken = await guide('PATCH', url, { text: 'Only text' });
    expect(broken.statusCode).toBe(400);
    expect((broken.json() as { message: string }).message).toContain('forms/SKILL.md must start with');
    expect((await guide('GET', url)).json()).toEqual({ text });
    expect((await guide('PATCH', '/skills/none', { text })).statusCode).toBe(404);
  });

  it.each([
    [{ 'x/readme.md': 'hi' }, 'There is no SKILL.md'],
    [{ 'x/SKILL.md': 'Just text' }, 'x/SKILL.md must start with a name and a description'],
    [{ 'x/SKILL.md': '---\nname: x\n---\n' }, 'must start with a name'],
    [{ 'x/SKILL.md': '---\nname: [x\n---\n' }, 'must start with a name'],
    [{ 'a/SKILL.md': skill('x'), 'b/SKILL.md': skill('x') }, 'Two of these folders'],
    [{ 'x/SKILL.md': skill('x'), 'x/big': Buffer.alloc(3 * 1024 * 1024) }, 'is too large'],
  ])('refuses %o', async (files, message) => {
    const res = await addSkills(files as unknown as Record<string, string>);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toContain(message);
    expect((await guide('GET')).json()).toEqual({ files: [], skills: [] });
  });

  it('refuses a path that leaves its folder', async () => {
    expect((await addSkills({ 'x/SKILL.md': skill('x'), 'x/../../y': 'z' })).statusCode).toBe(400);
  });

  it('are put into the worktree where git does not see them, in place of the ones before', async () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', project.path, ...args], { encoding: 'utf8' });
    git('init', '-q');
    await addSkills({ 'pdf/SKILL.md': skill('pdf'), 'pdf/scripts/fill': '#!/bin/sh\n', 'pdf/a.txt': 'a' });
    await placeSkills(project.path, currentSkills(t.db, project.id));
    const at = (rel: string) => path.join(project.path, '.emberline/group/skills/pdf', rel);
    expect(readFileSync(at('SKILL.md'), 'utf8')).toBe(skill('pdf'));
    expect(statSync(at('scripts/fill')).mode & 0o111).toBe(0o111);
    expect(statSync(at('a.txt')).mode & 0o111).toBe(0);
    git('add', '-A');
    expect(git('ls-files', '.emberline')).toBe('');

    await placeSkills(project.path, [
      { from: 'group', name: 'new', description: 'd', files: { 'SKILL.md': 'aGk=' } },
    ]);
    expect(existsSync(at('SKILL.md'))).toBe(false);
    await placeSkills(project.path, []);
    expect(existsSync(path.join(project.path, '.emberline/group'))).toBe(false);
  });

  it('are never written through a link an agent left', async () => {
    const outside = path.join(t.dir, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, path.join(project.path, '.emberline'));
    const skills = [{ from: 'group' as const, name: 'x', description: 'd', files: { 'SKILL.md': 'aGk=' } }];
    await expect(placeSkills(project.path, skills)).rejects.toThrow();
    expect(existsSync(path.join(outside, 'group'))).toBe(false);
    await placeSkills(project.path, []);
  });
});

describe('skills of a single project', () => {
  const own = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest = '', payload?: object) =>
    api(method, `/api/projects/${project.id}/skills${rest}`, payload);
  const add = (files: Record<string, string>, replace?: boolean) =>
    own('POST', '', {
      replace,
      files: Object.entries(files).map(([p, text]) => ({
        path: p,
        dataBase64: Buffer.from(text).toString('base64'),
      })),
    });

  it('are told and put into the worktree without a group, and only in that project', async () => {
    await api('DELETE', `/api/project-groups/${group.id}`);
    const other = (await api('POST', '/api/projects', { name: 'Other', initGit: false })).json().project;
    const res = await add({ 'pdf/SKILL.md': skill('pdf'), 'pdf/run.sh': '#!/bin/sh\n' });
    expect(res.statusCode).toBe(200);
    const list = res.json() as ProjectSkills;
    expect(list.skills.map((s) => [s.name, s.files.length])).toEqual([['pdf', 2]]);
    expect(list.group).toBeNull();
    expect(told()).toContain('- `.emberline/project/skills/pdf/SKILL.md`: Use for pdf');
    expect(withoutProjectSummary(`My task\n\n${told()}\n\nWrite in Turkish.`)).toBe('My task');
    expect(currentSkills(t.db, other.id)).toEqual([]);

    execFileSync('git', ['-C', project.path, 'init', '-q']);
    await placeSkills(project.path, currentSkills(t.db, project.id));
    const file = path.join(project.path, '.emberline/project/skills/pdf/SKILL.md');
    expect(readFileSync(file, 'utf8')).toBe(skill('pdf'));
    execFileSync('git', ['-C', project.path, 'add', '-A']);
    expect(execFileSync('git', ['-C', project.path, 'ls-files', '.emberline'], { encoding: 'utf8' })).toBe(
      '',
    );

    const { id } = list.skills[0]!;
    await own('PATCH', `/${id}`, { enabled: false });
    expect(told()).toBe('');
    await placeSkills(project.path, currentSkills(t.db, project.id));
    expect(existsSync(file)).toBe(false);
    await own('PATCH', `/${id}`, { enabled: true, text: skill('forms') });
    expect((await own('GET', `/${id}`)).json()).toEqual({ text: skill('forms') });
    expect(told()).toContain('project/skills/forms/SKILL.md');
    expect(((await own('DELETE', `/${id}`)).json() as ProjectSkills).skills).toEqual([]);
  });

  it('come beside those of the group, and before one of the group with the same name', async () => {
    await addSkills({ 'pdf/SKILL.md': skill('pdf', 'From the group'), 'mail/SKILL.md': skill('mail') });
    await add({ 'pdf/SKILL.md': skill('pdf', 'From the project') });
    const list = (await own('GET')).json() as ProjectSkills;
    expect(list.group).toEqual({ id: group.id, name: 'Shop', skills: ['mail'] });
    expect(told()).toContain(
      '- `.emberline/project/skills/pdf/SKILL.md`: From the project\n- `.emberline/group/skills/mail/SKILL.md`: Use for mail',
    );
    expect(told()).not.toContain('From the group');
    await placeSkills(project.path, currentSkills(t.db, project.id));
    expect(existsSync(path.join(project.path, '.emberline/project/skills/pdf/SKILL.md'))).toBe(true);
    expect(existsSync(path.join(project.path, '.emberline/group/skills/mail/SKILL.md'))).toBe(true);
    expect(existsSync(path.join(project.path, '.emberline/group/skills/pdf'))).toBe(false);
    // Switched off in the project, the one of the group counts again.
    await own('PATCH', `/${list.skills[0]!.id}`, { enabled: false });
    expect(told()).toContain('From the group');
  });

  it('ask before one is replaced, stop at the limit, and are out of reach through another owner', async () => {
    const { skills } = (await add({ 'pdf/SKILL.md': skill('pdf') })).json() as ProjectSkills;
    expect((await add({ 'pdf/SKILL.md': skill('pdf') })).json()).toMatchObject({
      error: 'skills_exist',
      message: 'The project already has skills with these names.',
      names: ['pdf'],
    });
    expect((await add({ 'pdf/SKILL.md': skill('pdf', 'New') }, true)).statusCode).toBe(200);
    const many = Object.fromEntries(
      Array.from({ length: SKILLS_MAX }, (_, i) => [`s${i}/SKILL.md`, skill(`s${i}`)]),
    );
    const res = await add(many);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toBe(`A project can have ${SKILLS_MAX} skills.`);
    expect(((await own('GET')).json() as ProjectSkills).skills).toHaveLength(1);
    expect((await guide('GET', `/skills/${skills[0]!.id}`)).statusCode).toBe(404);
    expect((await api('GET', '/api/projects/none/skills')).statusCode).toBe(404);
    expect((await api('POST', '/api/projects/none/skills', { files: [] })).statusCode).toBe(404);
  });

  it('go with their project', async () => {
    await add({ 'pdf/SKILL.md': skill('pdf') });
    expect(t.db.select().from(projectSkills).all()).toHaveLength(1);
    const res = await api('DELETE', `/api/projects/${project.id}?deleteFiles=0&dropWaits=1`);
    expect(res.statusCode).toBe(200);
    expect(t.db.select().from(projectSkills).all()).toEqual([]);
  });
});

it('a group keeps its notes as its first file (migration 0045)', () => {
  const db = new Database(':memory:');
  db.exec(
    "CREATE TABLE project_groups (id text primary key, name text, notes text NOT NULL DEFAULT '', created_at integer)",
  );
  db.exec("INSERT INTO project_groups VALUES ('g1','Shop','Prices are in cents.',5), ('g2','Empty','',6)");
  const sql = readFileSync(new URL('../drizzle/0045_group_guidance.sql', import.meta.url), 'utf8');
  for (const statement of sql.split('--> statement-breakpoint')) db.exec(statement);
  expect(db.prepare('SELECT group_id, name, content, enabled FROM group_instructions').all()).toEqual([
    { group_id: 'g1', name: 'notes.md', content: 'Prices are in cents.', enabled: 1 },
  ]);
  expect(db.prepare('SELECT * FROM project_groups WHERE id = ?').get('g1')).toEqual({
    id: 'g1',
    name: 'Shop',
    created_at: 5,
  });
  db.close();
});
