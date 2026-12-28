import {Link} from 'react-router-dom';
import {ArrowUpRight, Clock, Compass, MapPin, Sparkles} from 'lucide-react';
import {Badge} from '../../components/ui/badge';
import {cn} from '../../lib/utils';
import type {Book} from '../../types';

export interface StoryWorldAtlasProps {
  book: Book;
  libraryId: string;
}

function formatYear(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}

function getAdminBadgeClass(level: string): string {
  switch (level) {
    case 'city':
      return 'bg-primary/10 text-primary border-primary/20';
    case 'country':
      return 'bg-tertiary/12 text-tertiary border-tertiary/25';
    default:
      return 'bg-surface-container text-on-surface-variant border-outline-variant/50';
  }
}

/**
 * Connected "Story World, Era & Theme" Atlas module.
 * Surfaces Geographic Setting, Historical Era, and Thematic Constellation cluster
 * alongside 1-click portals into World Map, Historical Timeline, and Constellations.
 */
export function StoryWorldAtlas({book, libraryId}: StoryWorldAtlasProps) {
  const hasGeo = Boolean(book.geoMetadata);
  const hasTemporal = Boolean(book.temporalMetadata);
  const clusterName = book.clusterCoordinates?.clusterName?.trim() || '';
  const clusterThesis = book.clusterCoordinates?.clusterThesis?.trim() || '';
  const clusterId = book.clusterCoordinates?.clusterId;
  const hasCluster = Boolean(clusterName);

  const facetCount =
    (hasGeo ? 1 : 0) + (hasTemporal ? 1 : 0) + (hasCluster ? 1 : 0);

  if (facetCount === 0) {
    return null;
  }

  const isVirtualShelf = libraryId.startsWith('virtual_');
  const baseRoutePrefix = isVirtualShelf
    ? '/reading'
    : `/library/${encodeURIComponent(libraryId)}`;

  // Build World Map deep-link
  const firstCountryName = book.geoMetadata?.countries?.[0]?.name?.trim() || '';
  const mapParams = new URLSearchParams();
  if (book.geoMetadata?.isNonEarth) {
    mapParams.set('scope', 'fictional');
  } else if (firstCountryName) {
    mapParams.set('q', firstCountryName);
  }
  const mapUrl = `${baseRoutePrefix}/map${
    mapParams.toString() ? `?${mapParams.toString()}` : ''
  }`;

  // Build Historical Timeline deep-link
  const timelineParams = new URLSearchParams({
    mode: book.temporalMetadata?.isNonHistorical ? 'published' : 'setting',
    q: book.title,
  });
  const timelineUrl = `${baseRoutePrefix}/timeline?${timelineParams.toString()}`;

  // Build Thematic Constellations deep-link
  const constellationParams = new URLSearchParams({
    book: book.id,
  });
  if (
    typeof clusterId === 'number' &&
    Number.isInteger(clusterId) &&
    clusterId >= 0
  ) {
    constellationParams.set('cluster', String(clusterId));
  }
  const constellationUrl = `${baseRoutePrefix}/constellation?${constellationParams.toString()}`;

  return (
    <section
      aria-label="Story world, historical era, and thematic cluster"
      className="border-t border-outline-variant/55 pt-6 sm:pt-7 space-y-3.5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="metadata-eyebrow">Story World, Era &amp; Theme</h3>
      </div>

      <div
        className={cn(
          'grid gap-3.5 sm:gap-4',
          facetCount === 3
            ? 'grid-cols-1 lg:grid-cols-3'
            : facetCount === 2
              ? 'grid-cols-1 md:grid-cols-2'
              : 'grid-cols-1',
        )}
      >
        {/* 1. Where: Literary Setting */}
        {book.geoMetadata && (
          <article className="rounded-xl border border-outline-variant/65 bg-surface p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-2xs">
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-outline-variant/45">
                <h4 className="font-display font-semibold text-base text-on-surface flex items-center gap-1.5">
                  <MapPin
                    className="w-4 h-4 text-tertiary shrink-0"
                    aria-hidden="true"
                  />
                  <span>Where</span>
                </h4>
                {book.geoMetadata.isNonEarth && (
                  <Badge
                    variant="outline"
                    size="sm"
                    className="font-label-caps-xs text-[10px] uppercase tracking-wider shrink-0"
                  >
                    Fictional
                  </Badge>
                )}
              </div>

              {book.geoMetadata.isNonEarth ? (
                <div className="flex items-start gap-2.5 py-0.5">
                  <Compass
                    className="w-4 h-4 text-tertiary shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                      Fictional / Non-Earth Realm
                    </p>
                    <p className="font-sans text-xs text-on-surface-variant mt-1 leading-relaxed">
                      Set in an imagined, speculative, or non-earth universe.
                    </p>
                  </div>
                </div>
              ) : book.geoMetadata.countries &&
                book.geoMetadata.countries.length > 0 ? (
                <div className="divide-y divide-outline-variant/45">
                  {book.geoMetadata.countries.map(country => (
                    <div
                      key={country.countryCode}
                      className="py-2 first:pt-0 last:pb-0 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans font-semibold text-xs sm:text-sm text-on-surface truncate">
                          {country.name}
                        </span>
                        <Badge
                          variant="outline"
                          size="sm"
                          className={`text-[10px] font-bold tracking-wider uppercase shrink-0 ${getAdminBadgeClass(
                            'country',
                          )}`}
                        >
                          {country.sublocations.length > 0
                            ? country.macroRegion
                            : 'Nationwide'}
                        </Badge>
                      </div>
                      {country.sublocations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {country.sublocations.map(sub => (
                            <Badge
                              key={`${country.countryCode}-${sub.name}`}
                              variant="outline"
                              size="sm"
                              className={`text-[10px] font-semibold tracking-wide ${getAdminBadgeClass(
                                sub.adminLevel,
                              )}`}
                            >
                              {sub.name}
                            </Badge>
                          ))}
                        </div>
                      )}
                      {country.rationale && (
                        <p className="font-sans text-xs text-on-surface-variant leading-relaxed line-clamp-2">
                          {country.rationale}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="font-sans text-xs text-on-surface-variant italic">
                  No specific geographical locations mapped yet.
                </p>
              )}
            </div>

            <Link
              to={mapUrl}
              data-no-swipe="true"
              data-testid="atlas-world-map-link"
              className="inline-flex items-center gap-1 text-xs font-sans font-semibold text-tertiary hover:text-primary transition-colors pt-2 border-t border-outline-variant/40 w-fit min-h-[32px]"
            >
              <span>Open on World Map</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </article>
        )}

        {/* 2. When: Historical Era */}
        {book.temporalMetadata && (
          <article
            id="book-temporal-setting-section"
            className="rounded-xl border border-outline-variant/65 bg-surface p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-2xs"
          >
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-outline-variant/45">
                <h4 className="font-display font-semibold text-base text-on-surface flex items-center gap-1.5">
                  <Clock
                    className="w-4 h-4 text-tertiary shrink-0"
                    aria-hidden="true"
                  />
                  <span>When</span>
                </h4>
                {book.temporalMetadata.isNonHistorical && (
                  <Badge
                    variant="outline"
                    size="sm"
                    className="font-label-caps-xs text-[10px] uppercase tracking-wider shrink-0"
                  >
                    Contemporary
                  </Badge>
                )}
              </div>

              {book.temporalMetadata.isNonHistorical ? (
                <div
                  id="temporal-non-historical-badge"
                  className="space-y-1.5 py-0.5"
                >
                  <p className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                    Contemporary Era
                  </p>
                  <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                    Set in modern times without a distinct historical epoch.
                  </p>
                  {book.temporalMetadata.rationale && (
                    <p className="font-sans text-xs text-on-surface-variant pt-2 border-t border-outline-variant/40 leading-relaxed line-clamp-2">
                      &ldquo;{book.temporalMetadata.rationale}&rdquo;
                    </p>
                  )}
                </div>
              ) : (
                <div id="temporal-historical-details" className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {book.temporalMetadata.eraName && (
                      <p className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                        {book.temporalMetadata.eraName}
                      </p>
                    )}
                    <Badge
                      variant="temporal"
                      size="sm"
                      className="text-[11px] font-mono tabular-nums"
                    >
                      {typeof book.temporalMetadata.startYear === 'number' &&
                      typeof book.temporalMetadata.endYear === 'number'
                        ? `${formatYear(book.temporalMetadata.startYear)} – ${formatYear(book.temporalMetadata.endYear)}`
                        : typeof book.temporalMetadata.startYear === 'number'
                          ? `Circa ${formatYear(book.temporalMetadata.startYear)}`
                          : 'Historical Epoch'}
                    </Badge>
                  </div>
                  {book.temporalMetadata.rationale && (
                    <p className="font-sans text-xs text-on-surface-variant pt-2 border-t border-outline-variant/40 leading-relaxed line-clamp-3">
                      &ldquo;{book.temporalMetadata.rationale}&rdquo;
                    </p>
                  )}
                </div>
              )}
            </div>

            <Link
              to={timelineUrl}
              data-no-swipe="true"
              data-testid="atlas-timeline-link"
              className="inline-flex items-center gap-1 text-xs font-sans font-semibold text-tertiary hover:text-primary transition-colors pt-2 border-t border-outline-variant/40 w-fit min-h-[32px]"
            >
              <span>Open on Timeline</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </article>
        )}

        {/* 3. Theme: Thematic Constellation Cluster */}
        {hasCluster && (
          <article
            data-testid="book-constellation-cluster-card"
            className="rounded-xl border border-outline-variant/65 bg-surface p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-2xs"
          >
            <div>
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-outline-variant/45">
                <h4 className="font-display font-semibold text-base text-on-surface flex items-center gap-1.5">
                  <Sparkles
                    className="w-4 h-4 text-tertiary shrink-0"
                    aria-hidden="true"
                  />
                  <span>Theme</span>
                </h4>
                <Badge
                  variant="outline"
                  size="sm"
                  className="font-label-caps-xs text-[10px] uppercase tracking-wider shrink-0 bg-tertiary/10 text-tertiary border-tertiary/25"
                >
                  Constellation
                </Badge>
              </div>

              <div className="space-y-1.5">
                <p className="font-sans font-semibold text-xs sm:text-sm text-on-surface">
                  {clusterName}
                </p>
                {clusterThesis && (
                  <p className="font-sans text-xs text-on-surface-variant leading-relaxed line-clamp-3">
                    {clusterThesis}
                  </p>
                )}
              </div>
            </div>

            <Link
              to={constellationUrl}
              data-no-swipe="true"
              data-testid="atlas-constellation-link"
              className="inline-flex items-center gap-1 text-xs font-sans font-semibold text-tertiary hover:text-primary transition-colors pt-2 border-t border-outline-variant/40 w-fit min-h-[32px]"
            >
              <span>View in Constellations</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </article>
        )}
      </div>
    </section>
  );
}
