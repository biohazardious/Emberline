import { describe, expect, it } from 'vitest';
import type { ReviewComment } from '@emberline/protocol';
import { ApiRequestError } from './api';
import {
  blockingMessage,
  commentsOffDiff,
  glyphHoverText,
  requestTargets,
  reviewBlockedCount,
  runSetAside,
  unmergeable,
  unmergeableText,
  worktreeMissing,
  commentActions,
  commentBadges,
  commentLocation,
  requestableComments,
  requestSummary,
  viewedState,
} from './reviewComments';

function comment(over: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: 'c1',
    runId: 'r1',
    filePath: 'a.ts',
    line: 3,
    side: 'modified',
    body: 'Fix it',
    intent: 'fix',
    priority: 'important',
    anchorText: 'const x = 1;',
    anchorHash: 'h',
    round: 0,
    verifiedAt: null,
    carriedTo: null,
    currentLine: 3,
    outdated: false,
    status: 'open',
    createdAt: '2026-10-18T00:00:00Z',
    sentAt: null,
    resolvedAt: null,
    ...over,
  };
}

describe('commentBadges', () => {
  it('names the priority, and the kind only where an older comment has one', () => {
    expect(commentBadges(comment({ intent: 'fix', priority: 'important' })).intent).toBeNull();
    expect(commentBadges(comment({ intent: 'question', priority: 'blocking' }))).toEqual({
      intent: 'Question',
      priority: 'Blocking',
    });
  });
});

describe('commentLocation', () => {
  it('shows the current line, the whole file, or the old line when outdated', () => {
    expect(commentLocation(comment({ line: 3, currentLine: 8 }))).toBe('L8');
    expect(commentLocation(comment({ line: null, currentLine: null }))).toBe('Whole file');
    expect(commentLocation(comment({ line: 3, currentLine: null, outdated: true }))).toBe(
      'Outdated (was L3)',
    );
  });
});

describe('commentActions', () => {
  it('maps status to the actions a person can take', () => {
    expect(commentActions(comment({ status: 'open' }))).toEqual(['delete']);
    expect(commentActions(comment({ status: 'sent' }))).toEqual(['resolve']);
    expect(commentActions(comment({ status: 'addressed' }))).toEqual(['verify', 'notDone']);
    expect(commentActions(comment({ status: 'resolved' }))).toEqual([]);
  });
});

describe('request changes', () => {
  const list = [
    comment({ id: 'a', status: 'open', priority: 'blocking' }),
    comment({ id: 'b', status: 'addressed', priority: 'important' }),
    comment({ id: 'c', status: 'sent' }),
    comment({ id: 'd', status: 'resolved' }),
    comment({ id: 'e', status: 'open', priority: 'important' }),
  ];
  it('sends open and still-pinned addressed comments', () => {
    expect(requestableComments(list).map((c) => c.id)).toEqual(['a', 'b', 'e']);
  });
  it('summarises by priority', () => {
    expect(requestSummary(requestableComments(list))).toBe('1 blocking, 2 important');
    expect(requestSummary([])).toBe('No comments to send');
    expect(requestSummary([comment({ priority: 'suggestion' })])).toBe('1 suggestion');
  });
});

describe('viewedState', () => {
  it('compares the stored signature with the file hash', () => {
    const h0 = '0'.repeat(40);
    const h1 = '1'.repeat(40);
    expect(viewedState(undefined, h1)).toBe('unviewed');
    expect(viewedState(h1, h1)).toBe('viewed');
    expect(viewedState(h0, h1)).toBe('changed');
  });
  it('treats a legacy status:adds:dels signature as unviewed, not changed', () => {
    const hash = 'a'.repeat(40);
    expect(viewedState('modified:3:1', hash)).toBe('unviewed');
    expect(viewedState('untracked:12:0', hash)).toBe('unviewed');
    expect(viewedState('b'.repeat(40), hash)).toBe('changed');
    expect(viewedState(`link:${'c'.repeat(40)}`, hash)).toBe('changed');
    expect(viewedState(`deleted:${'d'.repeat(40)}`, `deleted:${'d'.repeat(40)}`)).toBe('viewed');
    expect(viewedState('unhashed:modified:3:1', 'unhashed:modified:3:1')).toBe('viewed');
  });
});

describe('merge gate errors', () => {
  it('reads the blocking count from a review_blocked 409', () => {
    const blocked = new ApiRequestError(409, 'review_blocked', 'x', { blocking: 2 });
    expect(reviewBlockedCount(blocked)).toBe(2);
  });
  it('ignores every other error', () => {
    expect(reviewBlockedCount(new ApiRequestError(409, 'conflict', 'x', { blocking: 2 }))).toBeNull();
    expect(reviewBlockedCount(new ApiRequestError(500, 'review_blocked', 'x', { blocking: 2 }))).toBeNull();
    expect(reviewBlockedCount(new ApiRequestError(409, 'review_blocked', 'x'))).toBeNull();
    expect(reviewBlockedCount(new Error('boom'))).toBeNull();
  });
  it('words the count', () => {
    expect(blockingMessage(1)).toBe('1 blocking comment is open');
    expect(blockingMessage(3)).toBe('3 blocking comments are open');
  });
});

describe('comments on files no longer in the diff', () => {
  const list = [
    comment({ id: 'a', filePath: 'kept.ts' }),
    comment({ id: 'b', filePath: 'gone.ts', status: 'addressed' }),
    comment({ id: 'c', filePath: 'gone.ts', status: 'resolved' }),
    comment({ id: 'd', filePath: 'also-gone.ts', status: 'sent', priority: 'blocking' }),
  ];
  it('lists the unresolved ones whose file left the diff, by file', () => {
    expect(commentsOffDiff(list, ['kept.ts']).map((c) => c.id)).toEqual(['d', 'b']);
  });
  it('lists every unresolved comment when nothing is in the diff (the worktree is gone)', () => {
    expect(commentsOffDiff(list, []).map((c) => c.id)).toEqual(['d', 'b', 'a']);
  });
  it('lists none before the diff has loaded', () => {
    expect(commentsOffDiff(list, null)).toEqual([]);
  });
});

describe('a person merge of a run whose worktree is gone', () => {
  it('reads the ticket from a worktree_missing 409', () => {
    expect(worktreeMissing(new ApiRequestError(409, 'worktree_missing', 'x', { ticketId: 't1' }))).toEqual({
      ticketId: 't1',
    });
    expect(worktreeMissing(new ApiRequestError(409, 'worktree_missing', 'x'))).toEqual({ ticketId: null });
    expect(worktreeMissing(new ApiRequestError(409, 'review_blocked', 'x'))).toBeNull();
    expect(worktreeMissing(new Error('boom'))).toBeNull();
  });
});

describe('a person merge of a run Match origin set aside', () => {
  it('reads the ticket from a run_set_aside 409, says why, and offers to move the ticket without merging', () => {
    const refused = new ApiRequestError(409, 'run_set_aside', 'x', { ticketId: 't1' });
    expect(runSetAside(refused)).toEqual({ ticketId: 't1' });
    expect(runSetAside(new ApiRequestError(409, 'run_set_aside', 'x'))).toEqual({ ticketId: null });
    expect(runSetAside(new ApiRequestError(409, 'worktree_missing', 'x'))).toBeNull();
    expect(runSetAside(new Error('boom'))).toBeNull();
    expect(unmergeable(refused)).toBe('set_aside');
    expect(unmergeable(new ApiRequestError(409, 'run_undone', 'x'))).toBe('undone');
    expect(unmergeableText('set_aside', 'EL-3')).toBe(
      "EL-3's run was set aside by Match origin: its work is based on the old history, so nothing was merged.",
    );
  });
});

describe('glyphHoverText', () => {
  it('escapes Markdown so a comment body is shown as plain text', () => {
    const text = glyphHoverText(
      comment({ priority: 'blocking', body: '**bold** [link](http://x) `code` <b>x</b>\n# head' }),
    );
    expect(text).toBe(
      'blocking: \\*\\*bold\\*\\* \\[link\\]\\(http://x\\) \\`code\\` \\<b\\>x\\</b\\> \\# head',
    );
  });
  it('shortens long bodies', () => {
    expect(glyphHoverText(comment({ body: 'x'.repeat(400) })).length).toBeLessThanOrEqual(
      'important: '.length + 161,
    );
  });
});

describe('requestTargets', () => {
  it('offers a new run from main only for a ticket run', () => {
    expect(requestTargets({ ticketId: 't1' })).toEqual(['same', 'new']);
    expect(requestTargets({ ticketId: null })).toEqual(['same']);
  });
});
