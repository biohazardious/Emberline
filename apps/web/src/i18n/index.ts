/**
 * The interface's language. `t` takes the English text itself; see docs/TRANSLATING.md.
 *
 * The language is fixed while a page is open: this module waits for the catalog before any module
 * that imports it runs, so `t` also works in constants, and choosing another language reloads.
 */
import {
  type Catalog,
  DEFAULT_LANGUAGE,
  fillIn,
  Language,
  lookUp,
  messageTranslator,
  type TextValues,
} from '@emberline/protocol';
import { cloneElement, createElement, Fragment, isValidElement, type ReactNode } from 'react';

/** This browser's copy of the language in Settings: for the first paint and the sign-in page. */
const STORAGE_KEY = 'emberline.language';
/**
 * Set for this tab when the language was picked on the sign-in page, so the server does not know it
 * yet. A pick that no sign-in follows ends with the tab.
 */
const PICKED_KEY = 'emberline.language.picked';

/** What a language needs, loaded only when it is used. English is the source text. */
const CATALOGS: Record<Exclude<Language, 'en'>, () => Promise<Catalog[]>> = {
  tr: () =>
    Promise.all([
      import('@emberline/protocol/i18n/tr').then((m) => m.default),
      import('./tr').then((m) => m.default),
    ]),
};

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Storage unavailable, or no browser (tests).
  }
}

async function load(): Promise<{ language: Language; catalog: Catalog }> {
  const wanted = Language.safeParse(stored(STORAGE_KEY));
  if (!wanted.success || wanted.data === 'en') return { language: DEFAULT_LANGUAGE, catalog: {} };
  try {
    return {
      language: wanted.data,
      catalog: Object.assign({}, ...(await CATALOGS[wanted.data]())) as Catalog,
    };
  } catch {
    return { language: DEFAULT_LANGUAGE, catalog: {} };
  }
}

const { language, catalog } = await load();
if (typeof document !== 'undefined') document.documentElement.lang = language;

export { language };

/** `text` in the interface's language, with `{name}` filled in from `values`. */
export const t = (text: string, values?: TextValues): string =>
  fillIn(lookUp(catalog, language, text, values), values);

/**
 * Like `t`, for a word that means different things in different places: `tc('state', 'Open')`. The
 * catalog's key is `state|Open`.
 */
export function tc(context: string, text: string, values?: TextValues): string {
  const key = `${context}|${text}`;
  return Object.hasOwn(catalog, key) ? t(key, values) : t(text, values);
}

/**
 * Like `t`, with elements: a value may be a node, and `<name>…</name>` in the text wraps that part in
 * the element given as `name`. Tags that name no value are plain text.
 */
export function tx(text: string, values: Readonly<Record<string, ReactNode>>): ReactNode {
  const source = lookUp(catalog, language, text, values);
  let key = 0;
  const parse = (part: string): ReactNode[] => {
    const nodes: ReactNode[] = [];
    let rest = part;
    while (rest) {
      const token = [...rest.matchAll(/\{(\w+)\}|<(\w+)>/g)].find((m) =>
        Object.hasOwn(values, m[1] ?? m[2]!),
      );
      const close = token?.[2] ? rest.indexOf(`</${token[2]}>`, token.index) : 0;
      if (!token || close < 0) break;
      if (token.index > 0) nodes.push(rest.slice(0, token.index));
      const value = values[token[1] ?? token[2]!];
      const after = token.index + token[0].length;
      if (token[2]) {
        const inner = parse(rest.slice(after, close));
        nodes.push(
          isValidElement(value)
            ? cloneElement(value, { key: key++ }, ...inner)
            : createElement(Fragment, { key: key++ }, ...inner),
        );
        rest = rest.slice(close + token[0].length + 1);
      } else {
        nodes.push(createElement(Fragment, { key: key++ }, value));
        rest = rest.slice(after);
      }
    }
    if (rest) nodes.push(rest);
    return nodes;
  };
  return createElement(Fragment, null, ...parse(source));
}

/** A finished English message from core (an error, a hold, a notice) in the interface's language. */
export const tServer: (message: string) => string =
  language === 'en' ? (message) => message : messageTranslator(catalog, language);

/** For dates and numbers: the browser's own format in English, else the interface's language. */
export const dateLocale: string | undefined = language === 'en' ? undefined : language;

/** `text` for comparing with what a person typed: lower case, and `ı`, `ş` or `é` match `i`, `s`, `e`. */
export const fold = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');

/** Opens the page again in `next`, chosen in Settings or, not `savedOnServer`, on the sign-in page. */
export function switchLanguage(next: Language, savedOnServer: boolean): void {
  try {
    if (savedOnServer) sessionStorage.removeItem(PICKED_KEY);
    else sessionStorage.setItem(PICKED_KEY, '1');
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    return; // Without storage the page would come back in the old language.
  }
  window.location.reload();
}

function pickedBeforeSignIn(): boolean {
  try {
    return sessionStorage.getItem(PICKED_KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether a reload now would take away what someone is typing. */
function typing(): boolean {
  const field = document.activeElement;
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field.value !== '';
  return field instanceof HTMLElement && field.isContentEditable;
}

let opened = false;

/**
 * Follows the language in Settings once signed in; it is the one for every device. One picked on the
 * sign-in page is chosen by a person who then signed in, so it is stored there with `save`.
 *
 * The page opens again by itself only for the first answer after it was opened, when there is nothing
 * to lose yet. Returns whether it still has to be reloaded to show the language in Settings.
 */
export function syncLanguage(server: Language, save: (language: Language) => Promise<unknown>): boolean {
  const first = !opened;
  opened = true;
  if (pickedBeforeSignIn()) {
    save(language).then(
      () => sessionStorage.removeItem(PICKED_KEY),
      () => undefined, // Tried again when the page is opened again.
    );
    return false;
  }
  // Already stored and still another language: its texts did not load, or another tab stored it.
  // Reloading by itself could go on forever.
  const known = stored(STORAGE_KEY) === server;
  if (!known) {
    try {
      localStorage.setItem(STORAGE_KEY, server);
    } catch {
      return false; // Without storage a reload would not change the language.
    }
  }
  if (server === language) return false;
  if (known || !first || typing()) return true;
  window.location.reload();
  return false;
}
