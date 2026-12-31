import type { TaskTemplate } from '@emberline/protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let cookie: string;
beforeEach(async () => {
  t = await createTestApp();
  cookie = await setupAndLogin(t.app);
});
afterEach(() => t.close());

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', id = '', payload?: object) =>
  t.app.inject({
    method,
    url: `/api/factory/templates${id && `/${id}`}`,
    headers: authHeaders(cookie),
    ...(payload ? { payload } : {}),
  });
const BODY = { label: 'Release', promptTemplate: 'Make a release', persona: 'qa', permissionMode: 'auto' };
const own = (list: TaskTemplate[]) => list.filter((x) => x.own).map((x) => [x.label, x.promptTemplate]);

it("saves, changes and deletes a person's own templates, before the ready-made ones", async () => {
  const made = await call('POST', '', BODY);
  expect(made.statusCode).toBe(201);
  const [first, second] = made.json<TaskTemplate[]>();
  expect(first).toMatchObject({ ...BODY, own: true });
  expect(second!.own).toBeUndefined();

  const chosen = { ...BODY, label: 'Zzz', agent: 'codex', model: 'terra', labels: ['release'] };
  const withAgent = (await call('POST', '', chosen)).json<TaskTemplate[]>().filter((x) => x.own);
  expect(withAgent[1]).toMatchObject(chosen);
  await call('DELETE', withAgent[1]!.id);

  expect((await call('POST', '', { ...BODY, label: 'release' })).json()).toMatchObject({
    error: 'template_exists',
  });
  await call('POST', '', { ...BODY, label: 'Audit' });
  const changed = await call('PUT', first!.id, { ...BODY, promptTemplate: 'Another text' });
  expect(own(changed.json())).toEqual([
    ['Audit', 'Make a release'],
    ['Release', 'Another text'],
  ]);
  expect((await call('PUT', first!.id, { ...BODY, label: 'Audit' })).statusCode).toBe(409);
  expect((await call('PUT', 'coder-bugfix', BODY)).statusCode).toBe(404);
  expect(own((await call('DELETE', first!.id)).json())).toHaveLength(1);
  expect(own((await call('GET')).json())).toEqual([['Audit', 'Make a release']]);
});

it('refuses a template without a text or for a persona nobody knows', async () => {
  expect((await call('POST', '', { ...BODY, promptTemplate: ' ' })).statusCode).toBe(400);
  expect((await call('POST', '', { ...BODY, persona: 'nobody' })).statusCode).toBe(400);
});
