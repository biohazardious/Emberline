/** Passwords and keys a person typed into the chat: they are taken out before the message is stored. */
import { HIDDEN_SECRET } from '@emberline/protocol';
import { maskSecrets } from '../secrets/patterns.js';

/** Such an address is itself the password: whoever has it can post there. */
const WEBHOOKS =
  /https:\/\/(?:(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks|hooks\.slack\.com\/(?:services|workflows|triggers)|[a-z0-9.-]+\.webhook\.office\.com)\/[^\s"'<>]+/gi;
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g;
const NAMES =
  'pass(?:word|wort|phrase|code)|token|secret|credential|api[ _-]?key|access[ _-]?key|pat|parola|şifre|sifre|jeton|anahtar';
/** The message is about one; only then a long code in it is taken for one. */
const ABOUT_ONE = new RegExp(`(?<!\\p{L})(?:${NAMES})`, 'iu');
/** `password: x`, `the token is x`, `şifrem x`: the word right after the name. */
const NAMED = new RegExp(
  `((?<!\\p{L})(?:${NAMES})\\p{L}*['’]?\\p{L}*\\s*(?:(?:is|as|to|şu|su|olarak)\\s+|[:=]\\s*|\\s))(["'\`]?)([^\\s"'\`]{8,})`,
  'giu',
);
/** A password may be a plain word or a number: `password: x` is enough for one, `the password is 123456` too. */
const PASSWORD =
  /((?<!\p{L})(?:pass(?:word|wort|phrase|code)|parola|şifre|sifre)\p{L}*(?:\s+\p{L}+){0,4}?\s*)([:=]\s*|(?:is|şu|su)\s+(?=\S*\d))(["'`]?)([^\s"'`]{6,})/giu;
/** Code or an error that only speaks of one. */
const CODE =
  /^(?:undefined|string|required|missing|invalid|boolean|process\.|import\.|env[.(]|os\.|[$<[({*])/i;
const LONG_CODE = /(?<![\w./:@+=-])[\w+=-]{20,}(?![\w/@+=-]|\.\w)/g;

const digits = (text: string): number => text.replace(/\D/g, '').length;
/** A public key, a checksum, an address, a path or a task's key is no secret. */
const harmless = (word: string): boolean =>
  /^(?:ssh-|ecdsa-|sk-(?:ssh|ecdsa)|AAAA|sha\d|[a-z][a-z0-9+.-]*:\/\/|\[secret\])/i.test(word) ||
  /^[A-Z][A-Z0-9]*-\d+\W*$/.test(word) ||
  /^[a-f0-9]{64}\W*$/i.test(word) ||
  /[\w-]\/[\w-]/.test(word);
/** Words joined by hyphens or underscores are a name. */
const isName = (word: string): boolean => word.split(/[-_]/).every((part) => part.length <= 12);

export function hideTypedSecrets(text: string, known: readonly string[]): string {
  const out = maskSecrets(text, known).replace(WEBHOOKS, HIDDEN_SECRET).replace(JWT, HIDDEN_SECRET);
  if (!ABOUT_ONE.test(out)) return out;
  return out
    .replace(PASSWORD, (all: string, name: string, sep: string, quote: string, word: string) =>
      harmless(word) || CODE.test(word) ? all : `${name}${sep}${quote}${HIDDEN_SECRET}`,
    )
    .replace(NAMED, (all: string, name: string, quote: string, word: string) =>
      harmless(word) || digits(word) === 0 || !/\p{L}/u.test(word) ? all : `${name}${quote}${HIDDEN_SECRET}`,
    )
    .replace(LONG_CODE, (word) =>
      harmless(word) || isName(word) || digits(word) < 3 ? word : HIDDEN_SECRET,
    );
}
