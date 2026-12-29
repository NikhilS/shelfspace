import type React from 'react';
import {cn} from '../../lib/utils';

export interface SpotIllustrationProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * 1. NightstandBookIllustration
 * Open book resting on a bedside surface with a terracotta ribbon bookmark and warm reading lamp arc.
 */
export function NightstandBookIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 80 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-16 h-14 text-on-surface', className)}
      {...props}
    >
      {/* Subtle warm glow backdrop */}
      <ellipse
        cx="40"
        cy="46"
        rx="28"
        ry="8"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Bedside table surface line */}
      <path
        d="M10 48H70"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Left open page */}
      <path
        d="M40 22C34 19.5 23 19.5 17 22V43C23 40.5 34 40.5 40 43V22Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Right open page */}
      <path
        d="M40 22C46 19.5 57 19.5 63 22V43C57 40.5 46 40.5 40 43V22Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Lower book board edges */}
      <path
        d="M15 44.5C22 42.2 33 42.2 40 44.8C47 42.2 58 42.2 65 44.5"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Fine text lines on left page */}
      <path
        d="M22 27.5H34M22 31.5H35M22 35.5H31"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Fine text lines on right page */}
      <path
        d="M46 27.5H58M46 31.5H56"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Terracotta ribbon bookmark */}
      <path
        d="M40 22V52L43.5 49L47 52V37"
        className="fill-tertiary/20 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 2. BedsideStackIllustration
 * A tactile horizontal pile of three finished books with a tucked terracotta bookmark.
 */
export function BedsideStackIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 80 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-16 h-14 text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="40"
        cy="51"
        rx="28"
        ry="6"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Bottom book */}
      <rect
        x="16"
        y="40"
        width="48"
        height="9"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M21 44.5H59"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* Middle book (slightly offset, terracotta tinted spine) */}
      <rect
        x="19"
        y="30"
        width="44"
        height="9"
        rx="2.5"
        className="fill-tertiary/15 dark:fill-tertiary/24 stroke-tertiary"
        strokeWidth="1.5"
      />
      <path d="M25 30V39" className="stroke-tertiary" strokeWidth="1.4" />
      {/* Top book (slightly tilted/offset) */}
      <rect
        x="17"
        y="20"
        width="44"
        height="9"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M22 24.5H55"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* Terracotta ribbon tail hanging from top book */}
      <path
        d="M50 20V14L53 16L56 14V20"
        className="fill-tertiary/20 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 3. BookshelfBookendsIllustration
 * Minimalist architectural shelf with upright & leaning volumes and a terracotta accent spine.
 */
export function BookshelfBookendsIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 88 68"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-20 h-16 text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="44"
        cy="54"
        rx="32"
        ry="6"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Left architectural bookend */}
      <path
        d="M16 50V34C16 30.6863 18.6863 28 22 28H24V50"
        className="fill-primary/10 stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Spine 1 (tall upright) */}
      <rect
        x="24"
        y="16"
        width="10"
        height="34"
        rx="1.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M26.5 22H31.5M26.5 44H31.5"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Spine 2 (medium upright) */}
      <rect
        x="34"
        y="21"
        width="9"
        height="29"
        rx="1.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M36.5 26H40.5"
        className="stroke-tertiary"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Spine 3 (leaning volume with terracotta cover) */}
      <g transform="rotate(-14 46 50)">
        <rect
          x="45"
          y="19"
          width="10"
          height="31"
          rx="1.5"
          className="fill-tertiary/16 dark:fill-tertiary/25 stroke-tertiary"
          strokeWidth="1.5"
        />
        <path
          d="M47.5 25H52.5M47.5 43H52.5"
          className="stroke-tertiary"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </g>
      {/* Shelfledge */}
      <path
        d="M10 50H78"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M16 53.5H72"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 4. ConstellationSkyIllustration
 * Celestial planisphere arcs, nebula cluster halo, and connected star nodes rising over an open archival folio.
 */
export function ConstellationSkyIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 144 104"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-28 h-20 text-on-surface', className)}
      {...props}
    >
      {/* Warm celestial cluster wash */}
      <ellipse
        cx="72"
        cy="42"
        rx="46"
        ry="24"
        transform="rotate(-8 72 42)"
        className="fill-tertiary/10 dark:fill-tertiary/18 stroke-tertiary/35"
        strokeWidth="1.15"
        strokeDasharray="3.5 3"
      />
      {/* Outer planisphere orbital arc */}
      <path
        d="M16 68C26 24 118 24 128 68"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.25"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
      {/* Constellation asterism edges */}
      <path
        d="M32 52L54 28L82 36L108 20M54 28L66 56L82 36L104 54"
        className="stroke-tertiary/75"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Ambient field stars */}
      <circle cx="24" cy="26" r="1.4" fill="currentColor" fillOpacity="0.32" />
      <circle cx="120" cy="38" r="1.5" fill="currentColor" fillOpacity="0.32" />
      {/* Star nodes */}
      <circle
        cx="32"
        cy="52"
        r="3.4"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="54"
        cy="28"
        r="4.6"
        className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
        strokeWidth="1.65"
      />
      {/* 4-point engraved landmark star */}
      <path
        d="M82 27L84.3 33.7L91 36L84.3 38.3L82 45L79.7 38.3L73 36L79.7 33.7L82 27Z"
        className="fill-tertiary/28 dark:fill-tertiary/38 stroke-tertiary"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle
        cx="108"
        cy="20"
        r="3.4"
        className="fill-surface stroke-atlas"
        strokeWidth="1.5"
      />
      <circle
        cx="66"
        cy="56"
        r="3.2"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="104"
        cy="54"
        r="3.6"
        className="fill-atlas/20 dark:fill-atlas/30 stroke-atlas"
        strokeWidth="1.5"
      />
      {/* Base shadow */}
      <ellipse
        cx="72"
        cy="93"
        rx="38"
        ry="5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Open archival grimoire / folio spread at base */}
      <path
        d="M72 74C61 70 46 70.5 36 74.5V88.5C46 84.5 61 84 72 88C83 84 98 84.5 108 88.5V74.5C98 70.5 83 70 72 74Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <line
        x1="72"
        y1="74"
        x2="72"
        y2="88"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.3"
      />
    </svg>
  );
}

/**
 * 5. ChronicleSundialIllustration
 * Brass meridian dial arc and meandering Chronicle River valley with double-ring epoch medallions.
 */
export function ChronicleSundialIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 144 104"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-28 h-20 text-on-surface', className)}
      {...props}
    >
      {/* Sundial meridian dome & tick marks */}
      <path
        d="M22 72C22 44.3858 44.3858 22 72 22C99.6142 22 122 44.3858 122 72"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1.35"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
      <path
        d="M72 15V20M38 28L41.5 32M106 28L102.5 32"
        className="stroke-tertiary/70"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Soft atlas-teal river valley ribbon */}
      <path
        d="M66 24C44 34 88 48 62 62C40 74 86 80 68 92H80C98 80 52 74 74 62C100 48 56 34 78 24H66Z"
        className="fill-atlas/12 dark:fill-atlas/20"
      />
      {/* Primary meandering Chronicle River */}
      <path
        d="M72 24C50 34 94 48 68 62C46 74 92 80 74 92"
        className="stroke-atlas"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M77 26C55 36 99 50 73 64C51 76 97 82 79 92"
        className="stroke-tertiary/55"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* Epoch milestone medallions along the river bends */}
      <circle
        cx="67"
        cy="34"
        r="3.6"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="72"
        cy="58"
        r="7.5"
        className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary/50"
        strokeWidth="1.15"
      />
      <circle
        cx="72"
        cy="58"
        r="4.2"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.65"
      />
      <circle
        cx="71"
        cy="82"
        r="3.6"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      {/* Chronological baseline horizon */}
      <path
        d="M24 94H120"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 6. CartographyCompassIllustration
 * Engraved armillary globe graticule, compass rose, and literary voyage trajectory for World Map states.
 */
export function CartographyCompassIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 144 104"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-28 h-20 text-on-surface', className)}
      {...props}
    >
      {/* Subtle warm plinth shadow */}
      <ellipse
        cx="72"
        cy="92"
        rx="36"
        ry="5.5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Outer calibrated brass meridian ring */}
      <circle
        cx="72"
        cy="48"
        r="36"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1.25"
        strokeDasharray="2.5 3"
      />
      {/* Inner globe disc */}
      <circle
        cx="72"
        cy="48"
        r="30"
        className="fill-surface stroke-current"
        strokeWidth="1.55"
      />
      {/* Ocean wash & latitude/longitude graticules */}
      <circle
        cx="72"
        cy="48"
        r="26"
        className="fill-atlas/8 dark:fill-atlas/16"
      />
      <ellipse
        cx="72"
        cy="48"
        rx="14"
        ry="30"
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeWidth="1.15"
      />
      <path
        d="M42 48H102M46 35H98M46 61H98"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1.1"
      />
      {/* Literary voyage arc between two story pins */}
      <path
        d="M55 42C64 29 80 29 90 40"
        className="stroke-tertiary/75"
        strokeWidth="1.35"
        strokeDasharray="2.5 2"
        strokeLinecap="round"
      />
      <circle
        cx="55"
        cy="42"
        r="2.6"
        className="fill-surface stroke-atlas"
        strokeWidth="1.4"
      />
      <circle
        cx="90"
        cy="40"
        r="2.8"
        className="fill-tertiary stroke-surface"
        strokeWidth="1.3"
      />
      {/* Central dual-tone compass needle diamond */}
      <path
        d="M72 23L77.5 48L72 73L66.5 48L72 23Z"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <circle
        cx="72"
        cy="48"
        r="3.2"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.6"
      />
    </svg>
  );
}

/**
 * 7. MagnifyingBookmarkIllustration
 * A reading loupe resting over a page for zero-match search & filter states.
 */
export function MagnifyingBookmarkIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 80 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-16 h-14 text-on-surface', className)}
      {...props}
    >
      {/* Page sheet */}
      <rect
        x="18"
        y="10"
        width="34"
        height="44"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M24 20H44M24 26H40M24 32H36"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Terracotta bookmark ribbon at top of page */}
      <path
        d="M41 10V20L44 17.5L47 20V10"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Magnifying loupe */}
      <circle
        cx="48"
        cy="38"
        r="11"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <circle
        cx="48"
        cy="38"
        r="7.5"
        className="fill-tertiary/12 dark:fill-tertiary/20"
      />
      <path
        d="M56 46L63 53"
        className="stroke-tertiary"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 8. StagingTrayIllustration
 * Archival wooden sorting tray holding two incoming draft editions with a terracotta ribbon and check seal.
 */
export function StagingTrayIllustration({
  className,
  ...props
}: SpotIllustrationProps) {
  return (
    <svg
      viewBox="0 0 88 68"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-20 h-16 text-on-surface', className)}
      {...props}
    >
      {/* Soft warm base shadow */}
      <ellipse
        cx="44"
        cy="56"
        rx="30"
        ry="5.5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Left draft book standing in tray */}
      <rect
        x="23"
        y="16"
        width="17"
        height="26"
        rx="2"
        transform="rotate(-5 23 16)"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M27 23H35M27.5 27.5H33.5"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Right draft book with terracotta bookmark */}
      <rect
        x="43"
        y="14"
        width="18"
        height="28"
        rx="2"
        transform="rotate(4 43 14)"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M53 14.5V23L55.5 21L58 23.2V14.8"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Archival review inbox tray front & lip */}
      <path
        d="M15 38H31L34.5 43H53.5L57 38H73L70 52C69.6 53.7 68.1 55 66.3 55H21.7C19.9 55 18.4 53.7 18 52L15 38Z"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Subtle terracotta review check medallion */}
      <circle
        cx="65"
        cy="22"
        r="6.5"
        className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
        strokeWidth="1.5"
      />
      <path
        d="M62.3 22.1L64.2 24L67.8 20.2"
        className="stroke-tertiary"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export {
  TidyShelfCheckIllustration,
  ArchivalLedgerImportIllustration,
  ShelfViewfinderIllustration,
  ExLibrisStampIllustration,
  FallenBookendIllustration,
} from './workbench-spot-illustrations';
export {ArchivalBookLoaderIllustration} from './archival-loader-svg';
