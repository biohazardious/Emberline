import { describe, expect, it } from 'vitest';
import { BrowserPickedElement } from './browser-pick.js';

const picked = {
  tag: 'button',
  label: 'Save',
  selector: '#save',
  inShadowRoot: false,
  inside: ['body', 'main.page'],
  text: 'Save',
  html: '<button id="save">Save</button>',
  styles: [['color', 'rgb(0, 0, 0)']],
  box: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
  width: 384,
  height: 72,
  viewport: { width: 1280, height: 720 },
  url: 'http://localhost:5173/',
  title: 'Shop',
  up: 0,
  canGoUp: true,
};

describe('BrowserPickedElement', () => {
  it('keeps an ordinary element as it is', () => {
    expect(BrowserPickedElement.parse(picked)).toEqual(picked);
  });

  it('cuts whatever a page made too long, and keeps the box on the picture', () => {
    const long = 'x'.repeat(100_000);
    const cut = BrowserPickedElement.parse({
      ...picked,
      tag: long,
      label: long,
      selector: long,
      inside: Array.from({ length: 500 }, () => long),
      text: long,
      html: long,
      styles: Array.from({ length: 500 }, () => [long, long]),
      box: { x: -5, y: 7, width: 40, height: 0.5 },
      url: long,
      title: long,
    });
    expect(JSON.stringify(cut).length).toBeLessThan(16_000);
    expect(cut.box).toEqual({ x: 0, y: 1, width: 1, height: 0.5 });
  });
});
