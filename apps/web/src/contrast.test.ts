import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// WCAG 2.2 AA for the colour tokens: 4.5:1 for text, 3:1 for what outlines a control or marks a status.

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'styles/base.css'), 'utf8');

function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return new Map([...block.matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm)].map((m) => [m[1]!, m[2]!]));
}

function rgb(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex)
    return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16) / 255) as [number, number, number];
  const hsl = /^hsl\((\d+) (\d+)% (\d+)%\)$/.exec(value);
  if (!hsl) throw new Error(`cannot read the colour ${value}`);
  const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

function luminance(value: string): number {
  const [r, g, b] = rgb(value).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

const ratio = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

const dark = tokens(':root');
const light = new Map([...dark, ...tokens(":root[data-theme='light']")]);
const GROUNDS = ['bg', 'bg-elevated', 'surface', 'surface-2', 'ember-wash'];

describe.each([
  ['dark', dark],
  ['light', light],
])('the %s theme', (_name, theme) => {
  const against = (token: string, ground: string) => ratio(theme.get(token)!, theme.get(ground)!);

  it.each(['text', 'muted', 'ember-2', 'ok', 'warn', 'bad', 'info', 'violet'])(
    '--%s reads as text',
    (token) => {
      for (const ground of GROUNDS)
        expect(against(token, ground), `--${token} on --${ground}`).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('--control outlines a control on every ground', () => {
    for (const ground of GROUNDS)
      expect(against('control', ground), `--control on --${ground}`).toBeGreaterThanOrEqual(3);
  });

  it('text on a primary button is readable', () => {
    expect(against('on-accent', 'ember-1')).toBeGreaterThanOrEqual(4.5);
  });
});
