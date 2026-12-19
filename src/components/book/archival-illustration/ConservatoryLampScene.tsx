import React from 'react';
import {
  type ArchivalSceneProps,
  HorizontalBookStack,
  PackedBookRow,
} from './illustrationPrimitives';

/**
 * Scene 2: Botanical Conservatory Library
 * Ornate Victorian iron-and-glass conservatory vault with hanging terracotta
 * planters, lush monstera & fern silhouettes, multi-tier field-guide bookcases,
 * articulated brass studio reading lamp casting warm light over a reading nook,
 * ceramic teapot, teacup, and stacked garden journals.
 */
export function ConservatoryLampScene({
  hatchId,
  stippleId,
}: ArchivalSceneProps) {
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
