import { type ReactNode, useEffect, useId, useState } from 'react';
import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';
import { SettingRow } from '../ui/SettingRow';
import { Switch } from '../ui/Switch';

/** A titled group of settings. */
export function SettingsGroup({
  title,
  help,
  now,
  children,
}: {
  title: string;
  help?: string;
  /** What is chosen, said in one line: the rows stay closed until they are asked for. */
  now?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="settings-group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {now === undefined ? (
        <>
          {help && <p className="settings-group-help muted">{help}</p>}
          <div className="settings-group-rows">{children}</div>
        </>
      ) : (
        <>
          <p className="settings-group-help muted">{now}</p>
          <Disclosure label={t('Change')}>
            {help && <p className="settings-group-help muted">{help}</p>}
            <div className="settings-group-rows">{children}</div>
          </Disclosure>
        </>
      )}
    </section>
  );
}

/** A setting that is on or off. */
export function SwitchRow({
  label,
  summary,
  details,
  checked,
  onChange,
}: {
  label: string;
  summary: string;
  details?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <SettingRow
      label={label}
      summary={summary}
      details={details}
      control={<Switch checked={checked} onChange={onChange} ariaLabel={label} />}
    />
  );
}

/** Text that is saved when the person leaves the field or presses Enter, and put back when it is refused. */
export function useCommitted(value: string, commit: (next: string) => Promise<boolean> | void) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = async () => {
    if (text === value) return;
    if ((await commit(text)) === false) setText(value);
  };
  return {
    value: text,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: () => void done(),
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      void done();
    },
  };
}

/** A number between `min` and `max`; anything else becomes the nearest one that is allowed. */
export function NumberRow({
  label,
  summary,
  details,
  value,
  min,
  max,
  whole = true,
  onSave,
}: {
  label: string;
  summary: string;
  details?: ReactNode;
  value: number;
  min: number;
  max: number;
  whole?: boolean;
  onSave: (next: number) => Promise<boolean>;
}) {
  const id = useId();
  const field = useCommitted(String(value), async (text) => {
    const typed = whole ? Math.round(Number(text)) : Number(text);
    if (text.trim() === '' || !Number.isFinite(typed)) return false;
    const next = Math.min(max, Math.max(min, typed));
    if (next === value) return false;
    return onSave(next);
  });
  return (
    <SettingRow
      label={label}
      htmlFor={id}
      summary={summary}
      details={details}
      control={
        <input
          id={id}
          type="number"
          className="input settings-number-input"
          min={min}
          max={max}
          step={whole ? 1 : 'any'}
          {...field}
        />
      }
    />
  );
}
