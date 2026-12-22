import { useState } from 'react';
import { errorMessage } from '../../../api';

/** Runs one action at a time and keeps what it said, or why it failed, to show below it. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  const act = async (what: () => Promise<string | null>) => {
    setBusy(true);
    setSaid(null);
    try {
      const text = await what();
      if (text) setSaid({ text, failed: false });
    } catch (e) {
      setSaid({ text: errorMessage(e), failed: true });
    } finally {
      setBusy(false);
    }
  };
  const message = said && (
    <p className={said.failed ? 'form-error' : 'muted small'} role={said.failed ? 'alert' : 'status'}>
      {said.text}
    </p>
  );
  return { act, busy, message };
}
