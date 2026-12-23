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
import { fillIn, lookUp, messageTranslator } from '../../packages/protocol/src/i18n/translate.js';
import { auditMessages, interfaceTexts, mergeCheckTexts, messageShapes, shapeOf } from './texts.ts';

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
]);

const marks = (text: string) => [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].sort();
const names = (text: string) => marks(text).filter((mark) => mark.startsWith('{'));
const forms = (entry: Catalog[string]): string[] =>
  typeof entry === 'string'
    ? [entry]
    : Object.entries(entry).flatMap(([key, text]) => (key === 'by' ? [] : [text]));
const edges = (text: string) => [/^\s*/.exec(text)![0], /\s*$/.exec(text)![0]];

describe.each(languages)('the $id catalogs', ({ id, messages, texts }) => {
  const all: Catalog = { ...messages, ...texts };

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

  it('translate every text the merge check can answer, each as its own message', () => {
    // A hold is its label and a full stop; the interface translates the label (review/Verdict.tsx).
    const answers = [...mergeCheckTexts(), ...auditMessages()].filter((text) => text !== '{}.');
    expect(answers.length).toBeGreaterThan(40);
    const translate = messageTranslator(all, id);
    const wrong = answers.filter((text) => {
      const key = Object.keys(all).find((entry) => shapeOf(entry) === text);
      if (key === undefined) return true;
      const values = Object.fromEntries((key.match(/\w+(?=\})/g) ?? []).map((name) => [name, '7']));
      return translate(fillIn(key, values)) !== fillIn(lookUp(all, id, key, values), values);
    });
    expect(wrong).toEqual([]);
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
