import {type Book} from '../../types';
import {
  type HistoricalEpochId,
  type HistoricalRegionId,
  type LandscapeBiomeId,
} from './eraArtCatalog';

export type TimelineFocusPreset = 'all' | 'bce' | 'modern';

export type TimelineGroupingScale = 'adaptive' | '1' | '5' | '20';

export interface TimelineCluster {
  key: number;
  label: string;
  books: Book[];
  minYear: number;
  maxYear: number;
  channelWidth: number;
  spanningBooks: Book[];
}

export interface ValleyBiomeBlend {
  mesaStep: number;
  alpineRidge: number;
  karstSpire: number;
  duneWave: number;
  terraceStep: number;
  deltaFlat: number;
  contourDensity: number;
  fertility: number;
  landTintLight: [number, number, number];
  landTintDark: [number, number, number];
  lushTintLight: [number, number, number];
  lushTintDark: [number, number, number];
  riverDeepLight: [number, number, number];
  riverMidLight: [number, number, number];
  riverDeepDark: [number, number, number];
  riverMidDark: [number, number, number];
}

export interface ValleySplineSample {
  s: number;
  arcLength: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  riverHalfWidth: number;
  yearEstimate: number;
  density: number;
  biome: ValleyBiomeBlend;
}

export interface ValleyBookSlot {
  id: string;
  book: Book;
  clusterKey: number;
  eraIndex: number;
  eraS: number;
  bookIndex: number;
  tier: 0 | 1;
  isHero: boolean;
  scale: number;
  x: number;
  yBase: number;
  z: number;
  yaw: number;
  bankSide: -1 | 1;
  startYear: number;
  endYear: number;
}

export interface ValleyBankArtSlot {
  id: string;
  clusterKey: number;
  eraIndex: number;
  eraS: number;
  artKey: string;
  imageUrl: string;
  caption: string;
  atmosphere: string;
  epoch: HistoricalEpochId;
  region: HistoricalRegionId;
  regionLabel: string;
  x: number;
  yBase: number;
  z: number;
  width: number;
  height: number;
  bankSide: -1 | 1;
  yaw: number;
}

export type LandscapePropKind =
  'cypress' | 'oak' | 'pine' | 'palm' | 'bamboo' | 'olive' | 'maple' | 'reed';

export interface ValleyLandscapeProp {
  kind: LandscapePropKind;
  tileIndex: number;
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  yaw: number;
  tintShift: number;
  swayPhase: number;
  biomeId: LandscapeBiomeId;
}

export interface ValleyEraNode {
  cluster: TimelineCluster;
  index: number;
  s: number;
  x: number;
  z: number;
  yBase: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  riverHalfWidth: number;
  bankSide: -1 | 1;
  artSide: -1 | 1;
  prominence: number;
  yearMid: number;
  epoch: HistoricalEpochId;
  region: HistoricalRegionId;
  biomeId: LandscapeBiomeId;
  biomeLabel: string;
  narrativeSummary: string;
  bankArt: ValleyBankArtSlot;
  bookSlots: ValleyBookSlot[];
  hiddenBookCount: number;
  finishedCount: number;
  readingCount: number;
}

export interface ValleyPoint3D {
  x: number;
  y: number;
  z: number;
}

export interface ValleySpanBridge {
  id: string;
  book: Book;
  bookTitle: string;
  author?: string;
  fromClusterKey: number;
  toClusterKey: number;
  fromEraIndex: number;
  toEraIndex: number;
  startYear: number;
  endYear: number;
  durationYears: number;
  apexHeight: number;
  points: ValleyPoint3D[];
}

export interface ValleyBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ValleyGeometry {
  samples: ValleySplineSample[];
  eraNodes: ValleyEraNode[];
  bankArtSlots: ValleyBankArtSlot[];
  bookSlots: ValleyBookSlot[];
  landscapeProps: ValleyLandscapeProp[];
  spanBridges: ValleySpanBridge[];
  bounds: ValleyBounds;
  totalArcLength: number;
  earliestYear: number | null;
  latestYear: number | null;
}

export interface ValleyCameraState {
  s: number;
  targetS: number;
  panX: number;
  targetPanX: number;
  zoom: number;
  targetZoom: number;
}

export interface ValleyCameraSnapshot {
  s: number;
  panX: number;
  zoom: number;
  focalYear: number | null;
  focalEraKey: number | null;
}

export type ValleyLodTierLabel =
  'Grand Panorama' | 'Valley Vista' | 'Riverbank' | 'Close Inspection';

export interface ValleyLodWeights {
  tier: 0 | 1 | 2 | 3;
  tierLabel: ValleyLodTierLabel;
  eraLabelOpacity: number;
  coverLift: number;
  coverOpacity: number;
  detailLabelOpacity: number;
}

export interface ProjectedEraMarker {
  clusterKey: number;
  eraIndex: number;
  screenX: number;
  screenY: number;
  bankSide: -1 | 1;
  visible: boolean;
  depth: number;
}

export interface ProjectedBookMarker {
  slotId: string;
  bookId: string;
  clusterKey: number;
  screenX: number;
  screenY: number;
  visible: boolean;
  depth: number;
}

export interface ProjectedMarginTick {
  key: string;
  yearLabel: string;
  screenY: number;
  isMajor: boolean;
  bookCount: number;
  isFocal: boolean;
}

export interface ValleyThemePalette {
  isDark: boolean;
  backgroundHex: string;
  paperValleyHex: string;
  paperMidHex: string;
  paperCrestHex: string;
  paperWarmTintHex: string;
  paperCoolTintHex: string;
  contourInkHex: string;
  contourRimHex: string;
  riverDeepHex: string;
  riverMidHex: string;
  riverShallowHex: string;
  riverBankInkHex: string;
  accentTerracottaHex: string;
  accentSoftHex: string;
  fogHex: string;
  shadowHex: string;
}

export function formatYear(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}
