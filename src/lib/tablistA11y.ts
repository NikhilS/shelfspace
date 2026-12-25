import type {KeyboardEvent} from 'react';

export interface TabAriaProps {
  role: 'tab';
  id: string;
  'aria-selected': boolean;
  'aria-controls': string;
  tabIndex: 0 | -1;
}

export interface TabPanelAriaProps {
  role: 'tabpanel';
  id: string;
  'aria-labelledby': string;
}

export interface TablistKeyDownOptions {
  orientation?: 'horizontal' | 'vertical';
  prefix?: string;
}

function sanitizeTabToken(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  return cleaned || 'tab';
}

export function getTabId(prefix: string, value: string): string {
  return `${prefix}-tab-${sanitizeTabToken(value)}`;
}

export function getTabPanelId(prefix: string, suffix = 'panel'): string {
  return `${prefix}-${sanitizeTabToken(suffix)}`;
}

export function getTabAriaProps(
  prefix: string,
  value: string,
  isSelected: boolean,
  panelId: string = getTabPanelId(prefix),
): TabAriaProps {
  return {
    role: 'tab',
    id: getTabId(prefix, value),
    'aria-selected': isSelected,
    'aria-controls': panelId,
    tabIndex: isSelected ? 0 : -1,
  };
}

export function getTabPanelAriaProps(
  prefix: string,
  activeValue: string,
  panelId: string = getTabPanelId(prefix),
): TabPanelAriaProps {
  return {
    role: 'tabpanel',
    id: panelId,
    'aria-labelledby': getTabId(prefix, activeValue),
  };
}

function focusTabByValue(
  currentTarget: HTMLElement,
  nextValue: string,
  nextIndex: number,
  prefix?: string,
): void {
  const tablist = currentTarget.closest('[role="tablist"]');
  if (prefix) {
    const byId =
      tablist?.querySelector<HTMLElement>(
        `#${CSS.escape(getTabId(prefix, nextValue))}`,
      ) ?? document.getElementById(getTabId(prefix, nextValue));
    if (byId) {
      byId.focus();
      return;
    }
  }
  if (!tablist) {
    return;
  }
  const tabs = Array.from(
    tablist.querySelectorAll<HTMLElement>('[role="tab"]'),
  );
  tabs[nextIndex]?.focus();
}

/**
 * Implements WAI-ARIA Authoring Practices roving keyboard navigation for `role="tablist"`:
 * - Horizontal: `ArrowRight` / `ArrowLeft` (wrapping), `Home`, `End`
 * - Vertical: `ArrowDown` / `ArrowUp` (wrapping), `Home`, `End`
 * Automatically skips disabled tabs, moves DOM focus, and invokes `onSelect`.
 */
export function handleTablistKeyDown<Value extends string>(
  event: KeyboardEvent<HTMLElement>,
  values: readonly Value[],
  currentValue: Value,
  onSelect: (nextValue: Value) => void,
  options: TablistKeyDownOptions = {},
): void {
  // Never hijack browser/OS shortcuts like Cmd/Alt+ArrowLeft/Right history navigation
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (values.length <= 1) {
    return;
  }

  const orientation = options.orientation ?? 'horizontal';
  const nextKey = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  const prevKey = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';

  const currentIndex = values.indexOf(currentValue);
  if (currentIndex < 0) {
    return;
  }

  const tablist = event.currentTarget.closest('[role="tablist"]');
  const domTabs = tablist
    ? Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'))
    : [];

  const isDisabledIndex = (index: number): boolean => {
    const el = domTabs[index];
    if (!el) {
      return false;
    }
    if (el instanceof HTMLButtonElement && el.disabled) {
      return true;
    }
    return el.getAttribute('aria-disabled') === 'true';
  };

  let targetIndex: number | null = null;

  if (event.key === nextKey) {
    for (let step = 1; step <= values.length; step++) {
      const candidate = (currentIndex + step) % values.length;
      if (!isDisabledIndex(candidate)) {
        targetIndex = candidate;
        break;
      }
    }
  } else if (event.key === prevKey) {
    for (let step = 1; step <= values.length; step++) {
      const candidate = (currentIndex - step + values.length) % values.length;
      if (!isDisabledIndex(candidate)) {
        targetIndex = candidate;
        break;
      }
    }
  } else if (event.key === 'Home') {
    for (let idx = 0; idx < values.length; idx++) {
      if (!isDisabledIndex(idx)) {
        targetIndex = idx;
        break;
      }
    }
  } else if (event.key === 'End') {
    for (let idx = values.length - 1; idx >= 0; idx--) {
      if (!isDisabledIndex(idx)) {
        targetIndex = idx;
        break;
      }
    }
  }

  if (targetIndex === null || targetIndex === currentIndex) {
    if (
      event.key === nextKey ||
      event.key === prevKey ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      event.preventDefault();
    }
    return;
  }

  event.preventDefault();
  const nextValue = values[targetIndex];
  onSelect(nextValue);
  focusTabByValue(event.currentTarget, nextValue, targetIndex, options.prefix);
}
