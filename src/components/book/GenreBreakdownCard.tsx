import type React from 'react';
import {useMemo} from 'react';
import {m} from 'motion/react';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';

export interface GenreBreakdownBookItem {
  primaryGenre?: string | null;
}

export interface GenreBreakdownCardProps {
  books: GenreBreakdownBookItem[];
  eyebrow?: string;
  headerRight?: React.ReactNode;
  emptyMessage?: string;
  maxCategories?: number;
  onSelectGenre?: (genre: string) => void;
  className?: string;
}

interface GenreCategoryRow {
  name: string;
  value: number;
  sharePct: number;
  isOther?: boolean;
}

export function GenreBreakdownCard({
  books,
  eyebrow = 'Top Categories',
  headerRight,
  emptyMessage = 'Add a few books to see your top genres take shape.',
  maxCategories = 6,
  onSelectGenre,
  className = '',
}: GenreBreakdownCardProps) {
  const reducedMotion = usePrefersReducedMotion();

  const {rows, maxCount} = useMemo(() => {
    const counts: Record<string, number> = {};
    let totalCategorized = 0;

    books.forEach(b => {
      const genre = b.primaryGenre?.trim();
      if (genre) {
        counts[genre] = (counts[genre] || 0) + 1;
        totalCategorized += 1;
      }
    });

    const sorted = Object.entries(counts).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const topSlice = sorted.slice(0, maxCategories);
    const overflowSlice = sorted.slice(maxCategories);
    const overflowTotal = overflowSlice.reduce(
      (sum, [, count]) => sum + count,
      0,
    );

    const nextRows: GenreCategoryRow[] = topSlice.map(([name, value]) => ({
      name,
      value,
      sharePct:
        totalCategorized > 0
          ? Math.max(1, Math.round((value / totalCategorized) * 100))
          : 0,
    }));

    if (overflowTotal > 0) {
      nextRows.push({
        name: 'Other',
        value: overflowTotal,
        sharePct:
          totalCategorized > 0
            ? Math.max(1, Math.round((overflowTotal / totalCategorized) * 100))
            : 0,
        isOther: true,
      });
    }

    const peak = Math.max(1, ...nextRows.map(r => r.value));
    return {rows: nextRows, maxCount: peak};
  }, [books, maxCategories]);

  return (
    <div
      className={`bento-card p-5 sm:p-6 flex flex-col min-w-0 h-full ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <p className="metadata-eyebrow">{eyebrow}</p>
        {headerRight && (
          <span className="font-mono tabular-nums text-[11px] text-on-surface-variant">
            {headerRight}
          </span>
        )}
      </div>

      <div className="w-full flex-grow flex flex-col min-h-[160px]">
        {rows.length > 0 ? (
          <div className="flex flex-col gap-3 justify-center h-full pt-1">
            {rows.map((category, idx) => {
              const scaleRatio = Math.max(0.04, category.value / maxCount);
              const isInteractive = Boolean(onSelectGenre && !category.isOther);

              const content = (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs w-full">
                    <span
                      className={`font-sans font-semibold transition-colors truncate pr-2 ${
                        category.isOther
                          ? 'text-on-surface-variant'
                          : 'text-primary group-hover:text-primary'
                      }`}
                    >
                      {category.name || 'Uncategorized'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-on-surface-variant group-hover:text-primary transition-colors flex-shrink-0 text-[11px] whitespace-nowrap">
                      <span>
                        {category.value}{' '}
                        {category.value === 1 ? 'book' : 'books'}
                      </span>
                      <span
                        aria-hidden="true"
                        className="mx-1 text-outline-variant"
                      >
                        ·
                      </span>
                      <span>{category.sharePct}%</span>
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-surface-container-high rounded-full overflow-hidden">
                    <m.div
                      initial={reducedMotion ? false : {scaleX: 0}}
                      animate={{scaleX: scaleRatio}}
                      transition={
                        reducedMotion
                          ? {duration: 0}
                          : {
                              duration: 0.36,
                              delay: Math.min(0.24, idx * 0.03),
                              ease: EDITORIAL_EASE,
                            }
                      }
                      style={
                        reducedMotion
                          ? {transform: `scaleX(${scaleRatio})`}
                          : undefined
                      }
                      className={`w-full h-full origin-left rounded-full transition-colors duration-300 ${
                        category.isOther
                          ? 'bg-on-surface-variant/35'
                          : 'bg-primary/65 group-hover:bg-primary'
                      }`}
                    />
                  </div>
                </>
              );

              if (isInteractive && onSelectGenre) {
                return (
                  <button
                    key={category.name}
                    type="button"
                    onClick={() => onSelectGenre(category.name)}
                    className="group w-full text-left flex flex-col gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md p-1 -m-1 cursor-pointer"
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div
                  key={category.name}
                  className="group flex flex-col gap-1.5 rounded-md p-1 -m-1"
                >
                  {content}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center py-6 text-center">
            <p className="font-sans text-xs text-on-surface-variant italic">
              {emptyMessage}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
