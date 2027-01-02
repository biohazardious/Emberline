/**
 * Shows that a press is being worked on, whatever was pressed: the button carries `aria-busy` (a moving
 * line, see controls.css) until the requests it sent have their answers. Listeners hear of a press
 * that takes longer than a moment.
 */

/** A request belongs to a press that came so shortly before it. */
const SAME_PRESS_MS = 300;
/** What is answered sooner needs no words. */
const SLOW_MS = 700;

interface Press {
  button: Element;
  at: number;
  requests: number;
  timer?: ReturnType<typeof setTimeout>;
  slow: boolean;
}

/** What is said of a slow press. `hidden`: its button is gone, so words in sight have to say it. */
export type Working = 'shown' | 'hidden' | null;

const working = new Set<Press>();
const listeners = new Set<(now: Working) => void>();
let last: Press | null = null;

export function workingNow(): Working {
  const slow = [...working].filter((press) => press.slow);
  if (slow.length === 0) return null;
  return slow.some(({ button }) => !button.isConnected) ? 'hidden' : 'shown';
}

const publish = () => listeners.forEach((listener) => listener(workingNow()));

export function onWorking(listener: (now: Working) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Notes what is pressed before its own handler sees it. */
export function watchPresses(): () => void {
  const note = (event: Event) => {
    const from = event.target instanceof Element ? event.target : null;
    const button =
      event instanceof SubmitEvent
        ? event.submitter
        : (from?.closest('button, [role="menuitem"], summary') ?? null);
    last = button && { button, at: Date.now(), requests: 0, slow: false };
  };
  window.addEventListener('click', note, true);
  window.addEventListener('submit', note, true);
  return () => {
    window.removeEventListener('click', note, true);
    window.removeEventListener('submit', note, true);
  };
}

/** Ties a request that changes something to the press that sent it. */
export function pressWaitsFor<T>(answer: Promise<T>): Promise<T> {
  const press = last;
  if (!press || (press.requests === 0 && Date.now() - press.at > SAME_PRESS_MS)) return answer;
  press.requests += 1;
  if (press.requests === 1) {
    working.add(press);
    press.button.setAttribute('aria-busy', 'true');
    press.timer = setTimeout(() => {
      press.slow = true;
      publish();
    }, SLOW_MS);
  }
  const over = () => {
    press.requests -= 1;
    if (press.requests > 0) return;
    clearTimeout(press.timer);
    working.delete(press);
    press.button.removeAttribute('aria-busy');
    if (last === press) last = null;
    if (press.slow) publish();
  };
  void answer.then(over, over);
  return answer;
}
