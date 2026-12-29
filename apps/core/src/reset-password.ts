/**
 * `reset-password` in the core container (Dockerfile), also `make reset-password`: removes the admin
 * password and every session, so the web UI shows first-run setup again, where the next visitor
 * chooses a new password. Projects, runs and settings are kept. Core needs no restart: it reads the
 * password at every request and closes the connections of sessions that are gone (auth/plugin.ts).
 */
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { loadConfig } from './config.js';
import { openDb } from './db/index.js';
import { sessions, settings } from './db/schema.js';

const config = loadConfig();
const { db, close } = openDb(path.join(config.dataDir, 'emberline.db'));
db.delete(settings).where(eq(settings.key, 'auth.passwordHash')).run();
db.delete(sessions).run();
close();
process.stdout.write(
  'Password removed. Open Emberline in your browser now: it asks for a new password.\n' +
    'Until you choose one, anyone who can open Emberline can.\n',
);
