import { Check } from 'lucide-react';
import {
  Children,
  type ComponentPropsWithoutRef,
  Fragment,
  isValidElement,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useMenuPlace } from './useMenuPlace';
import './select.css';

interface Option {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
  /** The text of the field before a choice; not a choice itself. */
  prompt: boolean;
  /** Belongs to the one above it, as a project does to its group. */
  inside: boolean;
}

const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .filter((part) => typeof part === 'string' || typeof part === 'number')
    .join('');

/** The choices in `<option>` and `<optgroup>` elements, written as for the browser's own select. */
function optionsIn(children: ReactNode, group?: string): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const { props, type } = child as ReactElement<{
      value?: string | number;
      label?: string;
      disabled?: boolean;
      'data-inside'?: boolean;
      'data-prompt'?: boolean;
      children?: ReactNode;
    }>;
    if (type === Fragment) return optionsIn(props.children, group);
    if (type === 'optgroup') return optionsIn(props.children, props.label);
    if (type !== 'option') return [];
    const label = textOf(props.children).trim();
    return [
      {
        value: String(props.value ?? label),
        label,
        disabled: props.disabled === true,
        group,
        prompt: Boolean(props['data-prompt']) || (props.disabled === true && props.value === ''),
        inside: Boolean(props['data-inside']),
      },
    ];
  });
}

/** So long letters typed one after another count as one word to look for. */
const TYPING_MS = 600;

type SelectProps = Omit<ComponentPropsWithoutRef<'button'>, 'onChange' | 'value' | 'type' | 'role'> & {
  value: string | number;
  onChange: (value: string) => void;
  required?: boolean;
  /** `<option>` and `<optgroup>` elements. With `data-prompt`, or disabled and without a value, one is the text
   *  before a choice: the field shows it and the list leaves it out. A list without choices does not open. */
  children: ReactNode;
};

/**
 * One choice out of a list. It opens right at the field on every device, in place of the browser's own
 * select, which a phone shows as a window over the page. The focus stays on the field.
 */
export function Select({ value, onChange, required, disabled, className, children, ...rest }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const field = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const id = useId();

  const all = optionsIn(children);
  const options = all.filter((o) => !o.prompt);
  const chosen = all.find((o) => o.value === String(value)) ?? all.find((o) => !o.disabled);
  const longest = all.reduce((most, { label }) => (label.length > most.length ? label : most), '');
  const optionId = (index: number) => `${id}-${index}`;

  // On top of everything, a dialog included, and cut off by nothing.
  useLayoutEffect(() => {
    if (open) list.current?.showPopover?.();
  }, [open]);
  useMenuPlace(open, field, list, 'left');

  useLayoutEffect(() => {
    const menu = list.current;
    const row = menu?.querySelector<HTMLElement>('[data-active]');
    if (!menu || !row) return;
    const above = row.offsetTop - menu.scrollTop;
    if (above < 0) menu.scrollTop += above - 6;
    else menu.scrollTop += Math.max(0, above + row.offsetHeight + 6 - menu.clientHeight);
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = ({ target }: PointerEvent) => {
      if (target instanceof Node && !field.current?.contains(target) && !list.current?.contains(target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const show = () => {
    const at = options.findIndex((o) => o === chosen);
    setActive(at >= 0 ? at : options.findIndex((o) => !o.disabled));
    setOpen(true);
  };
  const pick = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    setOpen(false);
    if (option.value !== String(value)) onChange(option.value);
  };
  /** The next choice that can be taken, from `from` in the direction of `step`; `from` itself included. */
  const seek = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < options.length; i += step)
      if (!options[i]!.disabled) return setActive(i);
  };
  const find = (letter: string, now: number) => {
    const last = typed.current;
    const text = (now - last.at < TYPING_MS ? last.text : '') + letter.toLocaleLowerCase();
    typed.current = { text, at: now };
    // The same letter again goes to the next one that begins with it.
    const same = [...text].every((c) => c === text[0]);
    const word = same ? text[0]! : text;
    const start = open ? active + (same ? 1 : 0) : 0;
    const order = options.map((_, i) => (start + i) % options.length);
    const hit = order.find(
      (i) => !options[i]!.disabled && options[i]!.label.toLocaleLowerCase().startsWith(word),
    );
    if (!open) show();
    if (hit !== undefined) setActive(hit);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (event.ctrlKey || event.metaKey) return;
    const letter = key.length === 1 && key !== ' ';
    const typing = key === ' ' && event.timeStamp - typed.current.at < TYPING_MS;
    if (letter || typing) find(key, event.timeStamp);
    else if (!open) {
      if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) return;
      show();
    } else if (key === 'ArrowDown') seek(active + 1, 1);
    else if (key === 'ArrowUp') seek(active - 1, -1);
    else if (key === 'Home') seek(0, 1);
    else if (key === 'End') seek(options.length - 1, -1);
    else if (key === 'Enter' || key === ' ') pick(active);
    else if (key === 'Escape') setOpen(false);
    else {
      if (key === 'Tab') setOpen(false);
      return;
    }
    // Not for the page or the dialog around it.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <button
        {...rest}
        ref={field}
        type="button"
        role="combobox"
        disabled={disabled || options.length === 0}
        className={`ui-select${className ? ` ${className}` : ''}`}
        value={chosen?.value ?? ''}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-required={required}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="ui-select-value" data-longest={longest}>
          {chosen?.label}
        </span>
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          popover="manual"
          role="listbox"
          aria-label={rest['aria-label']}
          className="ui-select-list"
          // The field keeps the focus, and a label around both must not press it again.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.preventDefault()}
        >
          {options.map((option, i) => (
            <Fragment key={`${option.group ?? ''}/${option.value}`}>
              {option.group && option.group !== options[i - 1]?.group && (
                <div className="ui-select-group" role="presentation">
                  {option.group}
                </div>
              )}
              <div
                id={optionId(i)}
                role="option"
                className="ui-select-option"
                data-value={option.value}
                data-inside={option.inside || undefined}
                data-grouped={option.group ? true : undefined}
                data-active={i === active || undefined}
                aria-selected={option === chosen}
                aria-disabled={option.disabled || undefined}
                onPointerMove={() => !option.disabled && setActive(i)}
                onClick={() => pick(i)}
              >
                <span>{option.label}</span>
                {option === chosen && <Check className="icon" aria-hidden />}
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}
