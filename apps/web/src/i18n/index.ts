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

const STORAGE_KEY = 'emberline.language';
/** Set when the language was picked before signing in, so the server does not know it yet. */
const UNSAVED_KEY = 'emberline.language.unsaved';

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

/** Remembers `next` for this browser and opens the page again in it. */
export function switchLanguage(next: Language, savedOnServer: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
    if (savedOnServer) localStorage.removeItem(UNSAVED_KEY);
    else localStorage.setItem(UNSAVED_KEY, '1');
  } catch {
    return; // Without storage the page would come back in the old language.
  }
  window.location.reload();
}

/**
 * Settles the browser's language with the server's once signed in: one picked on the sign-in page is
 * saved with `save`; a browser that never picked one takes the server's.
 */
export function syncLanguage(server: Language, save: (language: Language) => Promise<unknown>): void {
  if (stored(UNSAVED_KEY)) {
    save(language).then(
      () => localStorage.removeItem(UNSAVED_KEY),
      () => undefined, // Tried again on the next visit.
    );
  } else if (stored(STORAGE_KEY) === null && server !== language) switchLanguage(server, true);
}
