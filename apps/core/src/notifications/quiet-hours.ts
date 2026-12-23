/** Quiet hours: when they apply, and the pages kept back until they end. */
import type { NotificationSettings, QuietHours } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import type { NotificationMessage, Page } from './service.js';

const HELD_KEY = 'notifications.held';
/** Quiet hours are shorter than a day, so an older page comes from a restored backup or a long downtime. */
const HELD_MAX_AGE_MS = 24 * 60 * 60_000;
/** The newest pages kept back; a night has far fewer. */
const HELD_MAX = 100;
/** Titles listed in the message that sums up the quiet hours. */
const SUMMARY_TITLES = 5;
const TITLE_MAX = 120;

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

export function isQuiet(quiet: QuietHours, now: number): boolean {
  if (!quiet.enabled) return false;
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: quiet.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const at = minutes(clock);
  const from = minutes(quiet.from);
  const to = minutes(quiet.to);
  return from < to ? at >= from && at < to : at >= from || at < to;
}

type HeldPage = Page & { heldAt: number };

/** The pages kept back, in the settings table so that a restart in the night loses none. */
export class HeldPages {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
  ) {}

  private all(): HeldPage[] {
    const stored = getSetting<unknown>(this.db, HELD_KEY);
    return Array.isArray(stored) ? (stored as HeldPage[]) : [];
  }

  add(page: Page): void {
    setSetting(this.db, HELD_KEY, [...this.all(), { ...page, heldAt: this.now() }].slice(-HELD_MAX));
  }

  /** Forgets the pages that match and says whether there were any. */
  remove(matches: (page: Page) => boolean): boolean {
    const all = this.all();
    const kept = all.filter((page) => !matches(page));
    if (kept.length === all.length) return false;
    setSetting(this.db, HELD_KEY, kept);
    return true;
  }

  any(): boolean {
    return this.all().length > 0;
  }

  /** Empties the store before anything is sent: a crash can lose a page but never double it. */
  take(): Page[] {
    const held = this.all();
    setSetting(this.db, HELD_KEY, []);
    return held.filter((page) => page.heldAt > this.now() - HELD_MAX_AGE_MS);
  }
}

/** One message for everything that happened in the quiet hours, what needs a person first. */
export function quietSummary(pages: readonly Page[], say: (message: string) => string): NotificationMessage {
  const urgent = (page: Page) => page.message.priority === 'high';
  const sorted = [...pages.filter(urgent), ...pages.filter((page) => !urgent(page))];
  // Translated one by one: the titles hold names, so the list as a whole is no text a catalog knows.
  const lines = sorted.slice(0, SUMMARY_TITLES).map(({ message }) => say(message.title).slice(0, TITLE_MAX));
  const more = sorted.length - lines.length;
  if (more > 0) lines.push(say(`and ${more} more`));
  return {
    event: 'quiet_hours_over',
    title: `${pages.length} notifications from your quiet hours`,
    body: lines.join('\n'),
    priority: pages.some(urgent) ? 'high' : 'default',
    tags: ['sunrise', 'emberline'],
    path: '/',
  };
}

export type NotificationSwitch = Extract<keyof NotificationSettings, `on${string}`>;
