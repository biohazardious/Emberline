// @vitest-environment happy-dom
import type { TrustedCertificate } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { certificateText } from './certificateFile';
import { CertificatesSection } from './components/settings/CertificatesSection';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const ROOT: TrustedCertificate = {
  id: 'ab12',
  name: 'Home Root CA',
  issuer: null,
  validTo: '2036-01-01T00:00:00.000Z',
  expired: false,
};
let certificates: TrustedCertificate[];
let pending: boolean;

beforeEach(() => {
  certificates = [ROOT];
  pending = false;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/certificates': () => ({ certificates, pending }),
      'DELETE /api/certificates/ab12': () => {
        certificates = [];
        return { certificates, pending };
      },
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it('lists the trusted authorities and removes one after a question', async () => {
  const { container } = await renderDom(createElement(CertificatesSection));
  await waitFor(() => expect(container.textContent).toContain('Home Root CA'));
  expect(container.textContent).toContain('Valid until');
  const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await click(getButton('Remove'));
  expect(certificates).toHaveLength(1);
  await click(getButton('Remove'));
  expect(ask).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(container.textContent).toContain('Only the public authorities are trusted.'));
});

it('says when the runner does not have them yet', async () => {
  pending = true;
  const { container } = await renderDom(createElement(CertificatesSection));
  await waitFor(() =>
    expect(container.textContent).toContain('The runner does not have these certificates yet.'),
  );
});

it('reads a certificate file as text or in binary', async () => {
  const pem = '-----BEGIN CERTIFICATE-----\nMIID\n-----END CERTIFICATE-----\n';
  expect(await certificateText(new Blob([pem]))).toBe(pem);
  const der = Uint8Array.from({ length: 100 }, (_, i) => [0x30, 0x82][i] ?? i);
  const text = await certificateText(new Blob([der]));
  const body = text.split('\n').slice(1, -2).join('');
  expect(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))).toEqual(der);
});
