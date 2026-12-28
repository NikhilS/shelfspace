import {BUNDLED_STUDIO_POSTERS} from '../../../../constants/heroDefaults';
import {
  DEFAULT_HERO_STYLE,
  HERO_BUNDLED_POSTER_COUNT,
  hashHeroSeed,
  normalizeBundledPosterIndex,
} from '../../../../constants/heroStyles';
import type {LibraryHeroConfig} from '../../../../schemas/library';

/**
 * Builds the zero-cost default `LibraryHeroConfig` for newly created libraries:
 * a deterministic bundled Studio Poster with inline LQIP placeholder.
 */
export function buildDefaultHeroConfig(
  seedInput: string,
  renderedAt = new Date().toISOString(),
): LibraryHeroConfig {
  const seed = hashHeroSeed(seedInput);
  const bundledIndex = normalizeBundledPosterIndex(seed);
  const poster = BUNDLED_STUDIO_POSTERS[bundledIndex];

  return {
    style: DEFAULT_HERO_STYLE,
    seed,
    source: 'bundled',
    bundledIndex,
    ...(poster ? {placeholder: poster.placeholder} : {}),
    featured: [],
    renderedAt,
  };
}

export function advanceBundledPosterIndex(current: number | undefined): number {
  const base = typeof current === 'number' ? current : -1;
  return normalizeBundledPosterIndex(base + 1) % HERO_BUNDLED_POSTER_COUNT;
}
