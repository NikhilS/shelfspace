import React from 'react';
import {
  type ArchivalSceneProps,
  HorizontalBookStack,
  PackedBookRow,
} from './illustrationPrimitives';

/**
 * Scene 0: Grand Arched Reading Hall
 * Floor-to-ceiling 4-tier bookcases packed with varied editions, coffered
 * cornice, Palladian arched window with sunlit hillside vista, rolling brass
 * ladder, scholarly desk with open folio & banker's lamp, kilim rug, and
 * cozy armchair reading nook.
 */
export function SunlitReadingRoomScene({
  hatchId,
  stippleId,
}: ArchivalSceneProps) {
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
