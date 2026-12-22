import { type Catalog, type Language, messageTranslator } from '@emberline/protocol';
import tr from '@emberline/protocol/i18n/tr';
import type { Db } from './db/index.js';
import { getFactorySettings } from './factory/settings.js';

/**
 * Core writes its messages in English and the web app translates them. Only what leaves without the
 * web app, such as a notification, is translated here, into the language chosen in Settings.
 */
const CATALOGS: Record<Exclude<Language, 'en'>, Catalog> = { tr };

const translators = new Map<Language, (message: string) => string>();

export interface Speaker {
  /** The message in the chosen language; one the catalog lacks stays in English. */
  say: (message: string) => string;
  /** For times and dates; undefined keeps the server's own format. */
  locale: string | undefined;
}

export function speakerOf(db: Db): Speaker {
  const { language } = getFactorySettings(db);
  if (language === 'en') return { say: (message) => message, locale: undefined };
  let say = translators.get(language);
  if (!say) {
    say = messageTranslator(CATALOGS[language], language);
    translators.set(language, say);
  }
  return { say, locale: language };
}
