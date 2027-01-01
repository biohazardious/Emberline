import {
  FILE_TEXT_SEARCH_MAX,
  FILE_TEXT_SEARCH_MIN,
  type WorkspaceTextHit,
  type WorkspaceTextSearchResponse,
} from '@emberline/protocol';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useState } from 'react';
import { api } from '../../api';
import { t } from '../../i18n';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';

/** Every file is read for it, so it waits until the person stops typing. */
const TYPING_MS = 400;

/** The lines of the files that have this text, under the file they are in. */
export function TextHits({
  projectId,
  targetId,
  text,
  onOpen,
}: {
  projectId: string;
  targetId: string;
  text: string;
  onOpen: (hit: WorkspaceTextHit) => void;
}) {
  const wanted = text.trim().slice(0, FILE_TEXT_SEARCH_MAX);
  const [words, setWords] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setWords(wanted), TYPING_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  const enough = wanted.length >= FILE_TEXT_SEARCH_MIN && words.length >= FILE_TEXT_SEARCH_MIN;
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['file-text', projectId, targetId, words],
    queryFn: () =>
      api<WorkspaceTextSearchResponse>(
        `/api/projects/${projectId}/files/search?${new URLSearchParams({ targetId, text: words })}`,
      ),
    enabled: enough,
    // The files change while agents work.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });
  if (!enough) return <p className="muted code-text-note">{t('Write at least 2 characters.')}</p>;
  if (error && !isFetching)
    return (
      <ViewErrorBanner
        compact
        label={t('Could not search the files')}
        error={error}
        onRetry={async () => void (await refetch())}
      />
    );
  const busy = isFetching || words !== wanted;
  if (!data) return <ViewLoadingState compact label={t('Searching the files…')} />;
  return (
    <div className="code-text-hits" aria-busy={busy}>
      <p className="muted code-text-note" role="status">
        {busy
          ? t('Searching the files…')
          : data.hits.length === 0
            ? data.more
              ? t('Nothing found in the files that could be searched in time.')
              : t('Nothing found. Files larger than 1 MB are not searched.')
            : data.more
              ? t('There is more than is shown here. A longer text finds less.')
              : data.hits.length === 1
                ? t('1 line found')
                : t('{count} lines found', { count: data.hits.length })}
      </p>
      {data.hits.map((hit, i) => (
        <Fragment key={`${hit.path}:${hit.line}`}>
          {data.hits[i - 1]?.path !== hit.path && <p className="mono code-text-file">{hit.path}</p>}
          <button type="button" className="code-text-hit" onClick={() => onOpen(hit)}>
            <span className="code-text-line">{hit.line}</span>
            <span className="mono">
              {hit.text.slice(0, hit.at)}
              <mark>{hit.text.slice(hit.at, hit.at + hit.length)}</mark>
              {hit.text.slice(hit.at + hit.length)}
            </span>
          </button>
        </Fragment>
      ))}
    </div>
  );
}
