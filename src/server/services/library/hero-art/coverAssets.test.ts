// @vitest-environment node
import sharp from 'sharp';
import {describe, expect, it} from 'vitest';
import {
  analyzeCoverBuffer,
  collectVerifiedCovers,
  GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH,
  upgradeCatalogCoverUrl,
} from './coverAssets';

/** Generates a synthetic multi-hue textured cover JPEG that passes all quality gates. */
export async function makeSyntheticCoverBuffer(options: {
  width?: number;
  height?: number;
  baseHueDeg?: number;
  saturation?: number;
}): Promise<Buffer> {
  const width = options.width ?? 240;
  const height = options.height ?? 360;
  const hue = options.baseHueDeg ?? 20;
  const sat = options.saturation ?? 0.78;
  const raw = Buffer.allocUnsafe(width * height * 3);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      const hShift = (hue + (x / width) * 26 + ((y * 7) % 13)) % 360;
      const light = 0.22 + 0.56 * (y / height) + ((x * 17 + y * 31) % 19) / 190;
      const c = (1 - Math.abs(2 * Math.min(0.92, light) - 1)) * sat;
      const hp = hShift / 60;
      const xVal = c * (1 - Math.abs((hp % 2) - 1));
      let r1 = 0;
      let g1 = 0;
      let b1 = 0;
      if (hp < 1) {
        r1 = c;
        g1 = xVal;
      } else if (hp < 2) {
        r1 = xVal;
        g1 = c;
      } else if (hp < 3) {
        g1 = c;
        b1 = xVal;
      } else if (hp < 4) {
        g1 = xVal;
        b1 = c;
      } else if (hp < 5) {
        r1 = xVal;
        b1 = c;
      } else {
        r1 = c;
        b1 = xVal;
      }
      const m = Math.min(0.92, light) - c / 2;
      raw[idx] = Math.max(0, Math.min(255, Math.round((r1 + m) * 255)));
      raw[idx + 1] = Math.max(0, Math.min(255, Math.round((g1 + m) * 255)));
      raw[idx + 2] = Math.max(0, Math.min(255, Math.round((b1 + m) * 255)));
    }
  }

  return sharp(raw, {raw: {width, height, channels: 3}})
    .jpeg({quality: 92})
    .toBuffer();
}

describe('coverAssets quality gate', () => {
  it('upgrades catalog URLs to HTTPS high-res endpoints without edge curl', () => {
    expect(
      upgradeCatalogCoverUrl(
        'http://books.google.com/books/content?id=123&printsec=frontcover&zoom=2&edge=curl',
      ),
    ).toBe(
      'https://books.google.com/books/content?id=123&printsec=frontcover&zoom=1',
    );
    expect(
      upgradeCatalogCoverUrl('http://covers.openlibrary.org/b/id/999-M.jpg'),
    ).toBe('https://covers.openlibrary.org/b/id/999-L.jpg');
  });

  it('accepts genuine textured covers and extracts accurate perceptual key hue', async () => {
    const crimsonBuf = await makeSyntheticCoverBuffer({baseHueDeg: 5});
    const asset = await analyzeCoverBuffer(
      'https://covers.example.com/crimson.jpg',
      crimsonBuf,
    );
    expect(asset).not.toBeNull();
    expect(asset?.width).toBe(240);
    expect(asset?.height).toBe(360);
    expect(asset?.keyHsl.s).toBeGreaterThan(0.4);
  });

  it('rejects tiny thumbnails, wrong aspect ratios, flat boxes, low-color stock text frames, and 9103-byte placeholders', async () => {
    const tiny = await makeSyntheticCoverBuffer({width: 120, height: 180});
    expect(
      await analyzeCoverBuffer('https://covers.example.com/tiny.jpg', tiny),
    ).toBeNull();

    const wideBanner = await makeSyntheticCoverBuffer({
      width: 500,
      height: 260,
    });
    expect(
      await analyzeCoverBuffer(
        'https://covers.example.com/wide.jpg',
        wideBanner,
      ),
    ).toBeNull();

    const flat = await sharp({
      create: {width: 240, height: 360, channels: 3, background: '#7ce0c3'},
    })
      .png({compressionLevel: 0})
      .toBuffer();
    expect(
      await analyzeCoverBuffer('https://covers.example.com/flat.png', flat),
    ).toBeNull();

    const twoColorSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="360"><rect width="240" height="360" fill="#7ce0c3"/><rect x="40" y="150" width="160" height="60" fill="#183028"/></svg>',
    );
    const stockPlaceholder = await sharp(twoColorSvg)
      .png({compressionLevel: 0})
      .toBuffer();
    expect(
      await analyzeCoverBuffer(
        'https://covers.example.com/coming-soon.png',
        stockPlaceholder,
      ),
    ).toBeNull();

    const exactGooglePlaceholder = Buffer.alloc(
      GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH,
      0x42,
    );
    expect(
      await analyzeCoverBuffer(
        'https://covers.example.com/gbs.jpg',
        exactGooglePlaceholder,
      ),
    ).toBeNull();
  });

  it('evicts both copies when two distinct book URLs serve byte-identical publisher placeholder graphics', async () => {
    const sharedPlaceholderBuf = await makeSyntheticCoverBuffer({
      baseHueDeg: 140,
    });
    const realBufA = await makeSyntheticCoverBuffer({baseHueDeg: 25});
    const realBufB = await makeSyntheticCoverBuffer({baseHueDeg: 220});

    const bufferByUrl: Record<string, Buffer> = {
      'https://publisher.example.com/isbn1.jpg': sharedPlaceholderBuf,
      'https://publisher.example.com/isbn2.jpg': sharedPlaceholderBuf,
      'https://publisher.example.com/real-a.jpg': realBufA,
      'https://publisher.example.com/real-b.jpg': realBufB,
    };

    const candidates = Object.keys(bufferByUrl).map(coverUrl => ({coverUrl}));
    const verified = await collectVerifiedCovers(candidates, 4, async url =>
      analyzeCoverBuffer(url, bufferByUrl[url]),
    );

    expect(verified.map(v => v.asset.url)).toEqual([
      'https://publisher.example.com/real-a.jpg',
      'https://publisher.example.com/real-b.jpg',
    ]);
  });
});
