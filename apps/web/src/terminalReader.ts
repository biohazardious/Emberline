/** Whether terminals keep a text of their screen for a screen reader, on this device only. */
const KEY = 'emberline.terminalReader';

export function terminalReader(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** For the terminals that are opened from now on. */
export function setTerminalReader(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: it stays as it was.
  }
}
