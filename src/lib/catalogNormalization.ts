import {
  computeAuthorCanonicalKey,
  foldAuthorOrthography,
} from './authorNormalization';

export interface WorkVolumeSignature {
  volumeNumbers: string[];
  titleVolumeNumbers: string[];
  seriesVolumeNumbers: string[];
  yearSpans: string[];
  isMultiVolumeCollection: boolean;
  companionKind: string | null;
}

const ROMAN_NUMERAL_MAP: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20',
};

const WORD_NUMBER_MAP: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
};

function normalizeNumberToken(rawToken: string): string | null {
  const lower = rawToken.trim().toLowerCase();
  if (/^\d+$/.test(lower)) {
    return String(Number.parseInt(lower, 10));
  }
  if (ROMAN_NUMERAL_MAP[lower]) {
    return ROMAN_NUMERAL_MAP[lower];
  }
  if (WORD_NUMBER_MAP[lower]) {
    return WORD_NUMBER_MAP[lower];
  }
  return null;
}

const SUBTITLE_VOLUME_GUARD_REGEX =
  /^\s*(?:vol(?:ume)?\.?|book|part|tome|no\.?|episode|issue|#)\s*(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;

export function normalizeIsbnForDedupe(raw?: string): string {
  if (!raw) {
    return '';
  }
  return raw
    .trim()
    .replace(/[^0-9X]/gi, '')
    .toUpperCase();
}

export function extractIsbn9Stem(cleanIsbn?: string): string {
  if (!cleanIsbn) {
    return '';
  }
  if (cleanIsbn.length === 13 && cleanIsbn.startsWith('978')) {
    return cleanIsbn.slice(3, 12);
  }
  if (cleanIsbn.length === 10) {
    return cleanIsbn.slice(0, 9);
  }
  return '';
}

export function normalizeTitleForDedupe(
  raw?: string,
  stripSubtitle = false,
): string {
  if (!raw) {
    return '';
  }
  let t = foldAuthorOrthography(raw).trim().toLowerCase();

  // Strip parenthetical or bracketed series suffixes ONLY when not keeping volume identity:
  // wait: preserve explicit volume numbers when subtitle itself is a volume marker so "Kill Bill: Volume 1" != "Kill Bill: Volume 2"
  t = t.replace(/\s*\([^)]*#\d+[^)]*\)/g, '');
  t = t.replace(/\s*\[[^\]]*#\d+[^\]]*\]/g, '');

  if (stripSubtitle) {
    const colonParts = t.split(':');
    if (colonParts.length > 1) {
      const preserved = [colonParts[0]];
      for (let i = 1; i < colonParts.length; i++) {
        if (SUBTITLE_VOLUME_GUARD_REGEX.test(colonParts[i])) {
          preserved.push(colonParts[i]);
        } else {
          break;
        }
      }
      t = preserved.join(' ');
    }

    for (const sep of [' - ', ' — ']) {
      const dashParts = t.split(sep);
      if (dashParts.length > 1) {
        const preserved = [dashParts[0]];
        for (let i = 1; i < dashParts.length; i++) {
          if (SUBTITLE_VOLUME_GUARD_REGEX.test(dashParts[i])) {
            preserved.push(dashParts[i]);
          } else {
            break;
          }
        }
        t = preserved.join(' ');
      }
    }

    t = t.replace(/\s*\([^)]*\)\s*$/g, '');
  }

  t = t.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  t = t.replace(/^\s*(the|a|an)\s+/i, '');

  return t.replace(/\s+/g, ' ').trim();
}

export function normalizeAuthorForDedupe(raw?: string): string {
  return computeAuthorCanonicalKey(raw);
}

export function computeBookDedupeKey(title?: string, author?: string): string {
  const coreTitle = normalizeTitleForDedupe(title, true);
  const cleanAuthor = computeAuthorCanonicalKey(author) || 'unknown author';
  if (!coreTitle) {
    return '';
  }
  return `${coreTitle}::${cleanAuthor}`;
}

const MAX_SEARCH_TOKENS = 40;

export function computeBookSearchTokens(fields: {
  title?: string;
  author?: string;
  isbn?: string;
  series?: string;
}): string[] {
  const tokens = new Set<string>();

  const cleanIsbn = normalizeIsbnForDedupe(fields.isbn).toLowerCase();
  if (cleanIsbn.length >= 4) {
    tokens.add(cleanIsbn);
    const stem = extractIsbn9Stem(cleanIsbn.toUpperCase()).toLowerCase();
    if (stem) {
      tokens.add(stem);
    }
  }

  const canonicalAuthor = computeAuthorCanonicalKey(fields.author);
  const rawCombined = [
    fields.title,
    fields.author,
    canonicalAuthor,
    fields.series,
  ]
    .filter(Boolean)
    .join(' ');

  const foldedText = foldAuthorOrthography(rawCombined)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');

  const words = foldedText
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length >= 2);

  for (const word of words) {
    if (tokens.size >= MAX_SEARCH_TOKENS) {
      break;
    }
    tokens.add(word.slice(0, 64));
    for (let len = 3; len <= Math.min(6, word.length - 1); len++) {
      if (tokens.size >= MAX_SEARCH_TOKENS) {
        break;
      }
      tokens.add(word.slice(0, len));
    }
  }

  return Array.from(tokens);
}

export function extractPrimarySearchToken(
  rawQuery?: string,
): string | undefined {
  if (!rawQuery) {
    return undefined;
  }
  const cleanIsbn = normalizeIsbnForDedupe(rawQuery).toLowerCase();
  if (
    (cleanIsbn.length === 10 || cleanIsbn.length === 13) &&
    /^[0-9x]+$/.test(cleanIsbn)
  ) {
    return cleanIsbn;
  }

  const words = foldAuthorOrthography(rawQuery)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length >= 2);

  if (words.length === 0) {
    return undefined;
  }

  words.sort((a, b) => b.length - a.length);
  const longest = words[0];
  return longest.length > 6 ? longest.slice(0, 6) : longest;
}

export function diceCoefficient(a: string, b: string): number {
  if (!a && !b) {
    return 1;
  }
  if (!a || !b) {
    return 0;
  }
  if (a === b) {
    return 1;
  }
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      intersection++;
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

/**
 * Extracts explicit volume/part/sequence numbers, multi-volume omnibus/box-set flags,
 * and companion/study-guide markers so numbered sequels ("Jeeves Omnibus #2" vs "#3")
 * and box sets are never misclassified as duplicates of each other.
 */
export function extractWorkVolumeSignature(
  rawTitle?: string,
  rawSeries?: string,
): WorkVolumeSignature {
  const title = foldAuthorOrthography(rawTitle || '').trim();
  const series = foldAuthorOrthography(rawSeries || '').trim();

  // Strip anniversary / edition qualifiers before scanning numbers so "50th Anniversary Edition" or "2nd Edition" isn't read as Vol. 50 / Vol. 2
  const cleanedTitle = title
    .replace(
      /\b\d+(?:st|nd|rd|th)\s+(?:anniversary|revised|expanded|updated|illustrated|collector'?s)?\s*(?:edition|ed\.?|printing)?\b/gi,
      ' ',
    )
    .replace(
      /\b(?:\d+-in-(?:1|one)|(?:two|three|four|five)-in-(?:1|one))\b/gi,
      ' ',
    );

  const titleVolumeSet = new Set<string>();
  const seriesVolumeSet = new Set<string>();
  const yearSpanSet = new Set<string>();

  // 1. Explicit markers in title or series: "#2", "Vol. 2", "Volume II", "Book Three", "Part 4", "Tome 1", "No. 5"
  const explicitRegex =
    /(?:#\s*(\d+)|\b(?:vol(?:ume)?|book|part|tome|no|episode|issue)\.?\s*(\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)/gi;

  if (cleanedTitle) {
    for (const match of cleanedTitle.matchAll(explicitRegex)) {
      const token = match[1] || match[2];
      if (!token) {
        continue;
      }
      const norm = normalizeNumberToken(token);
      if (norm) {
        titleVolumeSet.add(norm);
      }
    }
  }

  if (series) {
    for (const match of series.matchAll(explicitRegex)) {
      const token = match[1] || match[2];
      if (!token) {
        continue;
      }
      const norm = normalizeNumberToken(token);
      if (norm) {
        seriesVolumeSet.add(norm);
      }
    }
  }

  // 2. Year ranges ("1914-1918" vs "1939-1945")
  for (const match of cleanedTitle.matchAll(
    /\b(1\d{3}|20\d{2})\s*-\s*(\d{2,4})\b/g,
  )) {
    yearSpanSet.add(`${match[1]}-${match[2]}`);
  }

  // 3. Trailing sequence integer or Roman numeral after a multi-word/alphabetic stem:
  // e.g. "Jeeves Omnibus 2", "Dune 2", " Rocky II" (excluding 4-digit years 1800..2099 and hyphenated titles like "Catch-22")
  const mainTitleBeforeParen = cleanedTitle
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .trim();
  const trailingMatch = mainTitleBeforeParen.match(
    /^([A-Za-z][A-Za-z0-9\s',]{2,}?)\s+(\d{1,3}|II|III|IV|V|VI|VII|VIII|IX|X)$/,
  );
  if (trailingMatch) {
    const numNorm = normalizeNumberToken(trailingMatch[2]);
    if (numNorm) {
      titleVolumeSet.add(numNorm);
    }
  }

  const isMultiVolumeCollection =
    /\b(?:omnibus|box\s*set|boxed\s*set|complete\s+(?:trilogy|series|collection|novels|works)|(?:\d+|two|three|four|five)-in-(?:1|one))\b/i.test(
      title,
    );

  let companionKind: string | null = null;
  if (
    /\b(?:study\s+guide|cliffs?notes|sparknotes|workbook|reading\s+guide)\b/i.test(
      title,
    )
  ) {
    companionKind = 'study_guide';
  } else if (
    /^(?:summary|analysis|review)\s+(?:of|and\s+analysis)\b/i.test(title)
  ) {
    companionKind = 'summary';
  } else if (/\bthe\s+art\s+(?:and\s+(?:soul|making)\s+)?of\b/i.test(title)) {
    companionKind = 'art_book';
  } else if (/\b(?:coloring\s+book|official\s+cookbook)\b/i.test(title)) {
    companionKind = 'merch_companion';
  }

  const titleVolumeNumbers = Array.from(titleVolumeSet).sort(
    (a, b) => Number(a) - Number(b),
  );
  const seriesVolumeNumbers = Array.from(seriesVolumeSet).sort(
    (a, b) => Number(a) - Number(b),
  );
  const combinedSet = new Set<string>([
    ...titleVolumeNumbers,
    ...seriesVolumeNumbers,
  ]);

  return {
    volumeNumbers: Array.from(combinedSet).sort(
      (a, b) => Number(a) - Number(b),
    ),
    titleVolumeNumbers,
    seriesVolumeNumbers,
    yearSpans: Array.from(yearSpanSet).sort(),
    isMultiVolumeCollection,
    companionKind,
  };
}

/**
 * Returns `true` when two books carry conflicting volume numbers, year spans,
 * single-vs-omnibus flags, or companion-guide mismatches.
 */
export function hasConflictingVolumeOrEditionSignature(
  sigA: WorkVolumeSignature,
  sigB: WorkVolumeSignature,
): boolean {
  if (sigA.companionKind !== sigB.companionKind) {
    return true;
  }

  if (sigA.isMultiVolumeCollection !== sigB.isMultiVolumeCollection) {
    return true;
  }

  // If both carry volume numbers (in title or series) and they do not match, they are distinct volumes (#2 vs #3)
  if (sigA.volumeNumbers.length > 0 && sigB.volumeNumbers.length > 0) {
    const keyA = sigA.volumeNumbers.join(',');
    const keyB = sigB.volumeNumbers.join(',');
    if (keyA !== keyB) {
      return true;
    }
  }

  // One-sided volume veto applies strictly to TITLE volume markers (e.g. "Dune" vs "Dune #2" / "Kill Bill" vs "Kill Bill: Vol. 2"),
  // never when one book simply has enriched `series: "Hainish Cycle #4"` metadata and an un-enriched duplicate lacks `series`.
  const titleVolsA = sigA.titleVolumeNumbers;
  const titleVolsB = sigB.titleVolumeNumbers;
  if (titleVolsA.length > 0 && titleVolsB.length === 0) {
    if (titleVolsA.some(n => Number(n) >= 2)) {
      return true;
    }
  }
  if (titleVolsB.length > 0 && titleVolsA.length === 0) {
    if (titleVolsB.some(n => Number(n) >= 2)) {
      return true;
    }
  }

  if (
    sigA.yearSpans.length > 0 &&
    sigB.yearSpans.length > 0 &&
    sigA.yearSpans.join(',') !== sigB.yearSpans.join(',')
  ) {
    return true;
  }

  return false;
}
