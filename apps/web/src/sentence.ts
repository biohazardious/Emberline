import { language } from './i18n';

/** A name that never takes a capital, such as `github.com` or `feature/login`. */
const NAME_FIRST = /^\S*\w[./_:@]\w/;

/**
 * A message of core as a sentence: first letter capital, one final stop. It keeps its first letter when
 * it opens with a host, a path or `name` (a branch), which are written exactly as they are.
 */
export function asSentence(message: string, name?: string | null): string {
  const text = message.trim();
  if (!text) return text;
  const named =
    NAME_FIRST.test(text) ||
    (name && text.startsWith(name) && !/^[\p{L}\d_./-]/u.test(text.slice(name.length)));
  const said = named ? text : text.charAt(0).toLocaleUpperCase(language) + text.slice(1);
  return /[.!?]$/.test(said) ? said : `${said}.`;
}
