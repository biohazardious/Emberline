import type { Db } from '../db/index.js';
import { forgeAccounts } from '../db/schema.js';
import { endpointSecrets } from '../endpoints/store.js';
import { providerKeySecrets } from '../factory/settings.js';

/** The keys and tokens a person gave Emberline, to hide them wherever they stand in a text. */
export function knownSecrets(db: Db): string[] {
  const tokens = db.select({ token: forgeAccounts.token }).from(forgeAccounts).all();
  return [...providerKeySecrets(db), ...endpointSecrets(db), ...tokens.map((t) => t.token)].filter(Boolean);
}
