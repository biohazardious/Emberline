import type { UpcomingStart } from '@emberline/protocol';
import { CalendarClock, ListTodo } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { projectPath, taskPath } from '../../projectPaths';
import { clockTime } from '../../runStatus';

const SHOWN = 5;

/** What starts by itself next: schedules, and tasks with a time. Nothing when there is none. */
export function UpcomingCard({ now, projects }: { now: number; projects: readonly string[] | null }) {
  const { data } = useApi<UpcomingStart[]>('/api/upcoming', 30_000);
  const [all, setAll] = useState(false);
  const starts = (Array.isArray(data) ? data : []).filter(
    (start) => !projects || projects.includes(start.projectId),
  );
  if (starts.length === 0) return null;
  return (
    <section className="home-group" aria-labelledby="home-upcoming">
      <h2 id="home-upcoming">{t('Coming up')}</h2>
      <div className="home-card ui-card">
        <ul className="home-rows home-upcoming">
          {(all ? starts : starts.slice(0, SHOWN)).map((start) => {
            const Icon = start.kind === 'schedule' ? CalendarClock : ListTodo;
            return (
              <li key={`${start.kind} ${start.id}`}>
                <Icon className="icon" aria-hidden />
                <span className="home-upcoming-text">
                  <Link
                    href={
                      start.kind === 'schedule'
                        ? projectPath(start.projectId, 'settings', { tab: 'schedules' })
                        : taskPath(start.projectId, start.id)
                    }
                  >
                    {start.key ? `${start.key} ${start.title}` : start.title}
                  </Link>
                  <span className="muted">
                    {start.kind === 'schedule'
                      ? t('Schedule in {project}', { project: start.projectName })
                      : start.projectName}
                  </span>
                </span>
                <time dateTime={start.at}>{clockTime(start.at, now)}</time>
              </li>
            );
          })}
        </ul>
        {!all && starts.length > SHOWN && (
          <button type="button" className="home-all" onClick={() => setAll(true)}>
            {t('Show everything')}
          </button>
        )}
      </div>
    </section>
  );
}
