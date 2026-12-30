/** The field for a code of an authenticator app, or a recovery code. */
export function CodeField({
  id,
  label,
  value,
  onChange,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        className="input"
        type="text"
        // Recovery codes have letters, so no field for numbers only.
        autoComplete="one-time-code"
        autoCapitalize="characters"
        autoFocus={autoFocus}
        spellCheck={false}
        maxLength={32}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
