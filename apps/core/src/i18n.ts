import { type Catalog, type Language, LANGUAGES, messageTranslator } from '@emberline/protocol';
import tr from '@emberline/protocol/i18n/tr';
import type { Db } from './db/index.js';
import { getFactorySettings } from './factory/settings.js';

/**
 * Core writes its messages in English and the web app translates them. Only what leaves without the
 * web app, such as a notification, is translated here, into the language chosen in Settings.
 */
const CATALOGS: Record<Exclude<Language, 'en'>, Catalog> = { tr };

/** A language by the name its speakers use, for a model that is told to write in it. */
export const languageName = (language: Language): string =>
  LANGUAGES.find((l) => l.id === language)?.label ?? language;

/** Starts the line in which an agent names its commit, where the task's title is in another language. */
export const COMMIT_LINE = 'Commit: ';
export const COMMIT_EXAMPLE = 'Add a reset button';

/**
 * What an agent is told where the interface is not in English, so that a person reads one language:
 * its answers stand among Emberline's own texts. Null for English, which agents write anyway.
 */
export const writingInstruction = (language: Language): string | null =>
  language === 'en'
    ? null
    : `The person reads Emberline in ${languageName(language)}. Write what they read in that language: your answers, questions, summaries, blockers and findings, and the titles and descriptions of tasks you propose. Code, comments, commit messages and documentation stay in the language the project uses, English when it has none yet. When you finish a change to the code, say in one line of its own what it does, as a commit subject in English, or in the language of the code's comments if that is another one, whatever language this task, your answers and older commits are in. It has at most 60 characters, without a type or a task key: \`${COMMIT_LINE}${COMMIT_EXAMPLE}\`. It belongs at the end of your last message, or of the handoff note if you hand one over. Names, ids and headings you are asked for stay exactly as given.`;

/** All of them, to tell what Emberline added to a prompt. */
export const WRITING_INSTRUCTIONS: readonly string[] = LANGUAGES.flatMap(
  ({ id }) => writingInstruction(id) ?? [],
);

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
