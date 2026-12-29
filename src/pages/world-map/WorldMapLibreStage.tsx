import type React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  MapLibreMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {Compass, Layers, Maximize2, ZoomIn, ZoomOut} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {CartographyCompassIllustration} from '../../components/ui/empty-state-illustrations';
import {useResolvedDarkTheme} from '../../hooks/useResolvedDarkTheme';
import {
  buildArchivalHeatmapPaint,
  buildArchivalMapStyle,
  formatMapScaleLabel,
  HEATMAP_LAYER_ID,
  HEATMAP_SOURCE_ID,
} from './archivalMapStyle';
import type {
  FlattenedLocationPin,
  MapCluster,
  MapSemanticLevel,
  WorldMapMode,
} from './types';
import {
  computeMercatorClusters,
  computeWorldFitZoom,
  DETAIL_ZOOM_THRESHOLD,
  formatClusterTitle,
  formatPinDisplayName,
  resolveFocusZoomForPins,
  resolveSemanticLevelForZoom,
} from './worldMapMath';
import type {WorldMapFocusTarget} from './WorldMapCanvas';

const WORLD_CENTER: [number, number] = [12, 20];
const MIN_MAP_ZOOM = 0.25;
const MAX_MAP_ZOOM = 16;

let workerConfigured = false;
function ensureMapLibreWorkerUrl(): void {
  if (workerConfigured) {
    return;
  }
  workerConfigured = true;
  if (typeof maplibreWorkerUrl === 'string' && maplibreWorkerUrl.length > 0) {
    setWorkerUrl(maplibreWorkerUrl);
  }
}

function buildPinsGeoJson(pins: readonly FlattenedLocationPin[]) {
  return {
    type: 'FeatureCollection' as const,
    features: pins.map((pin, idx) => ({
      type: 'Feature' as const,
      id: idx,
      geometry: {
        type: 'Point' as const,
        coordinates: [pin.lng, pin.lat] as [number, number],
      },
      properties: {
        name: pin.name,
        bookId: pin.book.id,
      },
    })),
  };
}

function buildTooltipSubtitle(
  cluster: MapCluster,
  singlePin: FlattenedLocationPin | null,
  uniqueBooksCount: number,
  semanticLevel: MapSemanticLevel,
): string {
  if (singlePin) {
    if (semanticLevel === 'country') {
      const subs = singlePin.sublocationNames ?? [];
      if (subs.length > 0) {
        return `${singlePin.book.title} · ${subs.slice(0, 2).join(', ')}`;
      }
      return `${singlePin.book.title} · Nationwide`;
    }
    if (singlePin.isNationwide) {
      return `${singlePin.book.title} · Nationwide`;
    }
    return singlePin.book.title;
  }

  if (semanticLevel === 'country') {
    const subCounts = new Map<string, number>();
    let nationwideCount = 0;
    for (const pin of cluster.pins) {
      const subs = pin.sublocationNames ?? [];
      if (subs.length === 0) {
        nationwideCount += 1;
      } else {
        for (const sub of subs) {
          subCounts.set(sub, (subCounts.get(sub) ?? 0) + 1);
        }
      }
    }
    const topSubs = Array.from(subCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([name]) => name);

    const bookSummary = `${uniqueBooksCount} ${uniqueBooksCount === 1 ? 'book' : 'books'}`;
    if (topSubs.length > 0) {
      const suffix = nationwideCount > 0 ? ' + nationwide' : '';
      return `${bookSummary} · ${topSubs.join(', ')}${suffix}`;
    }
    return `${bookSummary} · Nationwide · zoom in for details`;
  }

  const allNationwide = cluster.pins.every(p => p.isNationwide);
  const bookSummary = `${uniqueBooksCount} ${uniqueBooksCount === 1 ? 'book' : 'books'}`;
  return allNationwide
    ? `${bookSummary} · Nationwide`
    : `${bookSummary} · click to explore`;
}

function buildMarkerElement(params: {
  cluster: MapCluster;
  clusterTitle: string;
  uniqueBooksCount: number;
  semanticLevel: MapSemanticLevel;
  isSelected: boolean;
  onActivate: () => void;
}): HTMLButtonElement {
  const {
    cluster,
    clusterTitle,
    uniqueBooksCount,
    semanticLevel,
    isSelected,
    onActivate,
  } = params;
  const singlePin = cluster.pins.length === 1 ? cluster.pins[0] : null;
  const isMultiBook = uniqueBooksCount > 1 || cluster.pins.length > 1;
  const isNationwideOnly =
    semanticLevel === 'detail' && cluster.pins.every(p => p.isNationwide);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.testid = 'map-marker';
  btn.dataset.semanticLevel = semanticLevel;
  if (isNationwideOnly) {
    btn.dataset.nationwide = 'true';
  }
  btn.setAttribute(
    'aria-label',
    `${clusterTitle}${isNationwideOnly ? ' (Nationwide)' : ''}: ${uniqueBooksCount} ${uniqueBooksCount === 1 ? 'book' : 'books'}`,
  );
  btn.className = [
    'group/pin relative flex items-center justify-center cursor-pointer',
    'min-w-[36px] min-h-[36px] [@media(pointer:coarse)]:min-w-[44px] [@media(pointer:coarse)]:min-h-[44px]',
    'rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70',
    isSelected ? 'z-30' : 'z-10 hover:z-20',
  ].join(' ');

  if (isNationwideOnly) {
    const ring = document.createElement('div');
    ring.className = [
      'rounded-full flex items-center justify-center font-mono tabular-nums font-bold',
      'border-2 border-dashed shadow-sm transition-transform duration-150',
      isMultiBook ? 'min-w-8 h-8 px-1.5 text-[11px]' : 'w-6 h-6 text-[10px]',
      isSelected
        ? 'bg-surface text-tertiary border-tertiary ring-4 ring-tertiary/20 scale-110'
        : 'bg-surface/95 text-primary border-primary/75 group-hover/pin:border-tertiary group-hover/pin:text-tertiary group-hover/pin:scale-105',
    ].join(' ');
    ring.textContent = String(uniqueBooksCount);
    btn.appendChild(ring);
  } else if (isMultiBook) {
    const sizeClass =
      uniqueBooksCount >= 25
        ? 'w-11 h-11 text-xs'
        : uniqueBooksCount >= 10
          ? 'w-10 h-10 text-xs'
          : 'w-8 h-8 text-[11px]';
    const badge = document.createElement('div');
    badge.className = [
      'rounded-full flex items-center justify-center font-mono tabular-nums font-bold',
      'border-2 border-surface shadow-md transition-transform duration-150',
      sizeClass,
      isSelected
        ? 'bg-tertiary text-on-tertiary ring-4 ring-tertiary/25 scale-110'
        : semanticLevel === 'country'
          ? 'bg-primary text-on-primary group-hover/pin:bg-tertiary group-hover/pin:text-on-tertiary group-hover/pin:scale-105'
          : 'bg-tertiary text-on-tertiary group-hover/pin:bg-primary group-hover/pin:text-on-primary group-hover/pin:scale-105',
    ].join(' ');
    badge.textContent = String(uniqueBooksCount);
    btn.appendChild(badge);
  } else {
    if (isSelected) {
      const pulse = document.createElement('span');
      pulse.setAttribute('aria-hidden', 'true');
      pulse.className =
        'absolute w-7 h-7 rounded-full bg-tertiary/25 animate-ping';
      btn.appendChild(pulse);
    }
    const dot = document.createElement('span');
    dot.className = [
      'relative w-4 h-4 rounded-full border-2 border-surface shadow-md transition-transform duration-150',
      isSelected
        ? 'bg-tertiary ring-4 ring-tertiary/25 scale-125'
        : semanticLevel === 'country'
          ? 'bg-primary group-hover/pin:bg-tertiary group-hover/pin:scale-115'
          : 'bg-tertiary group-hover/pin:bg-primary group-hover/pin:scale-115',
    ].join(' ');
    btn.appendChild(dot);
  }

  const tooltip = document.createElement('div');
  tooltip.className = [
    'pointer-events-none opacity-0 group-hover/pin:opacity-100 group-focus-visible/pin:opacity-100',
    'absolute bottom-full mb-1.5 bg-surface text-on-surface rounded-lg px-2.5 py-1.5',
    'text-xs font-sans leading-snug whitespace-nowrap shadow-elevation-3 z-40',
    'transition-opacity border border-outline-variant/80 text-left',
  ].join(' ');

  const titleEl = document.createElement('span');
  titleEl.className = 'font-semibold text-tertiary block';
  titleEl.textContent = isNationwideOnly
    ? `${clusterTitle} · Nationwide`
    : clusterTitle;
  tooltip.appendChild(titleEl);

  const subtitleEl = document.createElement('span');
  subtitleEl.className =
    'font-display text-on-surface-variant block mt-0.5 max-w-[220px] truncate';
  subtitleEl.textContent = buildTooltipSubtitle(
    cluster,
    singlePin,
    uniqueBooksCount,
    semanticLevel,
  );
  tooltip.appendChild(subtitleEl);

  btn.appendChild(tooltip);

  btn.addEventListener('click', e => {
    e.stopPropagation();
    onActivate();
  });

  return btn;
}

export interface WorldMapLibreStageProps {
  filteredCountryPins: FlattenedLocationPin[];
  filteredDetailPins: FlattenedLocationPin[];
  selectedCluster: MapCluster | null;
  selectedSinglePin: FlattenedLocationPin | null;
  activeTab: WorldMapMode;
  focusTarget?: WorldMapFocusTarget | null;
  hasActiveFilter?: boolean;
  onResetFilters?: () => void;
  onOpenMobileInsights?: () => void;
  onSelectCluster: (
    cluster: MapCluster,
    singlePin: FlattenedLocationPin | null,
  ) => void;
  onMapClick: () => void;
  onFatalMapError?: () => void;
}

export function WorldMapLibreStage({
  filteredCountryPins,
  filteredDetailPins,
  selectedCluster,
  selectedSinglePin,
  activeTab,
  focusTarget = null,
  hasActiveFilter = false,
  onResetFilters,
  onOpenMobileInsights,
  onSelectCluster,
  onMapClick,
  onFatalMapError,
}: WorldMapLibreStageProps) {
  const isDark = useResolvedDarkTheme();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const isDarkRef = useRef(isDark);
  const activeTabRef = useRef(activeTab);
  const detailPinsRef = useRef(filteredDetailPins);
  const onMapClickRef = useRef(onMapClick);
  const onFatalErrorRef = useRef(onFatalMapError);

  isDarkRef.current = isDark;
  activeTabRef.current = activeTab;
  detailPinsRef.current = filteredDetailPins;
  onMapClickRef.current = onMapClick;
  onFatalErrorRef.current = onFatalMapError;

  const [liveZoom, setLiveZoom] = useState<number>(1.0);
  const [clusterZoomBucket, setClusterZoomBucket] = useState<number>(1);
  const [styleRevision, setStyleRevision] = useState<number>(0);
  const [isTileReady, setIsTileReady] = useState<boolean>(false);

  const semanticLevel: MapSemanticLevel = resolveSemanticLevelForZoom(liveZoom);
  const activePins =
    semanticLevel === 'country' ? filteredCountryPins : filteredDetailPins;

  const syncHeatmapLayer = useCallback((map: MapLibreMap) => {
    if (!map.isStyleLoaded()) {
      return;
    }
    const geoJson = buildPinsGeoJson(detailPinsRef.current);
    const existingSource = map.getSource<GeoJSONSource>(HEATMAP_SOURCE_ID);

    if (existingSource) {
      void existingSource.setData(geoJson);
    } else {
      map.addSource(HEATMAP_SOURCE_ID, {
        type: 'geojson',
        data: geoJson,
      });
    }

    const visibility = activeTabRef.current === 'heat' ? 'visible' : 'none';
    if (map.getLayer(HEATMAP_LAYER_ID)) {
      map.setLayoutProperty(HEATMAP_LAYER_ID, 'visibility', visibility);
    } else {
      map.addLayer({
        id: HEATMAP_LAYER_ID,
        type: 'heatmap',
        source: HEATMAP_SOURCE_ID,
        layout: {
          visibility,
        },
        paint: buildArchivalHeatmapPaint(isDarkRef.current),
      });
    }
  }, []);

  // 1. Initialize MapLibre GL instance cleanly at World View (Country Layer)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) {
      return undefined;
    }
    ensureMapLibreWorkerUrl();

    const initialZoom = computeWorldFitZoom(container.clientWidth || 960);
    setLiveZoom(initialZoom);
    setClusterZoomBucket(Math.round(initialZoom * 2) / 2);

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: buildArchivalMapStyle(isDarkRef.current),
        center: WORLD_CENTER,
        zoom: initialZoom,
        minZoom: MIN_MAP_ZOOM,
        maxZoom: MAX_MAP_ZOOM,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        attributionControl: false,
        renderWorldCopies: true,
      });
    } catch {
      onFatalErrorRef.current?.();
      return undefined;
    }

    mapRef.current = map;

    const handleZoom = () => {
      const z = map.getZoom();
      setLiveZoom(z);
      const bucket = Math.round(z * 2) / 2;
      setClusterZoomBucket(prev => (prev === bucket ? prev : bucket));
    };

    const handleStyleLoad = () => {
      setIsTileReady(true);
      syncHeatmapLayer(map);
      setStyleRevision(r => r + 1);
    };

    const handleMapClick = (e: MapMouseEvent) => {
      const target = e.originalEvent.target as HTMLElement | null;
      if (target?.closest('[data-testid="map-marker"]')) {
        return;
      }
      onMapClickRef.current();
    };

    map.on('zoom', handleZoom);
    map.on('style.load', handleStyleLoad);
    map.on('click', handleMapClick);
    map.on('error', evt => {
      const msg = String(evt.error?.message || '');
      if (/webgl/i.test(msg)) {
        onFatalErrorRef.current?.();
      }
    });

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.resize();
          })
        : null;
    ro?.observe(container);

    return () => {
      ro?.disconnect();
      for (const marker of markersRef.current) {
        marker.remove();
      }
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [syncHeatmapLayer]);

  // 2. React to Light <-> Dark archival theme changes without remounting the map
  const appliedThemeRef = useRef<boolean>(isDark);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedThemeRef.current === isDark) {
      return;
    }
    appliedThemeRef.current = isDark;
    map.setStyle(buildArchivalMapStyle(isDark));
  }, [isDark]);

  // 3. Keep heatmap source & visibility synchronized with filteredDetailPins & activeTab
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    syncHeatmapLayer(map);
  }, [filteredDetailPins, activeTab, styleRevision, syncHeatmapLayer]);

  // 4. Smooth fly-to when user clicks a Top Country, Top City, or "Zoom in"
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) {
      return;
    }
    if (focusTarget.bounds) {
      const camera = map.cameraForBounds(focusTarget.bounds, {
        padding: 80,
        maxZoom: 7.0,
      });
      if (camera?.center) {
        const minDetailZoom = DETAIL_ZOOM_THRESHOLD + 0.15;
        const targetZoom = Math.min(
          MAX_MAP_ZOOM,
          Math.max(camera.zoom ?? minDetailZoom, minDetailZoom),
        );
        map.flyTo({
          center: camera.center,
          zoom: targetZoom,
          duration: 750,
          essential: true,
        });
        return;
      }
    }
    const targetZoom = Math.min(
      MAX_MAP_ZOOM,
      Math.max(map.getZoom(), focusTarget.zoom ?? 5.2),
    );
    map.flyTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: targetZoom,
      duration: 750,
      essential: true,
    });
  }, [focusTarget]);

  const clusters = useMemo(
    () => computeMercatorClusters(activePins, clusterZoomBucket, semanticLevel),
    [activePins, clusterZoomBucket, semanticLevel],
  );

  const uniqueBookCount = useMemo(
    () => new Set(filteredCountryPins.map(p => p.book.id)).size,
    [filteredCountryPins],
  );

  const uniqueCountryCount = useMemo(
    () => new Set(filteredCountryPins.map(p => p.countryCode)).size,
    [filteredCountryPins],
  );

  // 5. Render interactive semantic pin clusters as XSS-safe DOM markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return undefined;
    }

    for (const marker of markersRef.current) {
      marker.remove();
    }
    markersRef.current = [];

    if (activeTab !== 'map') {
      return undefined;
    }

    const nextMarkers: Marker[] = [];

    for (const cluster of clusters) {
      const singlePin = cluster.pins.length === 1 ? cluster.pins[0] : null;
      const isSelected = Boolean(
        selectedCluster &&
        ((selectedSinglePin &&
          singlePin &&
          selectedSinglePin.name === singlePin.name &&
          selectedSinglePin.countryCode === singlePin.countryCode &&
          selectedSinglePin.book.id === singlePin.book.id) ||
          (Math.abs(selectedCluster.center.lat - cluster.center.lat) < 0.001 &&
            Math.abs(selectedCluster.center.lng - cluster.center.lng) < 0.001)),
      );
      const clusterTitle = singlePin
        ? formatPinDisplayName(singlePin)
        : formatClusterTitle(cluster);
      const uniqueClusterBooks = new Set(cluster.pins.map(p => p.book.id)).size;

      const el = buildMarkerElement({
        cluster,
        clusterTitle,
        uniqueBooksCount: uniqueClusterBooks,
        semanticLevel,
        isSelected,
        onActivate: () => {
          onSelectCluster(cluster, singlePin);
          const distinctPlaces = new Set(
            cluster.pins.map(
              p => `${p.countryCode}:${p.name.trim().toLowerCase()}`,
            ),
          ).size;
          const currentZoom = map.getZoom();

          if (distinctPlaces > 1 && currentZoom < 12) {
            map.flyTo({
              center: [cluster.center.lng, cluster.center.lat],
              zoom: Math.min(
                12.5,
                Math.max(currentZoom + 2.6, DETAIL_ZOOM_THRESHOLD + 1.0),
              ),
              duration: 650,
              essential: true,
            });
          } else if (isSelected && semanticLevel === 'country') {
            const countryCodes = new Set(cluster.pins.map(p => p.countryCode));
            const matchingDetails = filteredDetailPins.filter(p =>
              countryCodes.has(p.countryCode),
            );
            if (matchingDetails.length >= 2) {
              let minLng = Infinity;
              let maxLng = -Infinity;
              let minLat = Infinity;
              let maxLat = -Infinity;
              for (const pin of matchingDetails) {
                minLng = Math.min(minLng, pin.lng);
                maxLng = Math.max(maxLng, pin.lng);
                minLat = Math.min(minLat, pin.lat);
                maxLat = Math.max(maxLat, pin.lat);
              }
              if (maxLng - minLng > 0.05 || maxLat - minLat > 0.05) {
                const camera = map.cameraForBounds(
                  [
                    [minLng, minLat],
                    [maxLng, maxLat],
                  ],
                  {padding: 80, maxZoom: 7.0},
                );
                if (camera?.center) {
                  map.flyTo({
                    center: camera.center,
                    zoom: Math.min(
                      MAX_MAP_ZOOM,
                      Math.max(
                        camera.zoom ?? DETAIL_ZOOM_THRESHOLD + 0.15,
                        DETAIL_ZOOM_THRESHOLD + 0.15,
                      ),
                    ),
                    duration: 650,
                    essential: true,
                  });
                  return;
                }
              }
            }
            map.flyTo({
              center: [cluster.center.lng, cluster.center.lat],
              zoom: Math.max(currentZoom, 5.2),
              duration: 650,
              essential: true,
            });
          } else if (isSelected && currentZoom < 11) {
            map.flyTo({
              center: [cluster.center.lng, cluster.center.lat],
              zoom: resolveFocusZoomForPins(cluster.pins),
              duration: 650,
              essential: true,
            });
          }
        },
      });

      const marker = new Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat([cluster.center.lng, cluster.center.lat])
        .addTo(map);
      nextMarkers.push(marker);
    }

    markersRef.current = nextMarkers;

    return () => {
      for (const marker of nextMarkers) {
        marker.remove();
      }
      markersRef.current = [];
    };
  }, [
    clusters,
    activeTab,
    semanticLevel,
    selectedCluster,
    selectedSinglePin,
    filteredDetailPins,
    onSelectCluster,
  ]);

  const handleFitWorld = useCallback(() => {
    const map = mapRef.current;
    const container = mapContainerRef.current;
    if (!map) {
      return;
    }
    const fitZoom = computeWorldFitZoom(container?.clientWidth || 960);
    map.flyTo({
      center: WORLD_CENTER,
      zoom: fitZoom,
      duration: 650,
      essential: true,
    });
  }, []);

  const handleViewportKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const map = mapRef.current;
      if (!map) {
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        map.zoomIn({duration: 240});
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        map.zoomOut({duration: 240});
        return;
      }
      if (e.key === '0' || e.key === 'Escape') {
        e.preventDefault();
        handleFitWorld();
        onMapClick();
        return;
      }
      const panPx = 110;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        map.panBy([-panPx, 0], {duration: 200});
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        map.panBy([panPx, 0], {duration: 200});
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        map.panBy([0, -panPx], {duration: 200});
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        map.panBy([0, panPx], {duration: 200});
      }
    },
    [handleFitWorld, onMapClick],
  );

  const scaleLabel = formatMapScaleLabel(liveZoom);

  return (
    <div className="relative w-full h-full bg-surface flex flex-col justify-between overflow-hidden select-none">
      {/* Clean Archival Cartouche Header Bar */}
      <div className="z-20 flex flex-wrap justify-between items-center gap-2 bg-surface-container-low/90 border-b border-outline-variant/60 px-3.5 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Compass
            className="w-4 h-4 text-tertiary shrink-0"
            aria-hidden="true"
          />
          <span className="text-xs font-sans font-medium text-on-surface truncate">
            Archival World Atlas
          </span>
          <span
            aria-hidden="true"
            className="text-outline-variant hidden sm:inline"
          >
            ·
          </span>
          <span className="text-xs font-sans text-on-surface-variant hidden sm:inline truncate">
            {semanticLevel === 'country'
              ? 'Showing countries — zoom in to reveal cities and regions'
              : 'Showing cities & regions — dashed rings mark nationwide books'}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span
            data-testid="world-map-semantic-badge"
            className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-wider bg-surface border border-outline-variant/60 text-on-surface-variant"
          >
            {semanticLevel === 'country' ? 'Countries' : 'Cities & Regions'}
          </span>
          <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] text-on-surface-variant">
            <span>{clusters.length}</span>
            <span>{clusters.length === 1 ? 'pin' : 'pins'}</span>
          </div>
          {onOpenMobileInsights && (
            <button
              type="button"
              onClick={onOpenMobileInsights}
              data-testid="world-map-mobile-insights-btn"
              aria-label="Open atlas insights"
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[30px] [@media(pointer:coarse)]:min-h-[38px] rounded-lg text-xs font-sans font-semibold bg-surface border border-outline-variant/70 text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
            >
              <Layers
                className="w-3.5 h-3.5 text-tertiary"
                aria-hidden="true"
              />
              <span>Insights</span>
            </button>
          )}
        </div>
      </div>

      {/* Live MapLibre GL Vector World Map Viewport */}
      <div
        role="region"
        tabIndex={0}
        aria-label={`Interactive literary world atlas with ${uniqueCountryCount} countries and ${filteredDetailPins.length} mapped settings across ${uniqueBookCount} books`}
        aria-describedby="world-atlas-instructions"
        onKeyDown={handleViewportKeyDown}
        className="relative flex-1 w-full overflow-hidden bg-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
      >
        <p id="world-atlas-instructions" className="sr-only">
          Drag to pan the world atlas, scroll or press Plus and Minus to zoom
          from world countries down to cities and streets, Arrow keys to pan,
          and 0 or Escape to fit the whole world.
        </p>

        <div
          ref={mapContainerRef}
          data-testid="maplibre-vector-canvas"
          data-map-ready={isTileReady ? 'true' : 'false'}
          data-semantic-level={semanticLevel}
          className="w-full h-full"
        />

        {/* Empty State Overlay */}
        {filteredCountryPins.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center p-6 sm:p-8 bg-surface/82 backdrop-blur-[2px]">
            <div className="w-32 h-24 rounded-2xl bg-surface-container-low/85 border border-outline-variant/50 flex items-center justify-center mb-3.5 shadow-2xs">
              <CartographyCompassIllustration className="w-28 h-20" />
            </div>
            <span className="metadata-eyebrow text-tertiary mb-1">
              Literary Cartography
            </span>
            <h4 className="font-display text-lg font-bold tracking-tight text-on-surface text-balance">
              {hasActiveFilter
                ? 'No Places Match Your Filters'
                : 'No Places Mapped Yet'}
            </h4>
            <p className="text-xs text-on-surface-variant max-w-sm mt-1 leading-relaxed font-sans text-pretty">
              {hasActiveFilter
                ? 'Try clearing your search term, genre, or reading status filter.'
                : 'Add books with real-world settings or run geographic mapping below to see them pinned on the atlas.'}
            </p>
            {hasActiveFilter && onResetFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={e => {
                  e.stopPropagation();
                  onResetFilters();
                }}
                className="mt-4 rounded-xl min-h-[36px] [@media(pointer:coarse)]:min-h-[44px]"
              >
                Reset Filters
              </Button>
            )}
          </div>
        )}

        {/* Floating Atlas Zoom & Fit HUD Bar */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-surface/95 backdrop-blur-sm border border-outline-variant/80 shadow-sm text-on-surface max-w-[calc(100%-1.5rem)]">
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              mapRef.current?.zoomOut({duration: 260});
            }}
            aria-label="Zoom out world map"
            title="Zoom out"
            className="min-w-[34px] min-h-[34px] [@media(pointer:coarse)]:min-w-[40px] [@media(pointer:coarse)]:min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <span
            data-testid="world-map-scale-readout"
            className="font-mono tabular-nums text-[11px] font-semibold px-2 text-center whitespace-nowrap"
          >
            {scaleLabel}
          </span>

          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              mapRef.current?.zoomIn({duration: 260});
            }}
            aria-label="Zoom in world map"
            title="Zoom in"
            className="min-w-[34px] min-h-[34px] [@media(pointer:coarse)]:min-w-[40px] [@media(pointer:coarse)]:min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              handleFitWorld();
            }}
            aria-label="Fit entire world"
            title="Fit entire world"
            className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/50 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ml-0.5"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Fit World</span>
          </button>
        </div>
      </div>

      {/* Cartographic Scale & OpenStreetMap / OpenFreeMap Attribution Footer */}
      <div className="z-20 px-4 py-2 border-t border-outline-variant/60 bg-surface-container-low/80 flex justify-between items-center gap-2 font-mono tabular-nums text-[10px] text-on-surface-variant uppercase tracking-widest">
        <span className="truncate">
          {uniqueCountryCount}{' '}
          {uniqueCountryCount === 1 ? 'Country' : 'Countries'} ·{' '}
          {filteredDetailPins.length}{' '}
          {filteredDetailPins.length === 1 ? 'Setting' : 'Settings'} (
          {uniqueBookCount} {uniqueBookCount === 1 ? 'book' : 'books'})
        </span>
        <span className="shrink-0 normal-case tracking-normal font-sans text-[11px]">
          <span className="hidden sm:inline">
            Map{' '}
            <a
              href="https://openfreemap.org"
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-outline-variant hover:text-on-surface"
            >
              OpenFreeMap
            </a>{' '}
            ·{' '}
          </span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-outline-variant hover:text-on-surface"
          >
            © OpenStreetMap
          </a>
        </span>
      </div>
    </div>
  );
}
