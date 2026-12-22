import type { PermissionMode } from '@emberline/protocol';
import { t } from '../i18n';

export const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: t('Ask'), hint: t('Claude asks before edits and commands') },
  { value: 'acceptEdits', label: t('Accept edits'), hint: t('File edits auto-approved; commands still ask') },
  {
    value: 'auto',
    label: t('Autonomous'),
    hint: t('Runs unattended; Bash, edits and writes are pre-approved'),
  },
  { value: 'plan', label: t('Plan only'), hint: t('Read-only planning, no changes') },
  {
    value: 'bypassPermissions',
    label: t('Unattended'),
    hint: t('No prompts at all, only inside the isolated runner'),
  },
];

export const modeHint = (mode: PermissionMode) => MODES.find((m) => m.value === mode)?.hint ?? '';

/** Segmented radio group for Claude Code's `--permission-mode`. */
export function PermissionModePicker({
  value,
  onChange,
}: {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={t('Permission mode')}>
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
    </div>
  );
}
