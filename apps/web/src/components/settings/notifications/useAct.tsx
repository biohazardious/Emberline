import { useState } from 'react';
import { errorMessage } from '../../../api';

/**
 * Runs one action at a time and keeps what it said, or why it failed, to show below it. `doing` are the
 * words given for the action while it is under way.
 */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [doing, setDoing] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  const act = async (what: () => Promise<string | null>, words: string | null = null) => {
    setBusy(true);
    setDoing(words);
    setSaid(null);
    try {
      const text = await what();
      if (text) setSaid({ text, failed: false });
    } catch (e) {
      setSaid({ text: errorMessage(e), failed: true });
    } finally {
      setBusy(false);
      setDoing(null);
    }
  };
  const message = said && (
    <p className={said.failed ? 'form-error' : 'muted small'} role={said.failed ? 'alert' : 'status'}>
      {said.text}
    </p>
  );
  return { act, busy, doing, message };
}
