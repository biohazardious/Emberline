import type { DockerCleanupResponse, DockerOverview } from '@emberline/protocol';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import { dockerEngineLine, dockerUnlimitedText } from '../../dockerEngine';
import { cleanupLines, cleanupResultText, DOCKER_CLEANUP_HINT, dockerErrorDetails } from '../../dockerPage';
import { timeAgo } from '../../time';
import { Disclosure, HelpHint } from '../ui';
import { DockerAlert, type ErrorDetails } from './DockerAlert';
import { t, tServer } from '../../i18n';

export function DockerEngineBar({
  data,
  onStart,
  onCleaned,
}: {
  data: DockerOverview;
  onStart: () => void;
  onCleaned: () => Promise<void>;
}) {
  const [cleaning, setCleaning] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const [error, setError] = useState<ErrorDetails | null>(null);
  const lines = cleanupLines(data.cleanup, timeAgo);
  const unlimited = dockerUnlimitedText(data.unlimited);
  const sweeping = cleaning || data.cleanup.sweeping;

  async function cleanUp() {
    setCleaning(true);
    setResult(null);
    setError(null);
    onStart();
    try {
      setResult(cleanupResultText(await api<DockerCleanupResponse>('/api/docker/cleanup', 'POST')));
      await onCleaned();
    } catch (e) {
      setError(dockerErrorDetails(e));
    } finally {
      setCleaning(false);
    }
  }

  return (
    <section className="panel docker-ux-engine" aria-label={t('Docker engine')}>
      <div className="docker-ux-engine-bar">
        <div className="docker-ux-engine-status">
          <p className="docker-ux-engine-line">
            {dockerEngineLine(data.error ? { ...data.engine, error: undefined } : data.engine)}
          </p>
          <HelpHint topic={t('Docker cleanup')}>
            <div className="docker-ux-help-copy">
              <p>{DOCKER_CLEANUP_HINT}</p>
              <p>
                {lines.sweep} {lines.prune}
              </p>
            </div>
          </HelpHint>
        </div>
        <div className="docker-ux-engine-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={sweeping || !data.engine.available}
            onClick={() => void cleanUp()}
          >
            <RefreshCw className={`icon${sweeping ? ' icon-spin' : ''}`} aria-hidden="true" />{' '}
            {sweeping ? t('Cleaning up…') : t('Clean up now')}
          </button>
        </div>
      </div>
      {!data.engine.available && <p className="muted small">{t('Clean up now needs a running engine.')}</p>}
      {unlimited && <p className="muted small">{unlimited}</p>}
      {result &&
        (result.ok ? (
          <p className="small" role="status">
            {result.text}
          </p>
        ) : (
          <DockerAlert error={result.text} />
        ))}
      {error && <DockerAlert error={error} />}
      {data.error && <DockerAlert error={tServer(data.error)} />}
      {data.disk.error && (
        <DockerAlert error={t('Disk use could not be read: {error}', { error: data.disk.error })} />
      )}
      {data.disk.rows.length > 0 && (
        <Disclosure label={t('Disk usage')}>
          <table className="docker-ux-disk">
            <caption className="sr-only">{t('Disk use in the engine')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Type')}</th>
                <th scope="col">{t('Size')}</th>
                <th scope="col">{t('Reclaimable')}</th>
              </tr>
            </thead>
            <tbody>
              {data.disk.rows.map((row) => (
                <tr key={row.type}>
                  <th scope="row">{row.type}</th>
                  <td className="mono">{row.size}</td>
                  <td className="mono">{row.reclaimable}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
      )}
    </section>
  );
}
