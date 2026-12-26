import {type Book} from '../../types';

export interface FlattenedLocationPin {
  book: Book;
  name: string;
  adminLevel: 'city' | 'state' | 'country' | 'region';
  rationale: string;
  lat: number;
  lng: number;
}

export interface MapCluster {
  id: string;
  center: {lat: number; lng: number};
  pins: FlattenedLocationPin[];
}

export type WorldMapMode = 'map' | 'heat';

export type WorldMapScope = 'earth' | 'fictional';

export type WorldMapStatusFilter =
  'all' | 'reading' | 'finished' | 'want_to_read' | 'unread';

export interface LiteraryCapitalSummary {
  name: string;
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
