import {foldAuthorOrthography} from './authorNormalization';

export const USERNAME_MIN_GRAPHEMES_DEFAULT = 3;
export const USERNAME_MIN_GRAPHEMES_IDEOGRAPHIC = 2;
export const USERNAME_MAX_GRAPHEMES = 30;
export const USERNAME_MAX_UTF8_BYTES = 64;

/**
 * Reserved URL handles (checked against the accent-folded reservation key) so
 * personal handles can never shadow application routes, API prefixes, or brand terms.
 */
export const RESERVED_USERNAMES = new Set<string>([
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'book',
  'books',
  'bookish',
  'companion',
  'constellation',
  'constellations',
  'developers',
  'docs',
  'explore',
  'help',
  'home',
  'legal',
  'libraries',
  'library',
  'login',
  'logout',
  'map',
  'me',
  'oauth',
  'privacy',
  'profile',
  'reading',
  'robots',
  'search',
  'settings',
  'share',
  'share-target',
  'shelf',
  'shelves',
  'shelfspace',
  'signin',
  'signup',
  'static',
  'status',
  'support',
  'terms',
  'timeline',
  'trpc',
  'u',
  'user',
  'users',
  'virtual',
  'well-known',
  'www',
]);

export type UsernameValidationReason =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'invalid_characters'
  | 'invalid_edges'
  | 'consecutive_separators'
  | 'mixed_scripts'
  | 'reserved';

export type UsernameValidationResult =
  | {
      valid: true;
      /** Canonical NFKC lowercase handle preserving the user's chosen accents/script. */
      username: string;
      /** Accent-folded lowercase reservation key used for global uniqueness & reserved checks. */
      usernameKey: string;
    }
  | {
      valid: false;
      reason: UsernameValidationReason;
      message: string;
    };

const ALLOWED_CHARS_REGEX = /^[\p{L}\p{M}\p{Nd}_-]+$/u;
const VALID_START_REGEX = /^[\p{L}\p{Nd}]/u;
const VALID_END_REGEX = /[\p{L}\p{M}\p{Nd}]$/u;
const CONSECUTIVE_SEPARATORS_REGEX = /[-_]{2}/;
const CONTROL_OR_FORMAT_REGEX = /\p{C}/u;
const IDEOGRAPHIC_OR_KANA_LETTER_REGEX =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NON_IDEOGRAPHIC_LETTER_REGEX =
  /(?=[\p{L}])[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

type ScriptFamily =
  | 'latin'
  | 'cyrillic'
  | 'greek'
  | 'japanese'
  | 'korean'
  | 'devanagari'
  | 'arabic'
  | 'hebrew'
  | 'bengali'
  | 'tamil'
  | 'telugu'
  | 'thai'
  | 'other';

function classifyLetterScript(ch: string): ScriptFamily | null {
  if (!/\p{L}/u.test(ch)) {
    return null;
  }
  if (/\p{Script=Latin}/u.test(ch)) {
    return 'latin';
  }
  if (/\p{Script=Cyrillic}/u.test(ch)) {
    return 'cyrillic';
  }
  if (/\p{Script=Greek}/u.test(ch)) {
    return 'greek';
  }
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) {
    return 'japanese';
  }
  if (/\p{Script=Hangul}/u.test(ch)) {
    return 'korean';
  }
  if (/\p{Script=Han}/u.test(ch)) {
    // Han characters are shared by Chinese, Japanese, and Korean; handled separately below.
    return 'japanese';
  }
  if (/\p{Script=Devanagari}/u.test(ch)) {
    return 'devanagari';
  }
  if (/\p{Script=Arabic}/u.test(ch)) {
    return 'arabic';
  }
  if (/\p{Script=Hebrew}/u.test(ch)) {
    return 'hebrew';
  }
  if (/\p{Script=Bengali}/u.test(ch)) {
    return 'bengali';
  }
  if (/\p{Script=Tamil}/u.test(ch)) {
    return 'tamil';
  }
  if (/\p{Script=Telugu}/u.test(ch)) {
    return 'telugu';
  }
  if (/\p{Script=Thai}/u.test(ch)) {
    return 'thai';
  }
  return 'other';
}

/**
 * Blocks homograph-prone mixed scripts (e.g. Latin + Cyrillic or Latin + Greek)
 * and unrelated multi-script mixes while permitting natural script combinations
 * such as Japanese (Han + Hiragana + Katakana), Korean (Hangul + Han), or a
 * single non-Latin script paired with digits/hyphens/underscores.
 */
export function hasConfusableMixedScripts(value: string): boolean {
  const families = new Set<ScriptFamily>();
  let hasHan = false;
  let hasKana = false;
  let hasHangul = false;

  for (const ch of value) {
    if (/\p{Script=Han}/u.test(ch)) {
      hasHan = true;
      continue;
    }
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) {
      hasKana = true;
      families.add('japanese');
      continue;
    }
    if (/\p{Script=Hangul}/u.test(ch)) {
      hasHangul = true;
      families.add('korean');
      continue;
    }
    const family = classifyLetterScript(ch);
    if (family) {
      families.add(family);
    }
  }

  // Attach Han to Japanese or Korean if present; otherwise treat as its own family ('japanese' CJK bucket).
  if (hasHan && !hasKana && !hasHangul) {
    families.add('japanese');
  }

  // Block classic confusable pairs across Latin / Cyrillic / Greek.
  const confusableCount =
    (families.has('latin') ? 1 : 0) +
    (families.has('cyrillic') ? 1 : 0) +
    (families.has('greek') ? 1 : 0);
  if (confusableCount > 1) {
    return true;
  }

  // Block mixing two distinct non-Latin scripts (e.g. Arabic + Devanagari, Kana + Hangul).
  const nonLatinFamilies = [...families].filter(f => f !== 'latin');
  if (nonLatinFamilies.length > 1) {
    return true;
  }

  return false;
}

/**
 * Counts user-perceived grapheme clusters so scripts with combining marks
 * (e.g. Devanagari matras, accented Latin, Thai) are measured naturally.
 */
export function countUsernameGraphemes(value: string): number {
  if (!value) {
    return 0;
  }
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
    let count = 0;
    for (const _segment of segmenter.segment(value)) {
      void _segment;
      count += 1;
    }
    return count;
  }
  return Array.from(value).length;
}

/** Computes UTF-8 byte length in both browser and Node environments. */
export function getUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return value.length * 3;
}

/**
 * Strips leading `@` / whitespace and converts a raw handle into its canonical
 * NFKC lowercase display form (preserving accents and non-Latin scripts).
 */
export function normalizeUsernameDisplay(raw: string): string {
  return (raw || '').trim().replace(/^@+/, '').normalize('NFKC').toLowerCase();
}

/**
 * Computes the accent-folded reservation key used for global uniqueness and
 * reserved-word checks. Latin diacritics and extended Latin letters fold to
 * base ASCII (`josé` -> `jose`, `müller` -> `muller`, `ß` -> `ss`), while
 * non-Latin scripts (Devanagari, CJK, Hangul, Arabic, Cyrillic) remain intact
 * and NFC-composed (`が`, `한글`, `निखिल`).
 */
export function computeUsernameReservationKey(raw: string): string {
  const display = normalizeUsernameDisplay(raw);
  if (!display) {
    return '';
  }
  return foldAuthorOrthography(display).toLowerCase().normalize('NFC');
}

/**
 * Validates and normalizes a candidate public username.
 */
export function validateUsername(raw: string): UsernameValidationResult {
  const trimmed = (raw || '').trim().replace(/^@+/, '');
  if (!trimmed) {
    return {
      valid: false,
      reason: 'empty',
      message: 'Enter a username to check availability.',
    };
  }

  if (CONTROL_OR_FORMAT_REGEX.test(trimmed)) {
    return {
      valid: false,
      reason: 'invalid_characters',
      message: 'Usernames cannot contain invisible or control characters.',
    };
  }

  const username = normalizeUsernameDisplay(trimmed);
  if (!username) {
    return {
      valid: false,
      reason: 'empty',
      message: 'Enter a username to check availability.',
    };
  }

  if (!ALLOWED_CHARS_REGEX.test(username)) {
    return {
      valid: false,
      reason: 'invalid_characters',
      message:
        'Use letters (any script), numbers, hyphens (-), or underscores (_).',
    };
  }

  if (!VALID_START_REGEX.test(username) || !VALID_END_REGEX.test(username)) {
    return {
      valid: false,
      reason: 'invalid_edges',
      message: 'Usernames must start and end with a letter or number.',
    };
  }

  if (CONSECUTIVE_SEPARATORS_REGEX.test(username)) {
    return {
      valid: false,
      reason: 'consecutive_separators',
      message: 'Avoid consecutive hyphens or underscores.',
    };
  }

  if (hasConfusableMixedScripts(username)) {
    return {
      valid: false,
      reason: 'mixed_scripts',
      message:
        'Usernames cannot mix confusable scripts (such as Latin with Cyrillic or Greek).',
    };
  }

  const usernameKey = computeUsernameReservationKey(username);
  if (
    !usernameKey ||
    !ALLOWED_CHARS_REGEX.test(usernameKey) ||
    !VALID_START_REGEX.test(usernameKey) ||
    !VALID_END_REGEX.test(usernameKey)
  ) {
    return {
      valid: false,
      reason: 'invalid_characters',
      message:
        'Use letters (any script), numbers, hyphens (-), or underscores (_).',
    };
  }

  const isPurelyIdeographic =
    IDEOGRAPHIC_OR_KANA_LETTER_REGEX.test(username) &&
    !NON_IDEOGRAPHIC_LETTER_REGEX.test(username);
  const minGraphemes = isPurelyIdeographic
    ? USERNAME_MIN_GRAPHEMES_IDEOGRAPHIC
    : USERNAME_MIN_GRAPHEMES_DEFAULT;
  const graphemeCount = countUsernameGraphemes(username);

  if (graphemeCount < minGraphemes) {
    return {
      valid: false,
      reason: 'too_short',
      message: `Usernames must be at least ${minGraphemes} characters long.`,
    };
  }

  if (
    graphemeCount > USERNAME_MAX_GRAPHEMES ||
    getUtf8ByteLength(username) > USERNAME_MAX_UTF8_BYTES ||
    getUtf8ByteLength(usernameKey) > USERNAME_MAX_UTF8_BYTES
  ) {
    return {
      valid: false,
      reason: 'too_long',
      message: `Usernames must be ${USERNAME_MAX_GRAPHEMES} characters or fewer.`,
    };
  }

  if (RESERVED_USERNAMES.has(usernameKey)) {
    return {
      valid: false,
      reason: 'reserved',
      message: 'That username is reserved and cannot be claimed.',
    };
  }

  return {
    valid: true,
    username,
    usernameKey,
  };
}

/**
 * Checks whether two handles refer to the same accent-folded username reservation.
 */
export function usernamesMatch(
  left?: string | null,
  right?: string | null,
): boolean {
  if (!left || !right) {
    return false;
  }
  const leftKey = computeUsernameReservationKey(left);
  const rightKey = computeUsernameReservationKey(right);
  return Boolean(leftKey && rightKey && leftKey === rightKey);
}
