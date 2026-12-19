import React from 'react';
import {
  type ArchivalSceneProps,
  HorizontalBookStack,
  PackedBookRow,
} from './illustrationPrimitives';

/**
 * Scene 1: Cartographer's Observatory & Map Room
 * Vaulted celestial dome with meridian arcs & suspended brass armillary sphere,
 * flanking atlas shelves & rolled map-tube basket, centerpiece tilted brass
 * terrestrial globe with crosshatched oceans, open sea chart, brass calipers,
 * hourglass, and brass spyglass.
 */
export function CartographerStudyScene({
  hatchId,
  stippleId,
}: ArchivalSceneProps) {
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
