import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type {HeroRenditionKey} from '../../../../schemas/library';
import {serverLogger} from '../../../logging/logger';
import {RENDITION_SPECS, type RawRgbImage, sharpToRawRgb} from './renditions';

export type IllustratedHeroStyle = 'studio_poster' | 'ai_illustration';

export interface IllustrationThemeContext {
  libraryName: string;
  genres: string[];
  regions: string[];
  customMotifHint?: string;
}

export interface InlineImageReference {
  data: string;
  mimeType: string;
}

function sanitizePromptToken(value: string): string {
  return value
    .replace(/["'`\n\r]/g, '')
    .trim()
    .slice(0, 80);
}

const PANORAMIC_COMPOSITION_RULES =
  'Composition: ultra-wide full-bleed panoramic banner. Place the primary focal motif within the central third and slightly above vertical center (~42% from top); keep the bottom quarter calm and uncluttered; let flat color fields, horizons, and background geometry bleed seamlessly off all four edges so 3:1, 16:9, and 4:3 crops feel intentional with zero frame borders.';

const STRICT_NO_TEXT_RULES =
  'CRITICAL: Purely visual artwork—strictly no text, no letters, no numbers, no words, no signage, no book-spine typography, no watermarks, and no signatures anywhere.';

export function buildStudioPosterPrompt(
  context: IllustrationThemeContext,
): string {
  const genres = context.genres
    .map(sanitizePromptToken)
    .filter(Boolean)
    .slice(0, 4);
  const regions = context.regions
    .map(sanitizePromptToken)
    .filter(Boolean)
    .slice(0, 3);
  const customHint = context.customMotifHint
    ? sanitizePromptToken(context.customMotifHint)
    : '';

  const subjectDirective = customHint
    ? `Center the poster around one bold, oversized iconic motif: ${customHint}.`
    : genres.length > 0 || regions.length > 0
      ? `Invent one bold, oversized, immediately recognizable iconic motif (or a tight harmonic pair) inspired by this personal library's shelves: ${genres.join(', ') || 'literature'}${regions.length > 0 ? `, with subtle visual nods to ${regions.join(', ')}` : ''}.`
      : 'Center the poster around one bold, oversized iconic reading motif (such as an architectural reading lamp casting a warm cone over an open folio, or monolithic stacked volumes beneath a terracotta sun).';

  return [
    'Bold minimalist mid-century modern editorial poster illustration in the Warm Archival Studio house style.',
    'Flat graphic cut-out shapes with razor-crisp edges and a strictly disciplined 4-ink palette: warm archival paper cream #FAF7F2, deep archival ink #1C1917, terracotta bronze #9A3412, vivid ember #EA580C, plus at most one small jewel accent of forest ink #047857.',
    'Sweeping flat color fields running off every edge, confident thick monoline ink linework, dramatic scale contrast, generous negative space, high visual impact that pops immediately, and tactile risograph print grain.',
    subjectDirective,
    PANORAMIC_COMPOSITION_RULES,
    STRICT_NO_TEXT_RULES,
  ].join(' ');
}

export function buildIllustratedSanctuaryPrompt(
  context: IllustrationThemeContext,
): string {
  const cleanName =
    sanitizePromptToken(context.libraryName) || 'Archival Study';
  const shelfNotes = [...context.genres, ...context.regions]
    .map(sanitizePromptToken)
    .filter(Boolean)
    .slice(0, 6);
  const thematicDetail =
    shelfNotes.length > 0
      ? ` Weave subtle visual props, curiosities, and architectural details inspired by the collection's shelves (${shelfNotes.join(', ')}).`
      : '';

  return [
    `Breathtaking cozy watercolor and gouache storybook illustration of an enchanting personal library sanctuary inspired by "${cleanName}".`,
    `Sunlit reading room with arched wooden mullioned windows, warm golden sunbeams streaming across towering shelves overflowing with finely bound volumes, potted botanicals, a worn leather armchair, and soft atmospheric dust motes.${thematicDetail}`,
    'Peaceful Studio Ghibli and warm archival studio aesthetic, rich painterly brushwork and luminous warm palette.',
    PANORAMIC_COMPOSITION_RULES,
    STRICT_NO_TEXT_RULES,
  ].join(' ');
}

let cachedStyleAnchor: InlineImageReference | null | undefined;

export function resetStyleAnchorCacheForTests(): void {
  cachedStyleAnchor = undefined;
}

export function loadStudioPosterStyleAnchor(): InlineImageReference | null {
  if (cachedStyleAnchor !== undefined) {
    return cachedStyleAnchor;
  }
  const candidatePaths = [
    path.resolve(
      process.cwd(),
      'src/server/assets/hero/studio-poster-anchor.webp',
    ),
    path.resolve(
      process.cwd(),
      'public/hero-defaults/studio-poster-0-standard.webp',
    ),
    path.resolve(
      process.cwd(),
      'dist/hero-defaults/studio-poster-0-standard.webp',
    ),
  ];

  for (const candidate of candidatePaths) {
    try {
      if (fs.existsSync(candidate)) {
        cachedStyleAnchor = {
          data: fs.readFileSync(candidate).toString('base64'),
          mimeType: 'image/webp',
        };
        return cachedStyleAnchor;
      }
    } catch {
      // Continue checking remaining candidate paths
    }
  }

  cachedStyleAnchor = null;
  return null;
}

function isPaidTierRestrictionError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('paid tier') ||
    msg.includes('billing') ||
    msg.includes('free tier') ||
    msg.includes('not available for free') ||
    msg.includes('not found') ||
    msg.includes('permission_denied')
  );
}

async function invokeHeroImageModel(
  model: string,
  parts: Array<{text: string} | {inlineData: InlineImageReference}>,
): Promise<Buffer | null> {
  const {generateContentWithLimiter} = await import('../../gemini');
  const response = await generateContentWithLimiter(
    {
      model,
      contents: {parts},
      config: {
        imageConfig: {
          aspectRatio: '21:9',
          imageSize: '2K',
        },
      },
    },
    {priority: 'INTERACTIVE'},
  );

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      return Buffer.from(part.inlineData.data, 'base64');
    }
  }
  return null;
}

/**
 * Generates panoramic 21:9 / 2K hero artwork using `gemini-nano-banana-3`,
 * automatically falling back to `gemini-nano-banana-2.1` only if the active API key
 * lacks paid-tier access.
 */
export async function generateHeroIllustration(
  style: IllustratedHeroStyle,
  context: IllustrationThemeContext,
  options?: {useStyleAnchor?: boolean},
): Promise<Buffer | null> {
  const prompt =
    style === 'studio_poster'
      ? buildStudioPosterPrompt(context)
      : buildIllustratedSanctuaryPrompt(context);

  const anchor =
    style === 'studio_poster' && options?.useStyleAnchor !== false
      ? loadStudioPosterStyleAnchor()
      : null;

  const parts: Array<{text: string} | {inlineData: InlineImageReference}> = [];
  if (anchor) {
    parts.push({inlineData: anchor});
    parts.push({
      text: 'Style reference image: match this exact graphic style, flat 4-ink palette, bold monoline stroke weight, scale contrast, and risograph grain while creating a brand-new composition and subject as instructed next.',
    });
  }
  parts.push({text: prompt});

  const {GEMINI_IMAGE_FALLBACK_MODEL, GEMINI_IMAGE_MODEL, isApiKeyError} =
    await import('../../gemini');

  try {
    return await invokeHeroImageModel(GEMINI_IMAGE_MODEL, parts);
  } catch (err) {
    if (isPaidTierRestrictionError(err) && !isApiKeyError(err)) {
      return await invokeHeroImageModel(GEMINI_IMAGE_FALLBACK_MODEL, parts);
    }
    if (!isApiKeyError(err)) {
      serverLogger.error(
        {err},
        '[HeroArt] Hero illustration generation failed:',
      );
    }
    throw err;
  }
}

export async function cropMasterToRenditions(
  masterBuffer: Buffer,
): Promise<Record<HeroRenditionKey, RawRgbImage>> {
  const entries = await Promise.all(
    RENDITION_SPECS.map(async spec => {
      const cropped = await sharpToRawRgb(
        sharp(masterBuffer).rotate().resize(spec.width, spec.height, {
          fit: 'cover',
          position: sharp.strategy.attention,
          kernel: 'lanczos3',
        }),
      );
      return [spec.key, cropped] as const;
    }),
  );

  return {
    panorama: entries[0][1],
    standard: entries[1][1],
    compact: entries[2][1],
  };
}
