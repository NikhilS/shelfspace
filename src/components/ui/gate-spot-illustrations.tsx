import type React from 'react';
import {cn} from '../../lib/utils';

export interface GateIllustrationProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * Dual-tone archival library reader's pass with keyhole archway and terracotta seal.
 * Used on WaitlistScreen across invite, pending, approved, and cohort-full states.
 */
export function WaitlistPassIllustration({
  className,
  variant = 'invite',
  ...props
}: GateIllustrationProps & {
  variant?: 'invite' | 'pending' | 'approved' | 'capacity';
}) {
  return (
    <svg
      viewBox="0 0 96 72"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-24 h-18 text-on-surface mx-auto', className)}
      {...props}
    >
      <ellipse
        cx="48"
        cy="60"
        rx="32"
        ry="5.5"
        className="fill-tertiary/12 dark:fill-tertiary/20"
      />
      {/* Archival pass ticket with notched sides */}
      <path
        d="M22 18C22 16.3431 23.3431 15 25 15H71C72.6569 15 74 16.3431 74 18V30C71.2386 30 69 32.2386 69 35C69 37.7614 71.2386 40 74 40V51C74 52.6569 72.6569 54 71 54H25C23.3431 54 22 52.6569 22 51V40C24.7614 40 27 37.7614 27 35C27 32.2386 24.7614 30 22 30V18Z"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Inset hairline border */}
      <rect
        x="28"
        y="20"
        width="40"
        height="29"
        rx="2"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />
      {/* Ruled archival pass lines */}
      <path
        d="M34 27H50M34 32H47M34 37H44"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      {/* Open book emblem inside top-left corner */}
      <path
        d="M34 43.5C36 42.5 39 42.5 41 43.5C43 42.5 46 42.5 48 43.5"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Terracotta wax/stamp seal */}
      <circle
        cx="58"
        cy="36"
        r="10.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="58"
        cy="36"
        r="7.8"
        className="fill-tertiary/16 dark:fill-tertiary/26"
      />
      {variant === 'approved' ? (
        <path
          d="M54 36.2L56.8 39L62.2 33.4"
          className="stroke-tertiary"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : variant === 'pending' ? (
        <path
          d="M58 32V36.4L61 38"
          className="stroke-tertiary"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : variant === 'capacity' ? (
        <path
          d="M54.5 36H61.5"
          className="stroke-tertiary"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M58 31.5L59.4 34.6L62.5 36L59.4 37.4L58 40.5L56.6 37.4L53.5 36L56.6 34.6L58 31.5Z"
          className="fill-tertiary/30 stroke-tertiary"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/**
 * Dual-tone archival brass key & wax-stamped bridge between book(ish) and an external OAuth client.
 * Used on OauthAuthorizeView across sign-in, verification, consent, and error states.
 */
export function OauthSealIllustration({
  className,
  variant = 'authorize',
  ...props
}: GateIllustrationProps & {variant?: 'authorize' | 'warning'}) {
  return (
    <svg
      viewBox="0 0 92 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-20 h-14 text-on-surface', className)}
      {...props}
    >
      <ellipse
        cx="46"
        cy="54"
        rx="30"
        ry="5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Left archival bookplate card */}
      <rect
        x="12"
        y="16"
        width="24"
        height="30"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M17 23H31M17 28H28M17 33H26"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Right external client card */}
      <rect
        x="56"
        y="16"
        width="24"
        height="30"
        rx="3"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      <path
        d="M61 24H75M61 29H71"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Connecting dashed ledger thread */}
      <path
        d="M36 31H56"
        className="stroke-tertiary"
        strokeWidth="1.5"
        strokeDasharray="2.5 2.5"
        strokeLinecap="round"
      />
      {/* Central terracotta seal / key medallion */}
      <circle
        cx="46"
        cy="31"
        r="11"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="46"
        cy="31"
        r="8.2"
        className="fill-tertiary/16 dark:fill-tertiary/26"
      />
      {variant === 'warning' ? (
        <>
          <path
            d="M46 26.8V31.8"
            className="stroke-tertiary"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <circle cx="46" cy="35" r="1" className="fill-tertiary" />
        </>
      ) : (
        <>
          <circle
            cx="43.5"
            cy="31"
            r="2.6"
            className="stroke-tertiary"
            strokeWidth="1.5"
          />
          <path
            d="M46.1 31H51.2M49.4 31V33.2M51.2 31V32.8"
            className="stroke-tertiary"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

/**
 * Dual-tone archival library archway & brass latch for Access Denied / Service Verification gates.
 * Lazily loaded in App.tsx so it adds 0 bytes to the default authenticated boot path.
 */
export function AccessGateIllustration({
  className,
  variant = 'denied',
  ...props
}: GateIllustrationProps & {variant?: 'denied' | 'unavailable'}) {
  return (
    <svg
      viewBox="0 0 92 72"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-24 h-18 text-on-surface mx-auto', className)}
      {...props}
    >
      <ellipse
        cx="46"
        cy="60"
        rx="30"
        ry="5.5"
        className="fill-tertiary/10 dark:fill-tertiary/18"
      />
      {/* Archival library doorway */}
      <path
        d="M26 56V32C26 20.9543 34.9543 12 46 12C57.0457 12 66 20.9543 66 32V56"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Center door seam & ground threshold */}
      <path
        d="M46 18V56M18 56H74"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Arch transom panes */}
      <path
        d="M32 32C32 24.268 38.268 18 46 18C53.732 18 60 24.268 60 32"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.3"
      />
      {/* Terracotta gate emblem */}
      <circle
        cx="46"
        cy="39"
        r="10"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.6"
      />
      <circle
        cx="46"
        cy="39"
        r="7.4"
        className="fill-tertiary/16 dark:fill-tertiary/26"
      />
      {variant === 'unavailable' ? (
        <path
          d="M42.5 39C42.5 37.067 44.067 35.5 46 35.5C47.933 35.5 49.5 37.067 49.5 39C49.5 40.933 47.933 42.5 46 42.5"
          className="stroke-tertiary"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ) : (
        <>
          <path
            d="M46 34.8V39.6"
            className="stroke-tertiary"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <circle cx="46" cy="42.8" r="1" className="fill-tertiary" />
        </>
      )}
    </svg>
  );
}

/**
 * Dual-tone archival book parcel & terracotta bookmark ribbon for Share Target flows.
 * Used on ShareTargetView offline-saved and shared-photo library picker screens.
 */
export function SharedParcelIllustration({
  className,
  ...props
}: GateIllustrationProps) {
  return (
    <svg
      viewBox="0 0 92 72"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-24 h-18 text-on-surface mx-auto', className)}
      {...props}
    >
      <ellipse
        cx="46"
        cy="59"
        rx="30"
        ry="5.5"
        className="fill-tertiary/12 dark:fill-tertiary/20"
      />
      {/* Tied archival book parcel */}
      <rect
        x="22"
        y="22"
        width="48"
        height="32"
        rx="4"
        className="fill-surface stroke-current"
        strokeWidth="1.5"
      />
      {/* Envelope flap lines */}
      <path
        d="M23.5 24.5L46 39L68.5 24.5"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Bookmark card peeking out the top */}
      <path
        d="M34 22V14C34 12.8954 34.8954 12 36 12H56C57.1046 12 58 12.8954 58 14V22"
        className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M40 16.5H52"
        className="stroke-tertiary"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      {/* Wax seal on flap apex */}
      <circle
        cx="46"
        cy="39"
        r="6.5"
        className="fill-surface stroke-tertiary"
        strokeWidth="1.5"
      />
      <circle
        cx="46"
        cy="39"
        r="3.8"
        className="fill-tertiary/25 dark:fill-tertiary/35"
      />
    </svg>
  );
}
