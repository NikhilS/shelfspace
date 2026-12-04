export interface SpineCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  rotate90Ccw: boolean;
  targetWidth: number;
  targetHeight: number;
}

const MIN_SPINE_SHORT_EDGE_PX = 10;
const MIN_SPINE_LONG_EDGE_PX = 56;
const MIN_SPINE_ELONGATION_RATIO = 1.45;
const MAX_TARGET_SPINE_HEIGHT_PX = 320;
const MIN_TARGET_SPINE_WIDTH_PX = 20;
const MAX_TARGET_SPINE_WIDTH_PX = 68;
const MAX_ENCODED_SPINE_DATA_URI_LENGTH = 36_000;

/**
 * Computes a validated, inward-trimmed source crop rectangle and upright output
 * dimensions from a Gemini Vision normalized `[ymin, xmin, ymax, xmax]` (`0..1000`)
 * bounding box. Rejects face-out covers, square regions, and low-resolution slivers.
 */
export function computeSpineCropRect(
  box2d: readonly number[] | undefined,
  orientation: string | undefined,
  imgWidth: number,
  imgHeight: number,
): SpineCropRect | null {
  if (
    !box2d ||
    box2d.length !== 4 ||
    orientation === 'cover' ||
    !Number.isFinite(imgWidth) ||
    !Number.isFinite(imgHeight) ||
    imgWidth <= 0 ||
    imgHeight <= 0
  ) {
    return null;
  }

  const [rawYmin, rawXmin, rawYmax, rawXmax] = box2d;
  if (
    !Number.isFinite(rawYmin) ||
    !Number.isFinite(rawXmin) ||
    !Number.isFinite(rawYmax) ||
    !Number.isFinite(rawXmax)
  ) {
    return null;
  }

  const ymin = Math.max(0, Math.min(1000, rawYmin));
  const xmin = Math.max(0, Math.min(1000, rawXmin));
  const ymax = Math.max(0, Math.min(1000, rawYmax));
  const xmax = Math.max(0, Math.min(1000, rawXmax));

  if (ymax <= ymin || xmax <= xmin) {
    return null;
  }

  const rawX = (xmin / 1000) * imgWidth;
  const rawY = (ymin / 1000) * imgHeight;
  const rawW = ((xmax - xmin) / 1000) * imgWidth;
  const rawH = ((ymax - ymin) / 1000) * imgHeight;

  const isHorizontal =
    orientation === 'horizontal' ||
    (orientation !== 'vertical' && rawW > rawH * MIN_SPINE_ELONGATION_RATIO);

  const longEdge = isHorizontal ? rawW : rawH;
  const shortEdge = isHorizontal ? rawH : rawW;

  if (
    shortEdge < MIN_SPINE_SHORT_EDGE_PX ||
    longEdge < MIN_SPINE_LONG_EDGE_PX ||
    longEdge / shortEdge < MIN_SPINE_ELONGATION_RATIO
  ) {
    return null;
  }

  // Subtle inward trim (2.5% short axis, 1% long axis) to prevent adjacent spine bleed
  const trimX = rawW * (isHorizontal ? 0.01 : 0.025);
  const trimY = rawH * (isHorizontal ? 0.025 : 0.01);

  const sx = Math.max(0, Math.round(rawX + trimX));
  const sy = Math.max(0, Math.round(rawY + trimY));
  const sw = Math.max(1, Math.min(imgWidth - sx, Math.round(rawW - trimX * 2)));
  const sh = Math.max(
    1,
    Math.min(imgHeight - sy, Math.round(rawH - trimY * 2)),
  );

  const uprightSourceHeight = isHorizontal ? sw : sh;
  const uprightSourceWidth = isHorizontal ? sh : sw;

  const scale = Math.min(1, MAX_TARGET_SPINE_HEIGHT_PX / uprightSourceHeight);
  const targetHeight = Math.max(64, Math.round(uprightSourceHeight * scale));
  const proportionalWidth = Math.round(uprightSourceWidth * scale);
  const targetWidth = Math.max(
    MIN_TARGET_SPINE_WIDTH_PX,
    Math.min(MAX_TARGET_SPINE_WIDTH_PX, proportionalWidth),
  );

  return {
    sx,
    sy,
    sw,
    sh,
    rotate90Ccw: isHorizontal,
    targetWidth,
    targetHeight,
  };
}

function loadShelfBitmap(dataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function encodeCanvasCompact(canvas: HTMLCanvasElement): string | undefined {
  try {
    const webp = canvas.toDataURL('image/webp', 0.78);
    if (
      webp.startsWith('data:image/webp;base64,') &&
      webp.length <= MAX_ENCODED_SPINE_DATA_URI_LENGTH
    ) {
      return webp;
    }
    const jpeg = canvas.toDataURL('image/jpeg', 0.78);
    if (
      jpeg.startsWith('data:image/jpeg;base64,') &&
      jpeg.length <= MAX_ENCODED_SPINE_DATA_URI_LENGTH
    ) {
      return jpeg;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Crops real physical book spines from a captured bookshelf photo using the 2D
 * bounding boxes returned by `extractBooksFromImage`, rotating horizontally stacked
 * spines upright and encoding compact WebP/JPEG data URIs (`~4-10 KB` each).
 */
export async function attachCroppedSpinesFromShelfImage<
  BookItem extends {
    title: string;
    author: string;
    spineBox2d?: readonly number[];
    spineOrientation?: string;
  },
>(
  base64Image: string,
  books: BookItem[],
): Promise<Array<BookItem & {spineImageUrl?: string}>> {
  if (
    !base64Image ||
    books.length === 0 ||
    typeof document === 'undefined' ||
    !books.some(b => Array.isArray(b.spineBox2d) && b.spineBox2d.length === 4)
  ) {
    return books;
  }

  const normalizedSrc = base64Image.startsWith('data:')
    ? base64Image
    : `data:image/jpeg;base64,${base64Image}`;
  const img = await loadShelfBitmap(normalizedSrc);
  if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return books;
  }

  return books.map(book => {
    const rect = computeSpineCropRect(
      book.spineBox2d,
      book.spineOrientation,
      img.naturalWidth,
      img.naturalHeight,
    );
    if (!rect) {
      return book;
    }

    const canvas = document.createElement('canvas');
    canvas.width = rect.targetWidth;
    canvas.height = rect.targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return book;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (rect.rotate90Ccw) {
      ctx.save();
      ctx.translate(0, rect.targetHeight);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(
        img,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        0,
        0,
        rect.targetHeight,
        rect.targetWidth,
      );
      ctx.restore();
    } else {
      ctx.drawImage(
        img,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        0,
        0,
        rect.targetWidth,
        rect.targetHeight,
      );
    }

    const spineImageUrl = encodeCanvasCompact(canvas);
    if (!spineImageUrl) {
      return book;
    }
    return {
      ...book,
      spineImageUrl,
    };
  });
}
