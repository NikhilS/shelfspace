import type {ThemeMode} from '../stores/appStore';

export const LIGHT_THEME_COLOR = '#faf7f2';
export const DARK_THEME_COLOR = '#12100e';

export function resolveEffectiveTheme(
  theme: ThemeMode,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): 'light' | 'dark' {
  if (theme === 'dark' || theme === 'light') {
    return theme;
  }
  const prefersDark =
    Boolean(win) && typeof win?.matchMedia === 'function'
      ? win.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  return prefersDark ? 'dark' : 'light';
}

export function syncDocumentThemeAndMeta(
  theme: ThemeMode,
  doc: Document | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(theme, win);
  if (!doc) {
    return effective;
  }

  const root = doc.documentElement;
  root.classList.remove('light', 'dark');
  root.classList.add(effective);
  root.style.colorScheme = effective;

  const targetColor =
    effective === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  const themeMetas = doc.querySelectorAll('meta[name="theme-color"]');
  if (themeMetas.length > 0) {
    themeMetas.forEach(meta => {
      meta.setAttribute('content', targetColor);
    });
  } else if (doc.head) {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', targetColor);
    doc.head.appendChild(meta);
  }

  const iosStatusBarStyle =
    effective === 'dark' ? 'black-translucent' : 'default';
  const iosStatusMeta = doc.querySelector(
    'meta[name="apple-mobile-web-app-status-bar-style"]',
  );
  if (iosStatusMeta) {
    iosStatusMeta.setAttribute('content', iosStatusBarStyle);
  }

  return effective;
}
