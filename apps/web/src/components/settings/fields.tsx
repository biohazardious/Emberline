import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { t } from '../../i18n';
import { type KeptForm, useKeptForm } from '../../keptDrafts';
import { sayNotice } from '../../savedNotice';
import { Disclosure } from '../ui/Disclosure';
import { SaveBar } from '../ui/SaveBar';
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

export interface TypedFields<T extends Record<string, string>> {
  form: KeptForm<T>;
  saving: boolean;
  /** The last try did not work. */
  failed: boolean;
  submit: (event: FormEvent) => void;
  discard: () => void;
  /** The value and handler of one input. */
  field: (name: keyof T) => { value: string; onChange: (e: { target: { value: string } }) => void };
}

/**
 * What is typed waits for Save, and stays where it is while another page is open. `save` gets only what
 * was changed and says whether it worked. The key starts with `settings/<section>/`, which marks the section.
 */
export function useTypedFields<T extends Record<string, string>>(
  key: string,
  saved: T,
  save: (changed: Partial<T>) => Promise<boolean>,
): TypedFields<T> {
  const form = useKeptForm(key, saved);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { changed, dirty, values } = form;
  const submit = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setFailed(false);
    const worked = await save(changed);
    if (worked) form.forget(changed);
    setFailed(!worked);
    setSaving(false);
  };
  return {
    form,
    saving,
    failed,
    submit: (event) => {
      event.preventDefault();
      void submit();
    },
    discard: () => {
      setFailed(false);
      form.forget();
    },
    field: (name) => ({
      value: values[name] ?? '',
      onChange: (e) => {
        sayNotice(null);
        form.set({ [name]: e.target.value } as Partial<T>);
      },
    }),
  };
}

/** The form around typed settings, with Save and Discard while something is not saved. */
export function TypedForm<T extends Record<string, string>>({
  fields,
  error,
  children,
}: {
  fields: TypedFields<T>;
  /** Why saving did not work. */
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <form className="settings-stack" onSubmit={fields.submit}>
      {children}
      <SaveBar
        dirty={fields.form.dirty}
        saving={fields.saving}
        message={fields.failed && error ? error : undefined}
        onDiscard={fields.discard}
      />
    </form>
  );
}

/** A number between `min` and `max`. The browser says what is wrong with another one. */
export function NumberRow({
  label,
  summary,
  details,
  min,
  max,
  whole = true,
  field,
}: {
  label: string;
  summary: string;
  details?: ReactNode;
  min: number;
  max: number;
  whole?: boolean;
  field: ReturnType<TypedFields<Record<string, string>>['field']>;
}) {
  const id = useId();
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
          required
          min={min}
          max={max}
          step={whole ? 1 : 'any'}
          {...field}
        />
      }
    />
  );
}
