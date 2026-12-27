import {
  deriveArchivalClothHex,
  hashArchivalSeed,
} from '../../lib/archivalPalette';
import {buildResponsiveCoverUrl} from '../../lib/coverProxy';
import {toTitleCase} from '../../lib/utils';
import {type Book} from '../../types';
import {formatYear} from './valleyTypes';

const TEXTURE_W = 256;
const TEXTURE_H = 384;
const MAX_CACHED_BOOK_TEXTURES = 64;
const MAX_CACHED_ART_TEXTURES = 40;

interface MonographPaperTone {
  bg: string;
  ink: string;
  muted: string;
  accent: string;
  frame: string;
}

// Curated minimalist editorial bookcloth palettes echoing book(ish)'s Warm Archival Studio
const MONOGRAPH_PAPER_TONES: readonly MonographPaperTone[] = [
  {
    bg: '#FAF7F2',
    ink: '#1C1917',
    muted: '#6B6259',
    accent: '#9A3412',
    frame: 'rgba(28, 25, 23, 0.32)',
  },
  {
    bg: '#E8F0ED',
    ink: '#1C1917',
    muted: '#4B635B',
    accent: '#115E59',
    frame: 'rgba(17, 94, 89, 0.34)',
  },
  {
    bg: '#F4E5DC',
    ink: '#1C1917',
    muted: '#744D3D',
    accent: '#9A3412',
    frame: 'rgba(154, 52, 18, 0.34)',
  },
  {
    bg: '#231F1C',
    ink: '#FAF7F2',
    muted: '#BFB6AA',
    accent: '#FB923C',
    frame: 'rgba(250, 247, 242, 0.28)',
  },
  {
    bg: '#164542',
    ink: '#FAF7F2',
    muted: '#B5D2CE',
    accent: '#2DD4BF',
    frame: 'rgba(250, 247, 242, 0.28)',
  },
  {
    bg: '#9A3412',
    ink: '#FAF7F2',
    muted: '#F3D2C3',
    accent: '#FAF7F2',
    frame: 'rgba(250, 247, 242, 0.32)',
  },
];

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          const last = lines[lines.length - 1];
          lines[lines.length - 1] =
            last.length > 3 ? `${last.slice(0, -2)}…` : `${last}…`;
          return lines;
        }
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Paints a crisp minimalist editorial line-art monograph cover onto a 2:3 canvas.
 * Strictly adheres to Plus Jakarta Sans + JetBrains Mono (zero serif fonts).
 */
export function paintMonographBookCanvas(
  canvas: HTMLCanvasElement,
  book: Book,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  const seed = hashArchivalSeed(book.id || book.title);
  const tone = MONOGRAPH_PAPER_TONES[seed % MONOGRAPH_PAPER_TONES.length];
  const accent =
    tone.accent || deriveArchivalClothHex(book.title || book.id, book.author);

  // Clean flat matte archival stock
  ctx.fillStyle = tone.bg;
  ctx.fillRect(0, 0, TEXTURE_W, TEXTURE_H);

  // Crisp single monoline inset frame
  ctx.strokeStyle = tone.frame;
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, TEXTURE_W - 40, TEXTURE_H - 40);

  const year = book.temporalMetadata?.startYear;
  const yearLabel =
    typeof year === 'number'
      ? formatYear(year)
      : (book.publishedDate || '').slice(0, 4) || 'ARCHIVE';

  ctx.fillStyle = accent;
  ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(yearLabel.toUpperCase(), 34, 54);

  // Minimalist geometric monoline colophon mark (circle / arch / diamond)
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  const markKind = seed % 3;
  if (markKind === 0) {
    ctx.beginPath();
    ctx.arc(TEXTURE_W - 44, 48, 8, 0, Math.PI * 2);
    ctx.stroke();
  } else if (markKind === 1) {
    ctx.beginPath();
    ctx.moveTo(TEXTURE_W - 52, 54);
    ctx.arc(TEXTURE_W - 44, 54, 8, Math.PI, 0);
    ctx.closePath();
    ctx.stroke();
  } else {
    ctx.translate(TEXTURE_W - 44, 48);
    ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-6, -6, 12, 12);
  }
  ctx.restore();

  // Crisp horizontal rule
  ctx.fillStyle = tone.frame;
  ctx.fillRect(34, 70, TEXTURE_W - 68, 1.5);

  const titleText = toTitleCase(book.title || 'Untitled');
  ctx.fillStyle = tone.ink;
  ctx.font = '700 25px "Plus Jakarta Sans", "Manrope", sans-serif';
  const titleLines = wrapLines(ctx, titleText, TEXTURE_W - 68, 4);
  let cursorY = 122;
  for (const line of titleLines) {
    ctx.fillText(line, 34, cursorY);
    cursorY += 33;
  }

  if (book.author) {
    ctx.fillStyle = tone.muted;
    ctx.font = '500 16px "Manrope", sans-serif';
    const authorLines = wrapLines(
      ctx,
      toTitleCase(book.author),
      TEXTURE_W - 68,
      2,
    );
    let authorY = Math.max(cursorY + 20, 294);
    for (const line of authorLines) {
      ctx.fillText(line, 34, authorY);
      authorY += 23;
    }
  }

  // Minimal colophon bar
  ctx.fillStyle = accent;
  ctx.fillRect(34, TEXTURE_H - 40, 40, 2.5);
}

function paintArtworkBookCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW <= 0 || srcH <= 0) {
    return;
  }

  const targetRatio = TEXTURE_W / TEXTURE_H;
  const srcRatio = srcW / srcH;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcRatio > targetRatio) {
    sw = srcH * targetRatio;
    sx = (srcW - sw) * 0.5;
  } else {
    sh = srcW / targetRatio;
    sy = (srcH - sh) * 0.5;
  }

  ctx.clearRect(0, 0, TEXTURE_W, TEXTURE_H);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, TEXTURE_W, TEXTURE_H);

  const spineGrad = ctx.createLinearGradient(0, 0, 18, 0);
  spineGrad.addColorStop(0, 'rgba(0, 0, 0, 0.24)');
  spineGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0.22)');
  spineGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spineGrad;
  ctx.fillRect(0, 0, 18, TEXTURE_H);

  ctx.strokeStyle = 'rgba(28, 25, 23, 0.16)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, TEXTURE_W - 2, TEXTURE_H - 2);
}

function uploadSourceToWebGL2Texture(
  gl: WebGL2RenderingContext,
  texture: WebGLTexture,
  source: HTMLCanvasElement | HTMLImageElement,
  anisoExt: EXT_texture_filter_anisotropic | null,
  maxAniso: number,
): void {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    gl.LINEAR_MIPMAP_LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (anisoExt && maxAniso > 1) {
    gl.texParameterf(
      gl.TEXTURE_2D,
      anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(8, maxAniso),
    );
  }
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
}

interface CachedBookTextureEntry {
  texture: WebGLTexture;
  canvas: HTMLCanvasElement;
  lastUsed: number;
}

/**
 * Manages CORS-safe raw WebGL2 textures for sculpted hardcover exhibition books,
 * providing instant clothbound monograph fallbacks, mipmapped anisotropic filtering,
 * and LRU GPU memory eviction.
 */
export class ValleyCoverTextureManager {
  private readonly gl: WebGL2RenderingContext;
  private readonly anisoExt: EXT_texture_filter_anisotropic | null;
  private readonly maxAniso: number;
  private readonly cache = new Map<string, CachedBookTextureEntry>();
  private accessCounter = 0;
  private disposed = false;
  private readonly onTextureReady: () => void;

  constructor(gl: WebGL2RenderingContext, onTextureReady: () => void) {
    this.gl = gl;
    this.onTextureReady = onTextureReady;
    this.anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    this.maxAniso = this.anisoExt
      ? Number(
          gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1,
        )
      : 1;
  }

  getTextureForBook(book: Book): WebGLTexture | null {
    if (this.disposed) {
      return null;
    }
    const key = `${book.id}:${book.coverUrl || ''}`;
    const existing = this.cache.get(key);
    if (existing) {
      existing.lastUsed = ++this.accessCounter;
      return existing.texture;
    }

    this.evictIfNeeded();

    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE_W;
    canvas.height = TEXTURE_H;
    paintMonographBookCanvas(canvas, book);

    const texture = this.gl.createTexture();
    if (!texture) {
      return null;
    }
    uploadSourceToWebGL2Texture(
      this.gl,
      texture,
      canvas,
      this.anisoExt,
      this.maxAniso,
    );

    const entry: CachedBookTextureEntry = {
      texture,
      canvas,
      lastUsed: ++this.accessCounter,
    };
    this.cache.set(key, entry);

    const resolvedCoverUrl = buildResponsiveCoverUrl(book.coverUrl, 320);
    if (resolvedCoverUrl && typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (this.disposed || this.cache.get(key) !== entry) {
          return;
        }
        try {
          paintArtworkBookCanvas(entry.canvas, img);
          uploadSourceToWebGL2Texture(
            this.gl,
            entry.texture,
            entry.canvas,
            this.anisoExt,
            this.maxAniso,
          );
          this.onTextureReady();
        } catch {
          paintMonographBookCanvas(entry.canvas, book);
          uploadSourceToWebGL2Texture(
            this.gl,
            entry.texture,
            entry.canvas,
            this.anisoExt,
            this.maxAniso,
          );
        }
      };
      img.onerror = () => {
        // Silently retain the Warm Archival Studio clothbound monograph fallback
      };
      img.src = resolvedCoverUrl;
    }

    return texture;
  }

  private evictIfNeeded(): void {
    if (this.cache.size < MAX_CACHED_BOOK_TEXTURES) {
      return;
    }
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [k, v] of this.cache.entries()) {
      if (v.lastUsed < oldestTime) {
        oldestTime = v.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const evicted = this.cache.get(oldestKey);
      if (evicted) {
        this.gl.deleteTexture(evicted.texture);
      }
      this.cache.delete(oldestKey);
    }
  }

  disposeAll(): void {
    this.disposed = true;
    for (const entry of this.cache.values()) {
      this.gl.deleteTexture(entry.texture);
    }
    this.cache.clear();
  }
}

interface CachedArtTextureEntry {
  texture: WebGLTexture | null;
  loading: boolean;
  failed: boolean;
  lastUsed: number;
}

/**
 * Lazy-loads and LRU-caches WebGL2 textures for our 83 pre-generated museum-grade
 * Time Period x Region WebP illustrations (`/timeline-eras/*.webp`).
 */
export class ValleyBankArtTextureCache {
  private readonly gl: WebGL2RenderingContext;
  private readonly anisoExt: EXT_texture_filter_anisotropic | null;
  private readonly maxAniso: number;
  private readonly cache = new Map<string, CachedArtTextureEntry>();
  private accessCounter = 0;
  private disposed = false;
  private readonly onTextureReady: () => void;

  constructor(gl: WebGL2RenderingContext, onTextureReady: () => void) {
    this.gl = gl;
    this.onTextureReady = onTextureReady;
    this.anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    this.maxAniso = this.anisoExt
      ? Number(
          gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1,
        )
      : 1;
  }

  requestTexture(imageUrl: string): WebGLTexture | null {
    if (this.disposed || !imageUrl) {
      return null;
    }
    const existing = this.cache.get(imageUrl);
    if (existing) {
      existing.lastUsed = ++this.accessCounter;
      return existing.texture;
    }

    this.evictIfNeeded();

    const entry: CachedArtTextureEntry = {
      texture: null,
      loading: true,
      failed: false,
      lastUsed: ++this.accessCounter,
    };
    this.cache.set(imageUrl, entry);

    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (this.disposed || this.cache.get(imageUrl) !== entry) {
          return;
        }
        const tex = this.gl.createTexture();
        if (!tex) {
          entry.loading = false;
          entry.failed = true;
          return;
        }
        try {
          uploadSourceToWebGL2Texture(
            this.gl,
            tex,
            img,
            this.anisoExt,
            this.maxAniso,
          );
          entry.texture = tex;
          entry.loading = false;
          this.onTextureReady();
        } catch {
          this.gl.deleteTexture(tex);
          entry.loading = false;
          entry.failed = true;
        }
      };
      img.onerror = () => {
        if (this.cache.get(imageUrl) === entry) {
          entry.loading = false;
          entry.failed = true;
        }
      };
      img.src = imageUrl;
    }

    return null;
  }

  private evictIfNeeded(): void {
    if (this.cache.size < MAX_CACHED_ART_TEXTURES) {
      return;
    }
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [k, v] of this.cache.entries()) {
      if (!v.loading && v.lastUsed < oldestTime) {
        oldestTime = v.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const evicted = this.cache.get(oldestKey);
      if (evicted?.texture) {
        this.gl.deleteTexture(evicted.texture);
      }
      this.cache.delete(oldestKey);
    }
  }

  disposeAll(): void {
    this.disposed = true;
    for (const entry of this.cache.values()) {
      if (entry.texture) {
        this.gl.deleteTexture(entry.texture);
      }
    }
    this.cache.clear();
  }
}
