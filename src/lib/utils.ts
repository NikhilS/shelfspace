import {FirestoreDate, BookDetails, CoverCandidate} from '../types';
import {clsx, type ClassValue} from 'clsx';
import {extendTailwindMerge} from 'tailwind-merge';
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

export function cn(...inputs: ClassValue[]) {
  return customTwMerge(clsx(inputs));
}

export function toTitleCase(str: string) {
  if (!str) {
    return '';
  }
  // Match any sequence of non-whitespace characters
  return str.replace(/\S+/g, word => {
    const chars = Array.from(word);
    if (chars.length === 0) {
      return '';
    }
    const first = chars[0].toUpperCase();
    const rest = chars.slice(1).join('').toLowerCase();
    return first + rest;
  });
}

export function toSentenceCase(str: string) {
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
export function triggerHaptics(pattern: number | number[]) {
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

export function isDuplicateBook(
  newBook: {isbn?: string; title: string; author: string},
  existingBooks: Array<{isbn?: string; title: string; author: string}>,
): boolean {
  const cleanNewIsbn = normalizeIsbn(newBook.isbn || '');
  const cleanNewTitle = normalizeTitle(newBook.title).toLowerCase();
  const cleanNewAuthor = normalizeName(newBook.author).toLowerCase();

  return existingBooks.some(b => {
    const cleanExistingIsbn = normalizeIsbn(b.isbn || '');
    const cleanExistingTitle = normalizeTitle(b.title).toLowerCase();
    const cleanExistingAuthor = normalizeName(b.author).toLowerCase();

    const hasSameIsbn =
      cleanExistingIsbn.length >= 10 &&
      cleanNewIsbn.length >= 10 &&
      cleanExistingIsbn === cleanNewIsbn;

    const hasSameTitleAndAuthor =
      cleanExistingTitle === cleanNewTitle &&
      cleanExistingAuthor === cleanNewAuthor;

    return hasSameIsbn || (cleanNewTitle && hasSameTitleAndAuthor);
  });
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
