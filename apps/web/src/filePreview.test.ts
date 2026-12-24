// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeExplorerStage } from './components/codeExplorer/CodeExplorerStage';
import { FilePreview } from './components/codeExplorer/FilePreview';
import { cleanup, click, getButton, renderDom, waitFor } from './domRender';
import {
  headingSlug,
  htmlPreviewDocument,
  localPath,
  maxPreviewChars,
  parseTable,
  isSvgDrawing,
  svgPreviewDocument,
  textPreviewKind,
} from './filePreview';

vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));
afterEach(cleanup);

const show = async (path: string, content: string, onOpenFile = vi.fn()) => {
  const kind = textPreviewKind(path);
  if (!kind) throw new Error(`no preview for ${path}`);
  const { container } = await renderDom(
    createElement(FilePreview, { kind, projectId: 'p1', targetId: 'main', path, content, onOpenFile }),
  );
  return { container, onOpenFile };
};

describe('file previews', () => {
  it('knows the files it can show', () => {
    expect(['a.MD', 'x/b.html', 'c.htm', 'd.svg', 'e.csv', 'f.tsv'].map(textPreviewKind)).toEqual([
      'markdown',
      'html',
      'html',
      'svg',
      'table',
      'table',
    ]);
    expect(['a.ts', 'html', 'a.html.txt', 'Makefile'].map(textPreviewKind)).toEqual([null, null, null, null]);
  });

  it.each([
    ['style.css?v=2#x', 'site/index.html', 'site/style.css'],
    ['../a b.css', 'site/index.html', 'a b.css'],
    ['/css/%C3%A7.css', 'site/index.html', 'css/ç.css'],
    ['../../../etc/passwd', 'site/index.html', 'etc/passwd'],
    ['https://example.com/a.css', 'index.html', null],
    ['//example.com/a.css', 'index.html', null],
    ['data:text/css,a', 'index.html', null],
    ['javascript:alert(1)', 'index.html', null],
    ['%zz', 'index.html', null],
    ['#part', 'index.html', null],
  ])('reads %j of %s as %j', (address, from, path) => {
    expect(localPath(address, from)).toBe(path);
  });

  it('names headings as GitHub does', () => {
    expect(headingSlug('Before you update: `x`!')).toBe('before-you-update-x');
    expect(headingSlug('#%C3%B6zet')).toBe('özet');
    expect(headingSlug('#%zz')).toBe('zz');
  });
});

describe('the HTML preview', () => {
  it('gives no frame an address and every link the refused new tab, whatever else their tags hold', async () => {
    const none = { text: vi.fn(), picture: vi.fn() };
    const url = 'https://example.com/';
    const page = await htmlPreviewDocument(
      `<a title="a<b" target="_self" href="${url}">x</a><IFRAME title="a>b" src="${url}" srcdoc="y"></IFRAME>` +
        `<embed src="${url}"><object data="${url}"></object>`,
      'index.html',
      none,
    );
    const doc = new DOMParser().parseFromString(page, 'text/html');
    expect(doc.querySelector('a')!.getAttribute('target')).toBe('_blank');
    expect(doc.querySelector('iframe')!.getAttribute('srcdoc')).toBe('');
    expect(doc.querySelector('embed')!.getAttribute('src')).toBe('about:blank');
    expect(doc.querySelector('object')!.getAttribute('data')).toBe('about:blank');
  });

  it('puts its policy first, writes in the files of the project and reaches for nothing else', async () => {
    const asked: string[] = [];
    const files = {
      text: async (path: string) => {
        asked.push(path);
        if (path.includes('missing')) throw new Error('404');
        return 'p{color:red}';
      },
      picture: async (path: string) => {
        asked.push(path);
        return 'data:image/png;base64,AA==';
      },
    };
    const page = await htmlPreviewDocument(
      '<!DOCTYPE html><html><head><title>x</title><link rel="stylesheet" href="a.css" media="print">' +
        '<link rel="stylesheet" href="missing.css"><link rel="stylesheet" href="https://example.com/b.css">' +
        '</head><body><img src="img/l.png" srcset="x 2x"><img src="https://example.com/t.png">' +
        '<a href="/api/x" target="_top">out</a><a href="#in">in</a></body></html>',
      'site/index.html',
      files,
    );
    expect(asked).toEqual(['site/a.css', 'site/missing.css', 'site/img/l.png']);
    expect(page).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy"/);
    expect(page).toContain("default-src 'none'");
    expect(page).toContain('<style media="print">p{color:red}</style>');
    expect(page).toContain('<img src="data:image/png;base64,AA==">');
    expect(page).toContain('<base target="_blank">');
    expect(page).toContain(
      '<a target="_blank" href="/api/x" target="_top">out</a><a target="_blank" href="#in">in</a>',
    );
  });

  it('keeps a stylesheet inside its element and leaves what it cannot read', async () => {
    const page = await htmlPreviewDocument(
      "<LINK href=a.css rel='alternate stylesheet'><picture><source srcset=b.webp><img alt='x' src='b.png'/></picture>",
      'index.html',
      {
        text: async () => 'p{}</style><p>out',
        picture: async () => {
          throw new Error('404');
        },
      },
    );
    expect(page).toContain('<style>p{}<\\/style><p>out</style>');
    expect(page).toContain("<picture><source><img alt='x' src='b.png'/></picture>");
  });

  it('stays quick on odd input', async () => {
    const files = { text: async () => '', picture: async () => '' };
    const start = performance.now();
    for (const s of ['<div>', '<a ', '<a "', '<img src=', '<link rel="', '<a href=x target=y>', '<'])
      await htmlPreviewDocument(s.repeat(Math.ceil(900_000 / s.length)), 'i.html', files);
    expect(performance.now() - start).toBeLessThan(3_000);
  });

  it('stops taking in files at a bound', async () => {
    let read = 0;
    const picture = async () => {
      read++;
      return 'x'.repeat(1_000_000);
    };
    const page = await htmlPreviewDocument('<img src="a.png">'.repeat(500), 'i.html', {
      text: picture,
      picture,
    });
    expect(read).toBe(40);
    expect(page.length).toBeLessThan(15_100_000);
  });

  it('shows in a frame with every permission off', async () => {
    const { container } = await show('index.html', '<h1>Hi</h1><script>parent.pwned = 1</script>');
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('src')).toBeNull();
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/projects/p1/code?view=preview');
  });
});

describe('the other previews', () => {
  it('shows an SVG only as a picture in a shut frame', async () => {
    const source = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const { container } = await show('a.svg', source);
    expect(container.querySelector('svg, script')).toBeNull();
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toBe(svgPreviewDocument(source));
    expect(svgPreviewDocument(source)).toContain(`<img alt="" src="data:image/svg+xml;`);
    expect(svgPreviewDocument(source)).not.toMatch(/<svg|<script/);
    expect(svgPreviewDocument('\ud800')).toContain('%EF%BF%BD');
    expect(isSvgDrawing('plain text')).toBe(false);
  });

  it.each([
    ['a,b\n1,"x, ""y""\nz"\n', 'a.csv', [['a', 'b'], ['1', 'x, "y"\nz']]], // prettier-ignore
    ['\ufeffa;b,c;d\r\n1;2\r\n\r\n', 'a.csv', [['a', 'b,c', 'd'], ['1', '2']]], // prettier-ignore
    ['a\tb\n,\t', 'a.tsv', [['a', 'b'], [',', '']]], // prettier-ignore
    ['a,b\n"open', 'a.csv', [['a', 'b'], ['open']]], // prettier-ignore
  ])('reads %j', (source, path, rows) => {
    expect(parseTable(source, path)).toEqual(rows);
  });

  it('draws a table as text, and only the first part of a huge one', async () => {
    const { container } = await show('a.csv', `a,b\n<b>x</b>,2\n${'1,2\n'.repeat(2_000)}`);
    expect(container.querySelector('td')?.textContent).toBe('<b>x</b>');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(500);
    expect(container.textContent).toContain('The first 500 of 2001 rows.');

    const wide = await show('b.csv', `${','.repeat(900)}\n`.repeat(1_000));
    expect(wide.container.querySelectorAll('td, th').length).toBeLessThanOrEqual(20_100);
    expect(wide.container.textContent).toContain('The first 100 of 901 columns.');
    expect(wide.container.textContent).toContain('The first 200 of 999 rows.');
  });

  it('says when a file is empty or too large', async () => {
    expect((await show('a.csv', ' \n')).container.textContent).toBe('This file is empty.');
    const { container } = await show('a.md', 'x'.repeat(maxPreviewChars('markdown') + 1));
    expect(container.textContent).toBe('This file is too large for a preview.');
  });

  it('opens the files and headings a Markdown file links to', async () => {
    const { container, onOpenFile } = await show(
      'docs/a.md',
      '[b **bold**](../b.md#part) [far](https://example.com) [top](#the-top)\n\n# The top',
    );
    expect(container.querySelectorAll('a')).toHaveLength(1);
    await click(getButton('b bold', container));
    expect(onOpenFile).toHaveBeenCalledExactlyOnceWith('b.md');
    const heading = container.querySelector('h3')!;
    heading.scrollIntoView = vi.fn();
    await click(getButton('top', container));
    expect(heading.scrollIntoView).toHaveBeenCalled();
    expect(onOpenFile).toHaveBeenCalledTimes(1);
  });
});

describe('a PDF', () => {
  const showBinary = async (path: string, pdfViewerEnabled: boolean) => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { configurable: true, value: pdfViewerEnabled });
    const tab = { path, content: '', savedContent: '', loading: false, binary: true, sizeBytes: 9 };
    const { container } = await renderDom(
      createElement(CodeExplorerStage, {
        projectId: 'p1',
        projectSlug: 'p1',
        targetId: 'main',
        tabs: [tab],
        activePath: path,
        activeTab: tab,
        onSelectTab: vi.fn(),
        onCloseTabs: vi.fn(),
        onOpenLinkedFile: vi.fn(),
        onChangeActiveContent: vi.fn(),
        saving: false,
        onSaveActiveFile: vi.fn(),
        onDeleteFile: vi.fn(),
        themeMode: 'dark',
        onAskAgent: vi.fn(),
      }),
    );
    return container;
  };

  it('opens only in a tab of its own that cannot reach this one', async () => {
    const container = await showBinary('docs/a.pdf', true);
    expect(container.querySelector('iframe, embed, object')).toBeNull();
    const links = container.querySelectorAll('a[target="_blank"]');
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent?.trim()).toBe('Open in new tab');
    expect(links[0]!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[0]!.getAttribute('href')).toBe(
      '/api/projects/p1/files/download?targetId=main&path=docs%2Fa.pdf&inline=1',
    );
  });

  it('is only downloaded where the browser has no reader, like other binary files', async () => {
    expect((await showBinary('a.pdf', false)).querySelector('a[target="_blank"]')).toBeNull();
    expect((await showBinary('a.zip', true)).querySelector('a[target="_blank"]')).toBeNull();
  });
});
