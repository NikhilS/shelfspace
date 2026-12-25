import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  DARK_THEME_COLOR,
  LIGHT_THEME_COLOR,
  resolveEffectiveTheme,
  syncDocumentThemeAndMeta,
} from './themeSync';

describe('themeSync', () => {
  beforeEach(() => {
    document.documentElement.className = '';
    document.documentElement.style.colorScheme = '';
    document.head.innerHTML = '<meta name="theme-color" content="#ffffff" />';
  });

  it('resolves explicit light and dark themes directly', () => {
    expect(resolveEffectiveTheme('light')).toBe('light');
    expect(resolveEffectiveTheme('dark')).toBe('dark');
  });

  it('resolves system theme using prefers-color-scheme media query', () => {
    const darkWin = {
      matchMedia: vi.fn(() => ({matches: true})),
    } as unknown as Window;
    const lightWin = {
      matchMedia: vi.fn(() => ({matches: false})),
    } as unknown as Window;

    expect(resolveEffectiveTheme('system', darkWin)).toBe('dark');
    expect(resolveEffectiveTheme('system', lightWin)).toBe('light');
  });

  it('updates root class, colorScheme, and <meta name="theme-color"> for Android Chrome toolbar tinting', () => {
    const appliedDark = syncDocumentThemeAndMeta('dark', document);
    expect(appliedDark).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe(DARK_THEME_COLOR);

    const appliedLight = syncDocumentThemeAndMeta('light', document);
    expect(appliedLight).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe(LIGHT_THEME_COLOR);
  });

  it('creates <meta name="theme-color"> if absent from document.head', () => {
    document.head.innerHTML = '';
    syncDocumentThemeAndMeta('dark', document);
    const meta = document.querySelector('meta[name="theme-color"]');
    expect(meta).not.toBeNull();
    expect(meta?.getAttribute('content')).toBe(DARK_THEME_COLOR);
  });

  it('syncs apple-mobile-web-app-status-bar-style for iOS standalone light and dark modes', () => {
    document.head.innerHTML =
      '<meta name="theme-color" content="#faf7f2" /><meta name="apple-mobile-web-app-status-bar-style" content="default" />';
    syncDocumentThemeAndMeta('dark', document);
    expect(
      document
        .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
        ?.getAttribute('content'),
    ).toBe('black-translucent');

    syncDocumentThemeAndMeta('light', document);
    expect(
      document
        .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
        ?.getAttribute('content'),
    ).toBe('default');
  });
});
