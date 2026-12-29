import {useMemo} from 'react';
import {
  computeAuthorCanonicalKey,
  selectRecommendedCanonicalAuthor,
} from '../../lib/authorNormalization';
import {toTitleCase} from '../../lib/utils';
import type {Book} from '../../types';

export interface TopAuthorsCardProps {
  books: Book[];
  maxAuthors?: number;
  onSelectAuthor?: (author: string) => void;
}

interface AuthorPortraitRow {
  canonicalKey: string;
  displayName: string;
  initials: string;
  totalCount: number;
  readCount: number;
}

function buildAuthorInitials(name: string): string {
  const parts = name
    .replace(/[^\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function TopAuthorsCard({
  books,
  maxAuthors = 6,
  onSelectAuthor,
}: TopAuthorsCardProps) {
  const {topAuthors, totalDistinctAuthors, maxCount} = useMemo(() => {
    const groups = new Map<
      string,
      {
        rawCounts: Map<string, number>;
        totalCount: number;
        readCount: number;
      }
    >();

    for (const book of books) {
      const raw = book.author?.trim();
      if (!raw) {
        continue;
      }
      const key = computeAuthorCanonicalKey(raw);
      if (!key) {
        continue;
      }
      let bucket = groups.get(key);
      if (!bucket) {
        bucket = {rawCounts: new Map(), totalCount: 0, readCount: 0};
        groups.set(key, bucket);
      }
      bucket.totalCount += 1;
      if (book.readingStatus === 'finished') {
        bucket.readCount += 1;
      }
      bucket.rawCounts.set(raw, (bucket.rawCounts.get(raw) ?? 0) + 1);
    }

    const rows: AuthorPortraitRow[] = [];
    for (const [canonicalKey, bucket] of groups.entries()) {
      const variants = Array.from(bucket.rawCounts.entries()).map(
        ([rawName, bookCount]) => ({rawName, bookCount}),
      );
      const {recommended} = selectRecommendedCanonicalAuthor(variants);
      const displayName = recommended || variants[0]?.rawName || canonicalKey;
      rows.push({
        canonicalKey,
        displayName,
        initials: buildAuthorInitials(displayName),
        totalCount: bucket.totalCount,
        readCount: bucket.readCount,
      });
    }

    rows.sort(
      (a, b) =>
        b.totalCount - a.totalCount ||
        b.readCount - a.readCount ||
        a.displayName.localeCompare(b.displayName),
    );

    const sliced = rows.slice(0, maxAuthors);
    return {
      topAuthors: sliced,
      totalDistinctAuthors: rows.length,
      maxCount: sliced[0]?.totalCount ?? 1,
    };
  }, [books, maxAuthors]);

  return (
    <div
      data-testid="top-authors-card"
      className="bento-card p-5 sm:p-6 flex flex-col justify-between h-full"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <span className="metadata-eyebrow">Most-Collected Authors</span>
        {totalDistinctAuthors > 0 && (
          <span className="font-mono tabular-nums text-xs text-on-surface-variant">
            {totalDistinctAuthors}{' '}
            {totalDistinctAuthors === 1 ? 'author' : 'authors'}
          </span>
        )}
      </div>

      {topAuthors.length === 0 ? (
        <p className="font-sans text-xs text-on-surface-variant py-6 text-center my-auto">
          Add books with author credits to chart the voices on this shelf.
        </p>
      ) : (
        <ul className="space-y-2.5 my-auto">
          {topAuthors.map(author => {
            const barPct = Math.max(
              10,
              Math.round((author.totalCount / maxCount) * 100),
            );
            const content = (
              <>
                <div
                  aria-hidden="true"
                  style={{width: `${barPct}%`}}
                  className="pointer-events-none absolute inset-y-0 left-0 rounded-lg bg-tertiary/[0.08] dark:bg-tertiary/[0.14] group-hover:bg-tertiary/[0.14] dark:group-hover:bg-tertiary/[0.22] transition-all"
                />
                <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-full bg-surface border border-outline-variant/65 font-mono text-[10px] font-semibold text-on-surface-variant flex items-center justify-center shrink-0">
                    {author.initials}
                  </span>
                  <span className="font-sans text-xs sm:text-sm font-medium text-on-surface group-hover:text-primary truncate transition-colors">
                    {toTitleCase(author.displayName)}
                  </span>
                </div>
                <div className="relative z-10 flex items-center gap-2 shrink-0 font-mono tabular-nums text-xs">
                  {author.readCount > 0 && (
                    <span className="text-[11px] text-tertiary">
                      {author.readCount} read
                    </span>
                  )}
                  <span className="font-semibold text-on-surface">
                    {author.totalCount}
                  </span>
                </div>
              </>
            );

            return (
              <li key={author.canonicalKey}>
                {onSelectAuthor ? (
                  <button
                    type="button"
                    data-testid={`top-author-row-${author.canonicalKey}`}
                    onClick={() => onSelectAuthor(author.displayName)}
                    className="group relative w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="relative w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg overflow-hidden">
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
