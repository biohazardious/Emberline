// @vitest-environment happy-dom
import type { TestAccount } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { TestAccountsSection } from './components/projectSettings/TestAccountsSection';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { testProject } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const URL = '/api/projects/p1/test-accounts';
let accounts: TestAccount[];
let sent: { to: string; body: unknown }[];

beforeEach(() => {
  accounts = [];
  sent = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      [`GET ${URL}`]: () => accounts,
      [`POST ${URL}`]: (body: unknown) => {
        sent.push({ to: 'POST', body });
        const { name, username, note } = body as TestAccount;
        const made = { id: 'a1', name, username, note, hasPassword: true };
        accounts = [made];
        return made;
      },
      [`PATCH ${URL}/a1`]: (body: unknown) => {
        sent.push({ to: 'PATCH', body });
        return accounts[0];
      },
      [`DELETE ${URL}/a1`]: () => {
        accounts = [];
      },
    }) as typeof api,
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = (path?: string) =>
  renderDom(createElement(TestAccountsSection, { project: testProject('p1', 'Alpha') }), { path });
const fields = () => [...document.querySelectorAll<HTMLInputElement>('.test-account-form input')];

it('saves an account, changes it without its password, and deletes it after a yes', async () => {
  const { container } = await open();
  await waitFor(() => expect(getButton('Add test account')).toBeTruthy());
  await click(getButton('Add test account'));
  const [name, username, password] = fields();
  expect(password!.type).toBe('password');
  await typeInto(name!, 'Admin');
  await typeInto(username!, 'admin');
  await typeInto(password!, 'pw-1');
  await click(getButton('Save'));
  await waitFor(() => expect(container.querySelector('.test-account-row')?.textContent).toContain('Admin'));
  expect(sent[0]).toEqual({
    to: 'POST',
    body: { name: 'Admin', username: 'admin', note: '', password: 'pw-1' },
  });
  expect(container.innerHTML).not.toContain('pw-1');

  await click(document.querySelector<HTMLButtonElement>('[aria-label="Edit the test account Admin"]')!);
  expect(fields()[2]!.value).toBe('');
  await click(getButton('Save'));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]?.body).not.toHaveProperty('password');

  await waitFor(() => expect(container.querySelector('.test-account-form')).toBeNull());
  await click(document.querySelector<HTMLButtonElement>('[aria-label="Delete the test account Admin"]')!);
  expect(accounts).toHaveLength(1);
  await click(getButton('Yes, delete Admin'));
  await waitFor(() => expect(container.querySelector('.test-account-row')).toBeNull());
});

it('opens the form for someone sent here by a check', async () => {
  await open('/?view=test-accounts');
  await waitFor(() => expect(fields()).toHaveLength(4));
});
