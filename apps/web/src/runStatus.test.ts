import { RUN_STATUS_KINDS, type RunStatus, RunStatusReason } from '@emberline/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusLabel } from './components/RunStatus';
import { clockTime, statusDetail, statusLine, statusSummary } from './runStatus';
import { testStatus } from './testStatus';

const now = Date.parse('2026-03-01T12:00:00Z');
const at = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

describe('status text', () => {
  it('has a line for every reason', () => {
    for (const reason of RunStatusReason.options)
      expect(statusLine(testStatus({ reason, since: '2026-03-01T11:00:00Z' }), now)).toMatch(/^[A-Z]/);
  });

  it('says what a waiting run waits for and until when', () => {
    const until = '2026-03-01T13:40:00Z';
    const waiting = (reason: 'slot' | 'usage_limit' | 'retry', when: string | null = until) =>
      statusLine(testStatus({ kind: 'waiting', reason, until: when }), now);
    expect(waiting('usage_limit')).toBe(`Usage limit, continues at ${at(until)}`);
    expect(waiting('usage_limit', null)).toBe('Usage limit, continues when it resets');
    expect(waiting('retry')).toBe(`Provider error, tries again at ${at(until)}`);
    expect(waiting('slot')).toBe('Waits for a free slot');
  });

  it('says how a held check of the app ended', () => {
    const held = { kind: 'needs_you', reason: 'held', since: '2026-03-01T11:00:00Z' } as const;
    expect(statusLine(testStatus({ ...held, detail: 'The app was not tested' }), now)).toMatch(
      /^The app was not tested, /,
    );
  });

  it('names the date of a time that is not near', () => {
    expect(clockTime('2026-03-04T13:40:00Z', now)).toContain(at('2026-03-04T13:40:00Z'));
    expect(clockTime('2026-03-04T13:40:00Z', now)).not.toBe(at('2026-03-04T13:40:00Z'));
  });

  it('explains the refusal of an agent without a terminal', () => {
    expect(statusDetail({ reason: 'failed', detail: 'headless_needs_auto' })).toContain('Autonomous mode');
    expect(statusDetail({ reason: 'question', detail: 'Which port?' })).toBe('Which port?');
  });
});

describe('StatusLabel', () => {
  it('keeps Done and its check mark for merged work, and says what else ended a run', () => {
    const label = (reason: RunStatus['reason']) => {
      const html = renderToStaticMarkup(
        createElement(StatusLabel, { status: testStatus({ kind: 'done', reason }) }),
      );
      return [html.replace(/<[^>]*>/g, ''), html.includes('status-mark-done')];
    };
    expect(label('merged')).toEqual(['Done', true]);
    expect(label('merged_automatically')).toEqual(['Done', true]);
    expect(label('planned')).toEqual(['Done', true]);
    expect(label('stopped')).toEqual(['Stopped', false]);
    expect(label('failed_earlier')).toEqual(['Failed', false]);
    expect(label('dismissed')).toEqual(['Closed', false]);
    expect(label('not_kept')).toEqual(['Closed', false]);
  });

  it('shows the same words and its own mark for each status', () => {
    const html = RUN_STATUS_KINDS.map((kind) =>
      renderToStaticMarkup(
        createElement(StatusLabel, {
          status: testStatus({ kind, reason: kind === 'done' ? 'merged' : 'running' }),
        }),
      ),
    );
    expect(html.map((h) => h.replace(/<[^>]*>/g, ''))).toEqual([
      'Needs you',
      'Ready to review',
      'Working',
      'Waiting',
      'Done',
    ]);
    RUN_STATUS_KINDS.forEach((kind, i) => expect(html[i]).toContain(`status-mark-${kind}`));
  });

  it('puts the reason in the tooltip', () => {
    expect(statusSummary(testStatus({ kind: 'done', reason: 'merged_automatically' }), now)).toBe(
      'Done: Merged automatically',
    );
  });
});
