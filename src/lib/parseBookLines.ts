import type {StageBookInputItem} from '../types';

const ISBN_LINE_REGEX = /^(?:isbn(?:-1[03])?:?\s*)?([0-9Xx -]{10,20})$/i;

export interface ParsedExtractedBookRow {
  rowId: string;
  title: string;
  author: string;
  isbn?: string;
  primaryGenre?: string;
  subgenres?: string[];
  genres?: string[];
  isCustomPrimary?: boolean;
  format?: 'physical' | 'digital';
  coverUrl?: string;
  spineImageUrl?: string;
  publishedDate?: string;
}

/**
 * Generates a unique, collision-free client row identifier for extracted CSV,
 * pasted list, or shelf-photo book candidates.
 */
export function createExtractedRowId(index: number): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `row_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}_${index}`;
  }
  return `row_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Parses up to 100 pasted lines into structured book candidates.
 * Supports bare ISBN-10/13 lines, tab-separated spreadsheet rows,
 * "Title — Author" / "Title - Author" / "Title | Author", and "Title by Author".
 */
export function parseBookLines(rawText: string): StageBookInputItem[] {
  const lines = rawText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .slice(0, 100);

  const parsed: StageBookInputItem[] = [];
  for (const line of lines) {
    const isbnMatch = line.match(ISBN_LINE_REGEX);
    if (isbnMatch) {
      const cleaned = isbnMatch[1].replace(/[^0-9Xx]/g, '').toUpperCase();
      if (cleaned.length === 10 || cleaned.length === 13) {
        parsed.push({isbn: cleaned});
        continue;
      }
    }

    if (line.includes('\t')) {
      const tabParts = line
        .split('\t')
        .map(part => part.trim())
        .filter(Boolean);
      if (tabParts.length >= 2) {
        const maybeThirdIsbn = tabParts[2]
          ? tabParts[2].replace(/[^0-9Xx]/g, '').toUpperCase()
          : '';
        parsed.push({
          title: tabParts[0],
          author: tabParts[1],
          ...(maybeThirdIsbn.length === 10 || maybeThirdIsbn.length === 13
            ? {isbn: maybeThirdIsbn}
            : {}),
        });
        continue;
      }
    }

    const dashParts = line.split(/\s+(?:—|–|-|\|)\s+/);
    if (dashParts.length >= 2 && dashParts[0].trim()) {
      parsed.push({
        title: dashParts[0].trim(),
        author: dashParts.slice(1).join(' - ').trim(),
      });
      continue;
    }

    const byMatch = line.match(/^(.+?)\s+by\s+(.+)$/i);
    if (byMatch && byMatch[1].trim() && byMatch[2].trim()) {
      parsed.push({
        title: byMatch[1].trim(),
        author: byMatch[2].trim(),
      });
      continue;
    }

    parsed.push({title: line});
  }

  return parsed;
}

export const parseQuickStageLines = parseBookLines;
