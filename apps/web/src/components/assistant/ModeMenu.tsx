import type { AssistantMode } from '@emberline/protocol';
import { FastForward, ListChecks, Zap } from 'lucide-react';
import { useId, useState } from 'react';
import { MoreMenu } from '../ui/MoreMenu';
import { Modal } from '../ui/Modal';
import { t } from '../../i18n';
import './assistant.css';

const MODES = [
  {
    id: 'plan',
    label: t('Plan'),
    icon: ListChecks,
    does: t('Shows the steps and waits for your yes.'),
  },
  {
    id: 'half_auto',
    label: t('Half auto'),
    icon: FastForward,
    does: t('Does it at once. Asks before it deletes something or changes the live site.'),
  },
  {
    id: 'full_auto',
    label: t('Full auto'),
    icon: Zap,
    does: t('Asks nothing, also not before it deletes or deploys.'),
  },
] as const satisfies readonly { id: AssistantMode; [key: string]: unknown }[];

export const modeText = (mode: AssistantMode): string => MODES.find((m) => m.id === mode)!.does;

/** What the assistant does without a press: a button that names the mode and opens the three of them. */
export function ModeMenu({
  mode,
  onChange,
  align = 'left',
}: {
  mode: AssistantMode;
  onChange: (mode: AssistantMode) => void;
  align?: 'left' | 'right';
}) {
  const id = useId();
  const [asks, setAsks] = useState(false);
  const { label, icon } = MODES.find((m) => m.id === mode)!;
  return (
    <div className="assistant-mode" data-mode={mode}>
      <MoreMenu
        label={label}
        ariaLabel={t('Mode: {mode}', { mode: label })}
        icon={icon}
        align={align}
        items={MODES.map((m) => ({
          id: m.id,
          label: m.label,
          description: m.does,
          icon: <m.icon className="icon" />,
          selected: m.id === mode,
          onSelect: () => {
            if (m.id === mode) return;
            if (m.id === 'full_auto') setAsks(true);
            else onChange(m.id);
          },
        }))}
      />
      {asks && (
        <Modal id={id} title={t('Turn on Full auto?')} onClose={() => setAsks(false)}>
          <p>
            {t(
              'The assistant then also deletes tasks, schedules and whole projects, and puts new versions on your server, without asking you. What it deletes cannot be brought back.',
            )}
          </p>
          <p className="muted small">
            {t('It still never sees your passwords and keys. The chat shows what it did.')}
          </p>
          <div className="assistant-card-actions">
            <button type="button" className="btn" onClick={() => setAsks(false)}>
              {t('Cancel')}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setAsks(false);
                onChange('full_auto');
              }}
            >
              {t('Turn on')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
