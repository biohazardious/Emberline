import { type ComponentPropsWithoutRef, type KeyboardEvent, useLayoutEffect, useRef } from 'react';

const RADIO_STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
const TAB_STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };

type GroupProps = Omit<ComponentPropsWithoutRef<'div'>, 'role' | 'onKeyDown'>;

const choicesIn = (group: HTMLElement, role: string) => [
  ...group.querySelectorAll<HTMLButtonElement>(`button[role="${role}"]:not(:disabled)`),
];

/** One stop of the Tab key for a row of buttons, and the keys that go through them. */
function useOneStop(role: 'radio' | 'tab', chosen: string, chooseOnMove: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  // After every render: which one is chosen is known to the buttons alone.
  useLayoutEffect(() => {
    if (!ref.current) return;
    const choices = choicesIn(ref.current, role);
    const stop = choices.find((c) => c.getAttribute(chosen) === 'true') ?? choices[0];
    for (const choice of choices) choice.tabIndex = choice === stop ? 0 : -1;
  });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const choices = choicesIn(e.currentTarget, role);
    const at = choices.findIndex((c) => c === document.activeElement);
    if (at < 0) return;
    const step = (role === 'tab' ? TAB_STEPS : RADIO_STEPS)[e.key];
    const edge = role === 'tab' ? { Home: 0, End: choices.length - 1 }[e.key] : undefined;
    const to = step === undefined ? edge : (at + step + choices.length) % choices.length;
    if (to === undefined) return;
    e.preventDefault();
    const next = choices[to]!;
    next.focus();
    if (chooseOnMove) next.click();
  };
  return { ref, onKeyDown };
}

/**
 * Buttons of which one is chosen (`role="radio"`), used like the browser's own radio buttons: Tab
 * stops once, and the arrow keys go through them.
 */
export function RadioGroup({
  chooseOnMove = true,
  ...props
}: GroupProps & {
  /** False where a choice does more than show something: Space or Enter chooses then. */
  chooseOnMove?: boolean;
}) {
  return <div role="radiogroup" {...useOneStop('radio', 'aria-checked', chooseOnMove)} {...props} />;
}

/** Tabs (`role="tab"`): Tab stops once, and the arrow keys, Home and End show the others. */
export function TabList(props: GroupProps) {
  return <div role="tablist" {...useOneStop('tab', 'aria-selected', true)} {...props} />;
}
