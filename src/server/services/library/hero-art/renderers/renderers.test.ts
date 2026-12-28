// @vitest-environment node
import {beforeAll, describe, expect, it} from 'vitest';
import {analyzeCoverBuffer, type CoverAsset} from '../coverAssets';
import {makeSyntheticCoverBuffer} from '../coverAssets.test';
import {
  buildHeroPlaceholder,
  encodeRenditionWebp,
  getRenditionSpec,
  rawToSharp,
} from '../renditions';
import {
  computeSpectrumHuePosition,
  type CoverBasedHeroStyle,
  isNeutralSpectrumCover,
  renderCoverHeroStyle,
  selectHueDiverseCovers,
  sortCoversBySpectrum,
} from './index';

describe('hero-art cover renderers', () => {
  const coverFixtures: CoverAsset[] = [];

  beforeAll(async () => {
    for (let i = 0; i < 24; i++) {
      const hue = (i * 15) % 360;
      const saturation = i >= 21 ? 0.04 : 0.8;
      const buf = await makeSyntheticCoverBuffer({
        baseHueDeg: hue,
        saturation,
      });
      const asset = await analyzeCoverBuffer(
        `https://covers.example.com/fixture-${i}.jpg`,
        buf,
      );
      if (asset) {
        coverFixtures.push(asset);
      }
    }
  });

  it('orders Spectrum covers monotonically around the hue wheel and pools neutrals at the right edge', () => {
    const selected = selectHueDiverseCovers(
      coverFixtures.map(asset => ({asset})),
      18,
    );
    const ordered = sortCoversBySpectrum(selected.map(s => s.asset));

    let sawNeutral = false;
    let prevHuePos = -1;
    for (const cover of ordered) {
      if (isNeutralSpectrumCover(cover)) {
        sawNeutral = true;
      } else {
        expect(sawNeutral).toBe(false);
        const pos = computeSpectrumHuePosition(cover);
        expect(pos).toBeGreaterThanOrEqual(prevHuePos);
        prevHuePos = pos;
      }
    }
  });

  it('renders all 5 cover styles at exact rendition dimensions, full-bleed edge-to-edge, and byte-deterministically', async () => {
    const styles: CoverBasedHeroStyle[] = [
      'cover_mosaic',
      'spectrum',
      'gallery_tilt',
      'spotlight',
      'duotone_press',
    ];
    const compactSpec = getRenditionSpec('compact');

    for (const style of styles) {
      const renderedA = await renderCoverHeroStyle(
        style,
        coverFixtures,
        compactSpec,
        4242,
      );
      const renderedB = await renderCoverHeroStyle(
        style,
        coverFixtures,
        compactSpec,
        4242,
      );

      expect(renderedA.width).toBe(compactSpec.width);
      expect(renderedA.height).toBe(compactSpec.height);
      expect(renderedA.channels).toBe(3);
      expect(renderedA.data.equals(renderedB.data)).toBe(true);

      const stats = await rawToSharp(renderedA).stats();
      const meanStdev =
        stats.channels.reduce((acc, ch) => acc + ch.stdev, 0) / 3;
      expect(meanStdev).toBeGreaterThan(15);

      const webp = await encodeRenditionWebp(renderedA);
      expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');
    }

    const placeholder = await buildHeroPlaceholder(
      await renderCoverHeroStyle(
        'spotlight',
        coverFixtures.slice(0, 5),
        getRenditionSpec('panorama'),
        99,
      ),
    );
    expect(placeholder.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(placeholder.lqip).toMatch(/^data:image\/webp;base64,/);
  }, 30_000);
});
