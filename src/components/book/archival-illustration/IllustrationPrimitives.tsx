import React from 'react';

export interface ArchivalSceneProps {
  hatchId: string;
  stippleId: string;
}

export interface BookSpec {
  w: number;
  h: number;
  accent?: boolean;
  bands?: boolean;
  lean?: number;
  gap?: number;
}

export interface PackedBookRowProps {
  xStart: number;
  yBase: number;
  books: BookSpec[];
}

/**
 * Renders a richly varied row of upright, banded, and leaning archival books
 * resting on a shelf baseline `yBase`.
 */
export function PackedBookRow({xStart, yBase, books}: PackedBookRowProps) {
  let cursor = xStart;
  return (
    <g>
      {books.map((book, idx) => {
        const x = cursor;
        cursor += book.w + (book.gap ?? 1.5);
        const y = yBase - book.h;
        const fillClass = book.accent
          ? 'fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary'
          : 'fill-surface stroke-current';
        const bandClass = book.accent
          ? 'stroke-tertiary'
          : 'stroke-current opacity-35';
        const body = (
          <g>
            <rect
              x={x}
              y={y}
              width={book.w}
              height={book.h}
              rx="1.5"
              className={fillClass}
              strokeWidth="1.25"
            />
            {book.bands && (
              <>
                <line
                  x1={x + 2.5}
                  y1={y + 7}
                  x2={x + book.w - 2.5}
                  y2={y + 7}
                  className={bandClass}
                  strokeWidth="1"
                  strokeLinecap="round"
                />
                <line
                  x1={x + 2.5}
                  y1={y + book.h - 7}
                  x2={x + book.w - 2.5}
                  y2={y + book.h - 7}
                  className={bandClass}
                  strokeWidth="1"
                  strokeLinecap="round"
                />
              </>
            )}
            {book.w >= 13 && (
              <line
                x1={x + book.w / 2}
                y1={y + 12}
                x2={x + book.w / 2}
                y2={y + book.h - 12}
                className={bandClass}
                strokeWidth="0.9"
                strokeLinecap="round"
              />
            )}
          </g>
        );

        if (book.lean) {
          return (
            <g
              key={`bk-${xStart}-${yBase}-${idx}`}
              transform={`rotate(${book.lean} ${x + book.w / 2} ${yBase})`}
            >
              {body}
            </g>
          );
        }
        return (
          <React.Fragment key={`bk-${xStart}-${yBase}-${idx}`}>
            {body}
          </React.Fragment>
        );
      })}
    </g>
  );
}

export interface HorizontalBookTierSpec {
  w: number;
  h: number;
  dx?: number;
  accent?: boolean;
}

export interface HorizontalBookStackProps {
  x: number;
  yBase: number;
  tiers: HorizontalBookTierSpec[];
}

/**
 * Renders a horizontal stack of cloth-bound books resting on `yBase`.
 */
export function HorizontalBookStack({
  x,
  yBase,
  tiers,
}: HorizontalBookStackProps) {
  let currentY = yBase;
  return (
    <g>
      {tiers.map((tier, idx) => {
        currentY -= tier.h;
        const tx = x + (tier.dx ?? 0);
        return (
          <g key={`stk-${x}-${yBase}-${idx}`}>
            <rect
              x={tx}
              y={currentY}
              width={tier.w}
              height={tier.h}
              rx="2"
              className={
                tier.accent
                  ? 'fill-tertiary/18 dark:fill-tertiary/28 stroke-tertiary'
                  : 'fill-surface stroke-current'
              }
              strokeWidth="1.25"
            />
            <line
              x1={tx + 8}
              y1={currentY}
              x2={tx + 8}
              y2={currentY + tier.h}
              className={
                tier.accent ? 'stroke-tertiary' : 'stroke-current opacity-30'
              }
              strokeWidth="1"
            />
            <line
              x1={tx + 14}
              y1={currentY + tier.h / 2}
              x2={tx + tier.w - 10}
              y2={currentY + tier.h / 2}
              className={
                tier.accent
                  ? 'stroke-tertiary opacity-65'
                  : 'stroke-current opacity-25'
              }
              strokeWidth="1"
              strokeLinecap="round"
            />
          </g>
        );
      })}
    </g>
  );
}
