// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { EndpointForm } from './components/settings/local/EndpointForm';
import { cleanup, renderDom } from './domRender';

afterEach(cleanup);

describe('EndpointForm', () => {
  it("does not look like a sign-in, so no browser puts Emberline's own password in it", async () => {
    const { container } = await renderDom(createElement(EndpointForm, { onDone: () => {} }));
    const key = container.querySelector<HTMLInputElement>('input[type="password"]')!;
    // Browsers ignore `off` on a password field and fill in the saved one; `new-password` they leave empty.
    expect(key.getAttribute('autocomplete')).toBe('new-password');
    const name = container.querySelector<HTMLInputElement>('input[name="model-server-name"]')!;
    expect(name.getAttribute('autocomplete')).toBe('off');
    for (const field of [key, name]) {
      expect(field.hasAttribute('data-1p-ignore')).toBe(true);
      expect(field.hasAttribute('data-bwignore')).toBe(true);
      expect(field.getAttribute('data-lpignore')).toBe('true');
    }
  });
});
