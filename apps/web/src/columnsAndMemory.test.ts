// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { foldersOf, rankFiles, readCodeMemory, tabName, writeCodeMemory } from './codeMemory';
import { clampWidth, ColumnResizer } from './components/ui/ColumnResizer';
import { cleanup, renderDom, settle } from './domRender';
import { assignHues, PROJECT_HUES } from './projectHue';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('a column that can be resized', () => {
  const line = () => document.querySelector<HTMLElement>('[role="separator"]')!;
  const open = (side?: 'left' | 'right') =>
    renderDom(createElement(ColumnResizer, { id: 'x', label: 'Width', initial: 270, side }));
  const press = async (key: string) => {
    line().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await settle();
  };

  it('moves with the keys, remembers its width and goes back to the first one', async () => {
    await open();
    await press('ArrowRight');
    expect(line().getAttribute('aria-valuenow')).toBe('286');
    expect(line().parentElement?.style.getPropertyValue('--column')).toBe('286px');
    await cleanup();
    await open();
    expect(line().getAttribute('aria-valuenow')).toBe('286');
    await press('Enter');
    expect(line().getAttribute('aria-valuenow')).toBe('270');
    expect(localStorage.length).toBe(0);
  });

  it('grows toward the other side when its column is on the right', async () => {
    await open('right');
    await press('ArrowLeft');
    expect(line().getAttribute('aria-valuenow')).toBe('286');
  });

  it('leaves room for both columns', () => {
    expect(clampWidth(50, 180, 1000)).toBe(180);
    expect(clampWidth(900, 180, 1000)).toBe(680);
    expect(clampWidth(900, 180, 300)).toBe(180);
  });
});

describe('what the Code page remembers', () => {
  it('keeps the newest files and the open one, per project', () => {
    const tabs = Array.from({ length: 12 }, (_, i) => `f${i}`);
    writeCodeMemory('p1', { tabs, active: 'f0', folders: ['src'] });
    const { tabs: kept, active, folders } = readCodeMemory('p1');
    expect(kept).toHaveLength(8);
    expect(kept).toContain('f0');
    expect(kept).toContain('f11');
    expect([active, folders]).toEqual(['f0', ['src']]);
    expect(readCodeMemory('p2').tabs).toEqual([]);
  });

  it('starts anew when what was saved cannot be read', () => {
    localStorage.setItem('emberline.code.p1', '{');
    expect(readCodeMemory('p1')).toEqual({ tabs: [], active: null, folders: [] });
    localStorage.setItem('emberline.code.p1', '{"tabs":3,"folders":[1,"src"]}');
    expect(readCodeMemory('p1')).toEqual({ tabs: [], active: null, folders: ['src'] });
  });

  it('finds a file by its name before its folder', () => {
    const files = ['src/days/index.ts', 'src/holidays.ts', 'src/days.ts'].map((path) => ({ path }));
    expect(rankFiles(files, 'days').map((f) => f.path)).toEqual([
      'src/days.ts',
      'src/holidays.ts',
      'src/days/index.ts',
    ]);
    expect(foldersOf('a/b/c.ts')).toEqual(['a', 'a/b']);
    expect(tabName('a/x.ts', ['a/x.ts', 'b/x.ts'])).toBe('a/x.ts');
    expect(tabName('a/x.ts', ['a/x.ts'])).toBe('x.ts');
  });
});

describe('the colour of a project', () => {
  const project = (i: number) => ({ id: `project-${i}`, createdAt: new Date(i * 1000).toISOString() });

  it('is its own up to the tenth, and stays when a project is added', () => {
    const ten = Array.from({ length: PROJECT_HUES }, (_, i) => project(i));
    const hues = assignHues(ten);
    expect(new Set(hues.values()).size).toBe(PROJECT_HUES);
    const more = assignHues([project(99), ...ten]);
    for (const [id, hue] of hues) expect(more.get(id)).toBe(hue);
  });
});
