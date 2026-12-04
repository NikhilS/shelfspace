import React, {useId} from 'react';
import type {HeroStageVariant} from './libraryHeroStyles';

export const ARCHIVAL_ILLUSTRATION_SCENE_COUNT = 4;

export interface ArchivalIllustrationStageProps {
  variant: HeroStageVariant;
  seed: number;
}

interface BookSpec {
  w: number;
  h: number;
  accent?: boolean;
  bands?: boolean;
  lean?: number;
  gap?: number;
}

/**
 * Renders a richly varied row of upright, banded, and leaning archival books
 * resting on a shelf baseline `yBase`.
 */
function PackedBookRow({
  xStart,
  yBase,
  books,
}: {
  xStart: number;
  yBase: number;
  books: BookSpec[];
}) {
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

/**
 * Renders a horizontal stack of cloth-bound books resting on `yBase`.
 */
function HorizontalBookStack({
  x,
  yBase,
  tiers,
}: {
  x: number;
  yBase: number;
  tiers: Array<{w: number; h: number; dx?: number; accent?: boolean}>;
}) {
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

/**
 * Scene 0: Grand Arched Reading Hall
 * Floor-to-ceiling 4-tier bookcases packed with varied editions, coffered
 * cornice, Palladian arched window with sunlit hillside vista, rolling brass
 * ladder, scholarly desk with open folio & banker's lamp, kilim rug, and
 * cozy armchair reading nook.
 */
function SunlitReadingRoomScene({
  hatchId,
  stippleId,
}: {
  hatchId: string;
  stippleId: string;
}) {
  return (
    <g>
      {/* Upper Coffered Cornice & Dentil Molding */}
      <path
        d="M16 26H944M16 34H944"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.35"
      />
      <path
        d="M36 26V34M72 26V34M108 26V34M144 26V34M180 26V34M216 26V34M252 26V34M288 26V34M324 26V34M636 26V34M672 26V34M708 26V34M744 26V34M780 26V34M816 26V34M852 26V34M888 26V34M924 26V34"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.1"
      />

      {/* Ambient Sunlight Glow & Diagonal Beams */}
      <ellipse
        cx="480"
        cy="188"
        rx="208"
        ry="142"
        className="fill-tertiary/10 dark:fill-tertiary/16"
      />
      <path
        d="M410 132L318 338H444L492 132Z"
        className="fill-tertiary/8 dark:fill-tertiary/14"
      />
      <path
        d="M498 132L518 338H636L554 132Z"
        className="fill-tertiary/6 dark:fill-tertiary/12"
      />

      {/* Grand Palladian Central Clerestory Window */}
      <path
        d="M372 332V146C372 86.35 420.35 38 480 38C539.65 38 588 86.35 588 146V332"
        className="fill-surface stroke-current"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      {/* Crosshatched Deep Stone Arch Reveal */}
      <path
        d="M372 332V146C372 86.35 420.35 38 480 38C539.65 38 588 86.35 588 146V332H568V148C568 99.4 528.6 60 480 60C431.4 60 392 99.4 392 148V332Z"
        fill={`url(#${hatchId})`}
      />
      <path
        d="M392 332V148C392 99.4 431.4 60 480 60C528.6 60 568 99.4 568 148V332"
        className="fill-tertiary/10 dark:fill-tertiary/18 stroke-tertiary"
        strokeWidth="1.45"
      />
      {/* Sunlit Garden Vista Outside Window */}
      <circle
        cx="480"
        cy="106"
        r="20"
        className="fill-tertiary/22 dark:fill-tertiary/32 stroke-tertiary"
        strokeWidth="1.4"
      />
      <path
        d="M394 218C422 204 452 206 482 216C512 226 544 214 566 206V258H394V218Z"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      <path
        d="M394 218C424 204 456 206 488 218C518 228 546 212 566 206"
        className="stroke-tertiary/60"
        strokeWidth="1.2"
      />
      {/* Cypress tree silhouettes through glass */}
      <path
        d="M424 214C424 188 429 170 432 162C435 170 440 188 440 214Z"
        className="fill-surface stroke-current opacity-55"
        strokeWidth="1.1"
      />
      <path
        d="M524 218C524 196 528 180 531 174C534 180 538 196 538 218Z"
        className="fill-surface stroke-current opacity-55"
        strokeWidth="1.1"
      />
      {/* Radial Fanlight Transom & Casement Mullions */}
      <path
        d="M392 148H568M480 60V262M436 148V262M524 148V262M392 206H568"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.3"
      />
      <path
        d="M480 148L418 86M480 148L542 86M480 148L446 66M480 148L514 66"
        className="stroke-tertiary/55"
        strokeWidth="1.15"
      />
      <path
        d="M446 148C446 129.22 461.22 114 480 114C498.78 114 514 129.22 514 148"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.2"
      />

      {/* Left Floor-to-Ceiling 4-Tier Bookcase */}
      <rect
        x="34"
        y="46"
        width="304"
        height="286"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.65"
      />
      <rect
        x="42"
        y="54"
        width="288"
        height="270"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M34 118H338M34 188H338M34 258H338M186 46V332"
        stroke="currentColor"
        strokeWidth="1.5"
      />

      {/* Left Bay A (Upper-Left) */}
      <PackedBookRow
        xStart={46}
        yBase={118}
        books={[
          {w: 12, h: 48, bands: true},
          {w: 10, h: 42},
          {w: 14, h: 52, accent: true, bands: true},
          {w: 11, h: 45},
          {w: 13, h: 50, bands: true},
          {w: 10, h: 40},
          {w: 12, h: 47, lean: -11, gap: 8},
          {w: 14, h: 49, accent: true},
        ]}
      />
      {/* Left Bay B (Upper-Right) */}
      <PackedBookRow
        xStart={196}
        yBase={118}
        books={[
          {w: 13, h: 46, bands: true},
          {w: 11, h: 52, accent: true},
          {w: 14, h: 44},
          {w: 10, h: 48},
        ]}
      />
      <HorizontalBookStack
        x={256}
        yBase={118}
        tiers={[
          {w: 68, h: 12},
          {w: 60, h: 12, dx: 4, accent: true},
          {w: 52, h: 11, dx: 8},
        ]}
      />

      {/* Left Bay Row 2 */}
      <PackedBookRow
        xStart={46}
        yBase={188}
        books={[
          {w: 14, h: 54, bands: true},
          {w: 11, h: 46},
          {w: 13, h: 50, accent: true, bands: true},
          {w: 10, h: 44},
          {w: 15, h: 52, bands: true},
          {w: 11, h: 48},
          {w: 12, h: 45},
          {w: 13, h: 51, accent: true},
          {w: 11, h: 42},
        ]}
      />
      <PackedBookRow
        xStart={196}
        yBase={188}
        books={[
          {w: 11, h: 45},
          {w: 14, h: 52, bands: true},
          {w: 12, h: 48, accent: true},
          {w: 10, h: 42},
          {w: 13, h: 50},
          {w: 12, h: 46, lean: 12, gap: 10},
          {w: 15, h: 53, bands: true},
          {w: 11, h: 44},
        ]}
      />

      {/* Left Bay Row 3 */}
      <HorizontalBookStack
        x={48}
        yBase={258}
        tiers={[
          {w: 72, h: 13},
          {w: 64, h: 12, dx: 5, accent: true},
          {w: 54, h: 12, dx: 10},
        ]}
      />
      <PackedBookRow
        xStart={128}
        yBase={258}
        books={[
          {w: 12, h: 48, bands: true},
          {w: 14, h: 52, accent: true},
          {w: 11, h: 45},
          {w: 12, h: 49},
        ]}
      />
      <PackedBookRow
        xStart={196}
        yBase={258}
        books={[
          {w: 14, h: 50, bands: true},
          {w: 11, h: 44},
          {w: 13, h: 52, accent: true, bands: true},
          {w: 10, h: 46},
          {w: 12, h: 48},
          {w: 14, h: 54, bands: true},
          {w: 11, h: 42},
          {w: 13, h: 49},
        ]}
      />

      {/* Left Bay Row 4 (Lower Folios) */}
      <PackedBookRow
        xStart={46}
        yBase={332}
        books={[
          {w: 16, h: 58, bands: true},
          {w: 14, h: 54, accent: true},
          {w: 15, h: 60, bands: true},
          {w: 12, h: 50},
          {w: 14, h: 56},
          {w: 16, h: 58, bands: true},
          {w: 13, h: 52, accent: true},
          {w: 15, h: 55},
        ]}
      />
      <PackedBookRow
        xStart={196}
        yBase={332}
        books={[
          {w: 14, h: 56, bands: true},
          {w: 12, h: 50},
          {w: 16, h: 60, accent: true, bands: true},
          {w: 13, h: 52},
          {w: 15, h: 58, bands: true},
          {w: 12, h: 48},
          {w: 14, h: 54},
        ]}
      />

      {/* Right Floor-to-Ceiling 4-Tier Bookcase */}
      <rect
        x="622"
        y="46"
        width="304"
        height="286"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.65"
      />
      <rect
        x="630"
        y="54"
        width="288"
        height="270"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M622 118H926M622 188H926M622 258H926M774 46V332"
        stroke="currentColor"
        strokeWidth="1.5"
      />

      {/* Right Bay Row 1 + Ceramic Botanical */}
      <PackedBookRow
        xStart={634}
        yBase={118}
        books={[
          {w: 13, h: 50, bands: true},
          {w: 11, h: 44},
          {w: 15, h: 54, accent: true, bands: true},
          {w: 11, h: 46},
          {w: 12, h: 48},
          {w: 14, h: 52, bands: true},
          {w: 10, h: 42},
          {w: 13, h: 47},
        ]}
      />
      {/* Botanical vessel on top right bay */}
      <path
        d="M798 118H832L827 94H803L798 118Z"
        className="fill-tertiary/18 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M815 94C815 78 804 70 794 64M815 94C815 76 826 68 836 62M815 94V60"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <ellipse
        cx="792"
        cy="64"
        rx="8"
        ry="4"
        transform="rotate(-24 792 64)"
        className="fill-tertiary/20 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.15"
      />
      <ellipse
        cx="838"
        cy="62"
        rx="8"
        ry="4"
        transform="rotate(24 838 62)"
        className="fill-tertiary/20 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.15"
      />
      <PackedBookRow
        xStart={852}
        yBase={118}
        books={[
          {w: 12, h: 48, bands: true},
          {w: 14, h: 52, accent: true},
          {w: 11, h: 45},
          {w: 13, h: 49},
        ]}
      />

      {/* Right Bay Row 2 */}
      <PackedBookRow
        xStart={634}
        yBase={188}
        books={[
          {w: 12, h: 48},
          {w: 14, h: 53, bands: true},
          {w: 11, h: 45},
          {w: 13, h: 50, accent: true, bands: true},
          {w: 12, h: 46, lean: 12, gap: 10},
          {w: 14, h: 52},
          {w: 11, h: 44},
        ]}
      />
      <PackedBookRow
        xStart={784}
        yBase={188}
        books={[
          {w: 14, h: 52, bands: true},
          {w: 11, h: 44},
          {w: 13, h: 50},
          {w: 15, h: 54, accent: true, bands: true},
          {w: 11, h: 46},
          {w: 12, h: 49},
          {w: 14, h: 52, bands: true},
          {w: 11, h: 44},
          {w: 13, h: 48},
        ]}
      />

      {/* Right Bay Row 3 */}
      <PackedBookRow
        xStart={634}
        yBase={258}
        books={[
          {w: 15, h: 52, bands: true},
          {w: 12, h: 46, accent: true},
          {w: 13, h: 50},
          {w: 11, h: 44},
          {w: 14, h: 52, bands: true},
          {w: 12, h: 48},
          {w: 13, h: 45, accent: true},
          {w: 12, h: 50},
        ]}
      />
      <HorizontalBookStack
        x={786}
        yBase={258}
        tiers={[
          {w: 70, h: 13},
          {w: 62, h: 12, dx: 4, accent: true},
          {w: 52, h: 11, dx: 9},
        ]}
      />
      <PackedBookRow
        xStart={864}
        yBase={258}
        books={[
          {w: 12, h: 48, bands: true},
          {w: 14, h: 52, accent: true},
          {w: 12, h: 45},
        ]}
      />

      {/* Right Bay Row 4 (Lower Folios) */}
      <PackedBookRow
        xStart={634}
        yBase={332}
        books={[
          {w: 15, h: 56, bands: true},
          {w: 13, h: 52},
          {w: 16, h: 60, accent: true, bands: true},
          {w: 12, h: 48},
          {w: 14, h: 54},
          {w: 15, h: 58, bands: true},
          {w: 13, h: 50},
        ]}
      />
      <PackedBookRow
        xStart={784}
        yBase={332}
        books={[
          {w: 14, h: 54, bands: true},
          {w: 16, h: 58, accent: true, bands: true},
          {w: 12, h: 50},
          {w: 15, h: 56},
          {w: 13, h: 52, bands: true},
          {w: 14, h: 58},
          {w: 12, h: 48, accent: true},
        ]}
      />

      {/* Brass Rolling Rail & Library Ladder (Right Bay) */}
      <path
        d="M612 66H936"
        className="stroke-tertiary"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle
        cx="718"
        cy="66"
        r="3.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.5"
      />
      <circle
        cx="752"
        cy="66"
        r="3.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.5"
      />
      <path
        d="M718 66L670 336M752 66L704 336"
        className="stroke-tertiary"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M711 104H745M704 144H738M697 184H731M690 224H724M683 264H717M676 304H710"
        className="stroke-tertiary"
        strokeWidth="1.45"
        strokeLinecap="round"
      />

      {/* Woven Kilim Rug Beneath Reading Desk */}
      <path
        d="M324 332H636L664 352H296L324 332Z"
        className="fill-tertiary/10 dark:fill-tertiary/16 stroke-tertiary/55"
        strokeWidth="1.2"
      />
      <path
        d="M352 338H608M340 345H620"
        className="stroke-tertiary/40"
        strokeWidth="1"
        strokeDasharray="6 4"
      />

      {/* Foreground Scholarly Reading Desk, Open Folio & Brass Banker's Lamp */}
      <rect
        x="348"
        y="274"
        width="264"
        height="11"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.7"
      />
      <path
        d="M372 285V334M588 285V334M372 304H588"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      {/* Desk Drawer Pulls */}
      <rect
        x="384"
        y="285"
        width="88"
        height="19"
        className="fill-surface stroke-current"
        strokeWidth="1.25"
      />
      <rect
        x="488"
        y="285"
        width="88"
        height="19"
        className="fill-surface stroke-current"
        strokeWidth="1.25"
      />
      <path
        d="M422 294.5H434M526 294.5H538"
        className="stroke-tertiary"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Open Illustrated Folio on Desk */}
      <path
        d="M480 238C460 231 430 231 410 238V272C430 265 460 265 480 272V238Z"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M480 238C500 231 530 231 550 238V272C530 265 500 265 480 272V238Z"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M422 246H466M422 253H464M422 260H456M494 246H538M494 253H534M494 260H524"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* Terracotta Bookmark Ribbon */}
      <path
        d="M480 238V296L486.5 290L493 296V266"
        className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />

      {/* Brass Banker's Lamp on Left Corner of Desk */}
      <path
        d="M362 274H394M378 274V242L394 228"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M380 236C384 222 402 220 412 232L406 240H380Z"
        className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />

      {/* Ceramic Tea Mug & Inkwell on Right Corner of Desk */}
      <rect
        x="562"
        y="256"
        width="18"
        height="18"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.4"
      />
      <path
        d="M580 260H584C586.5 260 588 261.5 588 264C588 266.5 586.5 268 584 268H580"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M568 250C568 245 572 243 572 238M575 250C575 245 579 243 579 238"
        className="stroke-tertiary/70"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Floor Horizon */}
      <path
        d="M16 332H944"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </g>
  );
}

/**
 * Scene 1: Cartographer's Observatory & Map Room
 * Vaulted celestial dome with meridian arcs & suspended brass armillary sphere,
 * flanking atlas shelves & rolled map-tube basket, centerpiece tilted brass
 * terrestrial globe with crosshatched oceans, open sea chart, brass calipers,
 * hourglass, and brass spyglass.
 */
function CartographerStudyScene({
  hatchId,
  stippleId,
}: {
  hatchId: string;
  stippleId: string;
}) {
  return (
    <g>
      {/* Vaulted Observatory Dome Ribs & Celestial Meridian Arcs */}
      <path
        d="M46 276C148 34 812 34 914 276"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.4"
      />
      <path
        d="M124 276C216 66 744 66 836 276"
        stroke="currentColor"
        strokeOpacity="0.16"
        strokeWidth="1.2"
        strokeDasharray="4 5"
      />
      <path
        d="M202 276C284 102 676 102 758 276"
        stroke="currentColor"
        strokeOpacity="0.12"
        strokeWidth="1.1"
        strokeDasharray="2 4"
      />

      {/* Connected Star Constellations Across Upper Vault */}
      <path
        d="M162 126L238 82L318 106L382 68M578 72L656 104L732 76L806 118M238 82L274 142M656 104L688 148"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {[
        {x: 162, y: 126, r: 3.5, accent: false},
        {x: 238, y: 82, r: 5, accent: true},
        {x: 318, y: 106, r: 3.5, accent: false},
        {x: 382, y: 68, r: 4.5, accent: true},
        {x: 578, y: 72, r: 4.5, accent: true},
        {x: 656, y: 104, r: 5, accent: true},
        {x: 732, y: 76, r: 3.5, accent: false},
        {x: 806, y: 118, r: 4, accent: false},
        {x: 274, y: 142, r: 3, accent: false},
        {x: 688, y: 148, r: 3, accent: false},
      ].map((star, idx) => (
        <circle
          key={`star-${idx}`}
          cx={star.x}
          cy={star.y}
          r={star.r}
          className={
            star.accent
              ? 'fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary'
              : 'fill-surface stroke-current'
          }
          strokeWidth="1.4"
        />
      ))}

      {/* Suspended Brass Armillary Sphere (Top Center) */}
      <line
        x1="480"
        y1="12"
        x2="480"
        y2="52"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.4"
      />
      <circle
        cx="480"
        cy="82"
        r="30"
        className="fill-surface/80 stroke-tertiary"
        strokeWidth="1.4"
      />
      <ellipse
        cx="480"
        cy="82"
        rx="30"
        ry="11"
        transform="rotate(-20 480 82)"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      <ellipse
        cx="480"
        cy="82"
        rx="11"
        ry="30"
        transform="rotate(15 480 82)"
        className="stroke-tertiary/70"
        strokeWidth="1.2"
      />
      <circle
        cx="480"
        cy="82"
        r="5.5"
        className="fill-tertiary/28 dark:fill-tertiary/40 stroke-tertiary"
        strokeWidth="1.35"
      />

      {/* Warm Terracotta Center Glow */}
      <ellipse
        cx="480"
        cy="228"
        rx="210"
        ry="108"
        className="fill-tertiary/10 dark:fill-tertiary/16"
      />

      {/* Left Atlas Cabinet & Rolled Map-Tube Basket */}
      <rect
        x="36"
        y="160"
        width="184"
        height="156"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <rect
        x="44"
        y="168"
        width="168"
        height="140"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M36 218H220M36 268H220"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <PackedBookRow
        xStart={46}
        yBase={218}
        books={[
          {w: 13, h: 44, bands: true},
          {w: 11, h: 38},
          {w: 14, h: 46, accent: true, bands: true},
          {w: 11, h: 40},
          {w: 13, h: 44},
          {w: 12, h: 42, lean: -12, gap: 9},
          {w: 14, h: 45, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 44, accent: true},
        ]}
      />
      <HorizontalBookStack
        x={48}
        yBase={268}
        tiers={[
          {w: 84, h: 12},
          {w: 74, h: 12, dx: 5, accent: true},
          {w: 64, h: 11, dx: 9},
        ]}
      />
      <PackedBookRow
        xStart={140}
        yBase={268}
        books={[
          {w: 13, h: 42, bands: true},
          {w: 11, h: 38},
          {w: 14, h: 44, accent: true},
          {w: 12, h: 40},
          {w: 13, h: 43},
        ]}
      />
      {/* Flat Map Drawers (Bottom Left) */}
      <path d="M128 268V316" stroke="currentColor" strokeWidth="1.35" />
      <rect
        x="66"
        y="286"
        width="32"
        height="10"
        rx="1.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.2"
      />
      <rect
        x="158"
        y="286"
        width="32"
        height="10"
        rx="1.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.2"
      />

      {/* Rolled Map Scrolls Resting on Top of Left Cabinet */}
      <g>
        <path
          d="M54 160L46 116H64L70 160Z"
          className="fill-surface stroke-current"
          strokeWidth="1.35"
        />
        <ellipse
          cx="55"
          cy="116"
          rx="9"
          ry="3.5"
          className="fill-tertiary/20 stroke-tertiary"
          strokeWidth="1.25"
        />
        <path
          d="M72 160L76 108H94L88 160Z"
          className="fill-surface stroke-current"
          strokeWidth="1.35"
        />
        <ellipse
          cx="85"
          cy="108"
          rx="9"
          ry="3.5"
          className="fill-tertiary/20 stroke-tertiary"
          strokeWidth="1.25"
        />
        <rect
          x="44"
          y="132"
          width="52"
          height="28"
          rx="2"
          fill={`url(#${hatchId})`}
          className="stroke-current"
          strokeWidth="1.4"
        />
      </g>
      {/* Brass Hourglass on Top of Left Cabinet */}
      <g>
        <path
          d="M142 122H172M142 160H172"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M146 122C146 135 154 140 157 141C160 140 168 135 168 122Z"
          className="fill-surface stroke-current"
          strokeWidth="1.35"
        />
        <path
          d="M146 160C146 147 154 142 157 141C160 142 168 147 168 160Z"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.35"
        />
      </g>

      {/* Right Atlas & Specimen Shelving */}
      <rect
        x="740"
        y="160"
        width="184"
        height="156"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <rect
        x="748"
        y="168"
        width="168"
        height="140"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M740 218H924M740 268H924"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <PackedBookRow
        xStart={750}
        yBase={218}
        books={[
          {w: 14, h: 46, bands: true},
          {w: 11, h: 40},
          {w: 13, h: 44, accent: true},
          {w: 12, h: 42},
          {w: 14, h: 46, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 45, accent: true, bands: true},
          {w: 12, h: 41},
          {w: 14, h: 46},
          {w: 11, h: 40},
        ]}
      />
      <PackedBookRow
        xStart={750}
        yBase={268}
        books={[
          {w: 12, h: 42},
          {w: 14, h: 44, accent: true, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 43},
          {w: 12, h: 41, lean: 11, gap: 9},
        ]}
      />
      <HorizontalBookStack
        x={834}
        yBase={268}
        tiers={[
          {w: 78, h: 12},
          {w: 68, h: 12, dx: 5, accent: true},
          {w: 58, h: 11, dx: 10},
        ]}
      />
      {/* Bottom Right Archival Folio Boxes */}
      <rect
        x="752"
        y="276"
        width="72"
        height="32"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.35"
      />
      <rect
        x="772"
        y="286"
        width="32"
        height="11"
        rx="1"
        className="fill-tertiary/16 stroke-tertiary"
        strokeWidth="1.1"
      />
      <rect
        x="836"
        y="276"
        width="76"
        height="32"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.35"
      />
      <rect
        x="858"
        y="286"
        width="32"
        height="11"
        rx="1"
        className="fill-tertiary/16 stroke-tertiary"
        strokeWidth="1.1"
      />

      {/* Brass Spyglass Resting on Top of Right Cabinet */}
      <g transform="rotate(-14 824 142)">
        <rect
          x="770"
          y="138"
          width="46"
          height="11"
          rx="2"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.4"
        />
        <rect
          x="816"
          y="140"
          width="36"
          height="7"
          rx="1.5"
          className="fill-surface stroke-current"
          strokeWidth="1.35"
        />
        <rect
          x="852"
          y="141.5"
          width="20"
          height="4"
          rx="1"
          className="fill-surface stroke-current"
          strokeWidth="1.25"
        />
      </g>
      <path
        d="M812 146L798 160M812 146L826 160"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />

      {/* Study Horizon Table Surface */}
      <path
        d="M28 316H932"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
      <path
        d="M72 330H888"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.25"
        strokeLinecap="round"
      />

      {/* Center-Left Intricate Terrestrial Globe in Brass Cradle */}
      <g>
        <path
          d="M358 118C424 118 470 164 470 222C470 280 424 316 358 316"
          fill="none"
          className="stroke-tertiary"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle
          cx="358"
          cy="218"
          r="76"
          className="fill-surface stroke-current"
          strokeWidth="1.75"
        />
        <circle cx="358" cy="218" r="72" fill={`url(#${stippleId})`} />
        <ellipse
          cx="358"
          cy="218"
          rx="36"
          ry="76"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="1.2"
        />
        <ellipse
          cx="358"
          cy="218"
          rx="58"
          ry="76"
          stroke="currentColor"
          strokeOpacity="0.16"
          strokeWidth="1"
        />
        <path
          d="M282 218H434M294 180H422M294 256H422"
          stroke="currentColor"
          strokeOpacity="0.24"
          strokeWidth="1.2"
        />
        {/* Continents in Terracotta with fine interior hatching */}
        <path
          d="M316 182C332 172 354 176 360 190C366 204 348 216 338 228C328 240 310 232 308 214C306 198 308 188 316 182Z"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M376 196C392 188 412 198 414 216C416 234 396 254 380 246C368 240 366 204 376 196Z"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M346 254C358 248 372 252 374 264C376 274 360 282 348 278C338 274 338 260 346 254Z"
          className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
          strokeWidth="1.25"
        />
        {/* Turned Wooden Pedestal */}
        <path
          d="M358 294V316M314 316H402M326 307H390M344 300H372"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </g>

      {/* Center-Right Open Cartographic Atlas, Compass Rose & Brass Dividers */}
      <g>
        <path
          d="M598 220C568 209 518 209 488 220V308C518 297 568 297 598 308V220Z"
          className="fill-surface stroke-current"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M598 220C628 209 678 209 708 220V308C678 297 628 297 598 308V220Z"
          className="fill-surface stroke-current"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        {/* Left Atlas Page: Detailed Compass Rose & Rhumb Lines */}
        <path
          d="M504 236L582 288M582 236L504 288M543 226V294M502 262H584"
          stroke="currentColor"
          strokeOpacity="0.18"
          strokeWidth="1"
        />
        <circle
          cx="543"
          cy="262"
          r="24"
          className="fill-surface/90 stroke-current"
          strokeOpacity="0.4"
          strokeWidth="1.2"
        />
        <path
          d="M543 238L548 262L543 286L538 262L543 238Z"
          className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M519 262L543 257L567 262L543 267L519 262Z"
          className="fill-surface stroke-current"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {/* Right Atlas Page: Archipelagos & Cartographic Legend */}
        <path
          d="M618 238C632 230 652 236 658 248C664 260 644 270 628 266C616 262 610 244 618 238Z"
          className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
          strokeWidth="1.25"
        />
        <path
          d="M666 250C676 244 690 250 692 260C694 270 680 276 670 272C662 268 660 254 666 250Z"
          className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
          strokeWidth="1.25"
        />
        <path
          d="M618 280H690M618 289H676"
          stroke="currentColor"
          strokeOpacity="0.32"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        {/* Bookmark Ribbon */}
        <path
          d="M598 220V326L605 319L612 326V298"
          className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}

/**
 * Scene 2: Botanical Conservatory Library
 * Ornate Victorian iron-and-glass conservatory vault with hanging terracotta
 * planters, lush monstera & fern silhouettes, multi-tier field-guide bookcases,
 * articulated brass studio reading lamp casting warm light over a reading nook,
 * ceramic teapot, teacup, and stacked garden journals.
 */
function ConservatoryLampScene({
  hatchId,
  stippleId,
}: {
  hatchId: string;
  stippleId: string;
}) {
  return (
    <g>
      {/* Victorian Conservatory Vaulted Glasshouse Ribs */}
      <path
        d="M84 328V168C84 74 252 28 480 28C708 28 876 74 876 168V328"
        stroke="currentColor"
        strokeOpacity="0.26"
        strokeWidth="1.55"
      />
      <path
        d="M156 328V166C156 92 296 52 480 52C664 52 804 92 804 166V328"
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeWidth="1.3"
      />
      <path
        d="M242 328V168C242 114 344 76 480 76C616 76 718 114 718 168V328"
        stroke="currentColor"
        strokeOpacity="0.14"
        strokeWidth="1.15"
        strokeDasharray="4 5"
      />
      {/* Radial Iron Conservatory Mullions */}
      <path
        d="M480 28V154M336 42L376 154M624 42L584 154M208 78L278 168M752 78L682 168M84 168H876"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1.2"
      />

      {/* Hanging Terracotta Planters (Left & Right) */}
      <g>
        <path
          d="M294 56V110M294 110L276 136M294 110L312 136"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />
        <path
          d="M272 136H316L309 158H279L272 136Z"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        {/* Trailing Ivy Leaves */}
        <path
          d="M280 136C272 122 258 118 248 124M294 136C294 118 286 108 278 104M308 136C318 122 332 120 340 128M282 158C276 174 268 184 266 198M306 158C314 172 318 184 316 196"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <ellipse
          cx="268"
          cy="182"
          rx="6"
          ry="3.5"
          transform="rotate(-25 268 182)"
          className="fill-tertiary/20 stroke-tertiary"
          strokeWidth="1.1"
        />
        <ellipse
          cx="316"
          cy="180"
          rx="6"
          ry="3.5"
          transform="rotate(20 316 180)"
          className="fill-surface stroke-current"
          strokeWidth="1.1"
        />
      </g>

      <g>
        <path
          d="M666 56V106M666 106L648 132M666 106L684 132"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />
        <path
          d="M644 132H688L681 154H651L644 132Z"
          className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M652 132C642 118 630 116 622 122M666 132C666 114 676 104 686 100M680 132C692 118 704 120 712 128M656 154C650 170 646 180 648 192"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <ellipse
          cx="648"
          cy="178"
          rx="6"
          ry="3.5"
          transform="rotate(-20 648 178)"
          className="fill-tertiary/20 stroke-tertiary"
          strokeWidth="1.1"
        />
      </g>

      {/* Warm Articulated Reading Lamp Light Cone */}
      <path
        d="M524 174L394 328H656L578 174Z"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />

      {/* Left Multi-Tier Conservatory Bookcase & Botanical Prints */}
      <rect
        x="48"
        y="174"
        width="284"
        height="154"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <rect
        x="56"
        y="182"
        width="268"
        height="138"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M48 228H332M48 280H332M192 174V328"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <PackedBookRow
        xStart={58}
        yBase={228}
        books={[
          {w: 13, h: 44, bands: true},
          {w: 11, h: 38},
          {w: 14, h: 46, accent: true, bands: true},
          {w: 11, h: 40},
          {w: 12, h: 42},
          {w: 13, h: 45, bands: true},
          {w: 11, h: 39},
          {w: 12, h: 44, accent: true},
        ]}
      />
      <HorizontalBookStack
        x={204}
        yBase={228}
        tiers={[
          {w: 76, h: 12},
          {w: 66, h: 12, dx: 5, accent: true},
          {w: 56, h: 11, dx: 10},
        ]}
      />
      <PackedBookRow
        xStart={288}
        yBase={228}
        books={[
          {w: 11, h: 42},
          {w: 13, h: 45, accent: true},
          {w: 11, h: 40},
        ]}
      />
      <PackedBookRow
        xStart={58}
        yBase={280}
        books={[
          {w: 12, h: 42},
          {w: 14, h: 45, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 44, accent: true},
          {w: 12, h: 41, lean: 12, gap: 9},
          {w: 14, h: 46, bands: true},
          {w: 11, h: 40},
          {w: 13, h: 43},
        ]}
      />
      <PackedBookRow
        xStart={202}
        yBase={280}
        books={[
          {w: 14, h: 45, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 44, accent: true, bands: true},
          {w: 11, h: 40},
          {w: 12, h: 43},
          {w: 14, h: 46, bands: true},
          {w: 11, h: 38},
          {w: 13, h: 44},
        ]}
      />
      {/* Bottom Conservatory Cabinet Panels */}
      <rect
        x="60"
        y="290"
        width="120"
        height="28"
        rx="2"
        fill={`url(#${hatchId})`}
        className="stroke-current"
        strokeWidth="1.25"
      />
      <rect
        x="204"
        y="290"
        width="116"
        height="28"
        rx="2"
        fill={`url(#${hatchId})`}
        className="stroke-current"
        strokeWidth="1.25"
      />

      {/* Lush Potted Monstera on Left Bookcase */}
      <path
        d="M112 174H166L158 136H120L112 174Z"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path
        d="M139 136C139 108 118 88 94 78M139 136C139 104 160 86 184 78M139 136V66M139 136C124 114 106 106 88 106"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <ellipse
        cx="92"
        cy="78"
        rx="16"
        ry="8"
        transform="rotate(-24 92 78)"
        className="fill-surface stroke-current"
        strokeWidth="1.4"
      />
      <ellipse
        cx="139"
        cy="62"
        rx="10"
        ry="18"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
      />
      <ellipse
        cx="186"
        cy="78"
        rx="16"
        ry="8"
        transform="rotate(22 186 78)"
        className="fill-surface stroke-current"
        strokeWidth="1.4"
      />
      <ellipse
        cx="86"
        cy="106"
        rx="13"
        ry="6.5"
        transform="rotate(-10 86 106)"
        className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
        strokeWidth="1.3"
      />

      {/* Framed Herbarium Botanical Print on Left Pillar */}
      <rect
        x="196"
        y="114"
        width="44"
        height="52"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.35"
      />
      <rect
        x="202"
        y="120"
        width="32"
        height="40"
        rx="1"
        className="fill-tertiary/10 stroke-tertiary/65"
        strokeWidth="1.1"
      />
      <path
        d="M218 154V128M218 144L209 136M218 139L227 132"
        className="stroke-tertiary"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Center Articulated Studio Reading Lamp & Cozy Reading Table */}
      <path
        d="M620 328H692"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M656 328V316C656 310 648 306 640 306H672C664 306 656 310 656 316"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
      />
      <path
        d="M656 306L624 202L566 154"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="624"
        cy="202"
        r="5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.6"
      />
      <path
        d="M520 174C526 144 564 134 586 152L576 174H520Z"
        className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />

      {/* Center Reading Table, Open Field Journal, Teapot & Teacup */}
      <rect
        x="372"
        y="286"
        width="234"
        height="10"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.65"
      />
      <path
        d="M394 296V328M584 296V328"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Open Field Journal */}
      <path
        d="M454 252C436 246 408 246 390 252V284C408 278 436 278 454 284V252Z"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path
        d="M454 252C472 246 500 246 518 252V284C500 278 472 278 454 284V252Z"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <path
        d="M402 262H440M402 269H436M466 262H504M466 269H498"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M454 252V304L460 298L466 304V278"
        className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      {/* Ceramic Teapot & Teacup */}
      <ellipse
        cx="546"
        cy="272"
        rx="16"
        ry="13"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M538 259H554M546 259V255"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M562 268C570 264 572 276 562 278M530 272L520 264"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M574 270H596V280C596 283.5 593 286 589.5 286H580.5C577 286 574 283.5 574 280V270Z"
        className="fill-tertiary/18 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.4"
      />
      <path
        d="M582 263C582 258 586 256 586 252M590 263C590 258 594 256 594 252"
        className="stroke-tertiary/70"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Right Tall Conservatory Bookshelf & Lush Floor Fern */}
      <rect
        x="756"
        y="174"
        width="156"
        height="154"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <rect
        x="764"
        y="182"
        width="140"
        height="138"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M756 228H912M756 280H912"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <PackedBookRow
        xStart={766}
        yBase={228}
        books={[
          {w: 13, h: 44, bands: true},
          {w: 11, h: 39},
          {w: 14, h: 46, accent: true, bands: true},
          {w: 11, h: 40},
          {w: 13, h: 44},
          {w: 12, h: 42},
          {w: 14, h: 45, accent: true},
          {w: 11, h: 38},
          {w: 13, h: 43},
        ]}
      />
      <PackedBookRow
        xStart={766}
        yBase={280}
        books={[
          {w: 12, h: 42},
          {w: 14, h: 46, bands: true},
          {w: 11, h: 40},
          {w: 13, h: 44, accent: true},
          {w: 12, h: 41},
          {w: 14, h: 45, bands: true},
          {w: 11, h: 39},
          {w: 13, h: 44},
          {w: 12, h: 40},
        ]}
      />
      <HorizontalBookStack
        x={772}
        yBase={328}
        tiers={[
          {w: 124, h: 14},
          {w: 108, h: 13, dx: 8, accent: true},
          {w: 92, h: 12, dx: 16},
        ]}
      />

      {/* Lush Potted Conservatory Fern (Center-Right Foreground) */}
      <path
        d="M688 328H748L738 274H698L688 328Z"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M718 274C718 236 694 214 670 206M718 274C718 232 742 210 766 200M718 274V186M718 274C702 246 686 238 666 236"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <ellipse
        cx="668"
        cy="204"
        rx="16"
        ry="7.5"
        transform="rotate(-18 668 204)"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
      />
      <ellipse
        cx="768"
        cy="198"
        rx="16"
        ry="7.5"
        transform="rotate(20 768 198)"
        className="fill-surface stroke-current"
        strokeWidth="1.4"
      />
      <ellipse
        cx="718"
        cy="182"
        rx="11"
        ry="18"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
      />
      <ellipse
        cx="664"
        cy="236"
        rx="12"
        ry="6"
        transform="rotate(-8 664 236)"
        className="fill-surface stroke-current"
        strokeWidth="1.3"
      />

      {/* Floor Baseline */}
      <path
        d="M24 328H936"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </g>
  );
}

/**
 * Scene 3: Collector's Two-Story Mezzanine Gallery
 * Double-height private gallery with ornate mezzanine balustrade, twin brass
 * pendant lanterns, packed upper & lower book bays, spiral iron staircase,
 * central vaulted exhibition archway with illuminated monograph plinth, and
 * perspective architectural floor tiles.
 */
function MezzanineGalleryScene({
  hatchId,
  stippleId,
}: {
  hatchId: string;
  stippleId: string;
}) {
  return (
    <g>
      {/* Coffered Gallery Ceiling & Twin Brass Pendant Lanterns */}
      <path
        d="M20 24H940M20 32H940"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.4"
      />
      {[210, 750].map(cx => (
        <g key={`pendant-${cx}`}>
          <line
            x1={cx}
            y1="24"
            x2={cx}
            y2="62"
            stroke="currentColor"
            strokeOpacity="0.5"
            strokeWidth="1.4"
          />
          <path
            d={`M${cx - 16} 76C${cx - 14} 64 ${cx + 14} 64 ${cx + 16} 76H${cx - 16}Z`}
            className="fill-tertiary/22 dark:fill-tertiary/32 stroke-tertiary"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <ellipse
            cx={cx}
            cy="80"
            rx="10"
            ry="3.5"
            className="fill-surface stroke-current"
            strokeWidth="1.1"
          />
          <ellipse
            cx={cx}
            cy="96"
            rx="34"
            ry="18"
            className="fill-tertiary/8 dark:fill-tertiary/14"
          />
        </g>
      ))}

      {/* Mezzanine Floor Beam & Ornate Turned Balustrade */}
      <rect
        x="24"
        y="168"
        width="912"
        height="12"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M24 134H360M600 134H936"
        stroke="currentColor"
        strokeOpacity="0.6"
        strokeWidth="1.6"
      />
      <path
        d="M52 134V168M80 134V168M108 134V168M136 134V168M164 134V168M192 134V168M220 134V168M248 134V168M276 134V168M304 134V168M332 134V168M628 134V168M656 134V168M684 134V168M712 134V168M740 134V168M768 134V168M796 134V168M824 134V168M852 134V168M880 134V168M908 134V168"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />

      {/* Upper Mezzanine Packed Book Bays (Left & Right) */}
      <rect
        x="38"
        y="48"
        width="306"
        height="86"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.45"
      />
      <rect x="44" y="54" width="294" height="74" fill={`url(#${stippleId})`} />
      <path
        d="M38 92H344M192 48V134"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <PackedBookRow
        xStart={48}
        yBase={92}
        books={[
          {w: 11, h: 34, bands: true},
          {w: 10, h: 30},
          {w: 13, h: 36, accent: true, bands: true},
          {w: 10, h: 32},
          {w: 12, h: 35},
          {w: 10, h: 30},
          {w: 12, h: 34, accent: true},
          {w: 11, h: 32},
          {w: 13, h: 36, bands: true},
          {w: 10, h: 31},
        ]}
      />
      <PackedBookRow
        xStart={200}
        yBase={92}
        books={[
          {w: 12, h: 34},
          {w: 10, h: 31},
          {w: 13, h: 36, accent: true},
          {w: 11, h: 33, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 35},
          {w: 11, h: 32},
          {w: 13, h: 36, accent: true, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 34},
        ]}
      />
      <PackedBookRow
        xStart={48}
        yBase={134}
        books={[
          {w: 12, h: 34},
          {w: 11, h: 31, accent: true},
          {w: 13, h: 35, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 34},
          {w: 11, h: 32},
          {w: 13, h: 36, accent: true},
          {w: 10, h: 30},
          {w: 12, h: 34, bands: true},
          {w: 11, h: 31},
        ]}
      />
      <PackedBookRow
        xStart={200}
        yBase={134}
        books={[
          {w: 11, h: 32},
          {w: 13, h: 36, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 34, accent: true},
          {w: 11, h: 31},
          {w: 13, h: 35},
          {w: 10, h: 30},
          {w: 12, h: 34, bands: true},
          {w: 11, h: 32, accent: true},
          {w: 12, h: 33},
        ]}
      />

      <rect
        x="616"
        y="48"
        width="306"
        height="86"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.45"
      />
      <rect
        x="622"
        y="54"
        width="294"
        height="74"
        fill={`url(#${stippleId})`}
      />
      <path
        d="M616 92H922M768 48V134"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <PackedBookRow
        xStart={626}
        yBase={92}
        books={[
          {w: 12, h: 35, bands: true},
          {w: 10, h: 31},
          {w: 13, h: 36, accent: true},
          {w: 11, h: 33},
          {w: 12, h: 34, bands: true},
          {w: 10, h: 30},
          {w: 13, h: 36, accent: true},
          {w: 11, h: 32},
          {w: 12, h: 34},
          {w: 10, h: 31},
        ]}
      />
      <PackedBookRow
        xStart={776}
        yBase={92}
        books={[
          {w: 11, h: 33},
          {w: 13, h: 36, accent: true, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 34},
          {w: 11, h: 31},
          {w: 13, h: 35, bands: true},
          {w: 10, h: 30},
          {w: 12, h: 34, accent: true},
          {w: 11, h: 32},
          {w: 12, h: 34},
        ]}
      />
      <PackedBookRow
        xStart={626}
        yBase={134}
        books={[
          {w: 11, h: 32},
          {w: 13, h: 35, accent: true},
          {w: 10, h: 30},
          {w: 12, h: 34, bands: true},
          {w: 11, h: 31},
          {w: 13, h: 36},
          {w: 10, h: 30},
          {w: 12, h: 34, accent: true, bands: true},
          {w: 11, h: 32},
          {w: 12, h: 33},
        ]}
      />
      <PackedBookRow
        xStart={776}
        yBase={134}
        books={[
          {w: 12, h: 34, bands: true},
          {w: 10, h: 30},
          {w: 13, h: 36, accent: true},
          {w: 11, h: 32},
          {w: 12, h: 35},
          {w: 10, h: 30},
          {w: 13, h: 36, bands: true},
          {w: 11, h: 31, accent: true},
          {w: 12, h: 34},
          {w: 11, h: 32},
        ]}
      />

      {/* Warm Central Gallery Halo */}
      <ellipse
        cx="480"
        cy="204"
        rx="168"
        ry="124"
        className="fill-tertiary/10 dark:fill-tertiary/16"
      />

      {/* Grand Central Vaulted Archway */}
      <path
        d="M360 330V152C360 85.73 413.73 32 480 32C546.27 32 600 85.73 600 152V330"
        className="fill-surface stroke-current"
        strokeWidth="1.8"
      />
      <path
        d="M360 330V152C360 85.73 413.73 32 480 32C546.27 32 600 85.73 600 152V330H580V154C580 98.77 535.23 54 480 54C424.77 54 380 98.77 380 154V330Z"
        fill={`url(#${hatchId})`}
      />
      <path
        d="M380 330V154C380 98.77 424.77 54 480 54C535.23 54 580 98.77 580 154V330"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.35"
      />
      {/* Coffered Inner Arch Lines */}
      <path
        d="M402 330V160C402 116.92 436.92 82 480 82C523.08 82 558 116.92 558 160V330"
        fill="none"
        className="stroke-tertiary/40"
        strokeWidth="1.2"
        strokeDasharray="3 4"
      />

      {/* Central Exhibition Plinth & Featured Monograph Edition */}
      <rect
        x="426"
        y="224"
        width="108"
        height="106"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.65"
      />
      <rect
        x="436"
        y="236"
        width="88"
        height="82"
        fill={`url(#${stippleId})`}
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <path
        d="M418 224H542"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* Spotlighted Hardcover Monograph on Brass Easel */}
      <rect
        x="450"
        y="138"
        width="60"
        height="86"
        rx="3"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.75"
      />
      <path d="M462 138V224" className="stroke-tertiary" strokeWidth="1.35" />
      <rect
        x="470"
        y="156"
        width="30"
        height="20"
        rx="1.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.25"
      />
      <path
        d="M474 186H496M474 194H492"
        className="stroke-tertiary/75"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Lower Left Gallery: Framed Print, Spiral Staircase & Lower Shelving */}
      <rect
        x="44"
        y="196"
        width="90"
        height="134"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <rect
        x="56"
        y="208"
        width="66"
        height="82"
        rx="1.5"
        className="fill-tertiary/12 dark:fill-tertiary/20 stroke-tertiary"
        strokeWidth="1.3"
      />
      <circle
        cx="89"
        cy="244"
        r="18"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.3"
      />
      <path d="M72 276H106" className="stroke-tertiary/65" strokeWidth="1.2" />

      <rect
        x="150"
        y="196"
        width="194"
        height="134"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
      />
      <rect
        x="156"
        y="202"
        width="182"
        height="122"
        fill={`url(#${stippleId})`}
      />
      <path d="M150 264H344" stroke="currentColor" strokeWidth="1.45" />
      <PackedBookRow
        xStart={160}
        yBase={264}
        books={[
          {w: 14, h: 52, bands: true},
          {w: 11, h: 45},
          {w: 15, h: 54, accent: true, bands: true},
          {w: 12, h: 48},
          {w: 13, h: 50},
          {w: 11, h: 44},
          {w: 14, h: 52, bands: true},
          {w: 12, h: 46, accent: true},
          {w: 13, h: 50},
          {w: 11, h: 45},
          {w: 14, h: 52},
        ]}
      />
      <PackedBookRow
        xStart={160}
        yBase={330}
        books={[
          {w: 15, h: 54, bands: true},
          {w: 12, h: 48, accent: true},
          {w: 14, h: 52},
          {w: 12, h: 46},
          {w: 15, h: 54, bands: true},
          {w: 13, h: 49},
        ]}
      />
      <HorizontalBookStack
        x={256}
        yBase={330}
        tiers={[
          {w: 78, h: 14},
          {w: 68, h: 13, dx: 5, accent: true},
          {w: 58, h: 12, dx: 10},
        ]}
      />

      {/* Lower Right Gallery: Shelving & Framed Architectural Poster */}
      <rect
        x="616"
        y="196"
        width="194"
        height="134"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
      />
      <rect
        x="622"
        y="202"
        width="182"
        height="122"
        fill={`url(#${stippleId})`}
      />
      <path d="M616 264H810" stroke="currentColor" strokeWidth="1.45" />
      <PackedBookRow
        xStart={626}
        yBase={264}
        books={[
          {w: 13, h: 50},
          {w: 15, h: 54, bands: true},
          {w: 11, h: 44},
          {w: 14, h: 52, accent: true, bands: true},
          {w: 12, h: 48},
          {w: 13, h: 50},
          {w: 11, h: 45},
          {w: 14, h: 52, bands: true},
          {w: 12, h: 46, accent: true},
          {w: 13, h: 49},
          {w: 11, h: 44},
        ]}
      />
      <HorizontalBookStack
        x={628}
        yBase={330}
        tiers={[
          {w: 76, h: 14},
          {w: 66, h: 13, dx: 5, accent: true},
          {w: 56, h: 12, dx: 10},
        ]}
      />
      <PackedBookRow
        xStart={714}
        yBase={330}
        books={[
          {w: 14, h: 52, bands: true},
          {w: 12, h: 46},
          {w: 15, h: 54, accent: true, bands: true},
          {w: 12, h: 48},
          {w: 14, h: 52},
          {w: 12, h: 46},
        ]}
      />

      <rect
        x="826"
        y="196"
        width="90"
        height="134"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <rect
        x="838"
        y="208"
        width="66"
        height="82"
        rx="1.5"
        className="fill-tertiary/12 dark:fill-tertiary/20 stroke-tertiary"
        strokeWidth="1.3"
      />
      <path
        d="M852 274L871 226L890 274Z"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M858 262H884"
        className="stroke-tertiary/65"
        strokeWidth="1.15"
      />

      {/* Perspective Gallery Floor Lines */}
      <path
        d="M20 330H940"
        stroke="currentColor"
        strokeOpacity="0.38"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      <path
        d="M200 330L128 356M340 330L302 356M480 330V356M620 330L658 356M760 330L832 356"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1.15"
      />
    </g>
  );
}

/**
 * Studio Line Illustration (`archival_illustration`):
 * Theme-reactive panoramic Warm Archival Studio architectural pen-and-ink
 * vector illustrations following the dual-tone ink (`currentColor`, `1.25–1.8px`),
 * archival paper (`fill-surface`), fine engraving crosshatch/stipple textures,
 * and Terracotta Bronze (`--color-tertiary`) focal highlight language from
 * Section 6 of the design system. Default hero style for new libraries; cycles
 * across 4 richly layered reading-room vignettes via `seed`.
 */
export function ArchivalIllustrationStage({
  variant,
  seed,
}: ArchivalIllustrationStageProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const hatchId = `archival-hatch-${uid}`;
  const stippleId = `archival-stipple-${uid}`;

  const sceneIndex =
    ((Math.abs(Math.trunc(seed)) % ARCHIVAL_ILLUSTRATION_SCENE_COUNT) +
      ARCHIVAL_ILLUSTRATION_SCENE_COUNT) %
    ARCHIVAL_ILLUSTRATION_SCENE_COUNT;

  return (
    <div
      data-testid={`hero-style-archival_illustration-${variant}`}
      data-scene-index={sceneIndex}
      className={`relative w-full h-full overflow-hidden select-none pointer-events-none flex items-center justify-center ${
        variant === 'header'
          ? 'bg-gradient-to-b from-surface-container-low/95 via-background to-background'
          : 'bg-gradient-to-br from-surface-container-low via-background to-surface-container'
      }`}
    >
      {/* Soft Radial Paper Warmth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-[78%] h-[82%] rounded-full bg-tertiary/7 dark:bg-tertiary/13 blur-3xl"
      />

      <svg
        viewBox="0 0 960 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        preserveAspectRatio={
          variant === 'lightbox' ? 'xMidYMid meet' : 'xMidYMid slice'
        }
        className={`relative z-10 w-full h-full text-on-surface ${
          variant === 'header' ? 'opacity-95' : 'opacity-100'
        }`}
      >
        <defs>
          <pattern
            id={hatchId}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="8"
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1"
            />
          </pattern>
          <pattern
            id={stippleId}
            width="10"
            height="10"
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx="2.5"
              cy="2.5"
              r="0.7"
              fill="currentColor"
              fillOpacity="0.1"
            />
            <circle
              cx="7.5"
              cy="7.5"
              r="0.7"
              fill="currentColor"
              fillOpacity="0.08"
            />
          </pattern>
        </defs>
        {sceneIndex === 0 && (
          <SunlitReadingRoomScene hatchId={hatchId} stippleId={stippleId} />
        )}
        {sceneIndex === 1 && (
          <CartographerStudyScene hatchId={hatchId} stippleId={stippleId} />
        )}
        {sceneIndex === 2 && (
          <ConservatoryLampScene hatchId={hatchId} stippleId={stippleId} />
        )}
        {sceneIndex === 3 && (
          <MezzanineGalleryScene hatchId={hatchId} stippleId={stippleId} />
        )}
      </svg>
    </div>
  );
}
