import React from 'react';
import {TimelineCluster} from './TimelineControls';
import {computeRiverGeometry, TimelineEraMarker} from './TimelineEraMarker';

export interface TimelineRiverCanvasProps {
  clusters: TimelineCluster[];
  riverGeometry: ReturnType<typeof computeRiverGeometry>;
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  onSelectCluster: (key: number | null) => void;
  onHoverCluster: (key: number | null) => void;
  stageContainerRef: React.RefObject<HTMLDivElement | null>;
}

export function TimelineRiverCanvas({
  clusters,
  riverGeometry,
  selectedClusterKey,
  hoveredClusterKey,
  onSelectCluster,
  onHoverCluster,
  stageContainerRef,
}: TimelineRiverCanvasProps) {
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
            parentCluster &&
            (selectedClusterKey === parentCluster.key ||
              hoveredClusterKey === parentCluster.key);

          return (
            <g key={arc.id}>
              <path
                d={arc.pathD}
                fill="none"
                stroke="var(--color-atlas)"
                strokeOpacity={isHighlighted ? '0.75' : '0.32'}
                strokeWidth={isHighlighted ? '1.8' : '1.15'}
                strokeDasharray="3 4"
              />
              <circle
                cx={arc.midX}
                cy={arc.midY}
                r={isHighlighted ? 4 : 2.8}
                fill="var(--color-atlas)"
                fillOpacity={isHighlighted ? '0.85' : '0.45'}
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
