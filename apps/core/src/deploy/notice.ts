/** Tells a person how a deploy ended. It takes minutes, so whoever started it is often gone by then. */
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import type { GitNotify } from '../git-page/sync.js';
import type { DeploymentRow, DeployService } from './service.js';

export function tellHowDeploysEnd(db: Db, deploy: DeployService, notify: GitNotify): void {
  deploy.on('ended', ({ id, projectId, state, error, serverName, missing }: DeploymentRow) => {
    const name = db.select().from(projects).where(eq(projects.id, projectId)).get()?.name;
    if (!name) return;
    const live = state === 'live';
    const place = deploy.result(id)?.place;
    const where = place && place !== serverName ? `${place} (${serverName})` : serverName;
    const runs =
      missing.length > 0
        ? `The new version runs on ${where}, but files are missing there: Git holds only a reference to them.`
        : `The new version runs on ${where}.`;
    notify(projectId, `deployment:${id}`, {
      event: live ? 'run_finished' : 'waiting_input',
      title: live ? `Deployed: ${name}` : `Could not deploy: ${name}`,
      body: error ?? runs,
      priority: live ? 'default' : 'high',
      tags: [live ? 'white_check_mark' : 'x', 'emberline'],
      path: `/projects/${encodeURIComponent(projectId)}/git#deploy`,
    });
  });
  deploy.on('held', ({ projectId, commit, place, wait }) => {
    const name = db.select().from(projects).where(eq(projects.id, projectId)).get()?.name;
    if (!name) return;
    notify(projectId, `deploy-held:${commit}`, {
      event: 'waiting_input',
      title: `Not deployed by itself: ${name}`,
      body:
        wait === 'missing'
          ? `The newest version did not go to ${place}: Git holds only a reference to some of its files.`
          : `The newest version did not go to ${place}: its build or tests did not pass.`,
      priority: 'high',
      tags: ['x', 'emberline'],
      path: `/projects/${encodeURIComponent(projectId)}/git#deploy`,
    });
  });
}
