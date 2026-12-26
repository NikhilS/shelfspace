import {useEffect, useState} from 'react';
import {useAppStore} from '../stores/appStore';

function readSystemPrefersDark(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readDomDarkClass(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return (
    document.documentElement.classList.contains('dark') ||
    document.documentElement.getAttribute('data-theme') === 'dark'
  );
}

/**
 * Reactively resolves whether the active theme is dark, subscribing to
 * `useAppStore(s => s.theme)` and OS `(prefers-color-scheme: dark)` changes
 * so HTML5 Canvas and SVG visualizers repaint immediately on theme switches.
 */
export function useResolvedDarkTheme(): boolean {
  const theme = useAppStore(state => state.theme);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    readSystemPrefersDark(),
  );
  const [domDark, setDomDark] = useState<boolean>(() => readDomDarkClass());

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return undefined;
    }

    setDomDark(readDomDarkClass());
    const observer = new MutationObserver(() => {
      setDomDark(readDomDarkClass());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  if (theme === 'dark') {
    return true;
  }
  if (theme === 'light') {
    return false;
  }
  return systemDark || domDark;
}
