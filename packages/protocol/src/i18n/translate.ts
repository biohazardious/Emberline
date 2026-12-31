/**
 * Translation of the texts people read. The English text in the source is the key: a language is a
 * catalog from English text to its translation, and a text a catalog lacks stays in English. Texts
 * with values name them in braces, e.g. `Saved {key}`.
 */
import { z } from 'zod';

/** The languages of the interface. To add one, see docs/TRANSLATING.md. */
export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'tr', label: 'Türkçe' },
] as const;
export const Language = z.enum(['en', 'tr']);
export type Language = z.infer<typeof Language>;
export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * A translation with one form per plural category of the language (`Intl.PluralRules`), chosen by the
 * value called `by`. Turkish needs none: a noun after a number stays singular.
 */
export type PluralForms = { by: string; other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
export type Catalog = Readonly<Record<string, string | PluralForms>>;

export type TextValue = string | number | null | undefined;
export type TextValues = Readonly<Record<string, TextValue>>;

const PLACEHOLDER = /\{(\w+)\}/g;

/** Fills in `{name}` from `values`; braces that name no value stay as they are. */
export function fillIn(text: string, values: TextValues | undefined): string {
  if (!values) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name] ?? '') : whole,
  );
}

/** The translated text with its placeholders still in it. */
export function lookUp(
  catalog: Catalog,
  language: Language,
  text: string,
  values?: Readonly<Record<string, unknown>>,
): string {
  const entry = Object.hasOwn(catalog, text) ? catalog[text] : undefined;
  if (entry === undefined) return text;
  if (typeof entry === 'string') return entry;
  return entry[new Intl.PluralRules(language).select(Number(values?.[entry.by]))] ?? entry.other;
}

interface Pattern {
  key: string;
  names: string[];
  regex: RegExp;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The catalog's texts that hold values, those with the most fixed text first. */
function patternsOf(catalog: Catalog): Pattern[] {
  const fixed = (key: string) => key.replace(PLACEHOLDER, '').length;
  return Object.keys(catalog)
    .filter((key) => key.search(PLACEHOLDER) >= 0 && /[A-Za-z]{2}/.test(key.replace(PLACEHOLDER, '')))
    .sort((a, b) => fixed(b) - fixed(a))
    .map((key) => {
      const names: string[] = [];
      let source = '';
      let from = 0;
      for (const match of key.matchAll(PLACEHOLDER)) {
        // `n` is a number: a text that starts with one must not take in the words before it.
        source += `${escapeRegex(key.slice(from, match.index))}(${match[1] === 'n' ? '\\d+' : '[\\s\\S]*?'})`;
        names.push(match[1]!);
        from = match.index + match[0].length;
      }
      return { key, names, regex: new RegExp(`^${source}${escapeRegex(key.slice(from))}$`) };
    });
}

/**
 * Values that are themselves messages of Emberline's, not something a person or agent wrote; a `list`
 * is names that can end in "and 3 more".
 */
const MESSAGE_VALUE = /^(error|message|reason|detail|problem|hint|note|list)\d*$/;

/** Whether a message's value with this name is translated too. */
export const holdsMessage = (name: string): boolean => MESSAGE_VALUE.test(name);
const SENTENCE_END = /(?<=[.!?]) (?=["'A-Z{])/;
const REMEMBERED = 500;
/** Longer than any message with its values; matching a longer text with every pattern would take long. */
const LONGEST = 4_000;

/**
 * Translates a finished English message, such as one core made or stored earlier. Its values are
 * already filled in, so it is matched against the catalog's texts; several sentences are translated
 * one by one, and only when all of them are known. An unknown message stays in English.
 */
export function messageTranslator(catalog: Catalog, language: Language): (message: string) => string {
  let patterns: Pattern[] | undefined;
  const known = new Map<string, string | null>();

  const one = (message: string): string | null => {
    if (Object.hasOwn(catalog, message)) return lookUp(catalog, language, message);
    if (message.length > LONGEST) return null;
    patterns ??= patternsOf(catalog);
    for (const { key, names, regex } of patterns) {
      const match = regex.exec(message);
      if (!match) continue;
      const values: Record<string, string> = {};
      names.forEach((name, i) => {
        const value = match[i + 1]!;
        if (!holdsMessage(name)) values[name] = value;
        // Each part of "one; two; and 3 more" by itself, or the first pattern takes in the rest.
        else if (name.startsWith('list')) values[name] = pieces(value, /; /, '; ', one) ?? translate(value);
        else values[name] = translate(value);
      });
      return fillIn(lookUp(catalog, language, key, values), values);
    }
    return null;
  };

  type Known = (message: string) => string | null;
  const pieces = (message: string, separator: RegExp, join: string, known: Known): string | null => {
    const parts = message.split(separator);
    if (parts.length < 2) return null;
    const done = parts.map((part) => (part.trim() === '' ? part : known(part)));
    return done.includes(null) ? null : done.join(join);
  };
  const line: Known = (message) => one(message) ?? pieces(message, SENTENCE_END, ' ', one);

  function translate(message: string): string {
    if (!/[A-Za-z]{2}/.test(message)) return message;
    let result = known.get(message);
    if (result === undefined) {
      result = line(message) ?? pieces(message, /\n/, '\n', line);
      if (known.size >= REMEMBERED) known.clear();
      known.set(message, result);
    }
    return result ?? message;
  }
  return translate;
}
