import { X } from 'lucide-react';
import { Link } from 'wouter';
import { blockingMessage } from '../../reviewComments';
import type { StatusBannerMessage } from './projectStatusHelpers';
import { t } from '../../i18n';

/** What came of a merge or a build started here, and the two merges that ask first. */
export function SyncBanners({
  blockedSync,
  onConfirmBlockedSync,
  onClearBlockedSync,
  missingSync,
  onConfirmMissingSync,
  onClearMissingSync,
  banner,
  onClearBanner,
}: {
  blockedSync: { runId: string; count: number } | undefined;
  onConfirmBlockedSync: (runId: string) => void;
  onClearBlockedSync: () => void;
  missingSync: { ticketId: string } | undefined;
  onConfirmMissingSync: (ticketId: string) => void;
  onClearMissingSync: () => void;
  banner: StatusBannerMessage | undefined;
  onClearBanner: () => void;
}) {
  return (
    <>
      {blockedSync && (
        <div className="banner banner-warn panel-blocked-sync" role="alert">
          <span>
            {t('{blockingMessage}. Nothing was merged.', {
              blockingMessage: blockingMessage(blockedSync.count),
            })}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onConfirmBlockedSync(blockedSync.runId)}
          >
            {t('Merge anyway')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClearBlockedSync}>
            {t('Cancel')}
          </button>
        </div>
      )}

      {missingSync && (
        <div className="banner banner-warn panel-blocked-sync" role="alert">
          <span>{t("The run's worktree is gone and its work isn't in main. Nothing was merged.")}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onConfirmMissingSync(missingSync.ticketId)}
          >
            {t('Move to Done without merging')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClearMissingSync}>
            {t('Cancel')}
          </button>
        </div>
      )}

      {banner && (
        <div
          className={`banner project-status-banner ${
            banner.kind === 'ok'
              ? 'banner-ok'
              : banner.kind === 'info'
                ? 'banner-info sync-resolution-banner'
                : 'banner-error'
          }`}
          role={banner.kind === 'err' ? 'alert' : 'status'}
        >
          <span>{banner.text}</span>
          <span className="project-status-banner-actions">
            {banner.href && banner.linkLabel && (
              <Link href={banner.href} className="btn btn-sm">
                {banner.linkLabel}
              </Link>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onClearBanner}
              aria-label={t('Close')}
            >
              <X className="icon" aria-hidden />
            </button>
          </span>
        </div>
      )}
    </>
  );
}
