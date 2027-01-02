import { MIN_PASSWORD_LENGTH } from '@emberline/protocol';
import { hash } from '@node-rs/argon2';
import { type Db, getSetting, setSetting } from '../db/index.js';

export const PASSWORD_KEY = 'auth.passwordHash';
/** False: a browser on the home network gets in without the password. */
export const ASK_AT_HOME_KEY = 'auth.askAtHome';
/** When a password reset opened the page to choose one again. */
export const SETUP_OPENED_KEY = 'auth.setupOpenedAt';
/**
 * How long a visitor can choose the first password after core started, or after a reset: an install
 * that was forgotten half done is not there for the taking.
 */
export const SETUP_OPEN_MS = 60 * 60_000;

export const setupOpen = (db: Db, startedAt: number, now = Date.now()): boolean =>
  now - Math.max(startedAt, getSetting<number>(db, SETUP_OPENED_KEY) ?? 0) < SETUP_OPEN_MS;

/**
 * Sets the password of EMBERLINE_INITIAL_PASSWORD, when there is none yet: from then on it is changed
 * in Emberline, and the variable is not looked at again. `too_short` leaves it to the browser.
 */
export async function setInitialPassword(
  db: Db,
  password: string | undefined,
): Promise<'set' | 'too_short' | 'not_needed'> {
  if (!password || getSetting<string>(db, PASSWORD_KEY) !== undefined) return 'not_needed';
  if (password.length < MIN_PASSWORD_LENGTH) return 'too_short';
  setSetting(db, PASSWORD_KEY, await hash(password));
  return 'set';
}
