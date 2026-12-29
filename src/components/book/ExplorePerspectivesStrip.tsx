import {useMemo} from 'react';
import {Link} from 'react-router-dom';
import {Compass, ArrowRight} from 'lucide-react';
import {
  getVisualizersForScope,
  type VisualizerId,
} from '../../constants/visualizerDescriptors';
import {preloadRouteChunk} from '../../lib/routePreload';
import type {Book} from '../../types';

interface ExplorePerspectivesStripProps {
  books: Book[];
  basePath: string;
  heading?: string;
  subtitle?: string;
  ariaLabel?: string;
  showReadSwipe?: boolean;
  currentUserId?: string | null;
}

const PERSPECTIVE_EYEBROWS: Record<VisualizerId, string> = {
  timeline: 'Chronology',
  worldMap: 'Cartography',
  constellation: 'Star Chart',
  readSwipe: 'Shelf Triage',
};

/**
 * Panoramic Warm Archival Studio engraving & dual-tone pigment plates
 * tailored to each data visualization perspective.
 */
function VisualizerGalleryPlate({id}: {id: VisualizerId}) {
  switch (id) {
    case 'timeline':
      return (
        <svg
          className="w-full h-full text-on-surface select-none pointer-events-none group-hover:scale-[1.03] transition-transform duration-500 ease-out will-change-transform"
          viewBox="0 0 320 124"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Warm ambient river-valley wash */}
          <path
            d="M0 18C62 12 96 74 162 62C222 51 252 18 320 34V74C254 58 220 90 158 96C90 102 58 50 0 54V18Z"
            className="fill-atlas/10 dark:fill-atlas/18"
          />

          {/* Topographic valley contour hairlines */}
          <path
            d="M8 14C70 10 104 66 164 56C222 46 254 14 314 28"
            stroke="currentColor"
            strokeOpacity="0.16"
            strokeWidth="1.1"
            strokeDasharray="3 3"
          />
          <path
            d="M6 62C66 58 102 104 162 94C224 84 256 54 314 66"
            stroke="currentColor"
            strokeOpacity="0.16"
            strokeWidth="1.1"
            strokeDasharray="3 3"
          />

          {/* Multi-era span bridge arch sweeping between Antiquity & Modernity */}
          <path
            d="M68 42C102 10 134 12 162 56"
            className="stroke-tertiary/70"
            strokeWidth="1.35"
            strokeDasharray="3.5 2.5"
            strokeLinecap="round"
          />

          {/* Primary meandering Chronicle River */}
          <path
            d="M-6 36C58 30 98 84 162 62C222 41 258 24 326 44"
            className="stroke-atlas"
            strokeOpacity="0.82"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* Delicate inner echo current */}
          <path
            d="M-6 42C58 36 98 90 162 68C222 47 258 30 326 50"
            className="stroke-tertiary/55"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Vertical meridian drop lines to chronological ruler */}
          <line
            x1="68"
            y1="48"
            x2="68"
            y2="98"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.1"
            strokeDasharray="2 2"
          />
          <line
            x1="162"
            y1="68"
            x2="162"
            y2="98"
            className="stroke-tertiary/60"
            strokeWidth="1.2"
            strokeDasharray="2 2"
          />
          <line
            x1="254"
            y1="38"
            x2="254"
            y2="98"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.1"
            strokeDasharray="2 2"
          />

          {/* Epoch Medallion 1 (Antiquity / Early Era) */}
          <circle
            cx="68"
            cy="46"
            r="5.5"
            className="fill-surface stroke-current"
            strokeOpacity="0.7"
            strokeWidth="1.5"
          />
          <circle cx="68" cy="46" r="2" className="fill-atlas" />

          {/* Focal Epoch Double-Ring Terracotta Seal */}
          <circle
            cx="162"
            cy="62"
            r="11"
            className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary/55"
            strokeWidth="1.2"
          />
          <circle
            cx="162"
            cy="62"
            r="6.2"
            className="fill-surface stroke-tertiary"
            strokeWidth="1.8"
          />
          <circle cx="162" cy="62" r="2.4" className="fill-tertiary" />

          {/* Epoch Medallion 3 (Modern Era) */}
          <circle
            cx="254"
            cy="35"
            r="5.5"
            className="fill-surface stroke-current"
            strokeOpacity="0.7"
            strokeWidth="1.5"
          />
          <circle cx="254" cy="35" r="2" className="fill-atlas" />

          {/* Engraved Century Baseline Ruler */}
          <line
            x1="18"
            y1="98"
            x2="302"
            y2="98"
            stroke="currentColor"
            strokeOpacity="0.34"
            strokeWidth="1.2"
          />
          {[32, 50, 68, 92, 116, 138, 162, 186, 208, 232, 254, 278, 294].map(
            x => {
              const isMajor = x === 68 || x === 162 || x === 254;
              return (
                <line
                  key={x}
                  x1={x}
                  y1={isMajor ? 93.5 : 95.5}
                  x2={x}
                  y2={isMajor ? 102.5 : 100.5}
                  className={
                    x === 162 ? 'stroke-tertiary' : 'stroke-current opacity-45'
                  }
                  strokeWidth={isMajor ? '1.5' : '1'}
                />
              );
            },
          )}
          <text
            x="68"
            y="114"
            fontSize="8.5"
            textAnchor="middle"
            fill="currentColor"
            fillOpacity="0.62"
            fontFamily="var(--font-mono), monospace"
          >
            500 BCE
          </text>
          <text
            x="162"
            y="114"
            fontSize="9"
            fontWeight="700"
            textAnchor="middle"
            className="fill-tertiary"
            fontFamily="var(--font-mono), monospace"
          >
            1920 CE
          </text>
          <text
            x="254"
            y="114"
            fontSize="8.5"
            textAnchor="middle"
            fill="currentColor"
            fillOpacity="0.62"
            fontFamily="var(--font-mono), monospace"
          >
            2026
          </text>
        </svg>
      );

    case 'worldMap':
      return (
        <svg
          className="w-full h-full text-on-surface select-none pointer-events-none group-hover:scale-[1.03] transition-transform duration-500 ease-out will-change-transform"
          viewBox="0 0 320 124"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Soft cartographic ocean ellipse */}
          <ellipse
            cx="176"
            cy="62"
            rx="126"
            ry="50"
            className="fill-atlas/8 dark:fill-atlas/16 stroke-current"
            strokeOpacity="0.22"
            strokeWidth="1.2"
          />

          {/* Graticule Latitude Parallels & Equator */}
          <line
            x1="64"
            y1="36"
            x2="288"
            y2="36"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1"
          />
          <line
            x1="50"
            y1="62"
            x2="302"
            y2="62"
            stroke="currentColor"
            strokeOpacity="0.24"
            strokeWidth="1.1"
            strokeDasharray="3 3"
          />
          <line
            x1="64"
            y1="88"
            x2="288"
            y2="88"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1"
          />

          {/* Graticule Longitude Meridians */}
          <ellipse
            cx="176"
            cy="62"
            rx="72"
            ry="50"
            stroke="currentColor"
            strokeOpacity="0.15"
            strokeWidth="1"
          />
          <ellipse
            cx="176"
            cy="62"
            rx="28"
            ry="50"
            stroke="currentColor"
            strokeOpacity="0.15"
            strokeWidth="1"
          />

          {/* Stylized Archival Continental Silhouettes */}
          {/* Americas */}
          <path
            d="M84 28C96 26 108 32 112 42C115 49 107 54 111 61C116 68 126 73 123 86C120 96 111 102 106 96C102 89 104 77 98 70C91 63 82 54 80 42C79 34 80 30 84 28Z"
            className="fill-surface stroke-current"
            strokeOpacity="0.36"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          {/* Europe & Africa */}
          <path
            d="M154 24C166 21 182 24 188 33C192 40 183 45 188 52C195 60 198 74 191 88C185 98 173 99 169 90C165 80 167 68 159 60C151 52 147 39 150 30C151 27 152 25 154 24Z"
            className="fill-surface stroke-current"
            strokeOpacity="0.36"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          {/* Asia & Archipelago */}
          <path
            d="M202 27C222 22 252 26 266 38C274 46 270 58 258 63C246 68 236 62 226 68C218 73 212 67 206 58C199 48 195 32 202 27Z"
            className="fill-surface stroke-current"
            strokeOpacity="0.36"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <ellipse
            cx="256"
            cy="84"
            rx="13"
            ry="7.5"
            className="fill-surface stroke-current"
            strokeOpacity="0.34"
            strokeWidth="1.2"
          />

          {/* Literary Voyage Trajectory Arcs */}
          <path
            d="M104 45C126 26 150 25 168 41"
            className="stroke-tertiary/75"
            strokeWidth="1.4"
            strokeDasharray="3 2.5"
            strokeLinecap="round"
          />
          <path
            d="M168 41C198 26 226 30 248 48"
            className="stroke-atlas"
            strokeOpacity="0.75"
            strokeWidth="1.35"
            strokeDasharray="3 2.5"
            strokeLinecap="round"
          />

          {/* Plotted Story Pins */}
          <circle
            cx="104"
            cy="45"
            r="4.2"
            className="fill-surface stroke-atlas"
            strokeWidth="1.6"
          />
          <circle cx="104" cy="45" r="1.7" className="fill-atlas" />

          {/* Focal Multi-Ring Literary Capital Cluster (London / Paris / Mediterranean) */}
          <circle
            cx="168"
            cy="41"
            r="11.5"
            className="fill-tertiary/16 dark:fill-tertiary/26 stroke-tertiary/45"
            strokeWidth="1.1"
          />
          <circle
            cx="168"
            cy="41"
            r="5.8"
            className="fill-tertiary stroke-surface"
            strokeWidth="1.6"
          />

          <circle
            cx="180"
            cy="68"
            r="3.8"
            className="fill-surface stroke-current"
            strokeOpacity="0.7"
            strokeWidth="1.5"
          />
          <circle
            cx="248"
            cy="48"
            r="4.8"
            className="fill-tertiary/22 dark:fill-tertiary/32 stroke-tertiary"
            strokeWidth="1.6"
          />
          <circle cx="248" cy="48" r="1.8" className="fill-tertiary" />

          {/* Cartographer's Compass Rose Medallion (Bottom Left) */}
          <g transform="translate(36 86)">
            <circle
              cx="0"
              cy="0"
              r="18"
              className="fill-surface stroke-current"
              strokeOpacity="0.42"
              strokeWidth="1.25"
            />
            <circle
              cx="0"
              cy="0"
              r="13.5"
              stroke="currentColor"
              strokeOpacity="0.2"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <line
              x1="-15"
              y1="0"
              x2="15"
              y2="0"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeWidth="1"
            />
            <path
              d="M0 -13L3.6 0L0 13L-3.6 0L0 -13Z"
              className="fill-tertiary/22 dark:fill-tertiary/32 stroke-tertiary"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            <circle cx="0" cy="0" r="2" className="fill-tertiary" />
          </g>
        </svg>
      );

    case 'constellation':
      return (
        <svg
          className="w-full h-full text-on-surface select-none pointer-events-none group-hover:scale-[1.03] transition-transform duration-500 ease-out will-change-transform"
          viewBox="0 0 320 124"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Celestial Planisphere Declination Rings */}
          <circle
            cx="160"
            cy="152"
            r="134"
            stroke="currentColor"
            strokeOpacity="0.16"
            strokeWidth="1.15"
          />
          <circle
            cx="160"
            cy="152"
            r="96"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Organic Semantic Theme Hull A (Warm Terracotta Constellation) */}
          <ellipse
            cx="102"
            cy="58"
            rx="58"
            ry="34"
            transform="rotate(-11 102 58)"
            className="fill-tertiary/10 dark:fill-tertiary/18 stroke-tertiary/40"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />

          {/* Organic Semantic Theme Hull B (Atlas-Teal Constellation) */}
          <ellipse
            cx="226"
            cy="64"
            rx="56"
            ry="32"
            transform="rotate(9 226 64)"
            className="fill-atlas/10 dark:fill-atlas/18 stroke-atlas/45"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />

          {/* Cross-Theme Bridge Arc linking kindred books across clusters */}
          <path
            d="M126 44C156 22 178 24 202 48"
            className="stroke-tertiary"
            strokeWidth="1.5"
            strokeDasharray="3.5 2.5"
            strokeLinecap="round"
          />

          {/* Constellation A Asterism Edges */}
          <path
            d="M58 72L86 48L126 44L112 76L86 48"
            className="stroke-tertiary/70"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Constellation B Asterism Edges */}
          <path
            d="M202 48L236 38L266 64L228 82L202 48ZM236 38L228 82"
            className="stroke-atlas"
            strokeOpacity="0.72"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Ambient Field Stars */}
          <circle
            cx="32"
            cy="32"
            r="1.4"
            fill="currentColor"
            fillOpacity="0.32"
          />
          <circle
            cx="158"
            cy="88"
            r="1.5"
            fill="currentColor"
            fillOpacity="0.32"
          />
          <circle
            cx="288"
            cy="30"
            r="1.6"
            fill="currentColor"
            fillOpacity="0.32"
          />
          <circle
            cx="294"
            cy="92"
            r="1.3"
            fill="currentColor"
            fillOpacity="0.28"
          />

          {/* Constellation A Book-Star Nodes */}
          <circle
            cx="58"
            cy="72"
            r="3.8"
            className="fill-surface stroke-current"
            strokeOpacity="0.72"
            strokeWidth="1.5"
          />
          <circle
            cx="86"
            cy="48"
            r="5.2"
            className="fill-tertiary/24 dark:fill-tertiary/34 stroke-tertiary"
            strokeWidth="1.65"
          />
          <circle
            cx="112"
            cy="76"
            r="3.8"
            className="fill-surface stroke-tertiary"
            strokeWidth="1.5"
          />
          {/* Engraved 4-Point Landmark Anchor Star (Cluster A Bridge Node) */}
          <path
            d="M126 34L128.6 41.4L136 44L128.6 46.6L126 54L123.4 46.6L116 44L123.4 41.4L126 34Z"
            className="fill-tertiary/28 dark:fill-tertiary/38 stroke-tertiary"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />

          {/* Constellation B Book-Star Nodes */}
          <circle
            cx="202"
            cy="48"
            r="5.5"
            className="fill-surface stroke-atlas"
            strokeWidth="1.7"
          />
          <circle cx="202" cy="48" r="2.2" className="fill-atlas" />
          <circle
            cx="236"
            cy="38"
            r="4.4"
            className="fill-atlas/22 dark:fill-atlas/32 stroke-atlas"
            strokeWidth="1.55"
          />
          <circle
            cx="266"
            cy="64"
            r="3.8"
            className="fill-surface stroke-current"
            strokeOpacity="0.72"
            strokeWidth="1.5"
          />
          <circle
            cx="228"
            cy="82"
            r="4"
            className="fill-surface stroke-atlas"
            strokeWidth="1.5"
          />
        </svg>
      );

    case 'readSwipe':
    default:
      return (
        <svg
          className="w-full h-full text-on-surface select-none pointer-events-none group-hover:scale-[1.03] transition-transform duration-500 ease-out will-change-transform"
          viewBox="0 0 320 124"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Warm desk plinth aura */}
          <ellipse
            cx="160"
            cy="106"
            rx="94"
            ry="9"
            className="fill-tertiary/10 dark:fill-tertiary/18"
          />

          {/* Sweeping Triage Gesture Trajectory Arcs */}
          <path
            d="M44 74C58 58 76 52 96 52"
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1.3"
            strokeDasharray="3 3"
            strokeLinecap="round"
          />
          <path
            d="M214 48C238 46 258 52 276 68"
            className="stroke-tertiary/75"
            strokeWidth="1.5"
            strokeDasharray="3.5 2.5"
            strokeLinecap="round"
          />
          <path
            d="M272 61L277 68.5L269 70"
            className="stroke-tertiary"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Left Receding Folio ("Not Yet") */}
          <g transform="rotate(-13 108 66)">
            <rect
              x="82"
              y="26"
              width="52"
              height="74"
              rx="5.5"
              className="fill-surface stroke-current"
              strokeOpacity="0.45"
              strokeWidth="1.4"
            />
            <line
              x1="90"
              y1="28"
              x2="90"
              y2="98"
              stroke="currentColor"
              strokeOpacity="0.2"
              strokeWidth="1"
            />
            <path
              d="M97 42H121M97 49H114"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </g>

          {/* Right Waiting Folio */}
          <g transform="rotate(11 212 66)">
            <rect
              x="186"
              y="26"
              width="52"
              height="74"
              rx="5.5"
              className="fill-surface stroke-current"
              strokeOpacity="0.45"
              strokeWidth="1.4"
            />
            <path
              d="M202 42H226M202 49H218"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </g>

          {/* Foreground Hero Bookplate Folio Tilted Into "Read" Motion */}
          <g transform="rotate(5 162 60)">
            <rect
              x="130"
              y="16"
              width="64"
              height="88"
              rx="7"
              className="fill-surface stroke-tertiary"
              strokeWidth="1.7"
            />
            {/* Miniature Inner Book Cover Frame */}
            <rect
              x="140"
              y="25"
              width="44"
              height="36"
              rx="3.5"
              className="fill-tertiary/14 dark:fill-tertiary/24 stroke-tertiary/65"
              strokeWidth="1.25"
            />
            <line
              x1="146"
              y1="26"
              x2="146"
              y2="60"
              className="stroke-tertiary/55"
              strokeWidth="1.1"
            />
            {/* Ruled Title & Author Typography Lines */}
            <path
              d="M141 70H183M141 77H171"
              stroke="currentColor"
              strokeOpacity="0.5"
              strokeWidth="1.5"
              strokeLinecap="round"
            />

            {/* Embossed Ex Libris Check Medallion */}
            <circle
              cx="188"
              cy="88"
              r="12"
              className="fill-surface stroke-tertiary"
              strokeWidth="1.65"
            />
            <circle
              cx="188"
              cy="88"
              r="8.8"
              className="fill-tertiary/20 dark:fill-tertiary/30"
            />
            <path
              d="M183.8 88.2L186.8 91.2L192.6 85"
              className="stroke-tertiary"
              strokeWidth="1.85"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      );
  }
}

export function ExplorePerspectivesStrip({
  books,
  basePath,
  heading = 'Explore The Collection',
  subtitle = 'Explore your books across history, geography, and theme',
  ariaLabel = 'Explore Collection Visualizers',
  showReadSwipe,
}: ExplorePerspectivesStripProps) {
  const normalizedBase = basePath.endsWith('/')
    ? basePath.slice(0, -1)
    : basePath;

  const isLibraryScope = normalizedBase.startsWith('/library/');
  const isReadSwipeVisible = showReadSwipe ?? isLibraryScope;

  const activeVisualizers = useMemo(() => {
    const descriptors = getVisualizersForScope(
      isLibraryScope ? 'library' : 'readingRoom',
      {showReadSwipe: isReadSwipeVisible},
    );
    return descriptors.map(descriptor => ({
      descriptor,
      readiness: descriptor.computeReadiness(books),
    }));
  }, [books, isLibraryScope, isReadSwipeVisible]);

  return (
    <section aria-label={ariaLabel}>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-1.5 mb-4">
        <div className="flex items-center gap-2">
          <Compass
            className="w-4 h-4 text-tertiary stroke-[1.75]"
            aria-hidden="true"
          />
          <h2 className="section-heading">{heading}</h2>
          <span className="hidden sm:inline-flex items-center gap-1.5 font-mono tabular-nums text-[11px] font-medium text-on-surface-variant ml-1">
            <span aria-hidden="true">·</span>
            <span>{activeVisualizers.length} Perspectives</span>
          </span>
        </div>
        <p className="hidden md:block font-sans text-xs text-on-surface-variant">
          {subtitle}
        </p>
      </div>

      <div
        className={
          activeVisualizers.length >= 4
            ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'
            : 'grid grid-cols-1 md:grid-cols-3 gap-4'
        }
      >
        {activeVisualizers.map(({descriptor, readiness}) => (
          <Link
            key={descriptor.id}
            to={`${normalizedBase}${descriptor.routeSuffix}`}
            onMouseEnter={() => preloadRouteChunk(descriptor.preloadKey)}
            onFocus={() => preloadRouteChunk(descriptor.preloadKey)}
            onTouchStart={() => preloadRouteChunk(descriptor.preloadKey)}
            data-testid={`perspective-card-${descriptor.id}`}
            className="group relative flex flex-col justify-between bento-card-interactive overflow-hidden p-0"
          >
            {/* Top Panoramic Archival Engraving Stage */}
            <div className="relative h-28 sm:h-[120px] w-full overflow-hidden border-b border-outline-variant/50 bg-gradient-to-b from-surface-container-low/85 via-surface-container-lowest to-surface">
              <VisualizerGalleryPlate id={descriptor.id} />
            </div>

            {/* Editorial Body & Footer */}
            <div className="flex-1 flex flex-col justify-between p-4 sm:p-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-tertiary">
                    {PERSPECTIVE_EYEBROWS[descriptor.id]}
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/55 font-mono text-[11px] font-semibold text-on-surface flex-shrink-0 whitespace-nowrap${descriptor.tabularBadge ? ' tabular-nums' : ''}`}
                  >
                    {readiness.badgeLabel}
                  </span>
                </div>

                <h3 className="font-display text-base sm:text-lg font-bold tracking-tight text-on-surface group-hover:text-primary transition-colors">
                  {descriptor.title}
                </h3>

                <p
                  className={`font-sans text-xs text-on-surface-variant line-clamp-2 leading-relaxed mt-1${descriptor.tabularSubtitle ? ' tabular-nums' : ''}`}
                >
                  {readiness.subtitleText}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-outline-variant/45 flex items-center justify-between text-xs font-sans font-semibold text-primary">
                <span className="group-hover:underline">
                  {descriptor.ctaLabel}
                </span>
                <ArrowRight
                  className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform"
                  aria-hidden="true"
                />
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
