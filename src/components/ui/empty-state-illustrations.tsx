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
 * Delicate connected star nodes over an open page for the Constellation Map empty state.
 */
export function ConstellationSkyIllustration({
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
      {/* Subtle orbital arc */}
      <path
        d="M14 46C22 22 66 22 74 46"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.3"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
      {/* Constellation connecting lines */}
      <path
        d="M24 38L38 22L54 28L66 16M38 22L44 42L54 28"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Star nodes */}
      <circle
        cx="24"
        cy="38"
        r="3"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="38"
        cy="22"
        r="3.8"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="54"
        cy="28"
        r="3.2"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="66"
        cy="16"
        r="2.8"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.5"
      />
      <circle
        cx="44"
        cy="42"
        r="2.8"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      {/* Open book silhouette at base */}
      <path
        d="M44 52C38 49.8 29 49.8 23 52V58C29 55.8 38 55.8 44 58C50 55.8 59 55.8 65 58V52C59 49.8 50 49.8 44 52Z"
        className="fill-surface stroke-current"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 5. ChronicleSundialIllustration
 * Meandering river bend and chronological arc for the Historical Timeline empty state.
 */
export function ChronicleSundialIllustration({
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
      {/* Sundial / meridian arc */}
      <path
        d="M18 44C18 27.4315 30.536 14 46 14C61.464 14 74 27.4315 74 44"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.4"
        strokeDasharray="2.5 3"
        strokeLinecap="round"
      />
      {/* Meandering river path */}
      <path
        d="M46 16C34 22 56 30 42 38C28 46 58 50 44 58"
        className="stroke-current"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M51 18C39 24 61 32 47 40C33 48 63 52 49 58"
        className="stroke-tertiary/55"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Epoch milestone markers along the bend */}
      <circle
        cx="43"
        cy="22"
        r="2.8"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="44"
        cy="37"
        r="3.6"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="45"
        cy="51"
        r="2.8"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/**
 * 6. CartographyCompassIllustration
 * Editorial compass rose and meridian lines for the World Map empty states.
 */
export function CartographyCompassIllustration({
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
      {/* Subtle warm shadow */}
      <ellipse
        cx="40"
        cy="55"
        rx="22"
        ry="4.5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Outer compass ring */}
      <circle
        cx="40"
        cy="31"
        r="21"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      {/* Inner latitude/longitude arcs */}
      <ellipse
        cx="40"
        cy="31"
        rx="10"
        ry="21"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
      />
      <path
        d="M19 31H61"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
      />
      {/* Compass needle diamond in dual-tone terracotta */}
      <path
        d="M40 14L44.5 31L40 48L35.5 31L40 14Z"
        className="fill-tertiary/18 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle
        cx="40"
        cy="31"
        r="2.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.5"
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
