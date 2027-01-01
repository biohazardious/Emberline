import { type ComponentPropsWithoutRef, type KeyboardEvent, useLayoutEffect, useRef } from 'react';

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

const choicesIn = (group: HTMLElement) => [
  ...group.querySelectorAll<HTMLButtonElement>('button[role="radio"]:not(:disabled)'),
];

/**
 * Buttons of which one is chosen (`role="radio"`), used like the browser's own radio buttons: Tab
 * stops once, and the arrow keys go through them.
 */
export function RadioGroup({
  chooseOnMove = true,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'role' | 'onKeyDown'> & {
  /** False where a choice does more than show something: Space or Enter chooses then. */
  chooseOnMove?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // After every render: which one is chosen is known to the buttons alone.
  useLayoutEffect(() => {
    if (!ref.current) return;
    const choices = choicesIn(ref.current);
    const stop = choices.find((c) => c.getAttribute('aria-checked') === 'true') ?? choices[0];
    for (const choice of choices) choice.tabIndex = choice === stop ? 0 : -1;
  });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[e.key];
    if (step === undefined || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const choices = choicesIn(e.currentTarget);
    const at = choices.findIndex((c) => c === document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const next = choices[(at + step + choices.length) % choices.length]!;
    next.focus();
    if (chooseOnMove) next.click();
  };
  return <div ref={ref} role="radiogroup" onKeyDown={onKeyDown} {...props} />;
}
