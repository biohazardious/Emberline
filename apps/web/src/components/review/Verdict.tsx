import type { MergeReason, ReviewComment, Run, RunMergeCheck } from '@emberline/protocol';
import { CircleCheck, CircleDashed, CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { runPath } from '../../projectPaths';
import { holdLabel } from '../../attention';
import { commentLocation } from '../../reviewComments';
import { t, tServer } from '../../i18n';

const HEADLINE: Record<RunMergeCheck['state'], (target: string) => string> = {
  ready: (target) => t('Ready to merge into {target}', { target }),
  active: () => t('Not ready to merge yet'),
  blocked: () => t('Not ready to merge'),
  empty: () => t('Nothing to merge'),
  merged: (target) => t('Merged into {target}', { target }),
};

/** A hold's reason is its label with a full stop; only the label has a translation. */
const reasonText = ({ code, text }: MergeReason): string => {
  const label = text.replace(/\.$/, '');
  return code === 'held' && holdLabel(label) !== label ? `${holdLabel(label)}.` : tServer(text);
};

interface Props {
  run: Pick<Run, 'id' | 'predecessorRunId'>;
  check: RunMergeCheck | undefined;
  /** This run's unresolved blocking comments, in the order of the files. */
  blocking: readonly ReviewComment[];
  busy: boolean;
  onOpenComment: (id: string) => void;
  onVerifyCarried: () => void;
  actions: ReactNode;
}

/** The first line of the changes: can this be merged, and if not, why? Core decides, this only says it. */
export function Verdict({ run, check, blocking, busy, onOpenComment, onVerifyCarried, actions }: Props) {
  if (!check)
    return (
      <div className="verdict" aria-busy="true">
        <p className="verdict-line muted">{t('Checking whether this can be merged…')}</p>
      </div>
    );
  const Icon =
    check.state === 'ready' || check.state === 'merged'
      ? CircleCheck
      : check.state === 'blocked'
        ? CircleX
        : CircleDashed;
  const [first, ...rest] = check.reasons;
  // One plain reason fits on the line; anything with files or comments behind it gets a list.
  const single = first && rest.length === 0 && plain(first);
  return (
    <section className="verdict" data-state={check.state} aria-label={t('Merge status')}>
      <div className="verdict-text" role="status">
        <p className="verdict-line">
          <Icon className="icon" aria-hidden />
          <strong>
            {first?.code === 'undone'
              ? t('Merge undone')
              : first?.code === 'not_kept'
                ? t('Result not kept')
                : HEADLINE[check.state](check.target)}
          </strong>
          {single && <span>{reasonText(first)}</span>}
          {check.state === 'empty' && <span>{t('This run changed no files.')}</span>}
        </p>
        {!single && check.reasons.length > 0 && (
          <ul className="verdict-reasons">
            {check.reasons.map((reason) => (
              <li key={reason.code}>
                {reasonText(reason)}{' '}
                {reason.code === 'comments' && (
                  <span className="verdict-links">
                    {blocking.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="link-btn"
                        onClick={() => onOpenComment(c.id)}
                      >
                        <code>
                          {c.filePath} {commentLocation(c)}
                        </code>
                      </button>
                    ))}
                    {blocking.length === 0 && run.predecessorRunId && (
                      <Link href={runPath(run.predecessorRunId, 'changes')}>
                        {t('See them on the earlier run')}
                      </Link>
                    )}
                  </span>
                )}
                {reason.code === 'carried_comments' && (
                  <span className="verdict-links">
                    {reason.runId && (
                      <Link href={runPath(reason.runId, 'changes')}>{t('See the previous attempt')}</Link>
                    )}
                    <button type="button" className="link-btn" disabled={busy} onClick={onVerifyCarried}>
                      {t('They were addressed')}
                    </button>
                  </span>
                )}
                {reason.files && reason.files.length > 0 && (
                  <span className="verdict-links">
                    {reason.files.map((f) => (
                      <code key={f}>{f}</code>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="verdict-actions">{actions}</div>
    </section>
  );
}

const plain = (reason: MergeReason): boolean =>
  !reason.files?.length && reason.code !== 'comments' && reason.code !== 'carried_comments';
