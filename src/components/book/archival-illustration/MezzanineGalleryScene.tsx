import React from 'react';
import {
  type ArchivalSceneProps,
  HorizontalBookStack,
  PackedBookRow,
} from './illustrationPrimitives';

/**
 * Scene 3: Collector's Two-Story Mezzanine Gallery
 * Double-height private gallery with ornate mezzanine balustrade, twin brass
 * pendant lanterns, packed upper & lower book bays, spiral iron staircase,
 * central vaulted exhibition archway with illuminated monograph plinth, and
 * perspective architectural floor tiles.
 */
export function MezzanineGalleryScene({
  hatchId,
  stippleId,
}: ArchivalSceneProps) {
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
