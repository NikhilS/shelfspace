import type React from 'react';
import {type TimelineCluster, formatYear} from './TimelineControls';
import {
  type computeRiverGeometry,
  TimelineEraMarker,
} from './TimelineEraMarker';
import type {ChronologicalGapMarker} from './timelineMath';

export interface TimelineRiverCanvasProps {
  clusters: TimelineCluster[];
  riverGeometry: ReturnType<typeof computeRiverGeometry>;
  chronologicalGaps?: ChronologicalGapMarker[];
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  activeSpanArcId?: string | null;
  onSelectCluster: (key: number | null) => void;
  onHoverCluster: (key: number | null) => void;
  onSelectSpanArc?: (arcId: string, clusterKey: number) => void;
  stageContainerRef: React.RefObject<HTMLDivElement | null>;
}

export function TimelineRiverCanvas({
  clusters,
  riverGeometry,
  chronologicalGaps = [],
  selectedClusterKey,
  hoveredClusterKey,
  activeSpanArcId = null,
  onSelectCluster,
  onHoverCluster,
  onSelectSpanArc,
  stageContainerRef,
}: TimelineRiverCanvasProps) {
  const gapByAfterKey = new Map<number, ChronologicalGapMarker>();
  for (const gap of chronologicalGaps) {
    gapByAfterKey.set(gap.afterClusterKey, gap);
  }

  return (
    <div
      ref={stageContainerRef}
      className="relative w-full"
      style={{height: `${riverGeometry.totalHeight}px`}}
    >
      <svg
        viewBox={`0 0 ${riverGeometry.W} ${riverGeometry.totalHeight}`}
        className="block absolute inset-0 w-full h-full pointer-events-none select-none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id="alluvialValleyGrad"
            x1="0%"
            y1="0%"
            x2="100%"
            y2="100%"
          >
            <stop
              offset="0%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.06"
            />
            <stop
              offset="50%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.1"
            />
            <stop
              offset="100%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.08"
            />
          </linearGradient>

          <linearGradient
            id="shallowShoalGrad"
            x1="0%"
            y1="0%"
            x2="0%"
            y2="100%"
          >
            <stop
              offset="0%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.16"
            />
            <stop
              offset="50%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.22"
            />
            <stop
              offset="100%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.26"
            />
          </linearGradient>

          <linearGradient id="midChannelGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop
              offset="0%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.22"
            />
            <stop
              offset="50%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.28"
            />
            <stop
              offset="100%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.34"
            />
          </linearGradient>

          <linearGradient
            id="deepThalwegGrad"
            x1="0%"
            y1="0%"
            x2="0%"
            y2="100%"
          >
            <stop
              offset="0%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.26"
            />
            <stop
              offset="100%"
              stopColor="var(--color-atlas)"
              stopOpacity="0.36"
            />
          </linearGradient>
        </defs>

        <path
          d={riverGeometry.alluvialValleyPath}
          fill="url(#alluvialValleyGrad)"
          stroke="var(--color-atlas)"
          strokeOpacity="0.18"
          strokeWidth="1"
        />

        <path
          d={riverGeometry.riparianMarshPath}
          fill="var(--color-atlas)"
          fillOpacity="0.08"
          stroke="var(--color-atlas)"
          strokeOpacity="0.2"
          strokeWidth="0.9"
        />

        {riverGeometry.tributaries.map(creek => {
          const isHighlighted =
            selectedClusterKey === creek.clusterKey ||
            hoveredClusterKey === creek.clusterKey;
          return (
            <g key={creek.id}>
              <path
                d={creek.ribbonPath}
                fill="url(#shallowShoalGrad)"
                stroke="var(--color-atlas)"
                strokeOpacity={isHighlighted ? '0.55' : '0.32'}
                strokeWidth="1"
              />
              <path
                d={creek.waterLinePath}
                fill="none"
                stroke="var(--color-atlas)"
                strokeOpacity={isHighlighted ? '0.45' : '0.22'}
                strokeWidth="0.8"
              />
            </g>
          );
        })}

        <path
          d={riverGeometry.shallowShoalPath}
          fill="url(#shallowShoalGrad)"
          stroke="var(--color-atlas)"
          strokeOpacity="0.48"
          strokeWidth="1.25"
        />

        <path
          d={riverGeometry.waterLinePortPath}
          fill="none"
          stroke="var(--color-atlas)"
          strokeOpacity="0.24"
          strokeWidth="0.75"
        />
        <path
          d={riverGeometry.waterLineStarboardPath}
          fill="none"
          stroke="var(--color-atlas)"
          strokeOpacity="0.24"
          strokeWidth="0.75"
        />

        <path d={riverGeometry.midChannelPath} fill="url(#midChannelGrad)" />

        <path d={riverGeometry.deepThalwegPath} fill="url(#deepThalwegGrad)" />

        {riverGeometry.islands.map(island => (
          <g key={island.id}>
            <path
              d={island.outerPath}
              fill="var(--color-surface-container-low)"
              fillOpacity="0.92"
              stroke="var(--color-atlas)"
              strokeOpacity="0.42"
              strokeWidth="1"
            />
            <path
              d={island.innerVegPath}
              fill="var(--color-atlas)"
              fillOpacity="0.2"
              stroke="var(--color-atlas)"
              strokeOpacity="0.32"
              strokeWidth="0.75"
            />
          </g>
        ))}

        {riverGeometry.spanArcs.map(arc => {
          const parentCluster = clusters[arc.fromClusterIndex];
          const isHighlighted =
            activeSpanArcId === arc.id ||
            (parentCluster &&
              (selectedClusterKey === parentCluster.key ||
                hoveredClusterKey === parentCluster.key));

          return (
            <g key={arc.id}>
              <path
                d={arc.pathD}
                fill="none"
                stroke="var(--color-atlas)"
                strokeOpacity={isHighlighted ? '0.88' : '0.35'}
                strokeWidth={isHighlighted ? '2.2' : '1.15'}
                strokeDasharray="3 4"
              />
              <circle
                cx={arc.midX}
                cy={arc.midY}
                r={isHighlighted ? 4.5 : 3}
                fill="var(--color-atlas)"
                fillOpacity={isHighlighted ? '0.92' : '0.48'}
              />
            </g>
          );
        })}

        {riverGeometry.bendNodes.map(node => {
          const isSelected = selectedClusterKey === node.cluster.key;
          const isHovered = hoveredClusterKey === node.cluster.key;
          const active = isSelected || isHovered;
          const dockAnchorX = node.isRightApex
            ? riverGeometry.W * 0.56
            : riverGeometry.W * 0.44;

          return (
            <g key={`svg-bend-${node.cluster.key}`}>
              <circle
                cx={node.x}
                cy={node.y}
                r={node.width * 0.48}
                fill="none"
                stroke="var(--color-atlas)"
                strokeOpacity={active ? '0.52' : '0.22'}
                strokeWidth={active ? '1.4' : '0.9'}
              />
              <line
                x1={node.x}
                y1={node.y}
                x2={dockAnchorX}
                y2={node.y}
                stroke="var(--color-atlas)"
                strokeOpacity={active ? '0.55' : '0.25'}
                strokeWidth={active ? '1.5' : '1'}
              />
            </g>
          );
        })}
      </svg>

      {/* Honest Chronological Gap Markers between non-adjacent bends */}
      {riverGeometry.bendNodes.map((node, idx) => {
        const nextNode = riverGeometry.bendNodes[idx + 1];
        if (!nextNode) {
          return null;
        }
        const gap = gapByAfterKey.get(node.cluster.key);
        if (!gap) {
          return null;
        }
        const midY = Math.round((node.y + nextNode.y) * 0.5);
        return (
          <div
            key={`gap-${gap.afterClusterKey}-${gap.beforeClusterKey}`}
            style={{top: `${midY}px`}}
            data-testid="timeline-gap-marker"
            className="pointer-events-none absolute inset-x-0 -translate-y-1/2 flex justify-center z-10"
          >
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-surface/95 border border-outline-variant/65 text-[10px] font-mono tabular-nums text-on-surface-variant shadow-2xs">
              <span aria-hidden="true">···</span>
              <span>{gap.gapYears.toLocaleString()} yr gap</span>
              <span aria-hidden="true">···</span>
            </span>
          </div>
        );
      })}

      {/* Interactive Multi-Era Span Arc Callout Nodes */}
      {riverGeometry.spanArcs.map(arc => {
        const parentCluster = clusters[arc.fromClusterIndex];
        if (!parentCluster) {
          return null;
        }
        const isHighlighted =
          activeSpanArcId === arc.id ||
          selectedClusterKey === parentCluster.key ||
          hoveredClusterKey === parentCluster.key;
        const leftPct = (arc.midX / riverGeometry.W) * 100;

        return (
          <button
            key={`arc-callout-${arc.id}`}
            type="button"
            style={{
              left: `${leftPct}%`,
              top: `${arc.midY}px`,
            }}
            onClick={() => {
              if (onSelectSpanArc) {
                onSelectSpanArc(arc.id, parentCluster.key);
              } else {
                onSelectCluster(parentCluster.key);
              }
            }}
            onMouseEnter={() => onHoverCluster(parentCluster.key)}
            onMouseLeave={() => onHoverCluster(null)}
            title={`${arc.bookTitle}: ${formatYear(arc.startYear)} – ${formatYear(arc.endYear)} (${arc.durationYears} yrs)`}
            aria-label={`Multi-era span: ${arc.bookTitle}, ${formatYear(arc.startYear)} to ${formatYear(arc.endYear)}`}
            className={`hidden sm:inline-flex items-center gap-1 absolute -translate-x-1/2 -translate-y-1/2 z-20 px-2 py-0.5 rounded-full text-[10px] font-mono tabular-nums border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-atlas/50 ${
              isHighlighted
                ? 'bg-atlas text-on-atlas border-atlas shadow-xs'
                : 'bg-surface/95 text-atlas border-atlas/45 hover:border-atlas'
            }`}
          >
            <span className="font-sans font-semibold max-w-[110px] truncate">
              {arc.bookTitle}
            </span>
            <span>· {arc.durationYears}y</span>
          </button>
        );
      })}

      {riverGeometry.bendNodes.map(node => (
        <TimelineEraMarker
          key={node.cluster.key}
          node={node}
          stageWidth={riverGeometry.W}
          selectedClusterKey={selectedClusterKey}
          hoveredClusterKey={hoveredClusterKey}
          onSelectCluster={onSelectCluster}
          onHoverCluster={onHoverCluster}
        />
      ))}
    </div>
  );
}
