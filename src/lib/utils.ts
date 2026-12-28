import {
  type FirestoreDate,
  type BookDetails,
  type CoverCandidate,
} from '../types';
import {clsx, type ClassValue} from 'clsx';
import {extendTailwindMerge} from 'tailwind-merge';
import {
  normalizeAuthorForDedupe,
  normalizeIsbnForDedupe,
  normalizeTitleForDedupe,
} from './duplicateDetection';
import {normalizeIsbn} from './isbn';

const customTwMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        {
          text: [
            'headline-xl',
            'headline-lg',
            'headline-md',
            'body-lg',
            'body-md',
            'body-xs',
            'label-caps',
            'label-caps-sm',
            'label-caps-xs',
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return customTwMerge(clsx(inputs));
}

const MINOR_TITLE_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'by',
  'for',
  'from',
  'in',
  'into',
  'nor',
  'of',
  'on',
  'or',
  'per',
  'the',
  'to',
  'vs',
  'via',
  'with',
]);

function capitalizeSegmentPreservingLeadingPunctuation(
  segment: string,
): string {
  const chars = Array.from(segment);
  const firstLetterIdx = chars.findIndex(ch => /\p{L}/u.test(ch));
  if (firstLetterIdx === -1) {
    return segment;
  }
  const prefix = chars.slice(0, firstLetterIdx).join('');
  const first = chars[firstLetterIdx].toUpperCase();
  const rest = chars
    .slice(firstLetterIdx + 1)
    .join('')
    .toLowerCase();
  return `${prefix}${first}${rest}`;
}

function isGarbledInvertedWord(word: string): boolean {
  const letters = Array.from(word).filter(ch => /\p{L}/u.test(ch));
  if (letters.length < 2) {
    return false;
  }
  const first = letters[0];
  const rest = letters.slice(1);
  // e.g. "hELLO", "wORLD" (caps-lock inverted), but NOT "iPhone" / "eBay"
  return (
    first === first.toLowerCase() &&
    first !== first.toUpperCase() &&
    rest.every(ch => ch === ch.toUpperCase() && ch !== ch.toLowerCase())
  );
}

function isIntentionalMixedCaseWord(word: string): boolean {
  const letters = Array.from(word).filter(ch => /\p{L}/u.test(ch));
  if (letters.length < 2) {
    return false;
  }
  const hasLower = letters.some(
    ch => ch === ch.toLowerCase() && ch !== ch.toUpperCase(),
  );
  const hasUpper = letters.some(
    ch => ch === ch.toUpperCase() && ch !== ch.toLowerCase(),
  );
  if (!hasLower || !hasUpper) {
    return false;
  }
  if (isGarbledInvertedWord(word)) {
    return false;
  }
  return true;
}

function isDottedAcronymOrInitials(word: string): boolean {
  return /^(?:[\p{L}]\.){2,}$/u.test(word);
}

export function toTitleCase(str: string): string {
  if (!str) {
    return '';
  }
  const trimmed = str.trim();
  if (!trimmed) {
    return '';
  }

  const tokens = str.split(/(\s+)/);
  const wordIndices: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] && !/^\s+$/.test(tokens[i])) {
      wordIndices.push(i);
    }
  }
  const firstWordIdx = wordIndices[0] ?? -1;
  const lastWordIdx = wordIndices[wordIndices.length - 1] ?? -1;

  // Determine whether the entire string is uniform case (ALL CAPS or all lowercase)
  // so we only lowercase minor words ("of", "the") when normalizing uniform-case strings
  // and never corrupt intentional casing like "Cormac McCarthy" or "S.P.Q.R.".
  const lettersInStr = Array.from(str).filter(ch => /\p{L}/u.test(ch));
  const isAllLowerStr =
    lettersInStr.length > 0 &&
    lettersInStr.every(ch => ch === ch.toLowerCase());
  const isAllUpperStr =
    lettersInStr.length > 0 &&
    lettersInStr.every(ch => ch === ch.toUpperCase());

  let afterSentenceBreak = false;

  return tokens
    .map((token, idx) => {
      if (!token || /^\s+$/.test(token)) {
        return token;
      }

      const prevWasSentenceBreak = afterSentenceBreak;
      afterSentenceBreak = /[:—–?!.]$/.test(token);

      if (isDottedAcronymOrInitials(token)) {
        return token.toUpperCase();
      }

      if (isIntentionalMixedCaseWord(token)) {
        return token;
      }

      const isEdgeWord =
        idx === firstWordIdx || idx === lastWordIdx || prevWasSentenceBreak;
      const lowerCore = token
        .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
        .toLowerCase();

      const isAlreadyLowerToken = token === token.toLowerCase();
      if (
        !isEdgeWord &&
        (isAllLowerStr || isAllUpperStr || isAlreadyLowerToken) &&
        wordIndices.length >= 3 &&
        MINOR_TITLE_WORDS.has(lowerCore)
      ) {
        return token.toLowerCase();
      }

      // Normalize hyphenated words segment-by-segment ("d-day" -> "D-Day")
      if (token.includes('-')) {
        return token
          .split('-')
          .map(part => capitalizeSegmentPreservingLeadingPunctuation(part))
          .join('-');
      }

      return capitalizeSegmentPreservingLeadingPunctuation(token);
    })
    .join('');
}

export function toSentenceCase(str: string): string {
  if (!str) {
    return '';
  }
  const trimmed = str.trim();
  if (trimmed.length === 0) {
    return '';
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

export function normalizeName(name?: string): string {
  if (!name) {
    return '';
  }
  return toTitleCase(name.trim());
}

export function normalizeTitle(title?: string): string {
  if (!title) {
    return '';
  }
  return title.trim();
}

export {normalizeIsbn};

export function normalizeText(text?: string): string {
  if (!text) {
    return '';
  }
  return text.trim();
}

export function getFirestoreTime(
  dateObj?: string | number | Date | FirestoreDate | null,
): number {
  if (!dateObj) {
    return 0;
  }

  if (typeof dateObj === 'object') {
    if ('toMillis' in dateObj && typeof dateObj.toMillis === 'function') {
      return dateObj.toMillis();
    }
    if (
      'toDate' in dateObj &&
      typeof (dateObj as {toDate?: () => Date}).toDate === 'function'
    ) {
      return (dateObj as {toDate: () => Date}).toDate().getTime();
    }
    const sec =
      (dateObj as {seconds?: number; _seconds?: number}).seconds ??
      (dateObj as {seconds?: number; _seconds?: number})._seconds;
    if (typeof sec === 'number') {
      return sec * 1000;
    }
  }

  const d = new Date(dateObj as string | number | Date);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

interface HapticsCapableGlobal {
  matchMedia?: (query: string) => {matches: boolean};
  navigator?: {vibrate?: (pattern: number | number[]) => boolean};
}

/**
 * Triggers haptic feedback on supported devices while respecting reduced-motion preferences.
 */
export function triggerHaptics(pattern: number | number[]): void {
  const host = globalThis as HapticsCapableGlobal;
  if (typeof host.matchMedia === 'function') {
    try {
      if (host.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }
    } catch {
      // Ignore matchMedia errors
    }
  }
  const vibrate = host.navigator?.vibrate;
  if (typeof vibrate === 'function') {
    try {
      vibrate.call(host.navigator, pattern);
    } catch {
      // Ignore user-activation or permission errors on restricted browsers
    }
  }
}

export interface GenericBookInput {
  title: string;
  author: string;
  isbn?: string;
  coverUrl?: string;
  spineImageUrl?: string;
  pageCount?: number;
  publishedDate?: string;
  primaryGenre?: string;
  subgenres?: string[];
  isCustomPrimary?: boolean;
  series?: string;
  synopsis?: string;
  authorBio?: string;
  format?: 'physical' | 'digital';
  coverCandidates?: CoverCandidate[];
  sources?: string[];
  fieldSources?: Record<string, string>;
}

export function normalizeBookDetails(raw: GenericBookInput): BookDetails {
  const title = normalizeTitle(raw.title || 'Unknown Title');
  const author = normalizeName(raw.author || 'Unknown Author');
  const isbn = normalizeIsbn(raw.isbn || '');
  const trimmedSpineUrl = raw.spineImageUrl?.trim();
  const validPageCount =
    typeof raw.pageCount === 'number' &&
    Number.isFinite(raw.pageCount) &&
    raw.pageCount >= 1
      ? Math.round(raw.pageCount)
      : undefined;

  return {
    title,
    author,
    isbn: isbn && isbn !== 'NULL' ? isbn : '',
    coverUrl: raw.coverUrl || '',
    ...(trimmedSpineUrl ? {spineImageUrl: trimmedSpineUrl} : {}),
    ...(validPageCount !== undefined ? {pageCount: validPageCount} : {}),
    publishedDate: raw.publishedDate || '',
    primaryGenre: raw.primaryGenre || undefined,
    subgenres: raw.subgenres || [],
    isCustomPrimary: raw.isCustomPrimary || false,
    series: normalizeText(raw.series || ''),
    synopsis: normalizeText(raw.synopsis || ''),
    authorBio: normalizeText(raw.authorBio || ''),
    format: raw.format || 'physical',
    ...(raw.coverCandidates && raw.coverCandidates.length > 0
      ? {coverCandidates: raw.coverCandidates}
      : {}),
    ...(raw.sources && raw.sources.length > 0 ? {sources: raw.sources} : {}),
    ...(raw.fieldSources && Object.keys(raw.fieldSources).length > 0
      ? {fieldSources: raw.fieldSources}
      : {}),
  };
}

function extractIsbn9Stem(cleanIsbn: string): string {
  if (cleanIsbn.length === 13 && cleanIsbn.startsWith('978')) {
    return cleanIsbn.slice(3, 12);
  }
  if (cleanIsbn.length === 10) {
    return cleanIsbn.slice(0, 9);
  }
  return '';
}

export function findExistingBookMatch<
  T extends {isbn?: string; title: string; author: string},
>(
  newBook: {isbn?: string; title: string; author: string},
  existingBooks: readonly T[],
): T | undefined {
  const cleanNewIsbn = normalizeIsbnForDedupe(newBook.isbn || '');
  const newIsbnStem = extractIsbn9Stem(cleanNewIsbn);
  const fullNewTitle = normalizeTitleForDedupe(newBook.title, false);
  const coreNewTitle = normalizeTitleForDedupe(newBook.title, true);
  const cleanNewAuthor = normalizeAuthorForDedupe(newBook.author);
  const isUnknownNewAuthor =
    !cleanNewAuthor || cleanNewAuthor === 'unknown author';

  return existingBooks.find(b => {
    const cleanExistingIsbn = normalizeIsbnForDedupe(b.isbn || '');
    const existingIsbnStem = extractIsbn9Stem(cleanExistingIsbn);

    const hasSameIsbn =
      (cleanExistingIsbn.length >= 10 &&
        cleanNewIsbn.length >= 10 &&
        cleanExistingIsbn === cleanNewIsbn) ||
      (newIsbnStem.length === 9 &&
        existingIsbnStem.length === 9 &&
        existingIsbnStem === newIsbnStem);

    if (hasSameIsbn) {
      return true;
    }

    const fullExistingTitle = normalizeTitleForDedupe(b.title, false);
    const coreExistingTitle = normalizeTitleForDedupe(b.title, true);
    const cleanExistingAuthor = normalizeAuthorForDedupe(b.author);
    const isUnknownExistingAuthor =
      !cleanExistingAuthor || cleanExistingAuthor === 'unknown author';

    const titleMatches =
      (fullNewTitle.length > 0 && fullExistingTitle === fullNewTitle) ||
      (coreNewTitle.length >= 3 && coreExistingTitle === coreNewTitle);

    if (!titleMatches) {
      return false;
    }

    if (isUnknownNewAuthor && isUnknownExistingAuthor) {
      return fullNewTitle.length > 0 && fullExistingTitle === fullNewTitle;
    }

    return (
      !isUnknownNewAuthor &&
      !isUnknownExistingAuthor &&
      cleanExistingAuthor === cleanNewAuthor
    );
  });
}

export function isDuplicateBook(
  newBook: {isbn?: string; title: string; author: string},
  existingBooks: ReadonlyArray<{isbn?: string; title: string; author: string}>,
): boolean {
  return Boolean(findExistingBookMatch(newBook, existingBooks));
}

export function filterDuplicateBooks(
  books: GenericBookInput[],
  existingBooks: Array<{isbn?: string; title: string; author: string}>,
): {unique: BookDetails[]; duplicatesFromInput: GenericBookInput[]} {
  const uniqueNormalized: BookDetails[] = [];
  const duplicatesFromInput: GenericBookInput[] = [];

  for (const book of books) {
    const normalized = normalizeBookDetails(book);
    const isDup =
      isDuplicateBook(normalized, existingBooks) ||
      isDuplicateBook(normalized, uniqueNormalized);
    if (isDup) {
      duplicatesFromInput.push(book);
    } else {
      uniqueNormalized.push(normalized);
    }
  }

  return {unique: uniqueNormalized, duplicatesFromInput};
}

/**
 * Formats numbers into compact notation for space-constrained UI badges and metrics
 * (e.g. 950 -> "950", 1620 -> "1.6k", 25000 -> "25k").
 */
export function formatCompactNumber(num: number): string {
  if (!num && num !== 0) {
    return '0';
  }
  if (num < 1000) {
    return num.toString();
  }
  return new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1,
  })
    .format(num)
    .toLowerCase();
}
