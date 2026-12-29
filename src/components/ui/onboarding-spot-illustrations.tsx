import type React from 'react';
import {cn} from '../../lib/utils';

export interface OnboardingPlateProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * Slide 1 Plate — Personal Reading Room & Shared Shelves
 * An open folio beside a tactile stack of finished volumes under a warm reading-lamp cone.
 */
export function ReadingSalonPlateIllustration({
  className,
  ...props
}: OnboardingPlateProps) {
  return (
    <svg
      viewBox="0 0 240 136"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-full max-w-[240px] h-auto text-on-surface', className)}
      {...props}
    >
      {/* Warm reading lamp cone wash */}
      <path
        d="M120 14L54 114H186L120 14Z"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Desk horizon rule */}
      <path
        d="M26 114H214"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Overhead brass/terracotta lamp shade */}
      <path
        d="M120 4V13"
        stroke="currentColor"
        strokeOpacity="0.5"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M104 22C104 15.9249 108.925 11 115 11H125C131.075 11 136 15.9249 136 22H104Z"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />

      {/* Left bedside book stack (3 horizontal volumes) */}
      <rect
        x="42"
        y="102"
        width="54"
        height="12"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M48 108H88"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <rect
        x="46"
        y="90"
        width="48"
        height="12"
        rx="2.5"
        className="fill-tertiary/16 dark:fill-tertiary/25 stroke-tertiary"
        strokeWidth="1.5"
      />
      <rect
        x="44"
        y="79"
        width="44"
        height="11"
        rx="2.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />

      {/* Right open folio spread */}
      <path
        d="M114 64C125 60 137 61 146 66V110C137 105 125 104 114 108V64Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M178 64C167 60 155 61 146 66V110C155 105 167 104 178 108V64Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Folio text lines */}
      <path
        d="M121 75H139M121 82H139M121 89H134M153 75H171M153 82H171M153 89H167"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Terracotta silk bookmark ribbon */}
      <path
        d="M146 66V120L150 116.5L154 120V106"
        className="stroke-tertiary fill-tertiary/20"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Slide 2 Plate — AI Bookshelf Photo Scan, Barcode & Bulk Import
 * Hardcover shelf spines framed inside terracotta optical reticles lifting into a catalog card.
 */
export function ShelfCameraScanPlateIllustration({
  className,
  ...props
}: OnboardingPlateProps) {
  return (
    <svg
      viewBox="0 0 240 136"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-full max-w-[240px] h-auto text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="120"
        cy="118"
        rx="78"
        ry="8"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />

      {/* Optical viewfinder brackets */}
      <path
        d="M34 38V24C34 21.7909 35.7909 20 38 20H52M188 20H202C204.209 20 206 21.7909 206 24V38M206 94V108C206 110.209 204.209 112 202 112H188M52 112H38C35.7909 112 34 110.209 34 108V94"
        className="stroke-tertiary"
        strokeWidth="1.75"
        strokeLinecap="round"
      />

      {/* Shelf plank */}
      <path
        d="M46 100H142"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Row of physical book spines */}
      <rect
        x="52"
        y="46"
        width="15"
        height="54"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <rect
        x="70"
        y="38"
        width="17"
        height="62"
        rx="2"
        className="fill-tertiary/18 dark:fill-tertiary/28 stroke-tertiary"
        strokeWidth="1.5"
      />
      <path
        d="M74 47H83M74 90H83"
        className="stroke-tertiary"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <rect
        x="90"
        y="50"
        width="14"
        height="50"
        rx="2"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <g transform="rotate(-9 109 100)">
        <rect
          x="108"
          y="44"
          width="15"
          height="56"
          rx="2"
          className="fill-surface stroke-current"
          strokeWidth="1.5"
        />
      </g>

      {/* Scanning reticle dashed beam */}
      <path
        d="M44 68H142"
        className="stroke-tertiary"
        strokeWidth="1.4"
        strokeDasharray="4 3"
        strokeLinecap="round"
      />

      {/* Extracted enriched catalog card on right */}
      <rect
        x="146"
        y="34"
        width="48"
        height="66"
        rx="5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <rect
        x="153"
        y="41"
        width="18"
        height="26"
        rx="2"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
      />
      <path
        d="M153 75H186M153 82H181M153 89H173"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Sparkle seal */}
      <path
        d="M181 44L182.6 48.4L187 50L182.6 51.6L181 56L179.4 51.6L175 50L179.4 48.4L181 44Z"
        className="fill-tertiary/25 stroke-tertiary"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Slide 3 Plate — World Map, Historical Timeline & Thematic Constellations
 * Meridian globe arc + connected constellation cluster nodes + chronological ruler.
 */
export function LiteraryAtlasPlateIllustration({
  className,
  ...props
}: OnboardingPlateProps) {
  return (
    <svg
      viewBox="0 0 240 136"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-full max-w-[240px] h-auto text-on-surface', className)}
      {...props}
    >
      {/* Meridian globe on left */}
      <circle
        cx="80"
        cy="66"
        r="36"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <ellipse
        cx="80"
        cy="66"
        rx="17"
        ry="36"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.3"
      />
      <path
        d="M45 66H115M50 50H110M50 82H110"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      {/* Map pin node on globe */}
      <circle
        cx="90"
        cy="54"
        r="4.5"
        className="fill-tertiary stroke-surface"
        strokeWidth="1.5"
      />

      {/* Connected constellation graph arcing to right */}
      <path
        d="M90 54L142 34L186 48L164 82L134 72L90 54ZM142 34L164 82"
        className="stroke-tertiary"
        strokeOpacity="0.7"
        strokeWidth="1.4"
        strokeDasharray="3.5 2.5"
      />
      <circle
        cx="142"
        cy="34"
        r="6"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="186"
        cy="48"
        r="5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <circle
        cx="164"
        cy="82"
        r="6.5"
        className="fill-tertiary/20 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="134"
        cy="72"
        r="4.5"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />

      {/* Historical timeline axis along base */}
      <path
        d="M34 116H206"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M54 111V121M98 111V121M142 109V123M186 111V121"
        className="stroke-tertiary"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Slide 4 Plate — Archival Ex Libris Launchpad Seal
 * Bookplate compass crest welcoming the reader to choose their first path.
 */
export function LaunchpadExLibrisPlateIllustration({
  className,
  ...props
}: OnboardingPlateProps) {
  return (
    <svg
      viewBox="0 0 240 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-full max-w-[220px] h-auto text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="120"
        cy="104"
        rx="64"
        ry="7"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Central Ex Libris medallion */}
      <rect
        x="84"
        y="14"
        width="72"
        height="84"
        rx="10"
        className="fill-surface stroke-current"
        strokeWidth="1.6"
      />
      <rect
        x="90"
        y="20"
        width="60"
        height="72"
        rx="6"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />
      {/* Four-point curator compass star */}
      <path
        d="M120 31L124.8 45.2L139 50L124.8 54.8L120 69L115.2 54.8L101 50L115.2 45.2L120 31Z"
        className="fill-tertiary/22 dark:fill-tertiary/32 stroke-tertiary"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M102 79H138M109 84.5H131"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Flanking hairline flourishes */}
      <path
        d="M42 56H72M168 56H198"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="72" cy="56" r="2.5" className="fill-tertiary" />
      <circle cx="168" cy="56" r="2.5" className="fill-tertiary" />
    </svg>
  );
}
