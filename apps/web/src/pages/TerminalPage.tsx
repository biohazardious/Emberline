import type { TerminalInfo } from '@emberline/protocol';
import { Redirect } from 'wouter';
import { ErrorBoundary, ViewErrorBanner } from '../components/ErrorBoundary';
import { TerminalView } from '../components/TerminalView';
import { PageHeader } from '../components/ui/PageHeader';
import { useApi } from '../hooks/useApi';
import { runPath } from '../projectPaths';
import '../components/run/run-parts.css';
import { t } from '../i18n';

/** A terminal that is no run's: a shell, an update, a provider's sign-in. A run's is on the run's page. */
export function TerminalPage({ id }: { id: string }) {
  const terminals = useApi<TerminalInfo[]>('/api/terminals', 5_000);
  const info = terminals.data?.find((t) => t.id === id);
  if (info?.runId) return <Redirect to={runPath(info.runId, 'terminal')} replace />;
  // Not before it is known whose it is: opening an agent's here would give it this window's size.
  const known = terminals.data !== undefined || terminals.error !== undefined;
  return (
    <div className="terminal-page">
      <PageHeader title={info?.title ?? t('Terminal')} />
      {Boolean(terminals.error && !terminals.data) && (
        <ViewErrorBanner
          compact
          label={t('Could not load the list of terminals')}
          error={terminals.error}
          onRetry={terminals.refresh}
        />
      )}
      {known && (
        <ErrorBoundary resetKey={id}>
          <TerminalView terminalId={id} />
        </ErrorBoundary>
      )}
    </div>
  );
}
