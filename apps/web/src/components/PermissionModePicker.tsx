import type { PermissionMode } from '@emberline/protocol';
import { t } from '../i18n';
import { RadioGroup } from './ui/RadioGroup';

/** What an agent may do without asking: the one list of names, for tasks and for schedules. */
export const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: t('Ask'), hint: t('The agent asks before edits and commands') },
  {
    value: 'acceptEdits',
    label: t('Accept edits'),
    hint: t('The agent edits files by itself and asks before commands'),
  },
  {
    value: 'auto',
    label: t('Autonomous'),
    hint: t('The agent works by itself: edits and commands are allowed in advance'),
  },
  { value: 'plan', label: t('Plan only'), hint: t('Read-only planning, no changes') },
  {
    value: 'bypassPermissions',
    label: t('Never ask'),
    hint: t('Nothing at all is asked, not even what Autonomous still holds back'),
  },
];

/** Those a schedule can use: nobody is there to answer. */
export const CRON_MODES = ['auto', 'bypassPermissions'] as const satisfies readonly PermissionMode[];

export const modeLabel = (mode: PermissionMode) => MODES.find((m) => m.value === mode)?.label ?? mode;
export const modeHint = (mode: PermissionMode) => MODES.find((m) => m.value === mode)?.hint ?? '';

/** Segmented radio group for the permission mode. */
export function PermissionModePicker({
  value,
  onChange,
}: {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
}) {
  return (
    <RadioGroup className="segmented" aria-label={t('Permission mode')}>
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={value === m.value}
          className={value === m.value ? 'active' : ''}
          title={m.hint}
          onClick={() => onChange(m.value)}
        >
          {m.label}
        </button>
      ))}
    </RadioGroup>
  );
}
