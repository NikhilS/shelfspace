import {type VisualizerStatusFilter} from '../../components/visualizer/visualizerFilters';
import {type Book, type GeoMacroRegion} from '../../types';

export type MapSemanticLevel = 'country' | 'detail';

export interface FlattenedLocationPin {
  book: Book;
  name: string;
  adminLevel: 'city' | 'state' | 'country' | 'region';
  countryCode: string;
  countryName: string;
  macroRegion: GeoMacroRegion;
  isNationwide?: boolean;
  sublocationNames?: readonly string[];
  rationale: string;
  lat: number;
  lng: number;
}

export interface MapCluster {
  id: string;
  center: {lat: number; lng: number};
  pins: FlattenedLocationPin[];
  semanticLevel?: MapSemanticLevel;
}

export type WorldMapMode = 'map' | 'heat';

export type WorldMapScope = 'earth' | 'fictional';

export type WorldMapStatusFilter = VisualizerStatusFilter;

export interface LiteraryCapitalSummary {
  name: string;
  countryCode: string;
  countryName: string;
  adminLevel: 'city' | 'state' | 'country' | 'region';
  uniqueBookCount: number;
  pinCount: number;
  lat: number;
  lng: number;
  pins: FlattenedLocationPin[];
}

export interface RegionalCoverageEntry {
  region: string;
  uniqueBookCount: number;
  sharePct: number;
}
