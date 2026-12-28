import {
  type Catalog,
  FORGE_SCOPE_HINTS,
  HOLD_LABELS,
  LANGUAGES,
  PRESETS,
  PROJECT_TYPES,
  RUN_STATUS_LABELS,
  STACK_DIMENSIONS,
  VERSION_POLICIES,
} from '../../packages/protocol/src/index.js';
import { describe, expect, it } from 'vitest';
import {
  fillIn,
  holdsMessage,
  lookUp,
  messageTranslator,
} from '../../packages/protocol/src/i18n/translate.js';
import {
  auditMessages,
  countedTexts,
  interfaceTexts,
  type MadeText,
  mergeCheckTexts,
  messageShapes,
  placedMessages,
  recoveryTexts,
  shapeOf,
} from './texts.ts';

/** Every language but English has two catalogs: the messages of core and the texts of the web app. */
const languages = await Promise.all(
  LANGUAGES.filter(({ id }) => id !== 'en').map(async ({ id }) => ({
    id,
    messages: ((await import(`../../packages/protocol/src/i18n/${id}.ts`)) as { default: Catalog }).default,
    texts: ((await import(`../../apps/web/src/i18n/${id}.ts`)) as { default: Catalog }).default,
  })),
);

/** Texts of a catalog that core puts together from parts, so they are not written out anywhere. */
const PUT_TOGETHER = new Set([
  'Needs you: {label}',
  'Ready to review: {label}',
  'Its runs wait until {resumeAt}; other providers keep running.',
  // The last part of a list; each part of one is translated by itself.
  'and {n} more',
]);

/** How the counted texts begin that core writes for an agent or into a task, which stay in English. */
const NOT_TRANSLATED = [
  'The secret guard found ',
  'Note: the copied {} ',
  'Now {}.',
  'For each project. Now ',
  'For one project',
  '{} in all of them',
  '…and {} more. The full list is in PROJECT.md',
  '- … and {} more',
  '- and {} more file',
  ', and {} more',
  'Its endpoints, as far as ',
  '({} more ticket',
  '({} more comment',
  'Work from ',
  'Start from the current ',
  'Do not reuse its branch',
  "{} {} took origin's history",
  '{} start from the current ',
  '{} do not reuse branch',
  'Merge {} into {} (auto-resolved',
  '{} CLI {} completed.',
];

const marks = (text: string) => [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].sort();
const names = (text: string) => marks(text).filter((mark) => mark.startsWith('{'));
const forms = (entry: Catalog[string]): string[] =>
  typeof entry === 'string'
    ? [entry]
    : Object.entries(entry).flatMap(([key, text]) => (key === 'by' ? [] : [text]));
const edges = (text: string) => [/^\s*/.exec(text)![0], /\s*$/.exec(text)![0]];

describe.each(languages)('the $id catalogs', ({ id, messages, texts }) => {
  const all: Catalog = { ...messages, ...texts };
  const translate = messageTranslator(all, id);
  const byShape = new Map<string, string[]>();
  for (const key of Object.keys(all)) byShape.set(shapeOf(key), [...(byShape.get(shapeOf(key)) ?? []), key]);

  it('translate every text of the interface (node scripts/i18n/missing.ts lists what is missing)', () => {
    expect([...interfaceTexts()].filter((text) => !Object.hasOwn(all, text))).toEqual([]);
  });

  it('hold no interface text that is gone from the source', () => {
    const used = interfaceTexts();
    expect(Object.keys(texts).filter((text) => !used.has(text))).toEqual([]);
  });

  it('hold no message that core and the protocol package no longer write', () => {
    const written = messageShapes();
    expect(
      Object.keys(messages).filter((text) => !written.has(shapeOf(text)) && !PUT_TOGETHER.has(text)),
    ).toEqual([]);
  });

  /** The texts without a translation of their own, or with words in a value that stays in English. */
  const untranslated = (made: MadeText[]): MadeText[] => {
    return made.filter(({ text, worded }) => {
      return !byShape.get(text)?.some((key) => {
        const valueNames = (key.match(/\{\w+\}/g) ?? []).map((name) => name.slice(1, -1));
        const values = Object.fromEntries(valueNames.map((name) => [name, name === 'n' ? '7' : '-7']));
        return (
          valueNames.every((name, i) => !worded[i] || holdsMessage(name)) &&
          translate(fillIn(key, values)) === fillIn(lookUp(all, id, key, values), values)
        );
      });
    });
  };

  it('translate every text of the merge check and of a held run', () => {
    // A hold is its label and a full stop; the interface translates the label (review/Verdict.tsx).
    const checks = [...mergeCheckTexts(), ...auditMessages()].filter(({ text }) => text !== '{}.');
    const recovery = recoveryTexts();
    expect(checks.length).toBeGreaterThan(40);
    expect(recovery.length).toBeGreaterThan(80);
    expect(untranslated([...checks, ...recovery])).toEqual([]);
  });

  it('translate every text of core that counts something in words', () => {
    const counted = countedTexts().filter(
      ({ text }) => !NOT_TRANSLATED.some((start) => text.startsWith(start)),
    );
    expect(counted.length).toBeGreaterThan(30);
    expect(untranslated(counted)).toEqual([]);
  });

  it('translate every form of a message, and the words its values bring', () => {
    const inUse = placedMessages().filter(({ texts }) => texts.some(({ text }) => byShape.has(text)));
    expect(inUse.length).toBeGreaterThan(400);
    const missing = inUse.flatMap(({ at, texts, says }) =>
      untranslated([...texts, ...says.map((text) => ({ text, worded: [] }))]).map((made) => ({
        at,
        ...made,
      })),
    );
    expect(missing.filter(({ text }) => !NOT_TRANSLATED.some((start) => text.startsWith(start)))).toEqual([]);
  });

  it('translate the fixed labels the interface takes from the protocol package', () => {
    const labels = [
      ...Object.values(RUN_STATUS_LABELS),
      ...Object.values(HOLD_LABELS),
      ...Object.values(FORGE_SCOPE_HINTS),
      ...PROJECT_TYPES.map((type) => type.description),
      ...VERSION_POLICIES.flatMap((policy) => [policy.label, policy.hint]),
      ...PRESETS.flatMap((preset) => [preset.description, preset.bestFor, preset.tradeoff]),
      ...STACK_DIMENSIONS.flatMap((dimension) => [
        dimension.label,
        ...dimension.options.map((option) => option.bestFor),
      ]),
    ];
    expect(labels.filter((label) => label && !Object.hasOwn(all, label))).toEqual([]);
  });

  it('keep the values, the tags and the spaces at both ends of each text', () => {
    const broken = Object.entries(texts).flatMap(([key, entry]) => {
      const text = key.replace(/^[a-z][\w ]*\|/, '');
      return forms(entry)
        .filter((form) => `${marks(form)}` !== `${marks(text)}` || `${edges(form)}` !== `${edges(text)}`)
        .map((form) => ({ key, form }));
    });
    expect(broken).toEqual([]);
  });

  it('use in a message only the values it names, each once in the English text', () => {
    const broken = Object.entries(messages).filter(([key, entry]) => {
      const named: string[] = key.match(/\{\w+\}/g) ?? [];
      return (
        new Set(named).size !== named.length ||
        forms(entry).some((form) => names(form).some((name) => !named.includes(name)))
      );
    });
    expect(broken).toEqual([]);
  });
});
