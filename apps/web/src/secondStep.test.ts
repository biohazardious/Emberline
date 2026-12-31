// @vitest-environment happy-dom
import type { SecondStepStatus } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { AuthGate } from './auth';
import { SecondStep } from './components/SecondStep';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
  localStorage.clear();
});

const field = (container: ParentNode, id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;

it('asks for the code after the password, and says when it is wrong', async () => {
  const sent: unknown[] = [];
  let signedIn = false;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/auth/state': () => ({ setupRequired: false, authenticated: signedIn }),
      'POST /api/auth/login': (body) => {
        sent.push(body);
        const { code } = body as { code?: string };
        if (code === undefined) throw new ApiRequestError(401, 'second_step_required', 'enter the code');
        if (code !== '123456') throw new ApiRequestError(401, 'invalid_code', 'this code is not right');
        signedIn = true;
        return { ok: true, sessionKey: 'k' };
      },
    }),
  );
  const { container } = await renderDom(createElement(AuthGate, null, 'the app'));
  await waitFor(() => expect(field(container, 'login-password')).not.toBeNull());
  await typeInto(field(container, 'login-password'), 'secret password');
  expect(field(container, 'login-code')).toBeNull();
  await click(container.querySelector('#login-submit')!);
  await waitFor(() => expect(field(container, 'login-code')).not.toBeNull());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  await typeInto(field(container, 'login-code'), '999999');
  await click(container.querySelector('#login-submit')!);
  await waitFor(() => expect(container.textContent).toContain('his code is not right'));
  expect(field(container, 'login-code').value).toBe('');
  await typeInto(field(container, 'login-code'), '123456');
  await click(container.querySelector('#login-submit')!);
  await waitFor(() => expect(container.textContent).toContain('the app'));
  expect(sent.at(-1)).toEqual({ password: 'secret password', code: '123456' });
});

it('is turned on with the password and the first code, and shows the recovery codes once', async () => {
  let status: SecondStepStatus = { on: false, since: null, recoveryCodesLeft: 0 };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/auth/second-step': () => status,
      'POST /api/auth/second-step/offer': () => ({
        secret: 'ABCDEFGH',
        uri: 'otpauth://totp/E:admin?secret=ABCDEFGH',
      }),
      'POST /api/auth/second-step': () => {
        status = { on: true, since: '2027-01-10T12:00:00.000Z', recoveryCodesLeft: 2 };
        return { status, recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] };
      },
    }),
  );
  const { container } = await renderDom(createElement(SecondStep));
  await waitFor(() => expect(container.textContent).toContain('the password alone signs in'));
  await click(getButton('Turn on', container));
  await typeInto(field(container, 'second-step-password'), 'secret password');
  await click(getButton('Continue', container));
  await waitFor(() =>
    expect(container.querySelector('.qr-code path')?.getAttribute('d')).toContain('h1v1h-1z'),
  );
  expect(container.textContent).toContain('ABCD EFGH');
  await typeInto(field(container, 'second-step-code'), '123456');
  await click(getButton('Turn on', container));
  await waitFor(() => expect(container.textContent).toContain('AAAAA-BBBBB'));
  await click(getButton('I saved them', container));
  expect(container.textContent).not.toContain('AAAAA-BBBBB');
  expect(container.textContent).toContain('2 recovery codes left');
});
