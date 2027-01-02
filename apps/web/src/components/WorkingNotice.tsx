import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { onWorking, watchPresses, type Working } from '../pressed';

/** Says that a press takes a while: aloud always, and in sight where its button is gone, as in a menu. */
export function WorkingNotice() {
  const [now, setNow] = useState<Working>(null);
  useEffect(() => {
    const stopListening = onWorking(setNow);
    const stopWatching = watchPresses();
    return () => {
      stopListening();
      stopWatching();
    };
  }, []);
  // Always there: a screen reader reads only what comes into a region it knows.
  return (
    <div role="status" className={now === 'hidden' ? 'working-notice' : 'sr-only'}>
      {now && t('One moment…')}
    </div>
  );
}
