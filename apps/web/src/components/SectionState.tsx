import type { LucideIcon } from 'lucide-react';
import { ViewErrorBanner, ViewLoadingState } from './ErrorBoundary';
import { t } from '../i18n';

/** Renders a Lucide icon with the standard `.icon` class and `aria-hidden`. */
export function ico(Icon: LucideIcon, spin?: boolean) {
  return <Icon className={spin ? 'icon icon-spin' : 'icon'} aria-hidden />;
}

/** Accessible loading, error (with Retry), or empty panel fallback for page sections. */
export function SectionState({
  loading,
  error,
  onRetry,
  loadingText = t('Loading…'),
  emptyText = t('Nothing to show yet.'),
  errorPrefix = t('Could not load section'),
  ariaLabel,
}: {
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void | Promise<void>;
  loadingText?: string;
  emptyText?: string;
  errorPrefix?: string;
  ariaLabel?: string;
}) {
  if (error !== undefined && error !== null) {
    return <ViewErrorBanner label={errorPrefix} error={error} onRetry={onRetry} />;
  }
  return (
    <section className="panel" aria-label={ariaLabel}>
      {loading ? <ViewLoadingState label={loadingText} compact /> : <p className="muted">{emptyText}</p>}
    </section>
  );
}
