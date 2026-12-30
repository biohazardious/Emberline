/**
 * Whether an answer is in a language the person did not choose. Small models take up the language of a
 * project or of an earlier answer whatever they are told, so the answer is looked at as well.
 */
import type { Language } from '@emberline/protocol';

/** Small words that stand in almost every sentence of a language and in hardly any of the others here. */
const SMALL_WORDS = {
  en: 'the and with this that you your is are of it not will which',
  tr: 've bir için bu ile olarak değil var veya daha sonra hangi şu gibi yoksa mı mi',
  de: 'der das und ist nicht für mit wird eine einen einem werden oder auf ich sie dem den ein zu kann dass bei damit',
  fr: 'le les des est une dans avec vous je sur et que qui pas du sont',
  es: 'el los las una para con por está del que se su y usted',
  it: 'il che una con sono della di non gli questo si è',
  nl: 'het een van niet voor zijn wordt dat ik wordt naar ook',
  pt: 'não uma para com você os em ao é são que',
} as const;
type Known = keyof typeof SMALL_WORDS;

const LISTS = Object.entries(SMALL_WORDS).map(
  ([id, words]) => [id as Known, new Set(words.split(' '))] as const,
);

/** Fewer words than this do not show which language a person writes in: "gitea pipeline". */
const WORDS_OF_A_LANGUAGE = 5;
/** So many small words of another language are no name and no quotation any more. */
const FOREIGN_FROM = 3;

/** Without code, addresses and quotations, which keep their own language. */
const wordsOf = (text: string): string[] =>
  text
    .replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+|"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]/g, ' ')
    .toLocaleLowerCase('en')
    .match(/\p{L}+/gu) ?? [];

const countsOf = (text: string): Record<Known, number> => {
  const words = wordsOf(text);
  return Object.fromEntries(
    LISTS.map(([id, list]) => [id, words.filter((word) => list.has(word)).length]),
  ) as Record<Known, number>;
};

export const tooShortForALanguage = (text: string): boolean => wordsOf(text).length < WORDS_OF_A_LANGUAGE;

const LANGUAGE_NAMES =
  /(?<!\p{L})(?:english|englisch|ingilizce|anglais|inglés|turkish|türkisch|türkçe|german|deutsch|almanca|french|français|französisch|fransızca|spanish|español|spanisch|ispanyolca|italian|italiano|italienisch|italyanca|dutch|nederlands|portuguese|português)/iu;

/** The person speaks of a language, perhaps to be answered in it: what they get is left as it is then. */
export const namesALanguage = (text: string): boolean => LANGUAGE_NAMES.test(text);

/** True when a part of the answer is in neither the language of the interface nor the person's message. */
export function inAnotherLanguage(answer: string, language: Language, message: string): boolean {
  const counts = countsOf(answer);
  const said = tooShortForALanguage(message) ? null : countsOf(message);
  const most = said && Math.max(...Object.values(said));
  return LISTS.some(
    ([id]) =>
      id !== language &&
      counts[id] >= FOREIGN_FROM &&
      // One sentence of it among many is a quotation, a third of them is not.
      counts[id] * 3 >= counts[language] &&
      !(said && most && said[id] === most),
  );
}
