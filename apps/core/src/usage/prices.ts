/**
 * What a turn costs at the providers' list prices, for runs on an API key. An estimate: discounts,
 * searches and other extras of an account are not in an agent's log. A model that is not listed has
 * no price here, rather than a guessed one.
 */
import type { Turn } from './claude-usage.js';

/** US dollars per million tokens. */
interface Rates {
  input: number;
  output: number;
  cacheRead: number;
  /** Writing to the cache, for as short as the provider offers and for an hour. */
  cacheWrite: number;
  cacheWriteHour: number;
}
interface Price extends Rates {
  /** The rates of a request whose whole prompt is longer than `tokens`. */
  over?: { tokens: number; rates: Rates };
}

const claude = (input: number, output: number, cacheRead: number): Rates => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
  cacheWriteHour: input * 2,
});
const openai = (input: number, output: number, cacheRead: number): Price => {
  const short = { input, output, cacheRead, cacheWrite: input * 1.25, cacheWriteHour: input * 1.25 };
  const long = {
    input: input * 2,
    output: output * 1.5,
    cacheRead: cacheRead * 2,
    cacheWrite: input * 2.5,
    cacheWriteHour: input * 2.5,
  };
  return { ...short, over: { tokens: 272_000, rates: long } };
};
const gemini = (input: number, output: number, cacheRead: number): Rates => ({
  input,
  output,
  cacheRead,
  cacheWrite: input,
  cacheWriteHour: input,
});

/**
 * Read on 2026-12-23 from platform.claude.com/docs/en/about-claude/pricing,
 * developers.openai.com/api/docs/pricing and ai.google.dev/gemini-api/docs/pricing (standard tier).
 */
const PRICES: Readonly<Record<string, Price>> = {
  'claude-fable-5-2': claude(8, 40, 0.2),
  'claude-fable-5-1': claude(10, 50, 0.25),
  'claude-fable-5': claude(10, 50, 1),
  'claude-opus-5-6': claude(4, 20, 0.2),
  'claude-opus-5-5': claude(4, 20, 0.2),
  'claude-opus-5': claude(5, 25, 0.5),
  'claude-opus-4-8': claude(5, 25, 0.5),
  'claude-opus-4-7': claude(5, 25, 0.5),
  'claude-opus-4-6': claude(5, 25, 0.5),
  'claude-opus-4-5': claude(5, 25, 0.5),
  'claude-sonnet-5-6': claude(2, 10, 0.1),
  'claude-sonnet-5-5': claude(2, 10, 0.1),
  'claude-sonnet-5': claude(2, 10, 0.2),
  'claude-sonnet-4-6': claude(3, 15, 0.3),
  'claude-haiku-5-5': {
    ...claude(0.1, 0.5, 0.01),
    over: { tokens: 100_000, rates: claude(0.5, 2.5, 0.05) },
  },
  'claude-haiku-4-5': claude(1, 5, 0.1),
  'gpt-6.3-astra': openai(8, 40, 0.4),
  'gpt-6.2-sol': openai(2, 10, 0.1),
  'gpt-6.1-terra': openai(1, 5, 0.05),
  'gpt-6-luna': openai(0.1, 0.5, 0.01),
  'gemini-4-carbon': gemini(4, 20, 0.2),
  'gemini-4-neon': gemini(3, 15, 0.15),
  'gemini-helium': gemini(1.5, 7.5, 0.075),
  'gemini-4-hydrogen': gemini(1.5, 7.5, 0.075),
};

/** A release date, the context size, and how hard agy lets the model think are not part of the name. */
const baseName = (model: string): string =>
  model
    .replace(/\[\w+\]$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/^(gemini-.+)-(?:minimal|low|medium|high|xhigh|max)$/, '$1');

/** US dollars for the turn; null when its model has no known price. */
export function turnCost({ model, tokens, cacheHour = 0, fast }: Turn): number | null {
  const name = model === null ? '' : baseName(model);
  const price = Object.hasOwn(PRICES, name) ? PRICES[name] : undefined;
  if (!price) return null;
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheCreation;
  const rates = price.over && prompt > price.over.tokens ? price.over.rates : price;
  const hour = Math.min(cacheHour, tokens.cacheCreation);
  const cost =
    tokens.input * rates.input +
    tokens.output * rates.output +
    tokens.cacheRead * rates.cacheRead +
    (tokens.cacheCreation - hour) * rates.cacheWrite +
    hour * rates.cacheWriteHour;
  // Claude's fast mode costs twice the standard rates.
  return (cost * (fast ? 2 : 1)) / 1e6;
}
