// @vitest-environment happy-dom
import type { Run, RunQuestion } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { ANSWER_DRAFT_KEY, loadDraft, saveDraft, saveDraftFiles } from './answer';
import { apiRoutes, cleanup, deferred, renderDom, settle, waitFor } from './domRender';
import { useAnswer } from './components/run/useAnswer';
import { MATERIALS_TOO_LARGE_TEXT } from './components/wizard/materials';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const run = {
  id: 'r1',
  attention: { reason: 'question', detail: null, since: '2026-10-23T11:00:00.000Z', occurrence: 'r1:q:e1' },
} as unknown as Run;

const question: RunQuestion = {
  kind: 'question',
  text: 'Which colour?',
  source: 'ask_user_question',
  options: [
    { label: 'Red', detail: null },
    { label: 'Green', detail: null },
  ],
  picker: true,
  pickerChips: true,
  suggest: { available: true, reason: null },
};

let box: ReturnType<typeof useAnswer>;
function Harness() {
  box = useAnswer({ run, onSent: () => calls.push('onSent') });
  return null;
}

/** What the person did and what core was asked, in order. */
let calls: string[];
let answer: (body: unknown) => unknown;
let suggestion: () => unknown;

async function open(q: RunQuestion = question) {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs/r1/question': () => q,
      'POST /api/runs/r1/answer': (body) => {
        calls.push(`answer ${JSON.stringify(body)}`);
        return answer(body);
      },
      'POST /api/runs/r1/question/suggest': () => suggestion(),
    }),
  );
  const view = await renderDom(createElement(Harness));
  await waitFor(() => expect(box.question).toEqual(q));
  return view;
}

const file = (name: string) => ({ file: new File(['bytes'], name, { type: 'image/png' }), name });

beforeEach(() => {
  calls = [];
  answer = () => ({ delivery: 'picker' });
  suggestion = () => ({ answer: 'Green' });
  localStorage.clear();
  saveDraftFiles('r1', []);
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

describe('useAnswer: sending', () => {
  it('posts the answer, clears the draft, then calls onSent', async () => {
    await open();
    await act(async () => box.onText('Blue, please'));
    expect(localStorage.getItem(ANSWER_DRAFT_KEY('r1'))).not.toBeNull();
    await act(async () => box.onSend());
    await waitFor(() => expect(calls).toContain('onSent'));
    expect(calls).toEqual(['answer {"text":"Blue, please","attachments":[]}', 'onSent']);
    expect(localStorage.getItem(ANSWER_DRAFT_KEY('r1'))).toBeNull();
  });

  it('a second Send before the first one answered posts nothing more', async () => {
    const pending = deferred<unknown>();
    answer = () => pending.promise;
    await open();
    await act(async () => box.onText('Blue'));
    await act(async () => {
      box.onSend();
      box.onSend();
    });
    expect(box.busy).toBe(true);
    expect(calls.filter((c) => c.startsWith('answer'))).toHaveLength(1);
    await act(async () => pending.reject(new ApiRequestError(409, 'run_busy', 'busy')));
    await waitFor(() => expect(box.busy).toBe(false));
    // Once that send failed, the next one goes out.
    answer = () => ({ delivery: 'picker' });
    await act(async () => box.onSend());
    await waitFor(() => expect(calls.filter((c) => c.startsWith('answer'))).toHaveLength(2));
  });

  it('a chip clicked while its answer goes out sends nothing more and leaves the box alone', async () => {
    const pending = deferred<unknown>();
    answer = () => pending.promise;
    await open();
    await act(async () => {
      box.onOption(0);
      box.onOption(1);
      box.onSend();
    });
    expect(box.busy).toBe(true);
    expect(calls).toEqual(['answer {"option":0,"optionLabel":"Red"}']);
    expect(box.text).toBe('');
    await act(async () => pending.resolve({ delivery: 'picker' }));
    await waitFor(() => expect(calls).toEqual(['answer {"option":0,"optionLabel":"Red"}', 'onSent']));
  });

  it('a 413 with files attached says the files are too large; without files it is the server text', async () => {
    answer = () => {
      throw new ApiRequestError(413, 'http_error', 'Payload Too Large');
    };
    await open();
    await act(async () => box.onFiles([file('shot.png')]));
    expect(box.files).toHaveLength(1);
    await act(async () => box.onSend());
    await waitFor(() => expect(box.error).toBe(MATERIALS_TOO_LARGE_TEXT));
    expect(box.busy).toBe(false);
    expect(calls).not.toContain('onSent');

    await act(async () => box.onRemoveFile(box.files[0]!.id));
    await act(async () => box.onText('Blue'));
    await act(async () => box.onSend());
    await waitFor(() => expect(box.error).toBe('Payload Too Large'));
  });

  it("core's refusal codes are worded for the person", async () => {
    answer = () => {
      throw new ApiRequestError(409, 'no_question', 'run is not waiting');
    };
    await open();
    await act(async () => box.onText('Blue'));
    await act(async () => box.onSend());
    await waitFor(() =>
      expect(box.error).toBe('This run is not waiting for an answer any more. Your draft is kept.'),
    );
  });
});

describe('useAnswer: option chips', () => {
  it("with nothing typed, a chip answers Claude's picker by its number", async () => {
    await open();
    await act(async () => box.onOption(1));
    await waitFor(() => expect(calls).toEqual(['answer {"option":1,"optionLabel":"Green"}', 'onSent']));
  });

  it('with an answer typed, a chip goes into the box, and the next chip replaces it', async () => {
    await open();
    await act(async () => box.onText('Blue first'));
    await act(async () => box.onOption(0));
    expect(box.text).toBe('Blue first\nRed');
    await act(async () => box.onOption(1));
    expect(box.text).toBe('Blue first\nGreen');
    expect(calls).toEqual([]);
  });

  it('after a typed change, the next chip adds its option, even after a line equal to the last chip (F-5)', async () => {
    await open();
    await act(async () => box.onText('Blue first'));
    await act(async () => box.onOption(0));
    expect(box.text).toBe('Blue first\nRed');
    await act(async () => box.onText('Blue first\nRed\nor else\nRed'));
    await act(async () => box.onOption(1));
    expect(box.text).toBe('Blue first\nRed\nor else\nRed\nGreen');
  });

  it('a chip while a typed answer goes out leaves the box alone (F-11)', async () => {
    const pending = deferred<unknown>();
    answer = () => pending.promise;
    await open();
    await act(async () => box.onText('Blue'));
    await act(async () => {
      box.onSend();
      box.onOption(0);
    });
    expect(box.busy).toBe(true);
    expect(box.text).toBe('Blue');
    await act(async () => pending.reject(new ApiRequestError(409, 'run_busy', 'busy')));
    await waitFor(() => expect(box.busy).toBe(false));
    expect(box.text).toBe('Blue');
  });

  it('a permission is answered with one click, and a message begun before it stays', async () => {
    saveDraft('r1', 'also add B');
    await open({ ...question, kind: 'permission' });
    await act(async () => box.onOption(0));
    await waitFor(() => expect(calls).toEqual(['answer {"option":0,"optionLabel":"Red"}', 'onSent']));
    expect(loadDraft('r1')).toBe('also add B');
  });

  it('with files attached, a chip goes into the box so the files are not dropped', async () => {
    await open();
    await act(async () => box.onFiles([file('shot.png')]));
    await act(async () => box.onOption(0));
    expect(box.text).toBe('Red');
    expect(calls).toEqual([]);
  });

  it('when the numbers may not match, one click still answers, in words', async () => {
    await open({ ...question, pickerChips: false });
    await act(async () => box.onOption(0));
    await waitFor(() => expect(calls).toEqual(['answer {"text":"Red"}', 'onSent']));
  });
});

describe('useAnswer: suggestions', () => {
  it('fills an empty box, and asks before replacing a typed answer', async () => {
    await open();
    await act(async () => box.onSuggest());
    await waitFor(() => expect(box.text).toBe('Green'));
    expect(box.confirmReplace).toBe(false);

    await act(async () => box.onText('Blue'));
    await act(async () => box.onSuggest());
    await waitFor(() => expect(box.confirmReplace).toBe(true));
    expect(box.text).toBe('Blue');
    await act(async () => box.onReplace());
    expect(box.text).toBe('Green');
  });

  it('one that lands after the box is gone changes nothing and writes no draft', async () => {
    const pending = deferred<unknown>();
    suggestion = () => pending.promise;
    const view = await open();
    await act(async () => box.onSuggest());
    expect(box.suggesting).toBe(true);
    await view.rerender(createElement('p'));
    await act(async () => pending.resolve({ answer: 'Green' }));
    await settle();
    expect(box.text).toBe('');
    expect(box.confirmReplace).toBe(false);
    expect(localStorage.getItem(ANSWER_DRAFT_KEY('r1'))).toBeNull();
  });

  it('one that lands after the answer went out does not write a draft for the next open', async () => {
    const pending = deferred<unknown>();
    suggestion = () => pending.promise;
    await open();
    await act(async () => box.onSuggest());
    await act(async () => box.onOption(0));
    await waitFor(() => expect(calls).toContain('onSent'));
    await act(async () => pending.resolve({ answer: 'Green' }));
    expect(localStorage.getItem(ANSWER_DRAFT_KEY('r1'))).toBeNull();
  });

  it('opens with the draft kept from last time', async () => {
    saveDraft('r1', 'half typed');
    await open();
    expect(box.text).toBe('half typed');
  });
});
