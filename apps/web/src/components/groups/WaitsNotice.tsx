import { type CrossProjectWait, GROUP_WAITS_CODE } from '@emberline/protocol';
import { ApiRequestError } from '../../api';
import { t } from '../../i18n';
import './groups.css';

/** The tasks a refused request names, because they still wait for a task of another project. */
export const waitsOf = (error: unknown): CrossProjectWait[] | undefined =>
  error instanceof ApiRequestError && error.code === GROUP_WAITS_CODE
    ? (error.data.waits as CrossProjectWait[])
    : undefined;

/** What stops waiting when the person goes on. */
export function WaitsNotice({ waits }: { waits: readonly CrossProjectWait[] }) {
  return (
    <div className="banner banner-warn group-waits" role="alert">
      <p>{t('These tasks stop waiting if you go on. Nothing starts by itself.')}</p>
      <ul>
        {waits.map((w) => (
          <li key={`${w.ticketId} ${w.dependsOnProject} ${w.dependsOnKey}`}>
            <strong>{w.title}</strong>{' '}
            <span className="muted">
              {t('{key} in {project} waits for {other} in {otherProject}', {
                key: w.key,
                project: w.project,
                other: w.dependsOnKey,
                otherProject: w.dependsOnProject,
              })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
