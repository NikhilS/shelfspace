export const PROXYABLE_COVER_HOSTS = [
  'books.google.com',
  'googleusercontent.com',
  'covers.openlibrary.org',
  'openlibrary.org',
  'archive.org',
  'images.randomhouse.com',
  'penguinrandomhouse.com',
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
  'mzstatic.com',
] as const;

export type CoverProxyWidth = 160 | 320 | 640;

export const ALLOWED_COVER_PROXY_WIDTHS: readonly CoverProxyWidth[] = [
  160, 320, 640,
];

export type CoverImageVariant = 'micro' | 'compact' | 'card' | 'detail';

export interface CoverVariantSizing {
  defaultWidth: CoverProxyWidth;
  widths: readonly CoverProxyWidth[];
  sizes: string;
}

const VARIANT_SIZING: Record<CoverImageVariant, CoverVariantSizing> = {
  micro: {
    defaultWidth: 160,
    widths: [160, 320],
    sizes: '64px',
  },
  compact: {
    defaultWidth: 320,
    widths: [160, 320],
    sizes: '(max-width: 640px) 112px, 160px',
  },
  card: {
    defaultWidth: 320,
    widths: [160, 320],
    sizes: '(max-width: 640px) 160px, 220px',
  },
  detail: {
    defaultWidth: 640,
    widths: [320, 640],
    sizes: '(max-width: 640px) 220px, 320px',
  },
};

function matchesProxyHostAllowlist(hostname: string): boolean {
  return PROXYABLE_COVER_HOSTS.some(
    allowed => hostname === allowed || hostname.endsWith(`.${allowed}`),
  );
}

/**
 * Returns true strictly when `rawUrl` is an HTTP(S) URL without embedded
 * credentials whose parsed hostname matches `PROXYABLE_COVER_HOSTS`.
 * Never proxies `data:`, `blob:`, relative URLs, or arbitrary third-party hosts.
 */
export function isProxyableCoverUrl(
  rawUrl: string | null | undefined,
): boolean {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/')
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!hostname) {
      return false;
    }
    return matchesProxyHostAllowlist(hostname);
  } catch {
    return false;
  }
}

/**
 * Clamps a numeric width query parameter into the canonical cover proxy tier
 * (`160`, `320`, or `640`) so caches stay tightly bounded.
 */
export function normalizeCoverProxyWidth(
  rawWidth: unknown,
): CoverProxyWidth | null {
  if (rawWidth === undefined || rawWidth === null || rawWidth === '') {
    return 320;
  }
  const parsed =
    typeof rawWidth === 'number'
      ? rawWidth
      : typeof rawWidth === 'string' && /^\d+$/.test(rawWidth.trim())
        ? Number(rawWidth.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  if (parsed <= 160) {
    return 160;
  }
  if (parsed <= 320) {
    return 320;
  }
  return 640;
}

/**
 * Builds a same-origin `/api/media/cover` resized WebP URL for allowlisted
 * external cover hosts, passing non-allowlisted / local / `data:` URLs through untouched.
 */
export function buildResponsiveCoverUrl(
  src: string | null | undefined,
  width: CoverProxyWidth = 320,
): string | undefined {
  if (!src) {
    return undefined;
  }
  const trimmed = src.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!isProxyableCoverUrl(trimmed)) {
    return trimmed;
  }
  return `/api/media/cover?url=${encodeURIComponent(trimmed)}&w=${width}`;
}

/**
 * Builds a responsive `srcSet` string backed by `/api/media/cover` for
 * allowlisted external cover URLs. Returns `undefined` for non-proxyable URLs.
 */
export function buildResponsiveCoverSrcSet(
  src: string | null | undefined,
  widths: readonly CoverProxyWidth[] = ALLOWED_COVER_PROXY_WIDTHS,
): string | undefined {
  if (!src || !isProxyableCoverUrl(src)) {
    return undefined;
  }
  const trimmed = src.trim();
  return widths
    .map(w => `${buildResponsiveCoverUrl(trimmed, w)} ${w}w`)
    .join(', ');
}

export function getCoverVariantSizing(
  variant: CoverImageVariant,
): CoverVariantSizing {
  return VARIANT_SIZING[variant];
}
