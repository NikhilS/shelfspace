import type {LibraryHeroStyle} from '../../../../../schemas/library';
import type {CoverAsset} from '../coverAssets';
import type {RawRgbImage, RenditionSpec} from '../renditions';
import {
  applyDuotoneToneMap,
  assignCoversToGrid,
  type CompositeGridOptions,
  compositeCoverGrid,
  computeSpectrumHuePosition,
  type CoverGridCell,
  type CoverGridPlan,
  type CoverGridPlanOptions,
  DUOTONE_BRAND_INKS,
  type DuotoneInkPair,
  type GridTilePlacement,
  isNeutralSpectrumCover,
  planFullBleedCoverGrid,
  renderCoverMosaic,
  renderDuotonePress,
  renderSpectrum,
  selectHueDiverseCovers,
  sortCoversBySpectrum,
  SPECTRUM_HUE_ORIGIN_DEGREES,
  SPECTRUM_MAX_NEUTRAL_FRACTION,
  SPECTRUM_NEUTRAL_SATURATION_THRESHOLD,
} from './gridRenderers';
import {
  computeCenterOutSlotOrder,
  GALLERY_TILT_ANGLE_DEGREES,
  planGalleryTiltPositions,
  renderGalleryTilt,
  renderSpotlight,
  type TiltCardPosition,
} from './spatialRenderers';

export type CoverBasedHeroStyle = Extract<
  LibraryHeroStyle,
  'cover_mosaic' | 'spectrum' | 'gallery_tilt' | 'spotlight' | 'duotone_press'
>;

export function isCoverBasedHeroStyle(
  style: LibraryHeroStyle,
): style is CoverBasedHeroStyle {
  switch (style) {
    case 'cover_mosaic':
    case 'spectrum':
    case 'gallery_tilt':
    case 'spotlight':
    case 'duotone_press':
      return true;
    case 'studio_poster':
    case 'ai_illustration':
      return false;
    default:
      return false;
  }
}

export function renderCoverHeroStyle(
  style: CoverBasedHeroStyle,
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
  seed: number,
): Promise<RawRgbImage> {
  switch (style) {
    case 'cover_mosaic':
      return renderCoverMosaic(covers, spec);
    case 'spectrum':
      return renderSpectrum(covers, spec);
    case 'gallery_tilt':
      return renderGalleryTilt(covers, spec);
    case 'spotlight':
      return renderSpotlight(covers, spec);
    case 'duotone_press':
      return renderDuotonePress(covers, spec, seed);
    default:
      return renderCoverMosaic(covers, spec);
  }
}

export {
  applyDuotoneToneMap,
  assignCoversToGrid,
  type CompositeGridOptions,
  compositeCoverGrid,
  computeCenterOutSlotOrder,
  computeSpectrumHuePosition,
  type CoverGridCell,
  type CoverGridPlan,
  type CoverGridPlanOptions,
  DUOTONE_BRAND_INKS,
  type DuotoneInkPair,
  GALLERY_TILT_ANGLE_DEGREES,
  type GridTilePlacement,
  isNeutralSpectrumCover,
  planFullBleedCoverGrid,
  planGalleryTiltPositions,
  renderCoverMosaic,
  renderDuotonePress,
  renderGalleryTilt,
  renderSpectrum,
  renderSpotlight,
  selectHueDiverseCovers,
  sortCoversBySpectrum,
  SPECTRUM_HUE_ORIGIN_DEGREES,
  SPECTRUM_MAX_NEUTRAL_FRACTION,
  SPECTRUM_NEUTRAL_SATURATION_THRESHOLD,
  type TiltCardPosition,
};
