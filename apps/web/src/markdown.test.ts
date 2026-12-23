// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './components/Markdown';
import { cleanup, renderDom } from './domRender';
import { parseMarkdown, safeHref } from './markdown';

const html = async (text: string): Promise<string> => {
  const { container } = await renderDom(createElement(Markdown, { text }));
  return container.querySelector('.markdown')!.innerHTML;
};
afterEach(cleanup);

describe('Markdown', () => {
  it.each([
    [
      'a **bold** and *soft* `code` word',
      '<p>a <strong>bold</strong> and <em>soft</em> <code>code</code> word</p>',
    ],
    ['## Title #\ntext', '<h4>Title</h4><p>text</p>'],
    ['Title\n=====\ntext', '<h3>Title</h3><p>text</p>'],
    ['=====', '<p>=====</p>'],
    [
      '- one\n- two\n  - inner\n- three',
      '<ul><li>one</li><li>two<ul><li>inner</li></ul></li><li>three</li></ul>',
    ],
    ['3. third\n4. fourth', '<ol start="3"><li>third</li><li>fourth</li></ol>'],
    ['1. a\n\n   more\n\n2. b', '<ol start="1"><li>a<p>more</p></li><li>b</li></ol>'],
    ['> quoted\n> text', '<blockquote><p>quoted\ntext</p></blockquote>'],
    ['one  \ntwo', '<p>one<br>two</p>'],
    ['a\n\n---\n\nb', '<p>a</p><hr><p>b</p>'],
    ['``a ` b``', '<p><code>a ` b</code></p>'],
    ['~~old~~ \\*kept\\*', '<p><del>old</del> *kept*</p>'],
    ['snake_case_name and __init__', '<p>snake_case_name and <strong>init</strong></p>'],
    ['2 * 3 * 4', '<p>2 * 3 * 4</p>'],
    ['**not closed', '<p>**not closed</p>'],
  ])('%j', async (text, expected) => {
    expect(await html(text)).toBe(expected);
  });

  it('keeps a code block as it is, also one that never closes', () => {
    expect(parseMarkdown('```ts\nconst a = "**b**";\n\n# no\n```\nend')).toMatchObject([
      { type: 'code', language: 'ts', text: 'const a = "**b**";\n\n# no' },
      { type: 'paragraph' },
    ]);
    expect(parseMarkdown('```\nopen')).toEqual([{ type: 'code', language: '', text: 'open' }]);
  });

  it('draws a table, filling short rows', async () => {
    expect(await html('| a | b |\n|---|:-:|\n| 1 |\n| `x\\|y` | 2 |')).toContain(
      '<tbody><tr><td>1</td><td colspan="1"></td></tr><tr><td><code>x|y</code></td><td>2</td></tr></tbody>',
    );
  });

  it('shows HTML as text and runs nothing', async () => {
    const { container } = await renderDom(
      createElement(Markdown, { text: '<img src=x onerror="alert(1)"> <script>alert(1)</script>' }),
    );
    expect(container.querySelector('img, script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('never loads a picture: it is a link', async () => {
    expect(await html('![chart](https://example.com/a.png)')).toBe(
      '<p><a href="https://example.com/a.png" title="https://example.com/a.png" target="_blank" rel="noopener noreferrer nofollow">chart</a></p>',
    );
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    ' JaVaScript:alert(1)',
    'file:///etc/passwd',
    '/runs/x',
    'x y',
  ])('does not link to %s', async (href) => {
    expect(safeHref(href)).toBeNull();
    expect(await html(`[click](${href})`)).not.toContain('<a');
  });

  it('links plain addresses without the sentence around them', async () => {
    expect(await html('see https://example.com/a?b=1.')).toMatch(
      /<a href="https:\/\/example.com\/a\?b=1"[^>]*>[^<]*<\/a>\./,
    );
  });

  it('stays quick on hostile input', () => {
    const start = performance.now();
    for (const s of ['[', '*', '**a ', '`', '_a', '> ', '- ', '|', '![', '\\', '[a](', '  - ', '``` '])
      parseMarkdown(s.repeat(Math.ceil(48_000 / s.length)));
    parseMarkdown(Array.from({ length: 2_000 }, (_, i) => `${' '.repeat(i % 40)}- x`).join('\n'));
    parseMarkdown(`${'['.repeat(900)}](${' '.repeat(1_000)}x)\n`.repeat(10));
    expect(performance.now() - start).toBeLessThan(3_000);
  });

  it('does not let short rows of a wide table multiply its size', () => {
    const wide = 1_000;
    const [table] = parseMarkdown(`${'|a'.repeat(wide)}|\n${'|-'.repeat(wide)}|\n${'|\n'.repeat(wide)}`);
    if (table?.type !== 'table') throw new Error('not a table');
    expect(table.rows).toHaveLength(wide);
    expect(table.rows.reduce((cells, row) => cells + row.length, 0)).toBeLessThanOrEqual(wide);
  });
});
