/**
 * The optional second step of a sign-in: a six-digit code from an authenticator app (TOTP, RFC 6238
 * with the usual SHA-1, 30 seconds), or one of the recovery codes, each good for one sign-in.
 * `reset-password` turns it off together with the password.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SecondStepStatus } from '@emberline/protocol';
import { type Db, deleteSetting, getSetting, setSetting } from '../db/index.js';

export const SECOND_STEP_KEY = 'auth.secondStep';

interface StoredSecondStep {
  /** Base32, sealed at rest; empty when a lost secrets key took it, and then only recovery codes work. */
  secret: string;
  /** SHA-256 of each recovery code that was not used yet. */
  recovery: string[];
  /** The time step of the last code that was taken: a code that somebody saw is not good again. */
  lastStep: number;
  since: string;
}

const STEP_MS = 30_000;
const DIGITS = 6;
const RECOVERY_CODES = 8;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

function fromBase32(text: string): Buffer {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const letter of text) {
    value = (value << 5) | ALPHABET.indexOf(letter);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 255);
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export const stepOf = (now: number): number => Math.floor(now / STEP_MS);

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
}

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The time step the code belongs to, the one before or after it included, as clocks differ; null for a wrong one. */
function matchingStep(secret: string, code: string, after: number): number | null {
  if (!secret || !/^\d{6}$/.test(code)) return null;
  const now = stepOf(Date.now());
  return [now, now - 1, now + 1].find((step) => step > after && same(codeAt(secret, step), code)) ?? null;
}

const digest = (code: string) => createHash('sha256').update(code).digest('hex');
/** As typed: without the spaces and dashes that make codes readable. */
const bare = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

/** 50 random bits each, so a plain hash is enough to store. */
const recoveryCode = () => base32(randomBytes(7)).slice(0, 10);

export const newSecret = (): string => base32(randomBytes(20));

const read = (db: Db) => getSetting<StoredSecondStep>(db, SECOND_STEP_KEY);

export const secondStepOn = (db: Db): boolean => read(db) !== undefined;

export function secondStepStatus(db: Db): SecondStepStatus {
  const stored = read(db);
  return stored
    ? { on: true, since: stored.since, recoveryCodesLeft: stored.recovery.length }
    : { on: false, since: null, recoveryCodesLeft: 0 };
}

/** Turns it on once the app shows the right code; the recovery codes are told only here. Null for a wrong code. */
export function turnOnSecondStep(db: Db, secret: string, code: string): string[] | null {
  const lastStep = matchingStep(secret, bare(code), 0);
  if (lastStep === null) return null;
  const codes = Array.from({ length: RECOVERY_CODES }, recoveryCode);
  setSetting(db, SECOND_STEP_KEY, {
    secret,
    recovery: codes.map(digest),
    lastStep,
    since: new Date().toISOString(),
  } satisfies StoredSecondStep);
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

export const turnOffSecondStep = (db: Db): void => deleteSetting(db, SECOND_STEP_KEY);

/** Whether the code is right. It is used up with that, one from the app as well as a recovery code. */
export function takeSecondStep(db: Db, typed: string): boolean {
  const stored = read(db);
  if (!stored) return true;
  const code = bare(typed);
  const step = matchingStep(stored.secret, code, stored.lastStep);
  if (step !== null) {
    setSetting(db, SECOND_STEP_KEY, { ...stored, lastStep: step });
    return true;
  }
  const hashed = digest(code);
  if (!stored.recovery.some((left) => same(left, hashed))) return false;
  setSetting(db, SECOND_STEP_KEY, { ...stored, recovery: stored.recovery.filter((left) => left !== hashed) });
  return true;
}
