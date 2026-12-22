import { useState } from 'react';
import { Disclosure } from './ui/Disclosure';
import './run/run-parts.css';
import { t, tServer } from '../i18n';

/** Text longer than this (or with more lines) starts collapsed. */
const COLLAPSE_CHARS = 420;
const COLLAPSE_LINES = 6;

/** Long text clamped to a few lines, with a toggle to read all of it. */
export function ExpandableText({
  text,
  className = 'event-detail mono',
}: {
  text: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const long = text.length > COLLAPSE_CHARS || text.split('\n').length > COLLAPSE_LINES;
  return (
    <div className="expandable">
      <p className={`${className}${long && !open ? ' expandable-clamped' : ''}`}>{text}</p>
      {long && (
        <button type="button" className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? t('Show less') : t('Show more')}
        </button>
      )}
    </div>
  );
}

/** The terminal's last screen, kept behind a disclosure after its session closed. */
export function LastScreen({ text }: { text: string }) {
  return (
    <section className="run-outcome" aria-label={t('Last terminal screen')}>
      <Disclosure label={t('Last terminal screen')}>
        <pre className="run-outcome-screen mono">{text}</pre>
      </Disclosure>
    </section>
  );
}

export type ConflictEventType =
  'conflict_auto_resolved' | 'conflict_heal_failed' | 'conflict_resolver_started';

export interface ConflictEventInfo {
  type: ConflictEventType;
  summary: string;
  files: string[];
  unresolved: string[];
  commitSha: string | null;
  mainHead: string | null;
  resolverRunId: string | null;
  gateFailure: string | null;
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Extracts structured conflict detail and file lists for M5 run timeline events. */
export function conflictEventInfo(type: string, payload: unknown): ConflictEventInfo | null {
  if (
    type !== 'conflict_auto_resolved' &&
    type !== 'conflict_heal_failed' &&
    type !== 'conflict_resolver_started'
  ) {
    return null;
  }
  const rec = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const filesFromPayload = readStringList(rec.files);
  const conflictsFromPayload = readStringList(rec.conflicts);
  const unresolved = readStringList(rec.unresolved);
  const files =
    filesFromPayload.length > 0
      ? filesFromPayload
      : conflictsFromPayload.length > 0
        ? conflictsFromPayload
        : unresolved;
  const commitSha = readNonEmptyString(rec.commitSha);
  const mainHead = readNonEmptyString(rec.mainHead);
  const resolverRunId = readNonEmptyString(rec.runId);
  const gateFailure = readNonEmptyString(rec.gateFailure);
  const said = readNonEmptyString(rec.message);
  const message = said && tServer(said);

  if (type === 'conflict_auto_resolved') {
    const countLabel =
      files.length > 0
        ? files.length === 1
          ? t(' in {count} file', { count: files.length })
          : t(' in {count} files', { count: files.length })
        : '';
    const shaLabel = commitSha ? ` (${commitSha.slice(0, 7)})` : '';
    return {
      type,
      summary:
        message ?? t('Auto-resolved additive conflicts{countLabel}{shaLabel}', { countLabel, shaLabel }),
      files,
      unresolved,
      commitSha,
      mainHead,
      resolverRunId,
      gateFailure,
    };
  }

  if (type === 'conflict_heal_failed') {
    const fallback =
      files.length > 0
        ? files.length === 1
          ? t('Could not auto-resolve {count} file', { count: files.length })
          : t('Could not auto-resolve {count} files', { count: files.length })
        : t('Could not auto-resolve merge conflicts');
    return {
      type,
      summary: message ?? fallback,
      files,
      unresolved,
      commitSha,
      mainHead,
      resolverRunId,
      gateFailure,
    };
  }

  const countLabel =
    files.length > 0
      ? files.length === 1
        ? t(' for {count} conflicted file', { count: files.length })
        : t(' for {count} conflicted files', { count: files.length })
      : '';
  const headLabel = mainHead ? t(' against {commit}', { commit: mainHead.slice(0, 7) }) : '';
  return {
    type,
    summary: message ?? t('Started resolver run{countLabel}{headLabel}', { countLabel, headLabel }),
    files,
    unresolved,
    commitSha,
    mainHead,
    resolverRunId,
    gateFailure,
  };
}

/** Structured file list and summary rendered inside a run timeline item for conflict events. */
export function ConflictEventDetail({ info }: { info: ConflictEventInfo }) {
  const unresolvedSet = new Set(info.unresolved);
  const showPartialUnresolved = info.unresolved.length > 0 && info.unresolved.length < info.files.length;
  return (
    <div className="conflict-event-detail">
      <p className="event-detail mono">{info.summary}</p>
      {info.files.length > 0 && (
        <ul className="conflict-event-files mono small" aria-label={t('Conflicted files')}>
          {info.files.map((file) => (
            <li key={file} className="conflict-event-file">
              <code>{file}</code>
              {showPartialUnresolved && unresolvedSet.has(file) && (
                <span className="muted"> {t('(unresolved)')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {info.gateFailure && <ExpandableText text={info.gateFailure} />}
    </div>
  );
}
