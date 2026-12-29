import {computeReadingStateKey} from '../schemas/readingState';
import type {
  Book,
  ExportReviewEntry,
  FirestoreDate,
  ReadMarker,
  ReadingStatusValue,
} from '../types';
import {getFirestoreTime, toTitleCase} from './utils';

export type ExportFormat = 'csv' | 'json';
export type ExportScope = 'library' | 'reading_room';
export type ReadingRoomExportSlice = 'all' | 'filtered';

export interface BookExportOptions {
  scope: ExportScope;
  libraryId?: string;
  libraryName?: string;
  slice?: ReadingRoomExportSlice;
  includeReviews?: boolean;
  reviewsByKey?: Record<string, ExportReviewEntry>;
  exportedAtIso?: string;
}

export interface ExportBookReadingStateJson {
  status: ReadingStatusValue;
  rating: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  readMarker?: ReadMarker | null;
  reviewText?: string | null;
  reviewedAt?: string | null;
}

export interface ExportBookTemporalJson {
  isNonHistorical: boolean;
  eraName: string | null;
  startYear: number | null;
  endYear: number | null;
  rationale: string | null;
}

export interface ExportBookGeoSublocationJson {
  name: string;
  adminLevel: 'city' | 'state' | 'region';
  coordinates: {
    lat: number;
    lng: number;
  };
  rationale?: string;
}

export interface ExportBookGeoCountryJson {
  countryCode: string;
  name: string;
  macroRegion: string;
  coordinates: {
    lat: number;
    lng: number;
  };
  rationale?: string;
  sublocations: ExportBookGeoSublocationJson[];
}

export interface ExportBookGeoJson {
  isNonEarth: boolean;
  countries: ExportBookGeoCountryJson[];
}

export interface ExportBookJsonRecord {
  id: string;
  title: string;
  author: string;
  series: string | null;
  isbn: string | null;
  publishedDate: string | null;
  primaryGenre: string | null;
  subgenres: string[];
  format: 'physical' | 'digital';
  coverUrl: string | null;
  addedAt: string | null;
  updatedAt: string | null;
  ownershipStatus?: 'owned' | 'unowned';
  library?: {
    id: string;
    name: string;
  } | null;
  readingState: ExportBookReadingStateJson;
  temporalMetadata: ExportBookTemporalJson | null;
  geoMetadata: ExportBookGeoJson | null;
}

export interface BooksJsonExportEnvelope {
  exportMetadata: {
    schemaVersion: 1;
    exportedAt: string;
    scope: ExportScope;
    library?: {
      id: string;
      name: string;
    };
    slice?: ReadingRoomExportSlice;
    includesReviews: boolean;
    bookCount: number;
  };
  books: ExportBookJsonRecord[];
}

export interface BuildExportFilenameInput {
  scope: ExportScope;
  format: ExportFormat;
  libraryName?: string;
  slice?: ReadingRoomExportSlice;
  dateIso?: string;
}

const PURE_NEGATIVE_NUMBER_REGEX = /^\s*-[0-9]+(\.[0-9]+)?\s*$/;
const FORMULA_TRIGGER_REGEX = /^[\t\r]|^\s*[=+@-]/;

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * while preserving pure negative numbers (e.g., `-44` for 44 BCE) so year columns
 * remain numerically sortable in Excel and Google Sheets.
 */
export function sanitizeSpreadsheetCell(value: string): string {
  if (!value) {
    return '';
  }
  if (PURE_NEGATIVE_NUMBER_REGEX.test(value)) {
    return value.trim();
  }
  if (FORMULA_TRIGGER_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Escapes a primitive value into an RFC 4180 CSV field, applying spreadsheet
 * formula sanitization on string cells while emitting numbers directly.
 */
export function escapeCsvField(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === '') {
    return '""';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return '""';
    }
    return String(value);
  }
  const safeStr = sanitizeSpreadsheetCell(String(value));
  const escaped = safeStr.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Normalizes Firestore timestamps, Date instances, epoch numbers, or ISO strings
 * to an unambiguous `YYYY-MM-DD` date string (or `''` when absent/invalid).
 */
export function formatExportIsoDate(
  raw: FirestoreDate | null | undefined,
): string {
  if (raw === null || raw === undefined || raw === '') {
    return '';
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return '';
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return '';
  }
  if (typeof raw === 'number') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime()) && raw > 0) {
      return parsed.toISOString().slice(0, 10);
    }
    return '';
  }
  if (raw instanceof Date) {
    if (!Number.isNaN(raw.getTime())) {
      return raw.toISOString().slice(0, 10);
    }
    return '';
  }
  const ms = getFirestoreTime(raw);
  if (ms > 0) {
    return new Date(ms).toISOString().slice(0, 10);
  }
  return '';
}

/**
 * Normalizes a FirestoreDate into a full ISO-8601 timestamp string for lossless JSON backups.
 */
export function formatExportIsoTimestamp(
  raw: FirestoreDate | null | undefined,
): string | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
    return trimmed;
  }
  const ms = getFirestoreTime(raw);
  if (ms > 0) {
    return new Date(ms).toISOString();
  }
  return null;
}

/**
 * Converts internal reading-status tokens into clean human-readable spreadsheet labels.
 */
export function formatReadingStatusLabel(status?: ReadingStatusValue): string {
  switch (status) {
    case 'want_to_read':
      return 'Want to Read';
    case 'reading':
      return 'Reading';
    case 'finished':
      return 'Finished';
    case 'abandoned':
      return 'Abandoned';
    case 'unset':
    case undefined:
    default:
      return '';
  }
}

function normalizeCleanIsbn(raw?: string | null): string {
  if (!raw) {
    return '';
  }
  return raw
    .trim()
    .replace(/[^0-9X]/gi, '')
    .toUpperCase();
}

function isUnownedReadingItem(book: Book): boolean {
  if (book.ownershipStatus === 'unowned') {
    return true;
  }
  if (book.isVirtual) {
    return true;
  }
  if (book.libraryId && book.libraryId.startsWith('virtual_')) {
    return true;
  }
  return false;
}

/**
 * Resolves a caller's personal written review for a Reading Room item across canonical
 * `book:<libraryId>:<bookId>` keys, standalone `ext:<cleanIsbn>` keys, and hydrated virtual IDs.
 */
export function resolveExportReviewForBook(
  book: Book,
  reviewsByKey?: Record<string, ExportReviewEntry>,
): ExportReviewEntry | undefined {
  if (!reviewsByKey) {
    return undefined;
  }

  const canonicalKey = computeReadingStateKey({
    libraryId: book.libraryId,
    isbn: book.isbn,
    cleanIsbn: book.cleanIsbn,
    bookId: book.id,
  });
  const directHit = reviewsByKey[canonicalKey];
  if (directHit) {
    return directHit;
  }

  if (reviewsByKey[book.id]) {
    return reviewsByKey[book.id];
  }

  const cleanIsbn = normalizeCleanIsbn(book.cleanIsbn || book.isbn);
  if (cleanIsbn && reviewsByKey[`ext:${cleanIsbn}`]) {
    return reviewsByKey[`ext:${cleanIsbn}`];
  }

  if (book.id && reviewsByKey[`ext:${book.id}`]) {
    return reviewsByKey[`ext:${book.id}`];
  }

  for (const entry of Object.values(reviewsByKey)) {
    if (
      book.libraryId &&
      entry.libraryId === book.libraryId &&
      entry.bookId === book.id
    ) {
      return entry;
    }
    if (cleanIsbn && entry.cleanIsbn === cleanIsbn) {
      return entry;
    }
  }

  return undefined;
}

/**
 * Counts how many books in the export slice match a non-empty personal written review.
 */
export function countMatchedExportReviews(
  books: Book[],
  reviewsByKey?: Record<string, ExportReviewEntry>,
): number {
  if (!reviewsByKey || books.length === 0) {
    return 0;
  }
  let count = 0;
  for (const book of books) {
    const match = resolveExportReviewForBook(book, reviewsByKey);
    if (match?.reviewText) {
      count += 1;
    }
  }
  return count;
}

/**
 * Returns the ordered CSV column headers for a given export scope and review-toggle state.
 * Note: Written reviews are strictly scoped to `reading_room` and never included in `library` exports.
 */
export function getCsvColumnHeaders(
  scope: ExportScope,
  includeReviews = false,
): string[] {
  const effectiveIncludeReviews =
    scope === 'reading_room' && Boolean(includeReviews);

  const headers: string[] = [
    'Title',
    'Author',
    'Series',
    'ISBN',
    'Published Date',
    'Primary Genre',
    'Subgenres',
    'Format',
    'Reading Status',
    'Rating',
    'Date Started',
    'Date Finished',
  ];

  if (scope === 'reading_room') {
    headers.push('Ownership', 'Library');
  }

  headers.push(
    'Timeline Era',
    'Era Start Year',
    'Era End Year',
    'Geographic Settings',
    'Non-Earth Setting',
    'Cover Image URL',
    'Added Date',
  );

  if (effectiveIncludeReviews) {
    headers.push('My Review', 'Review Date');
  }

  return headers;
}

/**
 * Builds an enriched, spreadsheet-safe UTF-8 CSV string (without BOM; BOM is prepended on file download).
 */
export function buildBooksCsv(
  books: Book[],
  options: BookExportOptions,
): string {
  const effectiveIncludeReviews =
    options.scope === 'reading_room' && Boolean(options.includeReviews);
  const headers = getCsvColumnHeaders(options.scope, effectiveIncludeReviews);

  const rows = books.map(book => {
    const formatLabel = book.format ? toTitleCase(book.format) : 'Physical';
    const statusLabel = formatReadingStatusLabel(book.readingStatus);
    const matchedReview = effectiveIncludeReviews
      ? resolveExportReviewForBook(book, options.reviewsByKey)
      : undefined;
    const resolvedRating =
      typeof book.userRating === 'number' && book.userRating >= 1
        ? book.userRating
        : matchedReview?.rating;

    let timelineEra = '';
    let eraStartYear: number | null = null;
    let eraEndYear: number | null = null;

    if (book.temporalMetadata) {
      if (book.temporalMetadata.isNonHistorical) {
        timelineEra = 'Non-Historical / Secondary World';
      } else if (book.temporalMetadata.eraName) {
        timelineEra = book.temporalMetadata.eraName;
      }
      if (typeof book.temporalMetadata.startYear === 'number') {
        eraStartYear = book.temporalMetadata.startYear;
      }
      if (typeof book.temporalMetadata.endYear === 'number') {
        eraEndYear = book.temporalMetadata.endYear;
      }
    }

    let geographicSettings = '';
    let nonEarthSetting = '';
    if (book.geoMetadata) {
      nonEarthSetting = book.geoMetadata.isNonEarth ? 'Yes' : 'No';
      if (book.geoMetadata.isNonEarth) {
        geographicSettings = 'Non-Earth / Secondary World';
      } else if (
        book.geoMetadata.countries &&
        book.geoMetadata.countries.length > 0
      ) {
        geographicSettings = book.geoMetadata.countries
          .map(country => {
            const subs = (country.sublocations ?? [])
              .map(sub => sub.name)
              .filter(Boolean);
            return subs.length > 0
              ? `${country.name} (${subs.join(', ')})`
              : country.name;
          })
          .filter(Boolean)
          .join('; ');
      }
    }

    const coverUrl = book.coverUrl || book.coverUrlRaw || '';
    const addedDate = formatExportIsoDate(book.addedAt);
    const startedDate = formatExportIsoDate(book.startedAt);
    const finishedDate =
      book.readMarker === 'bulk' ? '' : formatExportIsoDate(book.finishedAt);

    const cells: string[] = [
      escapeCsvField(book.title),
      escapeCsvField(book.author),
      escapeCsvField(book.series || ''),
      escapeCsvField(book.isbn || ''),
      escapeCsvField(book.publishedDate || ''),
      escapeCsvField(book.primaryGenre || ''),
      escapeCsvField(book.subgenres?.join('; ') || ''),
      escapeCsvField(formatLabel),
      escapeCsvField(statusLabel),
      escapeCsvField(resolvedRating ?? null),
      escapeCsvField(startedDate),
      escapeCsvField(finishedDate),
    ];

    if (options.scope === 'reading_room') {
      const unowned = isUnownedReadingItem(book);
      cells.push(
        escapeCsvField(unowned ? 'Un-owned' : 'Owned'),
        escapeCsvField(unowned ? '' : book.libraryName || ''),
      );
    }

    cells.push(
      escapeCsvField(timelineEra),
      escapeCsvField(eraStartYear),
      escapeCsvField(eraEndYear),
      escapeCsvField(geographicSettings),
      escapeCsvField(nonEarthSetting),
      escapeCsvField(coverUrl),
      escapeCsvField(addedDate),
    );

    if (effectiveIncludeReviews) {
      cells.push(
        escapeCsvField(matchedReview?.reviewText || ''),
        escapeCsvField(formatExportIsoDate(matchedReview?.reviewedAt)),
      );
    }

    return cells.join(',');
  });

  const escapedHeaders = headers.map(header => escapeCsvField(header));
  return [escapedHeaders.join(','), ...rows].join('\n');
}

/**
 * Builds a lossless, versioned JSON backup (`schemaVersion: 1`) preserving structured
 * coordinates, rationales, and reading history while excluding third-party synopses,
 * author bios, vector embeddings, and internal search index fields.
 */
export function buildBooksJson(
  books: Book[],
  options: BookExportOptions,
): string {
  const effectiveIncludeReviews =
    options.scope === 'reading_room' && Boolean(options.includeReviews);
  const exportedAt = options.exportedAtIso || new Date().toISOString();

  const exportedBooks: ExportBookJsonRecord[] = books.map(book => {
    const matchedReview = effectiveIncludeReviews
      ? resolveExportReviewForBook(book, options.reviewsByKey)
      : undefined;
    const resolvedRating =
      typeof book.userRating === 'number' && book.userRating >= 1
        ? book.userRating
        : (matchedReview?.rating ?? null);

    const statusValue: ReadingStatusValue =
      book.readingStatus && book.readingStatus !== 'unset'
        ? book.readingStatus
        : 'unset';

    const readingState: ExportBookReadingStateJson = {
      status: statusValue,
      rating: typeof resolvedRating === 'number' ? resolvedRating : null,
      startedAt: formatExportIsoDate(book.startedAt) || null,
      finishedAt:
        book.readMarker === 'bulk'
          ? null
          : formatExportIsoDate(book.finishedAt) || null,
      ...(book.readMarker ? {readMarker: book.readMarker} : {}),
      ...(effectiveIncludeReviews
        ? {
            reviewText: matchedReview?.reviewText ?? null,
            reviewedAt: formatExportIsoDate(matchedReview?.reviewedAt) || null,
          }
        : {}),
    };

    const temporalMetadata: ExportBookTemporalJson | null =
      book.temporalMetadata
        ? {
            isNonHistorical: Boolean(book.temporalMetadata.isNonHistorical),
            eraName: book.temporalMetadata.eraName ?? null,
            startYear:
              typeof book.temporalMetadata.startYear === 'number'
                ? book.temporalMetadata.startYear
                : null,
            endYear:
              typeof book.temporalMetadata.endYear === 'number'
                ? book.temporalMetadata.endYear
                : null,
            rationale: book.temporalMetadata.rationale ?? null,
          }
        : null;

    const geoMetadata: ExportBookGeoJson | null = book.geoMetadata
      ? {
          isNonEarth: Boolean(book.geoMetadata.isNonEarth),
          countries: (book.geoMetadata.countries ?? []).map(country => ({
            countryCode: country.countryCode,
            name: country.name,
            macroRegion: country.macroRegion,
            coordinates: {
              lat: country.coordinates.lat,
              lng: country.coordinates.lng,
            },
            ...(country.rationale ? {rationale: country.rationale} : {}),
            sublocations: (country.sublocations ?? []).map(sub => ({
              name: sub.name,
              adminLevel: sub.adminLevel,
              coordinates: {
                lat: sub.coordinates.lat,
                lng: sub.coordinates.lng,
              },
              ...(sub.rationale ? {rationale: sub.rationale} : {}),
            })),
          })),
        }
      : null;

    const unowned = isUnownedReadingItem(book);

    const record: ExportBookJsonRecord = {
      id: book.id,
      title: book.title,
      author: book.author,
      series: book.series || null,
      isbn: book.isbn || null,
      publishedDate: book.publishedDate || null,
      primaryGenre: book.primaryGenre || null,
      subgenres: Array.isArray(book.subgenres) ? [...book.subgenres] : [],
      format: book.format === 'digital' ? 'digital' : 'physical',
      coverUrl: book.coverUrl || book.coverUrlRaw || null,
      addedAt: formatExportIsoTimestamp(book.addedAt),
      updatedAt: formatExportIsoTimestamp(book.updatedAt),
      ...(options.scope === 'reading_room'
        ? {
            ownershipStatus: unowned ? 'unowned' : 'owned',
            library: unowned
              ? null
              : {
                  id: book.libraryId || '',
                  name: book.libraryName || '',
                },
          }
        : {}),
      readingState,
      temporalMetadata,
      geoMetadata,
    };

    return record;
  });

  const envelope: BooksJsonExportEnvelope = {
    exportMetadata: {
      schemaVersion: 1,
      exportedAt,
      scope: options.scope,
      ...(options.scope === 'library' &&
      (options.libraryId || options.libraryName)
        ? {
            library: {
              id: options.libraryId || '',
              name: options.libraryName || '',
            },
          }
        : {}),
      ...(options.scope === 'reading_room' && options.slice
        ? {slice: options.slice}
        : {}),
      includesReviews: effectiveIncludeReviews,
      bookCount: exportedBooks.length,
    },
    books: exportedBooks,
  };

  return JSON.stringify(envelope, null, 2);
}

/**
 * Generates a clean, filesystem-safe filename (`<slug>_YYYY-MM-DD.csv` or `.json`).
 */
export function buildExportFilename(input: BuildExportFilenameInput): string {
  const datePart =
    input.dateIso && /^\d{4}-\d{2}-\d{2}/.test(input.dateIso)
      ? input.dateIso.slice(0, 10)
      : new Date().toISOString().slice(0, 10);

  let baseSlug = 'reading_room';
  if (input.scope === 'library') {
    const cleaned = (input.libraryName || 'library')
      .normalize('NFKC')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    baseSlug = cleaned || 'library';
  } else if (input.slice === 'filtered') {
    baseSlug = 'reading_room_filtered';
  }

  return `${baseSlug}_${datePart}.${input.format}`;
}

/**
 * Triggers a browser file download using a typed Blob (with UTF-8 BOM on CSV for Excel)
 * and revokes the temporary object URL immediately after click dispatch.
 */
export function triggerSafeFileDownload(
  content: string,
  filename: string,
  format: ExportFormat,
): void {
  const payload = format === 'csv' ? `\uFEFF${content}` : content;
  const mimeType =
    format === 'csv'
      ? 'text/csv;charset=utf-8;'
      : 'application/json;charset=utf-8;';

  const blob = new Blob([payload], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}
