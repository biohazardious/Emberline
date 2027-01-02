/**
 * `reset-password` in the core container (Dockerfile), also `make reset-password`: removes the admin
 * password, the second step of the sign-in and every session, so the web UI shows first-run setup again, where the next visitor
 * chooses a new password. Projects, runs and settings are kept. Core needs no restart: it reads the
 * password at every request and closes the connections of sessions that are gone (auth/plugin.ts).
 */
import { statSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { inArray } from 'drizzle-orm';
import { containerIdOf, loadConfig } from './config.js';
import { SETUP_OPENED_KEY } from './auth/first-password.js';
import { openDb, setSetting } from './db/index.js';
import { sessions, settings } from './db/schema.js';

const config = loadConfig();
// Some tools open a container's shell as root. The files stay those of the data's owner, core's user, and
// without root's usual rights (the compose file drops them) root can neither write them nor become it.
const { uid, gid } = statSync(config.dataDir);
if (process.getuid?.() === 0 && uid !== 0) {
  try {
    process.setgroups?.([]);
    process.setgid?.(gid);
    process.setuid?.(uid);
  } catch {
    const container = containerIdOf(hostname()) ?? '<core container>';
    process.stderr.write(
      'Nothing changed: this shell runs as root, which has no access to the data here.\n' +
        `Open the container's shell as user ${uid} and run reset-password again, or run this on the server:\n` +
        `  docker exec -u ${uid} ${container} reset-password\n`,
    );
    process.exit(1);
  }
}
const { db, close } = openDb(path.join(config.dataDir, 'emberline.db'));
// The second step goes with it: a lost phone is a reason to be here.
db.delete(settings)
  .where(inArray(settings.key, ['auth.passwordHash', 'auth.secondStep']))
  .run();
db.delete(sessions).run();
// The page to choose a new one is open for an hour from now.
setSetting(db, SETUP_OPENED_KEY, Date.now());
close();
process.stdout.write(
  'Password removed. Open Emberline in your browser now: it asks for a new password.\n' +
    'Until you choose one, anyone on your network who opens Emberline can. The page is open for an hour.\n',
);
