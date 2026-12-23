/**
 * Antigravity can run on the Gemini API key again, billed per token. While it could not (0.9.3 to
 * 0.14.0), a step or run stored with the key by an older core ran on the Google sign-in. Those stay
 * on the sign-in: this step rewrites them once, so an upgrade alone never starts to cost money.
 */
import type { Route } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { runs } from '../db/schema.js';

const DONE_KEY = 'factory.agyKeyRoutesReset';
const FACTORY_SETTINGS_KEY = 'factory.settings';

type Step = { agent?: string; credential?: string };
const onKey = (step: Step | null) => step?.agent === 'antigravity' && step.credential === 'api_key';
const toLogin = <T extends Step>(step: T): T => (onKey(step) ? { ...step, credential: 'login' } : step);

/** Idempotent, and after the first start it does nothing: later key routes are the person's choice. */
export function resetOldAgyKeyRoutes(db: Db): void {
  if (getSetting<boolean>(db, DONE_KEY)) return;
  db.transaction(() => {
    const raw = getSetting<{ personaRoutes?: Record<string, unknown> }>(db, FACTORY_SETTINGS_KEY);
    if (raw?.personaRoutes) {
      const personaRoutes = Object.fromEntries(
        Object.entries(raw.personaRoutes).map(([persona, chain]) => [
          persona,
          Array.isArray(chain) ? (chain as Step[]).map(toLogin) : chain,
        ]),
      );
      setSetting(db, FACTORY_SETTINGS_KEY, { ...raw, personaRoutes });
    }
    const rows = db.select({
      id: runs.id,
      agent: runs.agent,
      credential: runs.credential,
      routes: runs.routes,
    });
    for (const row of rows.from(runs).all()) {
      const routes = (row.routes ?? []) as Route[];
      if (!onKey(row) && !routes.some(onKey)) continue;
      db.update(runs)
        .set({ credential: toLogin(row).credential, routes: routes.map(toLogin) })
        .where(eq(runs.id, row.id))
        .run();
    }
    setSetting(db, DONE_KEY, true);
  });
}
