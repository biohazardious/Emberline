// @vitest-environment happy-dom
import type { ComposeValuesResponse, Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ComposeValuesSection } from './components/projectSettings/ComposeValuesSection';
import { composeValuesPath, valuesToEnter } from './composeValues';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const project = { id: 'p1', name: 'Desk' } as Project;
const url = '/api/projects/p1/container-preview/values';
let state: ComposeValuesResponse;
let saves: { values: { name: string; value: string }[] }[];

beforeEach(() => {
  state = { file: 'compose.yaml', saved: [], missing: [{ name: 'RELAY_TOKEN', hint: 'Set a token' }] };
  saves = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      [`GET ${url}`]: () => state,
      [`PUT ${url}`]: (body) => {
        saves.push(body as (typeof saves)[number]);
        state = { file: 'compose.yaml', saved: [{ name: 'RELAY_TOKEN', hasValue: true }], missing: [] };
        return state;
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const show = (path = '/projects/p1/settings?tab=preview') =>
  renderDom(createElement(ComposeValuesSection, { project }), { path });

describe('values for the containers', () => {
  it('asks for the missing value, makes one up and saves it', async () => {
    await show();
    await waitFor(() => expect(document.body.textContent).toContain('The file says: Set a token'));
    await click(getButton('Create a random value'));
    await click(getButton('Save'));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.values).toEqual([
      { name: 'RELAY_TOKEN', value: expect.stringMatching(/^[0-9a-f]{64}$/) as string },
    ]);
    await waitFor(() => expect(getButton('Add a value')).toBeTruthy());
    expect(document.body.textContent).not.toContain('cannot start');
  });

  it('takes a value under a name of its own', async () => {
    state = { file: 'compose.yaml', saved: [], missing: [] };
    await show();
    await waitFor(() => expect(getButton('Add a value')).toBeTruthy());
    await click(getButton('Add a value'));
    const [name, value] = document.querySelectorAll('input');
    await typeInto(name!, 'REGION');
    await typeInto(value!, 'eu');
    await click(getButton('Save'));
    await waitFor(() => expect(saves).toEqual([{ values: [{ name: 'REGION', value: 'eu' }] }]));
  });

  it('is not there for a project without a compose file', async () => {
    state = { file: null, saved: [], missing: [] };
    await show();
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(document.querySelector('section')).toBeNull();
  });
});

describe('the way from a failed preview', () => {
  it('leads to the fields it names, also after a merge', () => {
    const path = '/projects/p1/settings?tab=preview&values=A%2CB';
    expect(composeValuesPath('p1', 'compose.yaml needs values for A, B.')).toBe(path);
    expect(
      composeValuesPath('p1', 'the refresh after a merge failed: compose.yaml needs values for A, B.'),
    ).toBe(path);
    expect(composeValuesPath('p1', 'docker compose up failed (exit 1)')).toBeNull();
    // Another project's value is not entered here.
    expect(composeValuesPath('p1', 'API did not start: compose.yaml needs a value for A.')).toBeNull();
  });

  it('asks for what only the task needs, once and not when it is saved', () => {
    expect(
      valuesToEnter(
        { file: 'compose.yaml', saved: [{ name: 'A', hasValue: true }], missing: [{ name: 'B', hint: 'b' }] },
        ['A', 'B', 'C', 'C'],
      ),
    ).toEqual([
      { name: 'B', hint: 'b' },
      { name: 'C', hint: null },
    ]);
  });
});
