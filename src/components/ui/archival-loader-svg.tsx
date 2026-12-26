import type React from 'react';
import {cn} from '../../lib/utils';

export interface ArchivalLoaderSvgProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * Lightweight monoline open-book motif with terracotta bookmark for loading states.
 * Kept in its own module so the root boot loader never pulls in the full spot-illustration bundle.
 */
export function ArchivalBookLoaderIllustration({
  className,
  ...props
}: ArchivalLoaderSvgProps) {
  return (
    <svg
      viewBox="0 0 64 52"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-12 h-10 text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="32"
        cy="42"
        rx="20"
        ry="4.5"
        className="fill-tertiary/12 dark:fill-tertiary/20"
      />
      {/* Left open page */}
      <path
        d="M32 15C27 13 18 13 13 15V34C18 32 27 32 32 34V15Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Right open page */}
      <path
        d="M32 15C37 13 46 13 51 15V34C46 32 37 32 32 34V15Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Turning leaf in terracotta */}
      <path
        d="M32 15C35.5 11.5 43 11.5 47 13.5V31.5C43 29.5 35.5 30 32 34V15Z"
        className="fill-tertiary/16 dark:fill-tertiary/25 stroke-tertiary animate-archival-page-turn"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Terracotta ribbon bookmark */}
      <path
        d="M32 15V41L35 38.5L38 41V31"
        className="fill-tertiary/22 dark:fill-tertiary/30 stroke-tertiary"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
