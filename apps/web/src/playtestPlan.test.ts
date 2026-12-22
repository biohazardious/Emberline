// @vitest-environment happy-dom
/** The playtest's choice of its next step, taken from the browser daemon's script and run on a page. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_DAEMON_SCRIPT } from '../../core/src/factory/browser-daemon-script';

interface Step {
  action: string;
  key?: string;
  label?: string;
  text?: string;
  value?: string;
  secret?: boolean;
}

const source = (name: string) => {
  const m = new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`).exec(BROWSER_DAEMON_SCRIPT);
  if (!m) throw new Error(`${name} not found in the daemon script`);
  return m[0];
};
const plan = new Function(
  'tried',
  `${source('elementLabel')}\n${source('planPlaytestStep')}\nreturn planPlaytestStep(tried, elementLabel);`,
) as (tried: string[]) => Step;

/** Shows `html`; every element is in view and on top, a canvas as large as given. */
function page(html: string, canvas = { width: 0, height: 0 }) {
  document.body.innerHTML = html;
  const seen: Element[] = [];
  vi.spyOn(window.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    seen.unshift(this);
    const { width, height } = this.tagName === 'CANVAS' ? canvas : { width: 100, height: 30 };
    return { left: 0, top: 0, right: width, bottom: height, width, height } as DOMRect;
  });
  // The element whose place was just asked for lies on top there.
  document.elementFromPoint = () => seen[0] ?? null;
}

/** The steps until the page has nothing new, in words. */
function play(): string[] {
  const tried: string[] = [];
  const steps: string[] = [];
  for (let i = 0; i < 20; i++) {
    const step = plan(tried);
    if (!step.key) return steps;
    tried.push(step.key);
    steps.push(`${step.action} ${step.label}`);
  }
  throw new Error('the playtest repeats itself');
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the playtest on a page', () => {
  it('fills in the fields of a form before it sends it', () => {
    page(`<label for="e">E-posta *</label><input id="e">
      <label for="p">Şifre *</label><input id="p" type="password"><button>Giriş yap</button>`);
    expect(play()).toEqual(['fill E-posta *', 'fill Şifre *', 'click Giriş yap']);
    const email = plan([]);
    expect(email).toMatchObject({ text: 'playtest@example.com', secret: false });
    expect(plan([email.key!])).toMatchObject({ secret: true });
  });

  it('leaves alone what deletes, pays or signs out, in English and Turkish', () => {
    page(
      ['Delete', 'Sign out', 'Pay now', 'İzni sil', 'Çıkış yap', 'Satın al', 'Silver plan', 'Kaydet']
        .map((label) => `<button>${label}</button>`)
        .join(''),
    );
    expect(play()).toEqual(['click Silver plan', 'click Kaydet']);
  });

  it('follows links of the app only', () => {
    page(`<a href="/reports">Reports</a><a href="https://example.org/">Elsewhere</a>
      <a href="/new" target="_blank">New window</a><a href="/file" download>File</a>`);
    expect(play()).toEqual(['click Reports']);
  });

  it('chooses an option and tells the page', () => {
    page(
      '<select aria-label="Type"><option value="">Pick</option><option value="y">Yearly</option></select>',
    );
    const changed = vi.fn();
    document.querySelector('select')!.addEventListener('change', changed);
    expect(plan([])).toMatchObject({ action: 'choose', label: 'Type', value: 'Yearly' });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('plays a page that is mostly a canvas, start button first, but not one with fields', () => {
    const large = { width: window.innerWidth, height: window.innerHeight };
    page('<button>Play</button><canvas></canvas>', large);
    expect(plan([])).toMatchObject({ action: 'click', label: 'Play' });
    page('<canvas></canvas><span id="score">12</span>', large);
    expect(plan([])).toMatchObject({ action: 'play', score: '12' });
    page('<canvas></canvas><input aria-label="Name">', large);
    expect(plan([])).toMatchObject({ action: 'fill', label: 'Name' });
  });
});
