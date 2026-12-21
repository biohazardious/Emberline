import type { RecoverySuggestion } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import {
  deliveryNote,
  discardConfirm,
  initialAnswerText,
  recoverErrorText,
  recoveryApplies,
  sentenceCase,
} from './holdRecovery';

describe('deliveryNote', () => {
  it('says where the prompt went', () => {
    expect(deliveryNote('session')).toBe('Sent to the agent');
    expect(deliveryNote('successor')).toBe('Continuing in a new run on the same branch');
  });
});

describe('recoverErrorText', () => {
  it('has plain copy for each refusal', () => {
    expect(recoverErrorText('not_held', 'x')).toBe('This ticket is no longer held.');
    expect(recoverErrorText('run_busy', 'x')).toBe('The agent is working; try again when it stops.');
    expect(recoverErrorText('worktree_missing', 'x')).toBe(
      "This run's worktree was removed; start a new run.",
    );
    expect(recoverErrorText('run_stopped_by_you', 'x')).toBe(
      "This run was stopped, so it can't take a prompt. Start a new run or discard the ticket.",
    );
  });
  it('maps no_session and unknown codes to the neutral delivery-none copy', () => {
    const none = "This run can't take a prompt any more. Start a new run or discard the ticket.";
    expect(recoverErrorText('no_session', 'x')).toBe(none);
    expect(recoverErrorText('weird', 'x')).toBe(none);
    expect(recoverErrorText('no_session', '')).not.toContain('stopped');
  });
  it("keeps the server's message for route checks", () => {
    expect(recoverErrorText('lane_exhausted', 'Lane is out of quota')).toBe('Lane is out of quota');
  });
  it("keeps the server's message when the successor's agent needs Autonomous mode", () => {
    const message =
      'Copilot runs without a terminal to answer in, so in Ask mode it would refuse every command without telling anyone. Start it in Autonomous mode, or pick another agent.';
    expect(recoverErrorText('headless_needs_auto', message)).toBe(message);
  });
  it("keeps the server's message for a prompt too long for the successor and a closing session", () => {
    const tooLong =
      "The prompt is too long to send with the run's handoff context. Keep it under 17998 characters.";
    expect(recoverErrorText('prompt_too_long', tooLong)).toBe(tooLong);
    const closing = 'The agent is finishing its turn; try again in a moment.';
    expect(recoverErrorText('session_closing', closing)).toBe(closing);
  });
});

describe('sentenceCase', () => {
  it('capitalises and ends with a period', () => {
    expect(sentenceCase('main moved on')).toBe('Main moved on.');
    expect(sentenceCase('Already done.')).toBe('Already done.');
    expect(sentenceCase('could not compare?')).toBe('Could not compare?');
  });
});

describe('recoveryApplies', () => {
  it('holds and blocked runs only', () => {
    expect(recoveryApplies({ attention: { reason: 'held' } } as never)).toBe(true);
    expect(recoveryApplies({ attention: { reason: 'blocked' } } as never)).toBe(true);
    expect(recoveryApplies({ attention: { reason: 'question' } } as never)).toBe(false);
    expect(recoveryApplies({ attention: null } as never)).toBe(false);
  });
});

describe('discardConfirm', () => {
  it("asks with the suggestion's own label, so it never contradicts the button or its detail", () => {
    expect(discardConfirm({ label: 'Close as not needed' })).toEqual({
      question: 'Close as not needed?',
      confirm: 'Yes, close as not needed',
    });
    expect(discardConfirm({ label: 'Discard this work' })).toEqual({
      question: 'Discard this work?',
      confirm: 'Yes, discard this work',
    });
  });
});

const sug = (kind: RecoverySuggestion['kind'], prompt: string | null = null): RecoverySuggestion => ({
  id: kind,
  kind,
  label: kind,
  detail: null,
  prompt,
  files: [],
  commands: [],
});

describe('initialAnswerText', () => {
  it('leaves the box empty for the blockers question, else starts from the suggested prompt', () => {
    expect(initialAnswerText({ ...sug('prompt', 'ignored'), id: 'answer_blockers' })).toBe('');
    expect(initialAnswerText(sug('prompt', 'fix it'))).toBe('fix it');
    expect(initialAnswerText(sug('prompt'))).toBe('');
  });
});
