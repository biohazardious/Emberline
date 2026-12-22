/**
 * Prints the interface texts a language does not translate yet, one per line as JSON:
 * `node scripts/i18n/missing.ts tr`. See docs/TRANSLATING.md.
 */
import type { Catalog } from '../../packages/protocol/src/i18n/translate.js';
import { interfaceTexts } from './texts.ts';

const language = process.argv[2];
if (!language || !/^[a-z]{2}(-[A-Za-z]+)?$/.test(language)) {
  console.error('Usage: node scripts/i18n/missing.ts <language>, for example tr');
  process.exit(2);
}

const catalogOf = async (file: string) =>
  ((await import(new URL(file, import.meta.url).href)) as { default: Catalog }).default;
const translated = {
  ...(await catalogOf(`../../packages/protocol/src/i18n/${language}.ts`)),
  ...(await catalogOf(`../../apps/web/src/i18n/${language}.ts`)),
};
const missing = [...interfaceTexts()].filter((text) => !Object.hasOwn(translated, text));
for (const text of missing) console.log(JSON.stringify(text));
console.error(missing.length === 0 ? 'Nothing is missing.' : `${missing.length} missing.`);
