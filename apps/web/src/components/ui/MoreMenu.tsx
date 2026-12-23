import { type LucideIcon, MoreHorizontal } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { menuPlace } from './menuPlace';
import { t } from '../../i18n';

export interface MoreMenuItem {
  id?: string;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
  href?: string;
  target?: string;
  rel?: string;
  danger?: boolean;
  disabled?: boolean;
}

export interface MoreMenuProps {
  items: readonly MoreMenuItem[];
  label?: ReactNode;
  ariaLabel?: string;
  align?: 'left' | 'right';
  className?: string;
  /** Shows the dots alone, for a menu on every row of a list; needs `ariaLabel`. */
  compact?: boolean;
  /** Takes the place of the dots. */
  icon?: LucideIcon;
}

export function MoreMenu({
  items,
  label = t('More'),
  ariaLabel,
  align = 'right',
  className,
  compact = false,
  icon: Icon = MoreHorizontal,
}: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const enabledIndices = items
    .map((item, index) => (item.disabled ? -1 : index))
    .filter((index) => index >= 0);

  const focusItem = (index: number) => {
    setActiveIndex(index);
    const elements = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    elements?.[index]?.focus();
  };

  // Fixed to the screen: beside its button it was cut off by whatever scrolls, and by a phone's edges.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = triggerRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      // `main` ends where a phone's bottom bar begins; a menu outside it (a dialog) has the whole window.
      const main = button.closest('main')?.getBoundingClientRect();
      const area = {
        left: Math.max(0, main?.left ?? 0),
        top: Math.max(0, main?.top ?? 0),
        right: Math.min(window.innerWidth, main?.right ?? window.innerWidth),
        bottom: Math.min(window.innerHeight, main?.bottom ?? window.innerHeight),
      };
      Object.assign(menu.style, { left: '0px', top: '0px', maxHeight: '' });
      // Not always 0, 0: an ancestor with a transform moves what is fixed inside it.
      const at = menu.getBoundingClientRect();
      const to = menuPlace(button.getBoundingClientRect(), at, area, align);
      Object.assign(menu.style, {
        left: `${to.left - at.left}px`,
        top: `${to.top - at.top}px`,
        maxHeight: `${to.maxHeight}px`,
      });
    };
    const onScroll = (event: Event) => {
      if (event.target !== menuRef.current) place();
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const elements = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (elements) {
      const firstIdx = [...elements].findIndex((el) => !el.hasAttribute('disabled'));
      const targetIdx = firstIdx >= 0 ? firstIdx : 0;
      setActiveIndex(targetIdx);
      elements[targetIdx]?.focus();
    }

    const onPointerDown = (event: PointerEvent | MouseEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const closeAndRestoreFocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
      return;
    }
    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(activeIndex);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextPos = currentPos < 0 ? 0 : (currentPos + 1) % enabledIndices.length;
      const nextIndex = enabledIndices[nextPos]!;
      focusItem(nextIndex);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prevPos = currentPos <= 0 ? enabledIndices.length - 1 : (currentPos - 1) % enabledIndices.length;
      const prevIndex = enabledIndices[prevPos]!;
      focusItem(prevIndex);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(enabledIndices[0]!);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(enabledIndices[enabledIndices.length - 1]!);
    }
  };

  const selectItem = (item: MoreMenuItem) => {
    if (item.disabled) return;
    item.onSelect?.();
    closeAndRestoreFocus();
  };

  return (
    <div className={`ui-more${className ? ` ${className}` : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`${compact ? 'icon-btn' : 'btn btn-sm'} ui-more-trigger${open ? ' active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
      >
        <Icon className="icon" aria-hidden="true" />
        {!compact && <span>{label}</span>}
      </button>
      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label={ariaLabel ?? (typeof label === 'string' ? label : t('More actions'))}
          className="ui-more-menu"
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item, index) => {
            const content = (
              <>
                {item.icon && (
                  <span className="ui-more-item-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span className="ui-more-item-body">
                  <span className="ui-more-item-label">{item.label}</span>
                  {item.description && <span className="ui-more-item-desc muted">{item.description}</span>}
                </span>
              </>
            );
            const itemClass = `ui-more-item${item.danger ? ' danger' : ''}${
              item.disabled ? ' disabled' : ''
            }`;

            if (item.href && !item.disabled) {
              return (
                <a
                  key={item.id ?? index}
                  role="menuitem"
                  href={item.href}
                  target={item.target}
                  rel={item.rel}
                  tabIndex={activeIndex === index ? 0 : -1}
                  className={itemClass}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => selectItem(item)}
                >
                  {content}
                </a>
              );
            }

            return (
              <button
                key={item.id ?? index}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                tabIndex={activeIndex === index ? 0 : -1}
                className={itemClass}
                onFocus={() => setActiveIndex(index)}
                onClick={() => selectItem(item)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    selectItem(item);
                  }
                }}
              >
                {content}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
