import type React from 'react';
import {useEffect, useRef} from 'react';
import {m} from 'motion/react';
import {cn} from '../../lib/utils';
import {TACTILE_SPRING, usePrefersReducedMotion} from '../../lib/motion';
import {getTabAriaProps, handleTablistKeyDown} from '../../lib/tablistA11y';

export interface SegmentedControlOption<Value extends string> {
  value: Value;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  title?: string;
  disabled?: boolean;
  testId?: string;
  id?: string;
  ariaLabel?: string;
  onMouseEnter?: () => void;
  onFocus?: () => void;
}

export interface SegmentedControlProps<Value extends string> {
  options: ReadonlyArray<SegmentedControlOption<Value>>;
  value: Value;
  onChange: (value: Value) => void;
  ariaLabel: string;
  /**
   * Prefix used with `tablistA11y` when `role="tablist"`.
   * Pass the same prefix to `getTabPanelAriaProps` on the controlled panel.
   */
  tabPrefix?: string;
  panelId?: string;
  /**
   * Shared Framer Motion `layoutId` for the sliding tactile active pill.
   */
  layoutId?: string;
  /**
   * Semantics mode: `'tablist'` (default, with roving tabindex & Arrow/Home/End navigation)
   * or `'radiogroup'` (for mutually exclusive form options).
   */
  role?: 'tablist' | 'radiogroup';
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
  itemClassName?: string;
  testId?: string;
}

/**
 * Shared Warm Archival Studio segmented switcher.
 * Single-row horizontal scroll (never wraps), roving keyboard navigation via `tablistA11y`,
 * non-color surface/border selection indicator, and unified `TACTILE_SPRING` pill motion.
 */
export function SegmentedControl<Value extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  tabPrefix,
  panelId,
  layoutId,
  role = 'tablist',
  size = 'sm',
  fullWidth = false,
  className,
  itemClassName,
  testId,
}: SegmentedControlProps<Value>) {
  const reducedMotion = usePrefersReducedMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const values = options.map(opt => opt.value);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const activeEl = container.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-checked="true"]',
    );
    if (
      activeEl &&
      typeof activeEl.scrollIntoView === 'function' &&
      container.scrollWidth > container.clientWidth
    ) {
      activeEl.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
  }, [value]);

  const sizeClasses =
    size === 'md'
      ? 'px-3 sm:px-3.5 py-2 text-xs sm:text-sm min-h-[38px] [@media(pointer:coarse)]:min-h-[44px]'
      : 'px-2.5 sm:px-3 py-1.5 text-xs min-h-[32px] [@media(pointer:coarse)]:min-h-[44px]';

  const handleRadioKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const currentIndex = values.indexOf(value);
    if (currentIndex < 0 || values.length <= 1) {
      return;
    }

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      for (let step = 1; step <= options.length; step++) {
        const candidate = (currentIndex + step) % options.length;
        if (!options[candidate]?.disabled) {
          nextIndex = candidate;
          break;
        }
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      for (let step = 1; step <= options.length; step++) {
        const candidate =
          (currentIndex - step + options.length) % options.length;
        if (!options[candidate]?.disabled) {
          nextIndex = candidate;
          break;
        }
      }
    } else if (event.key === 'Home') {
      nextIndex = options.findIndex(opt => !opt.disabled);
    } else if (event.key === 'End') {
      for (let idx = options.length - 1; idx >= 0; idx--) {
        if (!options[idx]?.disabled) {
          nextIndex = idx;
          break;
        }
      }
    }

    if (nextIndex === null || nextIndex < 0 || nextIndex === currentIndex) {
      return;
    }
    event.preventDefault();
    const nextOption = options[nextIndex];
    if (!nextOption) {
      return;
    }
    onChange(nextOption.value);
    const group = event.currentTarget.closest('[role="radiogroup"]');
    const radios = group
      ? Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'))
      : [];
    radios[nextIndex]?.focus();
  };

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        'inline-flex flex-nowrap items-center gap-1 p-1 rounded-lg bg-surface-container border border-outline-variant/60 overflow-x-auto snap-x snap-proximity hide-scrollbar max-w-full',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map(option => {
        const isSelected = option.value === value;
        const tabAria =
          role === 'tablist' && tabPrefix
            ? getTabAriaProps(tabPrefix, option.value, isSelected, panelId)
            : role === 'tablist'
              ? {
                  role: 'tab' as const,
                  'aria-selected': isSelected,
                  tabIndex: isSelected ? 0 : -1,
                }
              : {
                  role: 'radio' as const,
                  'aria-checked': isSelected,
                  tabIndex: isSelected ? 0 : -1,
                };

        return (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            title={option.title}
            data-testid={option.testId}
            aria-label={option.ariaLabel}
            {...tabAria}
            id={option.id ?? ('id' in tabAria ? tabAria.id : undefined)}
            onClick={() => {
              if (!option.disabled) {
                onChange(option.value);
              }
            }}
            onMouseEnter={option.onMouseEnter}
            onFocus={option.onFocus}
            onKeyDown={event => {
              if (role === 'tablist') {
                handleTablistKeyDown(event, values, value, onChange, {
                  prefix: tabPrefix,
                });
              } else {
                handleRadioKeyDown(event);
              }
            }}
            className={cn(
              'relative snap-start inline-flex items-center justify-center gap-1.5 rounded-md font-sans font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed',
              sizeClasses,
              fullWidth && 'flex-1',
              isSelected
                ? 'text-primary font-semibold'
                : 'text-on-surface-variant hover:text-on-surface',
              itemClassName,
            )}
          >
            {isSelected &&
              (layoutId && !reducedMotion ? (
                <m.span
                  layoutId={layoutId}
                  transition={TACTILE_SPRING}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/55"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/55"
                />
              ))}
            {option.icon && (
              <span className="relative z-10 inline-flex items-center shrink-0">
                {option.icon}
              </span>
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {option.label}
            </span>
            {option.badge && (
              <span className="relative z-10 inline-flex items-center shrink-0">
                {option.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
