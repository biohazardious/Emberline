import type { FactorySettings, Persona } from '@emberline/protocol';
import { setPersonas } from '@emberline/protocol';
import { personaBrief } from '@emberline/adapter-claude';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { personaIdFrom, shortLabelFrom } from './factory/personas.js';
import { buildSetupPrompt, readSetupAnswer } from './factory/suggest-setup.js';
import { getFactorySettings, updateFactorySettings } from './factory/settings.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});
afterEach(async () => {
  await t.close();
  setPersonas(null);
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const docs = { label: 'Docs writer', hint: 'Writes docs', instructions: 'Keep it short.', strength: 3 };
const find = (settings: FactorySettings, id: string): Persona => settings.personas.find((p) => p.id === id)!;

describe('persona names', () => {
  it('make an id agents can write, and a short label', () => {
    expect(personaIdFrom('Docs writer', new Set())).toBe('docs_writer');
    expect(personaIdFrom('Docs writer', new Set(['docs_writer']))).toBe('docs_writer_2');
    expect(personaIdFrom('İçerik yazarı', new Set())).toBe('icerik_yazari');
    expect(personaIdFrom('文档', new Set())).toBe('persona');
    expect([shortLabelFrom('Docs writer'), shortLabelFrom('Release')]).toEqual(['DW', 'REL']);
  });
});

describe('adding and editing personas', () => {
  it('keeps one whose name is also a property every object has', async () => {
    const res = await api('POST', '/api/personas', { ...docs, label: 'Constructor', basedOn: 'coder' });
    expect(res.statusCode).toBe(201);
    const added = res.json<FactorySettings>().personas.find((p) => p.label === 'Constructor');
    expect(added).toMatchObject({ builtIn: false, removed: false, replacedBy: null });
  });

  it('adds one with agents of its strength and the access of the one it starts from', async () => {
    const mcpServers = getFactorySettings(t.db).mcpServers.map((s, i) => ({
      ...s,
      personas: i === 0 ? ['qa'] : [],
    }));
    updateFactorySettings(t.db, { mcpServers });
    const res = await api('POST', '/api/personas', { ...docs, basedOn: 'qa' });
    expect(res.statusCode).toBe(201);
    const settings = res.json<FactorySettings>();
    expect(find(settings, 'docs_writer')).toMatchObject({ builtIn: false, basedOn: 'qa', shortLabel: 'DW' });
    expect(settings.personaRoutes.docs_writer?.[0]?.model).toBe('sonnet');
    expect(settings.mcpServers[0]?.personas).toEqual(['qa', 'docs_writer']);
    // An empty list means everyone and stays that.
    expect(settings.mcpServers.slice(1).every((s) => s.personas.length === 0)).toBe(true);
    expect(JSON.stringify(personaBrief('docs_writer'))).toContain('Keep it short.');

    expect((await api('POST', '/api/personas', { ...docs, label: 'docs WRITER' })).json().error).toBe(
      'persona_exists',
    );
  });

  it('edits a predefined one and puts it back', async () => {
    const edited = (
      await api('PATCH', '/api/personas/qa', { label: 'Tester', instructions: 'Break it.' })
    ).json();
    expect(find(edited, 'qa')).toMatchObject({ label: 'Tester', edited: true, instructions: 'Break it.' });
    expect(JSON.stringify(personaBrief('qa'))).toContain('Break it.');
    const reset = (await api('POST', '/api/personas/qa/reset')).json();
    expect(find(reset, 'qa')).toMatchObject({ label: 'QA', edited: false });
    // Emptied instructions are the original ones, never none.
    const emptied = (await api('PATCH', '/api/personas/qa', { instructions: '' })).json();
    expect(find(emptied, 'qa')).toMatchObject({ edited: false });
    expect(find(emptied, 'qa').instructions).not.toBe('');
  });
});

describe('deleting personas', () => {
  const newTicket = async (projectId: string, title: string, persona: string, status = 'ready') =>
    (await api('POST', `/api/projects/${projectId}/tickets`, { title, status, persona })).json();

  it('moves open tasks to the stand-in, keeps the name on finished ones, and can be undone', async () => {
    await api('POST', '/api/personas', docs);
    const projectId = (await api('POST', '/api/projects', { name: 'P' })).json().project.id;
    const open = await newTicket(projectId, 'Open', 'docs_writer');
    const done = await newTicket(projectId, 'Done', 'docs_writer', 'done');
    expect((await api('GET', '/api/personas/docs_writer/use')).json()).toEqual({ openTasks: 1 });

    const after = (await api('DELETE', '/api/personas/docs_writer', { replacement: 'qa' })).json();
    expect(find(after, 'docs_writer')).toMatchObject({ removed: true, replacedBy: 'qa' });
    const tasks = (await api('GET', `/api/projects/${projectId}/tickets`)).json();
    const personaOf = (id: string) => tasks.find((x: { id: string }) => x.id === id).persona;
    expect([personaOf(open.id), personaOf(done.id)]).toEqual(['qa', 'docs_writer']);
    // Whatever still names it goes to the stand-in.
    expect((await newTicket(projectId, 'Later', 'docs_writer')).persona).toBe('qa');

    const back = (await api('POST', '/api/personas/docs_writer/restore')).json();
    expect(find(back, 'docs_writer')).toMatchObject({ removed: false, replacedBy: null });
  });

  it('refuses the two Emberline needs itself, and a stand-in that is not there', async () => {
    for (const id of ['coder', 'product_owner'])
      expect((await api('DELETE', `/api/personas/${id}`, { replacement: 'qa' })).json().error).toBe(
        'persona_required',
      );
    for (const replacement of ['dba', 'nobody'])
      expect((await api('DELETE', '/api/personas/dba', { replacement })).json().error).toBe(
        'persona_replacement',
      );
  });
});

describe('a setup suggested by an AI', () => {
  const agents = [
    { agent: 'claude', credential: 'login' },
    { agent: 'codex', credential: 'login' },
  ] as const;

  it('keeps only personas, agents and models that exist', () => {
    const choices = readSetupAnswer(
      {
        personas: [
          {
            persona: 'coder',
            agents: [
              { agent: 'claude', model: 'opus' },
              { agent: 'claude', model: 'opus' },
              { agent: 'claude', model: 'made-up' },
              { agent: 'antigravity', model: 'argon' },
            ],
            reason: ' Strong. ',
          },
          { persona: 'coder', agents: [{ agent: 'claude', model: 'haiku' }], reason: '' },
          { persona: 'nobody', agents: [{ agent: 'claude', model: 'opus' }], reason: '' },
          { persona: 'qa', agents: [{ agent: 'gemini', model: 'pro' }], reason: '' },
        ],
      },
      agents,
    );
    expect(choices).toEqual([
      {
        persona: 'coder',
        chain: [{ agent: 'claude', model: 'opus', credential: 'login' }],
        reason: 'Strong.',
      },
    ]);
    expect(readSetupAnswer('no', agents)).toEqual([]);
  });

  it('tells the AI the wish, the personas and which models there are', () => {
    const prompt = buildSetupPrompt({ agents, windows: [], wish: 'Save Claude', languageName: 'Türkçe' });
    for (const part of ['Save Claude', 'security (Security)', 'claude (', 'codex (', 'Türkçe'])
      expect(prompt).toContain(part);
    expect(prompt).not.toContain('antigravity (');
  });

  it('says so when no agent is ready', async () => {
    updateFactorySettings(t.db, { enabledProviders: ['copilot'] });
    const res = await api('POST', '/api/personas/suggest-setup', {});
    expect([res.statusCode, res.json().error]).toEqual([409, 'no_agent_ready']);
  });
});
