import {type ValleyThemePalette} from './valleyTypes';

/**
 * Resolves the strict Warm Archival Studio minimalist line-art palette:
 * - Light Mode: #FAF7F2 alabaster paper, #1C1917 espresso ink, #9A3412 terracotta, #115E59 atlas-teal
 * - Dark Mode:  #12100E obsidian paper, #F5F2EB warm ivory ink, #FB923C terracotta, #2DD4BF atlas-teal
 */
export function resolveValleyThemePalette(isDark: boolean): ValleyThemePalette {
  if (isDark) {
    return {
      isDark: true,
      backgroundHex: '#12100E',
      paperValleyHex: '#12100E',
      paperMidHex: '#171411',
      paperCrestHex: '#1C1916',
      paperWarmTintHex: '#231C16',
      paperCoolTintHex: '#141D1B',
      contourInkHex: '#F5F2EB',
      contourRimHex: '#12100E',
      riverDeepHex: '#183431',
      riverMidHex: '#1D423E',
      riverShallowHex: '#2DD4BF',
      riverBankInkHex: '#F5F2EB',
      accentTerracottaHex: '#FB923C',
      accentSoftHex: '#C25E28',
      fogHex: '#12100E',
      shadowHex: '#070605',
    };
  }

  return {
    isDark: false,
    backgroundHex: '#FAF7F2',
    paperValleyHex: '#FAF7F2',
    paperMidHex: '#F5F1E9',
    paperCrestHex: '#EFE9DE',
    paperWarmTintHex: '#F3EBDD',
    paperCoolTintHex: '#EEF3F0',
    contourInkHex: '#1C1917',
    contourRimHex: '#FAF7F2',
    riverDeepHex: '#DAE7E3',
    riverMidHex: '#E3ECE9',
    riverShallowHex: '#115E59',
    riverBankInkHex: '#1C1917',
    accentTerracottaHex: '#9A3412',
    accentSoftHex: '#B54D2B',
    fogHex: '#FAF7F2',
    shadowHex: '#DDD5C7',
  };
}

/**
 * 1. Minimalist Editorial Drafting Paper & Outer Topographic Hairlines Shader (GLSL ES 3.00)
 * Keeps 85%+ calm negative space (#FAF7F2 / #12100E) with zero muddy fills or 3D shading.
 * Draws razor-sharp anti-aliased monoline elevation contours exclusively along the outer
 * valley flanks so biome geography shifts gracefully without ever tangling with ink art.
 */
export const TERRAIN_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aRiverDist;
layout(location = 3) in float aTimeProgress;
layout(location = 4) in vec3 aBiomeTint;
layout(location = 5) in vec3 aLushTint;
layout(location = 6) in float aContourDensity;
layout(location = 7) in vec4 aBiomeFeatures;
layout(location = 8) in float aFertility;

uniform mat4 uViewProj;

out vec3 vWorldPos;
out float vHeight;
out float vRiverDist;
out vec3 vBiomeTint;
out vec3 vLushTint;
out float vContourDensity;
out vec4 vBiomeFeatures;

void main() {
  vWorldPos = aPosition;
  vHeight = aPosition.y;
  vRiverDist = aRiverDist;
  vBiomeTint = aBiomeTint;
  vLushTint = aLushTint;
  vContourDensity = aContourDensity;
  vBiomeFeatures = aBiomeFeatures;
  // Project strictly onto flat planimetric Y = 0 drafting plane (zero 3D parallax)
  gl_Position = uViewProj * vec4(aPosition.x, 0.0, aPosition.z, 1.0);
}
`;

export const TERRAIN_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 uPaperValley;
uniform vec3 uPaperCrest;
uniform vec3 uContourInk;
uniform vec3 uAccent;
uniform vec3 uActiveEraPos;
uniform float uHasActiveEra;
uniform float uIsDark;

in vec3 vWorldPos;
in float vHeight;
in float vRiverDist;
in vec3 vBiomeTint;
in vec3 vLushTint;
in float vContourDensity;
in vec4 vBiomeFeatures;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}

void main() {
  vec3 col = uPaperValley;

  // Keep the inner editorial corridor (river + illustration + book shelf) spotless negative space
  float outerFlankMask = smoothstep(5.4, 11.8, vRiverDist) * smoothstep(0.45, 1.05, vHeight);

  // Whisper-quiet archival flat tonal tint only on the highest outer topographic shelves (~5% opacity)
  float highShelf = smoothstep(1.45, 3.1, vHeight) * outerFlankMask;
  vec3 subtleBiomeTint = mix(vBiomeTint, vLushTint, 0.45);
  col = mix(col, mix(uPaperCrest, subtleBiomeTint, 0.35), highShelf * mix(0.14, 0.18, uIsDark));

  // Crisp, sparse minimalist editorial monoline topographic hairlines (biome-responsive rhythm)
  float contourStep = clamp(vContourDensity * 0.44, 0.95, 1.55);
  float scaledH = max(0.0, vHeight - 0.55) * contourStep;
  float bandIdx = floor(scaledH);
  float bandFrac = fract(scaledH);
  float rawFw = fwidth(scaledH);
  float fw = max(0.0025, rawFw);
  float slopeGate = smoothstep(0.0004, 0.004, rawFw);

  float distToLine = min(bandFrac, 1.0 - bandFrac);
  float hairline = 1.0 - smoothstep(fw * 0.45, fw * 1.35, distToLine);
  float isIndexContour = step(0.5, fract(bandIdx * 0.333 + 0.1));
  float lineOpacity = mix(0.085, 0.155, isIndexContour) * mix(1.0, 0.85, uIsDark);

  // Fade hairlines smoothly beyond the outer margin so edges dissolve cleanly into paper
  float edgeFade = 1.0 - smoothstep(26.0, 44.0, abs(vWorldPos.x));
  col = mix(col, uContourInk, hairline * lineOpacity * outerFlankMask * slopeGate * edgeFade);

  // Subtle stepped mesa ridge double-tick accent in arid sandstone biomes (pure minimal linework)
  if (vBiomeFeatures.w > 0.35 && outerFlankMask > 0.1) {
    float subTick = 1.0 - smoothstep(fw * 0.5, fw * 1.4, abs(bandFrac - 0.5));
    float dashPattern = smoothstep(0.45, 0.65, sin(vWorldPos.z * 2.2 + vWorldPos.x * 1.4));
    col = mix(col, uContourInk, subTick * dashPattern * 0.055 * vBiomeFeatures.w * outerFlankMask * slopeGate * edgeFade);
  }

  // Ultra-subtle warm editorial spotlight beneath the currently selected era
  if (uHasActiveEra > 0.5) {
    float dActive = length(vWorldPos.xz - uActiveEraPos.xz);
    float wash = exp(-dActive * dActive * 0.018);
    col = mix(col, uAccent, wash * mix(0.032, 0.06, uIsDark));
  }

  // Whisper-delicate cotton paper tooth (sub-1% grain — never muddy)
  float grain = hash21(floor(vWorldPos.xz * 24.0)) - 0.5;
  col += grain * mix(0.009, 0.007, uIsDark);

  fragColor = vec4(col, 1.0);
}
`;

/**
 * 2. Minimalist Monoline Chronicle River Shader (GLSL ES 3.00 — ZERO Animation)
 * Echoes book(ish)'s ChronicleSundialIllustration: a serene translucent atlas-teal
 * ribbon whose width quantitatively encodes era book volume (Tufte/Minard), edged by
 * razor-sharp espresso-ink monoline bank strokes and one calm static echo line.
 */
export const RIVER_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec3 aRiverDeep;
layout(location = 3) in vec3 aRiverMid;

uniform mat4 uViewProj;

out vec2 vUv;
out vec3 vWorldPos;
out vec3 vRiverMid;

void main() {
  vUv = aUv;
  vWorldPos = aPosition;
  vRiverMid = aRiverMid;
  gl_Position = uViewProj * vec4(aPosition.x, 0.1, aPosition.z, 1.0);
}
`;

export const RIVER_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 uPaperValley;
uniform vec3 uRiverShallow;
uniform vec3 uRiverBankInk;
uniform vec3 uAccent;
uniform vec3 uActiveEraPos;
uniform float uHasActiveEra;
uniform float uIsDark;

in vec2 vUv;
in vec3 vWorldPos;
in vec3 vRiverMid;

out vec4 fragColor;

void main() {
  float across = vUv.y;
  float edgeDist = min(across, 1.0 - across);
  float fw = max(0.002, fwidth(across));

  // Crisp outer anti-aliased channel clip
  float channelFill = smoothstep(0.0, fw * 1.4, edgeDist);
  if (channelFill < 0.01) {
    discard;
  }

  // Serene flat translucent atlas-teal ribbon tinted subtly by regional water character
  vec3 atlasTone = mix(uRiverShallow, vRiverMid, 0.25);
  vec3 waterFill = mix(uPaperValley, atlasTone, mix(0.115, 0.15, uIsDark));

  // Subtle terracotta blush inside the selected era's river bend
  if (uHasActiveEra > 0.5) {
    float dActive = length(vWorldPos.xz - uActiveEraPos.xz);
    float eraTint = exp(-dActive * dActive * 0.042);
    waterFill = mix(waterFill, uAccent, eraTint * mix(0.11, 0.16, uIsDark));
  }

  // Single delicate static inner echo stream line (matches ChronicleSundialIllustration!)
  float echoOffset = 0.34 + sin(vUv.x * 0.18) * 0.05;
  float echoLine = 1.0 - smoothstep(fw * 0.55, fw * 1.55, abs(across - echoOffset));
  waterFill = mix(waterFill, uRiverShallow, echoLine * mix(0.28, 0.34, uIsDark));

  // Secondary whisper-fine counter-thread on wider river stretches
  float counterOffset = 0.69 - cos(vUv.x * 0.14) * 0.04;
  float counterLine = 1.0 - smoothstep(fw * 0.45, fw * 1.25, abs(across - counterOffset));
  waterFill = mix(waterFill, uRiverShallow, counterLine * mix(0.14, 0.18, uIsDark));

  // Razor-sharp dual monoline ink riverbanks (~1.5px crisp pen stroke at all zoom levels)
  float bankCenter = fw * 1.35;
  float bankStroke = 1.0 - smoothstep(fw * 0.6, fw * 1.7, abs(edgeDist - bankCenter));
  vec3 finalCol = mix(waterFill, uRiverBankInk, bankStroke * mix(0.76, 0.72, uIsDark));

  fragColor = vec4(finalCol, channelFill);
}
`;

/**
 * 3. GPU-Instanced Minimalist Monoline Botanical Marginalia Shader (GLSL ES 3.00)
 * Flat orthographic sprites (zero breeze sway, zero 3D tilt) that adapt cleanly from
 * espresso ink on warm alabaster (Light Mode) to ivory ink on obsidian (Dark Mode).
 */
export const FLORA_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadPos;
layout(location = 1) in vec2 aQuadUv;
layout(location = 2) in vec3 aInstPos;
layout(location = 3) in vec2 aInstScale;
layout(location = 4) in vec3 aInstMeta;

uniform mat4 uViewProj;

out vec2 vAtlasUv;
out vec3 vWorldPos;

void main() {
  float tileIndex = aInstMeta.x;
  float col = mod(tileIndex, 4.0);
  float row = floor(tileIndex / 4.0);
  vec2 tileUv = mix(vec2(0.02), vec2(0.98), aQuadUv);
  vAtlasUv = vec2((col + tileUv.x) * 0.25, (row + tileUv.y) * 0.5);

  // Flat orthographic orientation on the (X, Z) drafting plane: +aQuadPos.y points North (-Z / Up)
  vec3 worldPos = vec3(
    aInstPos.x + aQuadPos.x * aInstScale.x,
    0.25,
    aInstPos.z - aQuadPos.y * aInstScale.y
  );
  vWorldPos = worldPos;
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const FLORA_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uAtlas;
uniform float uIsDark;

in vec2 vAtlasUv;
in vec3 vWorldPos;

out vec4 fragColor;

void main() {
  vec4 tex = texture(uAtlas, vAtlasUv);
  if (tex.a < 0.04) {
    discard;
  }

  float edgeFade = 1.0 - smoothstep(24.0, 40.0, abs(vWorldPos.x));
  float alpha = tex.a * mix(0.76, 0.72, uIsDark) * edgeFade;
  if (alpha < 0.02) {
    discard;
  }

  // Distinguish dark monoline espresso ink from muted sage-teal or warm terracotta spot fills
  float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  float warmth = clamp((tex.r - tex.b) * 2.4, 0.0, 1.0);
  float isInkStroke = 1.0 - smoothstep(0.18, 0.42, luma);

  vec3 darkAccent = mix(vec3(0.18, 0.83, 0.75), vec3(0.98, 0.57, 0.24), warmth);
  vec3 darkInk = vec3(0.96, 0.945, 0.915);
  vec3 darkCol = mix(darkAccent, darkInk, isInkStroke);

  vec3 col = mix(tex.rgb, darkCol, uIsDark);
  fragColor = vec4(col, alpha);
}
`;

/**
 * 4. Clean Architectural Graphic Offset Shadow Shader (shared by upright exhibition books)
 * Draws a crisp flat offset paper card shadow — zero blurry 3D ovals.
 */
export const SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadPos;
layout(location = 1) in vec3 aInstPos;
layout(location = 2) in vec2 aInstRadius;
layout(location = 3) in float aInstAlpha;

uniform mat4 uViewProj;

out vec2 vLocal;
out float vAlpha;

void main() {
  vLocal = aQuadPos;
  vAlpha = aInstAlpha;
  vec3 worldPos = vec3(
    aInstPos.x + aQuadPos.x * aInstRadius.x,
    0.45,
    aInstPos.z + aQuadPos.y * aInstRadius.y
  );
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const SHADOW_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 uShadowColor;

in vec2 vLocal;
in float vAlpha;

out vec4 fragColor;

void main() {
  vec2 d = abs(vLocal) - vec2(0.94, 0.96);
  float corner = length(max(d, 0.0));
  if (corner > 0.055 || vAlpha < 0.01) {
    discard;
  }
  fragColor = vec4(uShadowColor, vAlpha);
}
`;

/**
 * 5. Minimalist Editorial Line-Art Era Vignette Shader (GLSL ES 3.00)
 * Cleanly keys out uniform #FAF7F2 warm alabaster backgrounds to transparent so every
 * crisp espresso-black stroke, terracotta clay focal point, and muted sage-teal shape
 * looks directly printed onto the drafting sheet in both Light and Dark Modes.
 */
export const BANK_ART_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadPos;
layout(location = 1) in vec2 aQuadUv;

uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec2 uSize;

out vec2 vUv;

void main() {
  vUv = aQuadUv;
  vec3 worldPos = uCenter + uRight * (aQuadPos.x * uSize.x) + uUp * (aQuadPos.y * uSize.y);
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const BANK_ART_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uMap;
uniform float uHasTexture;
uniform float uOpacity;
uniform float uEmphasis;
uniform float uIsDark;
uniform vec3 uAccent;

in vec2 vUv;

out vec4 fragColor;

void main() {
  if (uHasTexture < 0.5 || uOpacity < 0.01) {
    discard;
  }

  vec4 tex = texture(uMap, vUv);

  // Gentle safety margin ONLY at the outermost 2.5% UV frame (keeps entire vignette 100% crisp)
  vec2 edgeDist = min(vUv, 1.0 - vUv);
  float edgeMask = smoothstep(0.0, 0.025, min(edgeDist.x, edgeDist.y));

  // Measure distance strictly from the locked warm alabaster paper (#FAF7F2 -> 0.9804, 0.9686, 0.9490)
  // so uniform background pixels always evaluate to exactly 0.0 and discard cleanly in Dark Mode too
  vec3 paperRef = vec3(0.9804, 0.9686, 0.9490);
  float paperDist = length(tex.rgb - paperRef);
  float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  float maxC = max(tex.r, max(tex.g, tex.b));
  float minC = min(tex.r, min(tex.g, tex.b));
  float chroma = maxC - minC;
  float darkness = clamp(0.955 - luma, 0.0, 1.0);

  // Crisp key-out preserves hair-thin espresso lines AND delicate flat sage-teal shapes with ZERO ghost box
  float pigment = max(paperDist * 1.5, darkness * 1.45);
  float inkMask = smoothstep(0.068, 0.175, pigment);

  float alpha = inkMask * edgeMask * uOpacity;
  if (alpha < 0.015) {
    discard;
  }

  // Light Mode: preserve exact editorial print ink & 2-accent spot color directly on #FAF7F2 paper
  vec3 lightCol = tex.rgb;
  // Slightly sharpen ink contrast on focal era
  lightCol = mix(lightCol, mix(lightCol, uAccent, 0.05), uEmphasis * 0.4);

  // Dark Mode: silverpoint editorial inversion — dark espresso ink -> crisp warm ivory (#F5F2EB),
  // warm terracotta spot (#B54D2B) -> #FB923C, muted sage-teal (#6B8E82) -> #2DD4BF
  float isInkLine = smoothstep(0.18, 0.52, darkness) * (1.0 - smoothstep(0.14, 0.34, chroma));
  float isWarmSpot = smoothstep(0.06, 0.24, tex.r - tex.b);
  vec3 darkTeal = vec3(0.26, 0.76, 0.69);
  vec3 darkTerracotta = vec3(0.97, 0.55, 0.25);
  vec3 darkIvory = vec3(0.955, 0.94, 0.905);

  vec3 darkSpot = mix(darkTeal, darkTerracotta, isWarmSpot);
  vec3 darkCol = mix(darkSpot, darkIvory, isInkLine);
  darkCol = mix(darkCol, mix(darkCol, uAccent, 0.18), uEmphasis * 0.4);

  vec3 finalRgb = mix(lightCol, darkCol, uIsDark);
  float darkSpotAlpha = mix(0.66, 0.96, max(isInkLine, isWarmSpot * 0.88));
  float finalAlpha = alpha * mix(0.97, darkSpotAlpha, uIsDark);

  fragColor = vec4(finalRgb, clamp(finalAlpha, 0.0, 1.0));
}
`;

/**
 * 6. Upright Architectural Book Shelf Folio Shader (GLSL ES 3.00)
 * Renders flat, crisp, exact 2:3 book covers framed with a clean monoline espresso-ink
 * border, subtle spine-crease hairline, and terracotta accent border on hover/selection.
 */
export const BOOK_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadPos;
layout(location = 1) in vec2 aQuadUv;

uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec2 uSize;

out vec2 vUv;

void main() {
  vUv = aQuadUv;
  vec3 worldPos = uCenter + uRight * (aQuadPos.x * uSize.x) + uUp * (aQuadPos.y * uSize.y);
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const BOOK_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uCover;
uniform float uOpacity;
uniform float uHover;
uniform float uIsHero;
uniform float uIsDark;
uniform vec3 uAccent;

in vec2 vUv;

out vec4 fragColor;

void main() {
  if (uOpacity < 0.01) {
    discard;
  }

  // Crisp subtle editorial corner radius
  vec2 centered = abs(vUv - 0.5) * 2.0;
  vec2 cornerDist = max(centered - vec2(0.955, 0.97), 0.0);
  if (length(cornerDist * vec2(1.0, 1.5)) > 0.048) {
    discard;
  }

  vec2 clampedUv = clamp(vUv, vec2(0.002), vec2(0.998));
  vec3 col = texture(uCover, clampedUv).rgb;

  // Gently warm bright ivory cover stocks in Dark Mode so books sit harmoniously on obsidian paper
  float coverLuma = dot(col, vec3(0.299, 0.587, 0.114));
  col *= mix(1.0, 0.88, uIsDark * smoothstep(0.62, 0.94, coverLuma));

  // Single crisp vertical spine-hinge hairline near left edge
  float spineLine = 1.0 - smoothstep(0.004, 0.012, abs(clampedUv.x - 0.062));
  col = mix(col, col * 0.72, spineLine * 0.42);

  // Crisp monoline ink border (upgrades cleanly to terracotta on hover/selection)
  vec2 fw = max(vec2(0.002), fwidth(clampedUv));
  float borderPx = mix(1.35, 2.35, uHover);
  float distLeft = clampedUv.x / fw.x;
  float distRight = (1.0 - clampedUv.x) / fw.x;
  float distTop = clampedUv.y / fw.y;
  float distBottom = (1.0 - clampedUv.y) / fw.y;
  float minEdgePx = min(min(distLeft, distRight), min(distTop, distBottom));
  float borderMask = 1.0 - smoothstep(borderPx - 0.65, borderPx + 0.55, minEdgePx);

  vec3 neutralInk = mix(vec3(0.11, 0.098, 0.09), vec3(0.92, 0.90, 0.86), uIsDark);
  vec3 borderCol = mix(neutralInk, uAccent, clamp(uHover * 0.95 + uIsHero * 0.16, 0.0, 1.0));
  col = mix(col, borderCol, borderMask * mix(0.58, 0.96, uHover));

  fragColor = vec4(col, uOpacity);
}
`;

/**
 * 7. Minimalist Drafting Ink & Book Shelf Baseline Shader (GLSL ES 3.00)
 * Renders razor-sharp book shelf rules, delicate leader hairlines, shoreline scale ticks,
 * and open circular milestone medallions directly on the orthographic drafting plane.
 */
export const LINE_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec4 aColor;

uniform mat4 uViewProj;

out vec4 vColor;

void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}
`;

export const LINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec4 vColor;

out vec4 fragColor;

void main() {
  if (vColor.a < 0.01) {
    discard;
  }
  fragColor = vColor;
}
`;
