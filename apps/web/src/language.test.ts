// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The module as a page in `stored` language loads it; the language is fixed while a page is open. */
async function pageIn(stored: string | null) {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  if (stored) localStorage.setItem('emberline.language', stored);
  return await import('./i18n');
}

const reload = vi.fn();
beforeEach(() => {
  vi.spyOn(window.location, 'reload').mockImplementation(reload);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  reload.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  document.body.replaceChildren();
});

describe('the language of the interface', () => {
  it('is English without a choice, and with one it does not know', async () => {
    for (const stored of [null, 'xx']) {
      const { language, t, tServer } = await pageIn(stored);
      expect(language).toBe('en');
      expect(t('Saved {key} to the Backlog.', { key: 'T-1' })).toBe('Saved T-1 to the Backlog.');
      expect(tServer('no such run')).toBe('no such run');
      expect(document.documentElement.lang).toBe('en');
    }
  });

  it('writes short token counts with its own decimal sign', async () => {
    const counts = async (stored: string | null) => {
      await pageIn(stored);
      const { formatTokensCompact } = await import('./components/quota/QuotaUsageDetails');
      return [999, 1_500, 4_321_000, 1_234_000_000].map(formatTokensCompact);
    };
    expect(await counts(null)).toEqual(['999', '1.5K', '4.32M', '1.23B']);
    expect(await counts('tr')).toEqual(['999', '1,5K', '4,32M', '1,23B']);
  });

  it("leaves an agent's own words about a check alone", async () => {
    const { tServer } = await pageIn('tr');
    const { checkSummary } = await import('./runBrowser');
    const { UNSEEN_CHECK_SUMMARY } = await import('@emberline/protocol');
    const own = 'I signed in with the test account "anna" and saw the orders.';
    expect(tServer(own)).not.toBe(own); // Why it needs a rule: a text of the catalog fits it.
    expect(checkSummary({ summary: own })).toBe(own);
    expect(checkSummary({ summary: UNSEEN_CHECK_SUMMARY })).toContain('tarayıcı');
  });

  it('says the state of a pull request and its checks', async () => {
    const said = async (stored: string | null) => {
      await pageIn(stored);
      const { pullRequestLabel } = await import('./pullRequestLabel');
      return [
        pullRequestLabel({ provider: 'github', number: 7, state: 'open', ciStatus: 'failure' }),
        pullRequestLabel({ provider: 'gitlab', number: 8, state: 'merged', ciStatus: 'success' }),
        pullRequestLabel({ provider: 'github', number: 9, state: 'closed', ciStatus: 'unknown' }),
      ];
    };
    expect(await said(null)).toEqual([
      'Pull request 7, open, CI failed',
      'Merge request 8, merged, CI passed',
      'Pull request 9, closed',
    ]);
    expect(await said('tr')).toEqual([
      'Pull request 7, açık, CI başarısız',
      'Merge request 8, birleştirildi, CI başarılı',
      'Pull request 9, kapalı',
    ]);
  });

  it('translates texts, words with a context, elements and messages of core', async () => {
    const { language, t, tx, tServer, fold } = await pageIn('tr');
    expect(language).toBe('tr');
    expect(document.documentElement.lang).toBe('tr');
    expect(t('Settings')).toBe('Ayarlar');
    expect(t('A text nobody translated')).toBe('A text nobody translated');
    expect(tServer('no such run')).toBe('böyle bir çalıştırma yok');
    const link = tx('Global persona routing, <link>Change them in Settings</link>', {
      link: createElement('a', { href: '/settings' }),
    });
    expect(renderToStaticMarkup(link as never)).toBe(
      'Genel rol yönlendirmesi, <a href="/settings">Ayarlar&#x27;dan değiştirin</a>',
    );
    expect(fold('Çalıştırma')).toBe(fold('calistirma'));
  });

  it('translates why a run is held and what its checks found, as core words them', async () => {
    const { tServer } = await pageIn('tr');
    expect(tServer('1 finding')).toBe('1 bulgu');
    expect(tServer('11 findings')).toBe('11 bulgu');
    const { Verdict } = await import('./components/review/Verdict');
    const { HOLD_LABELS, BROWSER_CHECK_HOLDS } = await import('@emberline/protocol');
    for (const label of [...Object.values(HOLD_LABELS), ...BROWSER_CHECK_HOLDS]) {
      const html = renderToStaticMarkup(
        createElement(Verdict, {
          run: { id: 'r1', predecessorRunId: null },
          check: {
            runId: 'r1',
            state: 'blocked',
            target: 'main',
            reasons: [{ code: 'held', text: `${label}.` }],
            canForce: true,
            checks: [],
            undo: null,
            reviewedAt: null,
          },
          blocking: [],
          busy: false,
          onOpenComment: () => {},
          onVerifyCarried: () => {},
          actions: null,
        }),
      );
      expect(html).not.toContain(label);
      expect(html).toContain(`${tServer(label)}.`);
    }
  });

  it('translates what the audit found, and leaves the output of a command alone', async () => {
    await pageIn('tr');
    const { CheckSummary } = await import('./components/review/CheckSummary');
    const html = (id: 'hygiene' | 'build') =>
      renderToStaticMarkup(
        createElement(CheckSummary, {
          checks: [
            {
              id,
              state: 'failed',
              summary: '2 findings',
              output:
                'src/a.ts:1: Type safety bypassed with `any`.\nb.ts:12: Skipped or unimplemented test committed.',
              fixPrompt: null,
            },
          ],
          onFix: null,
        }),
      );
    expect(html('hygiene')).toContain('src/a.ts:1: `any` ile tip güvenliği atlanmış.\nb.ts:12: ');
    expect(html('hygiene')).not.toContain('committed');
    expect(html('build')).toContain('src/a.ts:1: Type safety bypassed with `any`.');
  });

  it('is remembered and the page opens again when one is picked', async () => {
    const { switchLanguage } = await pageIn(null);
    switchLanguage('tr', true);
    expect(localStorage.getItem('emberline.language')).toBe('tr');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('picked before signing in becomes the setting once signed in, only from that tab', async () => {
    (await pageIn(null)).switchLanguage('tr', false);
    vi.resetModules();
    const { syncLanguage } = await import('./i18n');
    const save = vi.fn(async () => undefined);
    expect(syncLanguage('en', save)).toBe(false);
    expect(save).toHaveBeenCalledWith('tr');
    await vi.waitFor(() => expect(sessionStorage.length).toBe(0));
    expect(reload).toHaveBeenCalledTimes(1);

    // Picked, but the tab was closed without signing in: the setting counts.
    (await pageIn(null)).switchLanguage('tr', false);
    sessionStorage.clear();
    vi.resetModules();
    save.mockClear();
    (await import('./i18n')).syncLanguage('en', save);
    expect(save).not.toHaveBeenCalled();
    expect(localStorage.getItem('emberline.language')).toBe('en');
  });

  it('follows Settings when the page is opened, also in a browser that had another language', async () => {
    for (const before of [null, 'en']) {
      reload.mockClear();
      expect((await pageIn(before)).syncLanguage('tr', vi.fn())).toBe(false);
      expect(localStorage.getItem('emberline.language')).toBe('tr');
      expect(reload).toHaveBeenCalledTimes(1);
    }
  });

  it('asks for a reload instead when the page is in use', async () => {
    const { syncLanguage } = await pageIn('en');
    expect(syncLanguage('en', vi.fn())).toBe(false);
    expect(syncLanguage('tr', vi.fn())).toBe(true);
    expect(localStorage.getItem('emberline.language')).toBe('tr');
    expect(syncLanguage('en', vi.fn())).toBe(false);

    const typed = await pageIn('en');
    const field = document.createElement('textarea');
    document.body.append(field);
    field.value = 'Half a sentence';
    field.focus();
    expect(typed.syncLanguage('tr', vi.fn())).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads again and again', async () => {
    // Its texts did not load, so the page is in English although Turkish is stored.
    const { syncLanguage } = await pageIn(null);
    localStorage.setItem('emberline.language', 'tr');
    expect(syncLanguage('tr', vi.fn())).toBe(true);

    const blocked = await pageIn(null);
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(blocked.syncLanguage('tr', vi.fn())).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
