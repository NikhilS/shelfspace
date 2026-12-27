import {createBotanicalAtlasCanvas} from './botanicalAtlas';
import {
  computeValleyOrthoView,
  computeZoomOutVisualScales,
  findNearestEraKey,
} from './useValleyCamera';
import {
  ValleyBankArtTextureCache,
  ValleyCoverTextureManager,
} from './valleyCoverTextures';
import {
  sampleValleyHeight,
  type ValleyCoveAnchor,
} from './valleyGeometryBuilder';
import {
  BANK_ART_FRAGMENT_SHADER,
  BANK_ART_VERTEX_SHADER,
  BOOK_FRAGMENT_SHADER,
  BOOK_VERTEX_SHADER,
  FLORA_FRAGMENT_SHADER,
  FLORA_VERTEX_SHADER,
  LINE_FRAGMENT_SHADER,
  LINE_VERTEX_SHADER,
  resolveValleyThemePalette,
  RIVER_FRAGMENT_SHADER,
  RIVER_VERTEX_SHADER,
  SHADOW_FRAGMENT_SHADER,
  SHADOW_VERTEX_SHADER,
  TERRAIN_FRAGMENT_SHADER,
  TERRAIN_VERTEX_SHADER,
} from './valleyShaders';
import {
  formatYear,
  type ProjectedBookMarker,
  type ProjectedEraMarker,
  type ProjectedMarginTick,
  type ValleyBankArtSlot,
  type ValleyBookSlot,
  type ValleyGeometry,
  type ValleySplineSample,
} from './valleyTypes';
import {
  compileWebGL2Program,
  createMat4,
  hexToRgb01,
  mat4Invert,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  projectWorldToScreen,
  rayIntersectsOrientedQuad,
  unprojectScreenRay,
  type Vec3Tuple,
} from './webgl2Math';

export interface ValleyRenderFrameInput {
  elapsedSec: number;
  isDark: boolean;
  reducedMotion: boolean;
  cam: {s: number; panX: number; zoom: number};
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  hoveredBookId: string | null;
  highlightedBookId: string | null;
  width: number;
  height: number;
}

export interface ValleyProjectedSceneAnchors {
  eraMarkers: ProjectedEraMarker[];
  bookMarkers: ProjectedBookMarker[];
  marginTicks: ProjectedMarginTick[];
  needsAnimation: boolean;
}

interface BookDrawState {
  slot: ValleyBookSlot;
  shelfInnerEdgeX: number;
  shelfPivotZ: number;
  currentHover: number;
  center: Vec3Tuple;
  right: Vec3Tuple;
  up: Vec3Tuple;
  halfW: number;
  halfH: number;
  opacity: number;
}

interface EraShelfAnchor {
  node: ValleyGeometry['eraNodes'][number];
  innerEdgeX: number;
  pivotZ: number;
  ringR: number;
}

interface BankArtDrawState {
  slot: ValleyBankArtSlot;
  currentOpacity: number;
}

interface TerrainMeshGpu {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  indexCount: number;
  indexType: number;
  vertexCount: number;
  biomeLightTints: Float32Array;
  biomeDarkTints: Float32Array;
  lushLightTints: Float32Array;
  lushDarkTints: Float32Array;
  colorVbo: WebGLBuffer;
  lushVbo: WebGLBuffer;
}

interface RiverMeshGpu {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  indexCount: number;
  deepLight: Float32Array;
  midLight: Float32Array;
  deepDark: Float32Array;
  midDark: Float32Array;
  deepVbo: WebGLBuffer;
  midVbo: WebGLBuffer;
}

interface FloraGpu {
  vao: WebGLVertexArrayObject;
  instPosVbo: WebGLBuffer;
  instScaleVbo: WebGLBuffer;
  instMetaVbo: WebGLBuffer;
  count: number;
}

interface ColoredBufferGpu {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  vertexCount: number;
}

const BOOK_BASE_W = 1.44;
const BOOK_BASE_H = 2.16;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) {
    return x < edge0 ? 0 : 1;
  }
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Pure, hand-crafted WebGL2 (GLSL ES 3.00) flat orthographic rendering engine for the
 * book(ish) Minimalist Editorial Line-Art Historical Timeline.
 * Zero Three.js, zero 3D parallax distortion, zero idle water animation, true on-demand rendering.
 */
export class TimelineValleyRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly coverManager: ValleyCoverTextureManager;
  private readonly artCache: ValleyBankArtTextureCache;

  private readonly terrainProgram: WebGLProgram;
  private readonly riverProgram: WebGLProgram;
  private readonly floraProgram: WebGLProgram;
  private readonly shadowProgram: WebGLProgram;
  private readonly bankArtProgram: WebGLProgram;
  private readonly bookProgram: WebGLProgram;
  private readonly lineProgram: WebGLProgram;

  private readonly botanicalAtlasTexture: WebGLTexture | null;
  private readonly unitCenteredQuadVao: WebGLVertexArrayObject;
  private readonly unitCenteredQuadVbo: WebGLBuffer;
  private readonly unitBottomQuadVbo: WebGLBuffer;
  private readonly unitShadowQuadVbo: WebGLBuffer;
  private readonly bookShadowVao: WebGLVertexArrayObject;
  private readonly bookShadowPosVbo: WebGLBuffer;
  private readonly bookShadowRadiusVbo: WebGLBuffer;
  private readonly bookShadowAlphaVbo: WebGLBuffer;

  private terrainMesh: TerrainMeshGpu | null = null;
  private riverMesh: RiverMeshGpu | null = null;
  private floraGpu: FloraGpu | null = null;
  private staticLinesGpu: ColoredBufferGpu | null = null;
  private staticDiscsGpu: ColoredBufferGpu | null = null;
  private readonly activeLinesVao: WebGLVertexArrayObject;
  private readonly activeLinesVbo: WebGLBuffer;
  private readonly activeDiscsVao: WebGLVertexArrayObject;
  private readonly activeDiscsVbo: WebGLBuffer;

  private currentGeometry: ValleyGeometry | null = null;
  private eraShelfAnchors: EraShelfAnchor[] = [];
  private bankArtStates: BankArtDrawState[] = [];
  private bookStates: BookDrawState[] = [];
  private lastAppliedThemeDark: boolean | null = null;
  private disposed = false;

  private readonly projMatrix = createMat4();
  private readonly viewMatrix = createMat4();
  private readonly viewProjMatrix = createMat4();
  private readonly invViewProjMatrix = createMat4();

  constructor(canvas: HTMLCanvasElement, onAssetReady: () => void) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 context unavailable');
    }
    this.gl = gl;

    this.coverManager = new ValleyCoverTextureManager(gl, onAssetReady);
    this.artCache = new ValleyBankArtTextureCache(gl, onAssetReady);

    this.terrainProgram = compileWebGL2Program(
      gl,
      TERRAIN_VERTEX_SHADER,
      TERRAIN_FRAGMENT_SHADER,
      'terrain',
    );
    this.riverProgram = compileWebGL2Program(
      gl,
      RIVER_VERTEX_SHADER,
      RIVER_FRAGMENT_SHADER,
      'river',
    );
    this.floraProgram = compileWebGL2Program(
      gl,
      FLORA_VERTEX_SHADER,
      FLORA_FRAGMENT_SHADER,
      'flora',
    );
    this.shadowProgram = compileWebGL2Program(
      gl,
      SHADOW_VERTEX_SHADER,
      SHADOW_FRAGMENT_SHADER,
      'shadow',
    );
    this.bankArtProgram = compileWebGL2Program(
      gl,
      BANK_ART_VERTEX_SHADER,
      BANK_ART_FRAGMENT_SHADER,
      'bankArt',
    );
    this.bookProgram = compileWebGL2Program(
      gl,
      BOOK_VERTEX_SHADER,
      BOOK_FRAGMENT_SHADER,
      'book',
    );
    this.lineProgram = compileWebGL2Program(
      gl,
      LINE_VERTEX_SHADER,
      LINE_FRAGMENT_SHADER,
      'line',
    );

    this.botanicalAtlasTexture = this.uploadBotanicalAtlas();

    // Unit centered quad (-0.5..+0.5) for flat era vignettes & upright book folios
    const centeredQuadData = new Float32Array([
      -0.5, -0.5, 0, 1, 0.5, -0.5, 1, 1, -0.5, 0.5, 0, 0, -0.5, 0.5, 0, 0, 0.5,
      -0.5, 1, 1, 0.5, 0.5, 1, 0,
    ]);
    const centeredVao = gl.createVertexArray();
    const centeredVbo = gl.createBuffer();
    if (!centeredVao || !centeredVbo) {
      throw new Error('Failed to create WebGL2 quad VAO');
    }
    this.unitCenteredQuadVao = centeredVao;
    this.unitCenteredQuadVbo = centeredVbo;
    gl.bindVertexArray(centeredVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, centeredVbo);
    gl.bufferData(gl.ARRAY_BUFFER, centeredQuadData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);

    // Bottom-anchored quad (-0.5..+0.5 X, 0..1 Y) for monoline botanical marks
    const bottomQuadData = new Float32Array([
      -0.5, 0, 0, 1, 0.5, 0, 1, 1, -0.5, 1, 0, 0, -0.5, 1, 0, 0, 0.5, 0, 1, 1,
      0.5, 1, 1, 0,
    ]);
    const bottomVbo = gl.createBuffer();
    if (!bottomVbo) {
      throw new Error('Failed to create bottom quad VBO');
    }
    this.unitBottomQuadVbo = bottomVbo;
    gl.bindBuffer(gl.ARRAY_BUFFER, bottomVbo);
    gl.bufferData(gl.ARRAY_BUFFER, bottomQuadData, gl.STATIC_DRAW);

    // Flat graphic offset paper shadow quad (-1..+1) behind each upright book
    const shadowQuadData = new Float32Array([
      -1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1,
    ]);
    const shadowQuadVbo = gl.createBuffer();
    if (!shadowQuadVbo) {
      throw new Error('Failed to create shadow quad VBO');
    }
    this.unitShadowQuadVbo = shadowQuadVbo;
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, shadowQuadData, gl.STATIC_DRAW);

    const bShadowVao = gl.createVertexArray();
    const bShadowPos = gl.createBuffer();
    const bShadowRad = gl.createBuffer();
    const bShadowAlp = gl.createBuffer();
    if (!bShadowVao || !bShadowPos || !bShadowRad || !bShadowAlp) {
      throw new Error('Failed to create book shadow buffers');
    }
    this.bookShadowVao = bShadowVao;
    this.bookShadowPosVbo = bShadowPos;
    this.bookShadowRadiusVbo = bShadowRad;
    this.bookShadowAlphaVbo = bShadowAlp;

    gl.bindVertexArray(bShadowVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, bShadowPos);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, bShadowRad);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, bShadowAlp);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    const createColoredDynamicVao = (): {
      vao: WebGLVertexArrayObject;
      vbo: WebGLBuffer;
    } => {
      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      if (!vao || !vbo) {
        throw new Error('Failed to create dynamic drafting line VAO');
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      gl.bindVertexArray(null);
      return {vao, vbo};
    };

    const actLines = createColoredDynamicVao();
    this.activeLinesVao = actLines.vao;
    this.activeLinesVbo = actLines.vbo;

    const actDiscs = createColoredDynamicVao();
    this.activeDiscsVao = actDiscs.vao;
    this.activeDiscsVbo = actDiscs.vbo;

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
  }

  private uploadBotanicalAtlas(): WebGLTexture | null {
    const gl = this.gl;
    const canvas = createBotanicalAtlasCanvas();
    const texture = gl.createTexture();
    if (!texture) {
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisoExt) {
      const maxAniso = Number(
        gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1,
      );
      if (maxAniso > 1) {
        gl.texParameterf(
          gl.TEXTURE_2D,
          anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(8, maxAniso),
        );
      }
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  resize(width: number, height: number): void {
    if (this.disposed) {
      return;
    }
    const dpr =
      typeof window !== 'undefined'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : 1;
    const safeW = Math.max(1, Math.floor(width * dpr));
    const safeH = Math.max(1, Math.floor(height * dpr));
    const canvas = this.gl.canvas;
    if (canvas.width !== safeW || canvas.height !== safeH) {
      canvas.width = safeW;
      canvas.height = safeH;
    }
    this.gl.viewport(0, 0, safeW, safeH);
  }

  setValleyGeometry(geometry: ValleyGeometry, isDark: boolean): void {
    if (this.disposed) {
      return;
    }
    this.clearGeometryGpu();
    this.currentGeometry = geometry;
    this.lastAppliedThemeDark = isDark;

    if (geometry.samples.length < 2) {
      return;
    }

    const coves: ValleyCoveAnchor[] = [];
    for (const n of geometry.eraNodes) {
      coves.push({x: n.x, z: n.z, radius: 5.8 + n.prominence * 1.4});
      const bookCenterX = n.x + n.bankSide * (n.riverHalfWidth + 3.1);
      coves.push({x: bookCenterX, z: n.z + 0.1, radius: 5.2});
    }
    for (const a of geometry.bankArtSlots) {
      coves.push({x: a.x, z: a.z, radius: 6.2});
    }

    this.terrainMesh = this.buildTerrainMeshGpu(geometry, coves, isDark);
    this.riverMesh = this.buildRiverMeshGpu(geometry.samples, isDark);
    this.floraGpu = this.buildFloraGpu(geometry);
    const staticGraphics = this.buildStaticCartographicGpu(geometry, isDark);
    this.staticLinesGpu = staticGraphics.lines;
    this.staticDiscsGpu = staticGraphics.discs;

    this.bankArtStates = geometry.bankArtSlots.map(slot => ({
      slot,
      currentOpacity: 0.94,
    }));

    const shelfAnchorByKey = new Map<number, EraShelfAnchor>();
    this.eraShelfAnchors = geometry.eraNodes.map(node => {
      let innerEdgeX = node.x + node.bankSide * (node.riverHalfWidth + 1.4);
      if (node.bookSlots.length > 0) {
        if (node.bankSide > 0) {
          innerEdgeX = Math.min(
            ...node.bookSlots.map(s => s.x - BOOK_BASE_W * 0.5 * s.scale),
          );
        } else {
          innerEdgeX = Math.max(
            ...node.bookSlots.map(s => s.x + BOOK_BASE_W * 0.5 * s.scale),
          );
        }
      }
      const anchor: EraShelfAnchor = {
        node,
        innerEdgeX,
        pivotZ: node.z + 0.1,
        ringR: 0.32 + node.prominence * 0.1,
      };
      shelfAnchorByKey.set(node.cluster.key, anchor);
      return anchor;
    });

    this.bookStates = geometry.bookSlots.map(slot => {
      const anchor = shelfAnchorByKey.get(slot.clusterKey);
      return {
        slot,
        shelfInnerEdgeX: anchor ? anchor.innerEdgeX : slot.x,
        shelfPivotZ: anchor ? anchor.pivotZ : slot.z,
        currentHover: 0,
        center: {x: slot.x, y: 0.55, z: slot.z},
        right: {x: 1, y: 0, z: 0},
        up: {x: 0, y: 0, z: -1},
        halfW: BOOK_BASE_W * 0.5 * slot.scale,
        halfH: BOOK_BASE_H * 0.5 * slot.scale,
        opacity: 1,
      };
    });
  }

  private buildTerrainMeshGpu(
    geometry: ValleyGeometry,
    coves: readonly ValleyCoveAnchor[],
    isDark: boolean,
  ): TerrainMeshGpu {
    const gl = this.gl;
    const widthX = Math.max(82, geometry.bounds.maxX - geometry.bounds.minX);
    const lengthZ = Math.max(66, geometry.bounds.maxZ - geometry.bounds.minZ);
    const segX = 104;
    const segZ = Math.min(320, Math.max(120, Math.round(lengthZ * 1.5)));
    const cols = segX + 1;
    const rows = segZ + 1;
    const vertexCount = cols * rows;

    const minX = geometry.bounds.minX;
    const minZ = geometry.bounds.minZ;
    const dx = widthX / segX;
    const dz = lengthZ / segZ;

    const staticFloats = new Float32Array(vertexCount * 14);
    const biomeLightTints = new Float32Array(vertexCount * 3);
    const biomeDarkTints = new Float32Array(vertexCount * 3);
    const lushLightTints = new Float32Array(vertexCount * 3);
    const lushDarkTints = new Float32Array(vertexCount * 3);

    for (let rz = 0; rz < rows; rz++) {
      const wz = minZ + rz * dz;
      for (let cx = 0; cx < cols; cx++) {
        const wx = minX + cx * dx;
        const idx = rz * cols + cx;
        const sampled = sampleValleyHeight(wx, wz, geometry.samples, coves);

        const base = idx * 14;
        staticFloats[base] = wx;
        staticFloats[base + 1] = sampled.height;
        staticFloats[base + 2] = wz;
        staticFloats[base + 3] = 0;
        staticFloats[base + 4] = 1;
        staticFloats[base + 5] = 0;
        staticFloats[base + 6] = sampled.riverDist;
        staticFloats[base + 7] = sampled.timeProgress;
        staticFloats[base + 8] = sampled.biome.contourDensity;
        staticFloats[base + 9] = sampled.biome.duneWave;
        staticFloats[base + 10] = sampled.biome.alpineRidge;
        staticFloats[base + 11] = sampled.biome.karstSpire;
        staticFloats[base + 12] = sampled.biome.mesaStep;
        staticFloats[base + 13] = sampled.biome.fertility;

        const c3 = idx * 3;
        biomeLightTints[c3] = sampled.biome.landTintLight[0];
        biomeLightTints[c3 + 1] = sampled.biome.landTintLight[1];
        biomeLightTints[c3 + 2] = sampled.biome.landTintLight[2];

        biomeDarkTints[c3] = sampled.biome.landTintDark[0];
        biomeDarkTints[c3 + 1] = sampled.biome.landTintDark[1];
        biomeDarkTints[c3 + 2] = sampled.biome.landTintDark[2];

        lushLightTints[c3] = sampled.biome.lushTintLight[0];
        lushLightTints[c3 + 1] = sampled.biome.lushTintLight[1];
        lushLightTints[c3 + 2] = sampled.biome.lushTintLight[2];

        lushDarkTints[c3] = sampled.biome.lushTintDark[0];
        lushDarkTints[c3 + 1] = sampled.biome.lushTintDark[1];
        lushDarkTints[c3 + 2] = sampled.biome.lushTintDark[2];
      }
    }

    const quadCount = segX * segZ;
    const indexCount = quadCount * 6;
    const useUint32 = vertexCount > 65535;
    const indices = useUint32
      ? new Uint32Array(indexCount)
      : new Uint16Array(indexCount);
    let ptr = 0;
    for (let rz = 0; rz < segZ; rz++) {
      for (let cx = 0; cx < segX; cx++) {
        const a = rz * cols + cx;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const colorVbo = gl.createBuffer();
    const lushVbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !colorVbo || !lushVbo || !ibo) {
      throw new Error('Failed to create terrain GPU buffers');
    }

    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, staticFloats, gl.STATIC_DRAW);
    const stride = 14 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 28);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 4, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(8);
    gl.vertexAttribPointer(8, 1, gl.FLOAT, false, stride, 52);

    gl.bindBuffer(gl.ARRAY_BUFFER, colorVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      isDark ? biomeDarkTints : biomeLightTints,
      gl.DYNAMIC_DRAW,
    );
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, lushVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      isDark ? lushDarkTints : lushLightTints,
      gl.DYNAMIC_DRAW,
    );
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    return {
      vao,
      vbo,
      ibo,
      indexCount,
      indexType: useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      vertexCount,
      biomeLightTints,
      biomeDarkTints,
      lushLightTints,
      lushDarkTints,
      colorVbo,
      lushVbo,
    };
  }

  private buildRiverMeshGpu(
    samples: readonly ValleySplineSample[],
    isDark: boolean,
  ): RiverMeshGpu {
    const gl = this.gl;
    const crossSteps = 6;
    const cols = crossSteps + 1;
    const vCount = samples.length * cols;

    const staticFloats = new Float32Array(vCount * 5);
    const deepLight = new Float32Array(vCount * 3);
    const midLight = new Float32Array(vCount * 3);
    const deepDark = new Float32Array(vCount * 3);
    const midDark = new Float32Array(vCount * 3);

    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i];
      const hw = sp.riverHalfWidth;
      for (let j = 0; j <= crossSteps; j++) {
        const vFrac = j / crossSteps;
        const side = (vFrac - 0.5) * 2;
        const idx = i * cols + j;
        const b5 = idx * 5;
        staticFloats[b5] = sp.x + sp.nx * side * hw;
        staticFloats[b5 + 1] = 0.1;
        staticFloats[b5 + 2] = sp.z + sp.nz * side * hw;
        staticFloats[b5 + 3] = sp.arcLength;
        staticFloats[b5 + 4] = vFrac;

        const c3 = idx * 3;
        deepLight[c3] = sp.biome.riverDeepLight[0];
        deepLight[c3 + 1] = sp.biome.riverDeepLight[1];
        deepLight[c3 + 2] = sp.biome.riverDeepLight[2];

        midLight[c3] = sp.biome.riverMidLight[0];
        midLight[c3 + 1] = sp.biome.riverMidLight[1];
        midLight[c3 + 2] = sp.biome.riverMidLight[2];

        deepDark[c3] = sp.biome.riverDeepDark[0];
        deepDark[c3 + 1] = sp.biome.riverDeepDark[1];
        deepDark[c3 + 2] = sp.biome.riverDeepDark[2];

        midDark[c3] = sp.biome.riverMidDark[0];
        midDark[c3 + 1] = sp.biome.riverMidDark[1];
        midDark[c3 + 2] = sp.biome.riverMidDark[2];
      }
    }

    const indexCount = (samples.length - 1) * crossSteps * 6;
    const indices = new Uint32Array(indexCount);
    let ptr = 0;
    for (let i = 0; i < samples.length - 1; i++) {
      for (let j = 0; j < crossSteps; j++) {
        const a = i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const deepVbo = gl.createBuffer();
    const midVbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !deepVbo || !midVbo || !ibo) {
      throw new Error('Failed to create river GPU buffers');
    }

    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, staticFloats, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);

    gl.bindBuffer(gl.ARRAY_BUFFER, deepVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      isDark ? deepDark : deepLight,
      gl.DYNAMIC_DRAW,
    );
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, midVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      isDark ? midDark : midLight,
      gl.DYNAMIC_DRAW,
    );
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    return {
      vao,
      vbo,
      ibo,
      indexCount,
      deepLight,
      midLight,
      deepDark,
      midDark,
      deepVbo,
      midVbo,
    };
  }

  private buildFloraGpu(geometry: ValleyGeometry): FloraGpu | null {
    const props = geometry.landscapeProps;
    if (props.length === 0) {
      return null;
    }
    const gl = this.gl;
    const count = props.length;

    const instPos = new Float32Array(count * 3);
    const instScale = new Float32Array(count * 2);
    const instMeta = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const p = props[i];
      instPos[i * 3] = p.x;
      instPos[i * 3 + 1] = 0.25;
      instPos[i * 3 + 2] = p.z;
      instScale[i * 2] = p.scaleX;
      instScale[i * 2 + 1] = p.scaleY;
      instMeta[i * 3] = p.tileIndex;
      instMeta[i * 3 + 1] = p.tintShift;
      instMeta[i * 3 + 2] = 0;
    }

    const vao = gl.createVertexArray();
    const instPosVbo = gl.createBuffer();
    const instScaleVbo = gl.createBuffer();
    const instMetaVbo = gl.createBuffer();
    if (!vao || !instPosVbo || !instScaleVbo || !instMetaVbo) {
      throw new Error('Failed to create instanced flora buffers');
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.unitBottomQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    gl.bindBuffer(gl.ARRAY_BUFFER, instPosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instPos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, instScaleVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instScale, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, instMetaVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instMeta, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);

    return {
      vao,
      instPosVbo,
      instScaleVbo,
      instMetaVbo,
      count,
    };
  }

  private createColoredStaticBuffer(verts: number[]): ColoredBufferGpu {
    const gl = this.gl;
    const data = new Float32Array(verts);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      throw new Error('Failed to create cartographic drafting VAO');
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
    return {vao, vbo, vertexCount: verts.length / 7};
  }

  /**
   * Builds crisp minimalist ink drafting geometry on the flat orthographic sheet:
   * - Subtle perpendicular riverbank scale ticks
   * - Horizontal monoline book shelf baselines with end-ticks under every book shelf row
   * - Clean horizontal leader hairlines connecting river bends to book shelves & artwork
   * - Open paper-filled circular milestone medallions echoing ChronicleSundialIllustration
   */
  private buildStaticCartographicGpu(
    geometry: ValleyGeometry,
    isDark: boolean,
  ): {lines: ColoredBufferGpu; discs: ColoredBufferGpu} {
    const palette = resolveValleyThemePalette(isDark);
    const paperRgb = hexToRgb01(palette.backgroundHex);
    const inkRgb = hexToRgb01(palette.contourInkHex);
    const atlasRgb = hexToRgb01(palette.riverShallowHex);

    const lineVerts: number[] = [];
    const discVerts: number[] = [];

    const pushSeg = (
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      col: readonly number[],
      alpha: number,
      y = 0.4,
    ) => {
      lineVerts.push(
        x1,
        y,
        z1,
        col[0],
        col[1],
        col[2],
        alpha,
        x2,
        y,
        z2,
        col[0],
        col[1],
        col[2],
        alpha,
      );
    };

    const pushDisc = (
      cx: number,
      cz: number,
      radius: number,
      col: readonly number[],
      alpha: number,
      segs = 24,
      y = 0.39,
    ) => {
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        discVerts.push(
          cx,
          y,
          cz,
          col[0],
          col[1],
          col[2],
          alpha,
          cx + Math.cos(a0) * radius,
          y,
          cz + Math.sin(a0) * radius,
          col[0],
          col[1],
          col[2],
          alpha,
          cx + Math.cos(a1) * radius,
          y,
          cz + Math.sin(a1) * radius,
          col[0],
          col[1],
          col[2],
          alpha,
        );
      }
    };

    // Delicate Tufte shoreline ruler ticks along the river edges
    for (let i = 8; i < geometry.samples.length - 8; i += 8) {
      const sp = geometry.samples[i];
      const inner = sp.riverHalfWidth;
      const outer = sp.riverHalfWidth + 0.24;
      pushSeg(
        sp.x + sp.nx * inner,
        sp.z + sp.nz * inner,
        sp.x + sp.nx * outer,
        sp.z + sp.nz * outer,
        inkRgb,
        isDark ? 0.22 : 0.2,
      );
      pushSeg(
        sp.x - sp.nx * inner,
        sp.z - sp.nz * inner,
        sp.x - sp.nx * outer,
        sp.z - sp.nz * outer,
        inkRgb,
        isDark ? 0.22 : 0.2,
      );
    }

    // Era milestone medallions, crisp horizontal book shelf baselines & leader hairlines
    for (const node of geometry.eraNodes) {
      const ringSegs = 28;
      const ringR = 0.32 + node.prominence * 0.1;

      // Opaque paper disc cleanly masks river fill behind the open monoline ring
      pushDisc(node.x, node.z, ringR, paperRgb, 1, 24, 0.39);
      // Inner tiny atlas dot
      pushDisc(node.x, node.z, ringR * 0.28, atlasRgb, 0.72, 16, 0.395);

      for (let s = 0; s < ringSegs; s++) {
        const a0 = (s / ringSegs) * Math.PI * 2;
        const a1 = ((s + 1) / ringSegs) * Math.PI * 2;
        pushSeg(
          node.x + Math.cos(a0) * ringR,
          node.z + Math.sin(a0) * ringR,
          node.x + Math.cos(a1) * ringR,
          node.z + Math.sin(a1) * ringR,
          inkRgb,
          isDark ? 0.72 : 0.68,
        );
      }

      // Quiet short anchor hairline pointing toward the opposite bank illustration
      const artTickStart = node.x + node.artSide * (ringR + 0.1);
      const artTickEnd = node.x + node.artSide * (node.riverHalfWidth + 0.55);
      pushSeg(
        artTickStart,
        node.z,
        artTickEnd,
        node.z,
        inkRgb,
        isDark ? 0.26 : 0.24,
      );
    }

    return {
      lines: this.createColoredStaticBuffer(lineVerts),
      discs: this.createColoredStaticBuffer(discVerts),
    };
  }

  private syncThemeBuffersIfNeeded(isDark: boolean): void {
    if (this.lastAppliedThemeDark === isDark || !this.currentGeometry) {
      return;
    }
    this.lastAppliedThemeDark = isDark;
    const gl = this.gl;

    if (this.terrainMesh) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainMesh.colorVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        isDark
          ? this.terrainMesh.biomeDarkTints
          : this.terrainMesh.biomeLightTints,
      );
      gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainMesh.lushVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        isDark
          ? this.terrainMesh.lushDarkTints
          : this.terrainMesh.lushLightTints,
      );
    }

    if (this.riverMesh) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.riverMesh.deepVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        isDark ? this.riverMesh.deepDark : this.riverMesh.deepLight,
      );
      gl.bindBuffer(gl.ARRAY_BUFFER, this.riverMesh.midVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        isDark ? this.riverMesh.midDark : this.riverMesh.midLight,
      );
    }

    if (this.staticLinesGpu) {
      gl.deleteVertexArray(this.staticLinesGpu.vao);
      gl.deleteBuffer(this.staticLinesGpu.vbo);
    }
    if (this.staticDiscsGpu) {
      gl.deleteVertexArray(this.staticDiscsGpu.vao);
      gl.deleteBuffer(this.staticDiscsGpu.vbo);
    }
    const rebuilt = this.buildStaticCartographicGpu(
      this.currentGeometry,
      isDark,
    );
    this.staticLinesGpu = rebuilt.lines;
    this.staticDiscsGpu = rebuilt.discs;
  }

  /**
   * Renders one crisp flat orthographic WebGL2 frame and returns projected screen anchors
   * plus `needsAnimation` (so the host can pause RAF completely at 0% idle GPU usage).
   */
  renderFrame(input: ValleyRenderFrameInput): ValleyProjectedSceneAnchors {
    const empty: ValleyProjectedSceneAnchors = {
      eraMarkers: [],
      bookMarkers: [],
      marginTicks: [],
      needsAnimation: false,
    };
    if (this.disposed || !this.currentGeometry) {
      return empty;
    }

    const geometry = this.currentGeometry;
    if (geometry.samples.length < 2) {
      return empty;
    }

    this.syncThemeBuffersIfNeeded(input.isDark);

    const gl = this.gl;
    const palette = resolveValleyThemePalette(input.isDark);
    const bgRgb = hexToRgb01(palette.backgroundHex);
    const paperValleyRgb = hexToRgb01(palette.paperValleyHex);
    const paperCrestRgb = hexToRgb01(palette.paperCrestHex);
    const contourInkRgb = hexToRgb01(palette.contourInkHex);
    const accentRgb = hexToRgb01(palette.accentTerracottaHex);
    const riverShallowRgb = hexToRgb01(palette.riverShallowHex);
    const riverBankInkRgb = hexToRgb01(palette.riverBankInkHex);
    const shadowRgb = hexToRgb01(palette.shadowHex);

    const safeW = Math.max(1, input.width);
    const safeH = Math.max(1, input.height);

    const ortho = computeValleyOrthoView(input.cam, geometry, safeW, safeH);
    mat4Ortho(
      this.projMatrix,
      -ortho.halfW,
      ortho.halfW,
      -ortho.halfH,
      ortho.halfH,
      1,
      140,
    );
    mat4LookAt(
      this.viewMatrix,
      ortho.centerX,
      ortho.camY,
      ortho.centerZ,
      ortho.centerX,
      0,
      ortho.centerZ,
      0,
      0,
      -1,
    );
    mat4Multiply(this.viewProjMatrix, this.projMatrix, this.viewMatrix);
    mat4Invert(this.invViewProjMatrix, this.viewProjMatrix);

    const focalEraKey = findNearestEraKey(geometry, input.cam.s);
    const activeEraNode =
      input.selectedClusterKey !== null
        ? geometry.eraNodes.find(
            n => n.cluster.key === input.selectedClusterKey,
          )
        : null;
    const hoverEraNode =
      input.hoveredClusterKey !== null
        ? geometry.eraNodes.find(n => n.cluster.key === input.hoveredClusterKey)
        : null;
    const focalEraNode =
      focalEraKey !== null
        ? geometry.eraNodes.find(n => n.cluster.key === focalEraKey)
        : null;

    const isDarkF = input.isDark ? 1 : 0;
    let needsAnimation = false;

    gl.clearColor(bgRgb[0], bgRgb[1], bgRgb[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Minimalist Drafting Paper & Outer Topographic Hairlines Pass
    if (this.terrainMesh) {
      gl.useProgram(this.terrainProgram);
      gl.disable(gl.BLEND);
      gl.uniformMatrix4fv(
        gl.getUniformLocation(this.terrainProgram, 'uViewProj'),
        false,
        this.viewProjMatrix,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.terrainProgram, 'uPaperValley'),
        paperValleyRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.terrainProgram, 'uPaperCrest'),
        paperCrestRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.terrainProgram, 'uContourInk'),
        contourInkRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.terrainProgram, 'uAccent'),
        accentRgb,
      );
      gl.uniform3f(
        gl.getUniformLocation(this.terrainProgram, 'uActiveEraPos'),
        activeEraNode ? activeEraNode.x : 0,
        0,
        activeEraNode ? activeEraNode.z : 0,
      );
      gl.uniform1f(
        gl.getUniformLocation(this.terrainProgram, 'uHasActiveEra'),
        activeEraNode ? 1 : 0,
      );
      gl.uniform1f(
        gl.getUniformLocation(this.terrainProgram, 'uIsDark'),
        isDarkF,
      );

      gl.bindVertexArray(this.terrainMesh.vao);
      gl.drawElements(
        gl.TRIANGLES,
        this.terrainMesh.indexCount,
        this.terrainMesh.indexType,
        0,
      );
      gl.bindVertexArray(null);
    }

    gl.enable(gl.BLEND);

    // 2. Minimalist Monoline Chronicle River Pass (Static, Zero Movement)
    if (this.riverMesh) {
      gl.useProgram(this.riverProgram);
      gl.uniformMatrix4fv(
        gl.getUniformLocation(this.riverProgram, 'uViewProj'),
        false,
        this.viewProjMatrix,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.riverProgram, 'uPaperValley'),
        paperValleyRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.riverProgram, 'uRiverShallow'),
        riverShallowRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.riverProgram, 'uRiverBankInk'),
        riverBankInkRgb,
      );
      gl.uniform3fv(
        gl.getUniformLocation(this.riverProgram, 'uAccent'),
        accentRgb,
      );
      gl.uniform3f(
        gl.getUniformLocation(this.riverProgram, 'uActiveEraPos'),
        activeEraNode ? activeEraNode.x : 0,
        0,
        activeEraNode ? activeEraNode.z : 0,
      );
      gl.uniform1f(
        gl.getUniformLocation(this.riverProgram, 'uHasActiveEra'),
        activeEraNode ? 1 : 0,
      );
      gl.uniform1f(
        gl.getUniformLocation(this.riverProgram, 'uIsDark'),
        isDarkF,
      );

      gl.bindVertexArray(this.riverMesh.vao);
      gl.drawElements(
        gl.TRIANGLES,
        this.riverMesh.indexCount,
        gl.UNSIGNED_INT,
        0,
      );
      gl.bindVertexArray(null);
    }

    // 3. Sparse Minimalist Monoline Botanical Marginalia Pass
    if (this.floraGpu && this.botanicalAtlasTexture) {
      gl.useProgram(this.floraProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.botanicalAtlasTexture);
      gl.uniform1i(gl.getUniformLocation(this.floraProgram, 'uAtlas'), 0);
      gl.uniformMatrix4fv(
        gl.getUniformLocation(this.floraProgram, 'uViewProj'),
        false,
        this.viewProjMatrix,
      );
      gl.uniform1f(
        gl.getUniformLocation(this.floraProgram, 'uIsDark'),
        isDarkF,
      );

      gl.bindVertexArray(this.floraGpu.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.floraGpu.count);
      gl.bindVertexArray(null);
    }

    const {bookScale: bookZoomScale, artScale: artZoomScale} =
      computeZoomOutVisualScales(input.cam.zoom);

    // 4. Minimalist Editorial Line-Art Era Vignettes Pass
    const artAnim = this.renderBankArtworkPass(
      input,
      ortho.centerZ,
      ortho.halfH,
      focalEraKey,
      accentRgb,
      artZoomScale,
    );
    if (artAnim) {
      needsAnimation = true;
    }

    // 5. Crisp Drafting Ink Lines, Zoom-Synced Book Shelf Baselines & Open Milestone Medallions Pass
    this.renderCartographicLines(
      bgRgb,
      contourInkRgb,
      accentRgb,
      input.isDark,
      ortho.centerZ,
      ortho.halfH,
      bookZoomScale,
      activeEraNode ?? hoverEraNode ?? focalEraNode ?? null,
    );

    // 6. Upright Architectural Book Shelf Gallery & Crisp Graphic Offset Shadows Pass
    const bookResult = this.renderExhibitionBooksPass(
      input,
      ortho.centerZ,
      ortho.halfH,
      focalEraKey,
      accentRgb,
      shadowRgb,
      safeW,
      safeH,
      bookZoomScale,
    );
    if (bookResult.needsAnimation) {
      needsAnimation = true;
    }

    // 7. Project Accessible Direct-Labeled Era Anchors & Left-Margin Chronological Ruler Ticks
    const eraMarkers: ProjectedEraMarker[] = geometry.eraNodes.map(node => {
      const ringR = 0.32 + node.prominence * 0.1;
      const p = projectWorldToScreen(
        node.x,
        0.42,
        node.z - ringR - 0.08,
        this.viewProjMatrix,
        safeW,
        safeH,
      );
      return {
        clusterKey: node.cluster.key,
        eraIndex: node.index,
        screenX: p.screenX,
        screenY: p.screenY,
        bankSide: node.bankSide,
        visible: p.visible,
        depth: p.ndcZ,
      };
    });

    const marginTicks: ProjectedMarginTick[] = [];
    for (const node of geometry.eraNodes) {
      const p = projectWorldToScreen(
        node.x,
        0.4,
        node.z,
        this.viewProjMatrix,
        safeW,
        safeH,
      );
      if (
        p.ndcZ >= -1 &&
        p.ndcZ <= 1 &&
        p.screenY >= 46 &&
        p.screenY <= safeH - 36
      ) {
        marginTicks.push({
          key: `tick-${node.cluster.key}`,
          yearLabel: formatYear(node.cluster.minYear),
          screenY: p.screenY,
          isMajor: true,
          bookCount: node.cluster.books.length,
          isFocal:
            node.cluster.key === (input.selectedClusterKey ?? focalEraKey),
        });
      }
    }

    return {
      eraMarkers,
      bookMarkers: bookResult.markers,
      marginTicks,
      needsAnimation,
    };
  }

  private renderCartographicLines(
    paperRgb: [number, number, number],
    inkRgb: [number, number, number],
    accentRgb: [number, number, number],
    isDark: boolean,
    centerZ: number,
    halfH: number,
    bookZoomScale: number,
    highlightNode: ValleyGeometry['eraNodes'][number] | null,
  ): void {
    const gl = this.gl;
    gl.useProgram(this.lineProgram);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.lineProgram, 'uViewProj'),
      false,
      this.viewProjMatrix,
    );

    if (this.staticDiscsGpu && this.staticDiscsGpu.vertexCount > 0) {
      gl.bindVertexArray(this.staticDiscsGpu.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.staticDiscsGpu.vertexCount);
      gl.bindVertexArray(null);
    }

    if (this.staticLinesGpu && this.staticLinesGpu.vertexCount > 0) {
      gl.bindVertexArray(this.staticLinesGpu.vao);
      gl.drawArrays(gl.LINES, 0, this.staticLinesGpu.vertexCount);
      gl.bindVertexArray(null);
    }

    const dynamicLines: number[] = [];
    const pushDynamicSeg = (
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      col: readonly number[],
      alpha: number,
      y = 0.4,
    ) => {
      dynamicLines.push(
        x1,
        y,
        z1,
        col[0],
        col[1],
        col[2],
        alpha,
        x2,
        y,
        z2,
        col[0],
        col[1],
        col[2],
        alpha,
      );
    };

    // Draw zoom-synced monoline book shelf baselines, bookend ticks & river-to-shelf leaders
    const zCull = halfH + 10 * bookZoomScale;
    for (const anchor of this.eraShelfAnchors) {
      const {node, innerEdgeX, pivotZ, ringR} = anchor;
      if (node.bookSlots.length === 0 || Math.abs(node.z - centerZ) > zCull) {
        continue;
      }

      const outwardShift = node.bankSide * (bookZoomScale - 1) * 0.35;
      const tiers = new Map<number, ValleyBookSlot[]>();
      for (const slot of node.bookSlots) {
        const arr = tiers.get(slot.tier) ?? [];
        arr.push(slot);
        tiers.set(slot.tier, arr);
      }

      let primaryShelfEdgeX: number | null = null;
      let primaryShelfZ = node.z;
      const hasUpperShelf = tiers.has(1);

      for (const [tierKey, slots] of tiers.entries()) {
        if (slots.length === 0) {
          continue;
        }
        let minLeft = Infinity;
        let maxRight = -Infinity;
        let maxBottom = -Infinity;
        for (const s of slots) {
          const sx =
            innerEdgeX + outwardShift + (s.x - innerEdgeX) * bookZoomScale;
          const sz = pivotZ + (s.z - pivotZ) * bookZoomScale;
          const halfW = BOOK_BASE_W * 0.5 * s.scale * bookZoomScale;
          const halfHBook = BOOK_BASE_H * 0.5 * s.scale * bookZoomScale;
          if (sx - halfW < minLeft) {
            minLeft = sx - halfW;
          }
          if (sx + halfW > maxRight) {
            maxRight = sx + halfW;
          }
          if (sz + halfHBook > maxBottom) {
            maxBottom = sz + halfHBook;
          }
        }
        const shelfLeft = minLeft - 0.36 * bookZoomScale;
        const shelfRight = maxRight + 0.36 * bookZoomScale;
        const shelfZ = maxBottom + 0.08 * bookZoomScale;
        const endTickH = 0.14 * bookZoomScale;

        pushDynamicSeg(
          shelfLeft,
          shelfZ,
          shelfRight,
          shelfZ,
          inkRgb,
          isDark ? 0.54 : 0.52,
        );
        pushDynamicSeg(
          shelfLeft,
          shelfZ - endTickH,
          shelfLeft,
          shelfZ,
          inkRgb,
          isDark ? 0.44 : 0.42,
        );
        pushDynamicSeg(
          shelfRight,
          shelfZ - endTickH,
          shelfRight,
          shelfZ,
          inkRgb,
          isDark ? 0.44 : 0.42,
        );

        if (
          (hasUpperShelf && tierKey === 1) ||
          (!hasUpperShelf && tierKey === 0)
        ) {
          primaryShelfEdgeX = node.bankSide > 0 ? shelfLeft : shelfRight;
          primaryShelfZ = shelfZ;
        }
      }

      if (primaryShelfEdgeX !== null) {
        const startX = node.x + node.bankSide * (ringR + 0.1);
        const elbowX = node.x + node.bankSide * (node.riverHalfWidth + 0.55);
        pushDynamicSeg(
          startX,
          node.z,
          elbowX,
          node.z,
          inkRgb,
          isDark ? 0.32 : 0.28,
        );
        pushDynamicSeg(
          elbowX,
          node.z,
          elbowX,
          primaryShelfZ,
          inkRgb,
          isDark ? 0.26 : 0.22,
        );
        pushDynamicSeg(
          elbowX,
          primaryShelfZ,
          primaryShelfEdgeX,
          primaryShelfZ,
          inkRgb,
          isDark ? 0.32 : 0.28,
        );
      }
    }

    // Active / Focal Era Terracotta Double-Ring Seal (echoes ChronicleSundialIllustration)
    if (highlightNode) {
      const ringSegs = 36;
      const outerR = 0.48 + highlightNode.prominence * 0.14;
      const innerR = outerR * 0.64;
      const dotR = innerR * 0.42;

      const discVerts: number[] = [];
      const addDisc = (
        radius: number,
        col: readonly number[],
        alpha: number,
      ) => {
        for (let s = 0; s < 24; s++) {
          const a0 = (s / 24) * Math.PI * 2;
          const a1 = ((s + 1) / 24) * Math.PI * 2;
          discVerts.push(
            highlightNode.x,
            0.41,
            highlightNode.z,
            col[0],
            col[1],
            col[2],
            alpha,
            highlightNode.x + Math.cos(a0) * radius,
            0.41,
            highlightNode.z + Math.sin(a0) * radius,
            col[0],
            col[1],
            col[2],
            alpha,
            highlightNode.x + Math.cos(a1) * radius,
            0.41,
            highlightNode.z + Math.sin(a1) * radius,
            col[0],
            col[1],
            col[2],
            alpha,
          );
        }
      };
      addDisc(innerR, paperRgb, 1);
      addDisc(dotR, accentRgb, 0.94);

      gl.bindVertexArray(this.activeDiscsVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.activeDiscsVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(discVerts),
        gl.DYNAMIC_DRAW,
      );
      gl.drawArrays(gl.TRIANGLES, 0, discVerts.length / 7);
      gl.bindVertexArray(null);

      const addRing = (radius: number, alpha: number) => {
        for (let s = 0; s < ringSegs; s++) {
          const a0 = (s / ringSegs) * Math.PI * 2;
          const a1 = ((s + 1) / ringSegs) * Math.PI * 2;
          pushDynamicSeg(
            highlightNode.x + Math.cos(a0) * radius,
            highlightNode.z + Math.sin(a0) * radius,
            highlightNode.x + Math.cos(a1) * radius,
            highlightNode.z + Math.sin(a1) * radius,
            accentRgb,
            alpha,
            0.42,
          );
        }
      };
      addRing(outerR, 0.5);
      addRing(innerR, 0.94);
    }

    if (dynamicLines.length > 0) {
      gl.bindVertexArray(this.activeLinesVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.activeLinesVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(dynamicLines),
        gl.DYNAMIC_DRAW,
      );
      gl.drawArrays(gl.LINES, 0, dynamicLines.length / 7);
      gl.bindVertexArray(null);
    }
  }

  private renderBankArtworkPass(
    input: ValleyRenderFrameInput,
    centerZ: number,
    halfH: number,
    focalEraKey: number | null,
    accentRgb: [number, number, number],
    artZoomScale: number,
  ): boolean {
    const gl = this.gl;
    const zCull = halfH + 8 * artZoomScale;
    let needsAnimation = false;

    const visibleItems: BankArtDrawState[] = [];
    for (const state of this.bankArtStates) {
      if (Math.abs(state.slot.z - centerZ) > zCull) {
        continue;
      }
      visibleItems.push(state);
    }
    if (visibleItems.length === 0) {
      return false;
    }

    gl.useProgram(this.bankArtProgram);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.bankArtProgram, 'uViewProj'),
      false,
      this.viewProjMatrix,
    );
    gl.uniform1f(
      gl.getUniformLocation(this.bankArtProgram, 'uIsDark'),
      input.isDark ? 1 : 0,
    );
    gl.uniform3fv(
      gl.getUniformLocation(this.bankArtProgram, 'uAccent'),
      accentRgb,
    );
    gl.uniform1i(gl.getUniformLocation(this.bankArtProgram, 'uMap'), 0);

    const uCenter = gl.getUniformLocation(this.bankArtProgram, 'uCenter');
    const uRight = gl.getUniformLocation(this.bankArtProgram, 'uRight');
    const uUp = gl.getUniformLocation(this.bankArtProgram, 'uUp');
    const uSize = gl.getUniformLocation(this.bankArtProgram, 'uSize');
    const uHasTex = gl.getUniformLocation(this.bankArtProgram, 'uHasTexture');
    const uOpacity = gl.getUniformLocation(this.bankArtProgram, 'uOpacity');
    const uEmphasis = gl.getUniformLocation(this.bankArtProgram, 'uEmphasis');

    gl.bindVertexArray(this.unitCenteredQuadVao);

    for (const state of visibleItems) {
      const {slot} = state;
      const tex = this.artCache.requestTexture(slot.imageUrl);
      if (!tex) {
        continue;
      }

      const isActive =
        input.selectedClusterKey === slot.clusterKey ||
        input.hoveredClusterKey === slot.clusterKey ||
        focalEraKey === slot.clusterKey;

      const targetOpacity = isActive ? 1 : 0.86;
      if (
        input.reducedMotion ||
        Math.abs(targetOpacity - state.currentOpacity) < 0.005
      ) {
        state.currentOpacity = targetOpacity;
      } else {
        state.currentOpacity += (targetOpacity - state.currentOpacity) * 0.16;
        needsAnimation = true;
      }

      const scaledW = slot.width * artZoomScale;
      const scaledH = slot.height * artZoomScale;
      // Expand subtly outward from the riverbank as zoom decreases so art never clips the channel
      const outwardOffsetX =
        slot.bankSide * slot.width * 0.5 * (artZoomScale - 1) * 0.92;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform3f(uCenter, slot.x + outwardOffsetX, 0.35, slot.z);
      gl.uniform3f(uRight, 1, 0, 0);
      gl.uniform3f(uUp, 0, 0, -1);
      gl.uniform2f(uSize, scaledW, scaledH);
      gl.uniform1f(uHasTex, 1);
      gl.uniform1f(uOpacity, state.currentOpacity);
      gl.uniform1f(uEmphasis, isActive ? 1 : 0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    gl.bindVertexArray(null);
    return needsAnimation;
  }

  private renderExhibitionBooksPass(
    input: ValleyRenderFrameInput,
    centerZ: number,
    halfH: number,
    focalEraKey: number | null,
    accentRgb: [number, number, number],
    shadowRgb: [number, number, number],
    viewportW: number,
    viewportH: number,
    bookZoomScale: number,
  ): {markers: ProjectedBookMarker[]; needsAnimation: boolean} {
    const gl = this.gl;
    const zCull = halfH + 8 * bookZoomScale;
    const zoomPresence = smoothstep(0.1, 0.2, input.cam.zoom);
    let needsAnimation = false;

    const visibleBooks: BookDrawState[] = [];
    for (const state of this.bookStates) {
      const {slot} = state;
      const outwardShift = slot.bankSide * (bookZoomScale - 1) * 0.35;
      const scaledX =
        state.shelfInnerEdgeX +
        outwardShift +
        (slot.x - state.shelfInnerEdgeX) * bookZoomScale;
      const scaledZ =
        state.shelfPivotZ + (slot.z - state.shelfPivotZ) * bookZoomScale;

      if (Math.abs(scaledZ - centerZ) > zCull) {
        state.opacity = 0;
        continue;
      }

      const isEraFocused =
        input.selectedClusterKey === slot.clusterKey ||
        input.hoveredClusterKey === slot.clusterKey ||
        focalEraKey === slot.clusterKey;
      const isHovered =
        input.hoveredBookId === slot.book.id ||
        input.highlightedBookId === slot.book.id;

      const targetOpacity = zoomPresence * (isEraFocused ? 1 : 0.92);
      if (targetOpacity < 0.03) {
        state.opacity = 0;
        continue;
      }

      const targetHover = isHovered ? 1 : 0;
      if (
        input.reducedMotion ||
        Math.abs(targetHover - state.currentHover) < 0.005
      ) {
        state.currentHover = targetHover;
      } else {
        state.currentHover += (targetHover - state.currentHover) * 0.22;
        needsAnimation = true;
      }

      state.opacity = targetOpacity;
      const scaleBoost = bookZoomScale * (1 + state.currentHover * 0.07);
      const w = BOOK_BASE_W * slot.scale * scaleBoost;
      const h = BOOK_BASE_H * slot.scale * scaleBoost;
      state.halfW = w * 0.5;
      state.halfH = h * 0.5;
      state.right.x = 1;
      state.right.y = 0;
      state.right.z = 0;
      state.up.x = 0;
      state.up.y = 0;
      state.up.z = -1;
      state.center.x = scaledX;
      state.center.y = 0.55;
      // Subtle upward editorial lift on hover (North = -Z)
      state.center.z = scaledZ - state.currentHover * 0.18 * bookZoomScale;

      visibleBooks.push(state);
    }

    if (visibleBooks.length === 0) {
      return {markers: [], needsAnimation};
    }

    // Draw hovered book last so its crisp border always sits on top
    visibleBooks.sort((a, b) => a.currentHover - b.currentHover);

    // 6a. Crisp graphic flat offset paper drop shadow behind every visible upright book
    const count = visibleBooks.length;
    const shadowPos = new Float32Array(count * 3);
    const shadowRad = new Float32Array(count * 2);
    const shadowAlp = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const state = visibleBooks[i];
      const offsetShift = (0.08 + state.currentHover * 0.06) * bookZoomScale;
      shadowPos[i * 3] = state.center.x + offsetShift;
      shadowPos[i * 3 + 1] = 0.45;
      shadowPos[i * 3 + 2] = state.center.z + offsetShift * 1.15;
      shadowRad[i * 2] = state.halfW;
      shadowRad[i * 2 + 1] = state.halfH;
      shadowAlp[i] = state.opacity * (input.isDark ? 0.72 : 0.85);
    }

    gl.useProgram(this.shadowProgram);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.shadowProgram, 'uViewProj'),
      false,
      this.viewProjMatrix,
    );
    gl.uniform3fv(
      gl.getUniformLocation(this.shadowProgram, 'uShadowColor'),
      shadowRgb,
    );

    gl.bindVertexArray(this.bookShadowVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bookShadowPosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, shadowPos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bookShadowRadiusVbo);
    gl.bufferData(gl.ARRAY_BUFFER, shadowRad, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bookShadowAlphaVbo);
    gl.bufferData(gl.ARRAY_BUFFER, shadowAlp, gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    gl.bindVertexArray(null);

    // 6b. Crisp upright architectural book covers
    gl.useProgram(this.bookProgram);
    gl.uniformMatrix4fv(
      gl.getUniformLocation(this.bookProgram, 'uViewProj'),
      false,
      this.viewProjMatrix,
    );
    gl.uniform1f(
      gl.getUniformLocation(this.bookProgram, 'uIsDark'),
      input.isDark ? 1 : 0,
    );
    gl.uniform3fv(
      gl.getUniformLocation(this.bookProgram, 'uAccent'),
      accentRgb,
    );
    gl.uniform1i(gl.getUniformLocation(this.bookProgram, 'uCover'), 0);

    const uCenter = gl.getUniformLocation(this.bookProgram, 'uCenter');
    const uRight = gl.getUniformLocation(this.bookProgram, 'uRight');
    const uUp = gl.getUniformLocation(this.bookProgram, 'uUp');
    const uSize = gl.getUniformLocation(this.bookProgram, 'uSize');
    const uOpacity = gl.getUniformLocation(this.bookProgram, 'uOpacity');
    const uHover = gl.getUniformLocation(this.bookProgram, 'uHover');
    const uIsHero = gl.getUniformLocation(this.bookProgram, 'uIsHero');

    gl.bindVertexArray(this.unitCenteredQuadVao);

    const projectedBooks: ProjectedBookMarker[] = [];

    for (const state of visibleBooks) {
      const tex = this.coverManager.getTextureForBook(state.slot.book);
      if (!tex) {
        continue;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform3f(uCenter, state.center.x, state.center.y, state.center.z);
      gl.uniform3f(uRight, 1, 0, 0);
      gl.uniform3f(uUp, 0, 0, -1);
      gl.uniform2f(uSize, state.halfW * 2, state.halfH * 2);
      gl.uniform1f(uOpacity, state.opacity);
      gl.uniform1f(uHover, state.currentHover);
      gl.uniform1f(uIsHero, state.slot.isHero ? 1 : 0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      const proj = projectWorldToScreen(
        state.center.x,
        state.center.y,
        state.center.z - state.halfH - 0.14,
        this.viewProjMatrix,
        viewportW,
        viewportH,
      );
      if (proj.visible) {
        projectedBooks.push({
          slotId: state.slot.id,
          bookId: state.slot.book.id,
          clusterKey: state.slot.clusterKey,
          screenX: proj.screenX,
          screenY: proj.screenY,
          visible: true,
          depth: proj.ndcZ,
        });
      }
    }

    gl.bindVertexArray(null);
    return {markers: projectedBooks, needsAnimation};
  }

  /**
   * Exact orthographic picking against all visible upright exhibition books.
   */
  raycastBookAt(
    screenX: number,
    screenY: number,
    width: number,
    height: number,
  ): {bookId: string; clusterKey: number; slotId: string} | null {
    if (this.disposed || this.bookStates.length === 0) {
      return null;
    }

    const ray = unprojectScreenRay(
      screenX,
      screenY,
      width,
      height,
      this.invViewProjMatrix,
    );

    let bestHit: {bookId: string; clusterKey: number; slotId: string} | null =
      null;
    let bestPriority = -1;

    for (const state of this.bookStates) {
      if (state.opacity < 0.2) {
        continue;
      }
      const dist = rayIntersectsOrientedQuad(
        ray,
        state.center,
        state.right,
        state.up,
        state.halfW * 1.06,
        state.halfH * 1.06,
      );
      if (dist !== null) {
        const priority = state.currentHover * 10 + (state.slot.isHero ? 1 : 0);
        if (priority >= bestPriority) {
          bestPriority = priority;
          bestHit = {
            bookId: state.slot.book.id,
            clusterKey: state.slot.clusterKey,
            slotId: state.slot.id,
          };
        }
      }
    }

    return bestHit;
  }

  private clearGeometryGpu(): void {
    const gl = this.gl;
    if (this.terrainMesh) {
      gl.deleteVertexArray(this.terrainMesh.vao);
      gl.deleteBuffer(this.terrainMesh.vbo);
      gl.deleteBuffer(this.terrainMesh.colorVbo);
      gl.deleteBuffer(this.terrainMesh.lushVbo);
      gl.deleteBuffer(this.terrainMesh.ibo);
      this.terrainMesh = null;
    }
    if (this.riverMesh) {
      gl.deleteVertexArray(this.riverMesh.vao);
      gl.deleteBuffer(this.riverMesh.vbo);
      gl.deleteBuffer(this.riverMesh.deepVbo);
      gl.deleteBuffer(this.riverMesh.midVbo);
      gl.deleteBuffer(this.riverMesh.ibo);
      this.riverMesh = null;
    }
    if (this.floraGpu) {
      gl.deleteVertexArray(this.floraGpu.vao);
      gl.deleteBuffer(this.floraGpu.instPosVbo);
      gl.deleteBuffer(this.floraGpu.instScaleVbo);
      gl.deleteBuffer(this.floraGpu.instMetaVbo);
      this.floraGpu = null;
    }
    if (this.staticLinesGpu) {
      gl.deleteVertexArray(this.staticLinesGpu.vao);
      gl.deleteBuffer(this.staticLinesGpu.vbo);
      this.staticLinesGpu = null;
    }
    if (this.staticDiscsGpu) {
      gl.deleteVertexArray(this.staticDiscsGpu.vao);
      gl.deleteBuffer(this.staticDiscsGpu.vbo);
      this.staticDiscsGpu = null;
    }
    this.eraShelfAnchors = [];
    this.bankArtStates = [];
    this.bookStates = [];
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const gl = this.gl;
    this.clearGeometryGpu();
    this.coverManager.disposeAll();
    this.artCache.disposeAll();
    if (this.botanicalAtlasTexture) {
      gl.deleteTexture(this.botanicalAtlasTexture);
    }
    gl.deleteVertexArray(this.unitCenteredQuadVao);
    gl.deleteBuffer(this.unitCenteredQuadVbo);
    gl.deleteBuffer(this.unitBottomQuadVbo);
    gl.deleteBuffer(this.unitShadowQuadVbo);
    gl.deleteVertexArray(this.bookShadowVao);
    gl.deleteBuffer(this.bookShadowPosVbo);
    gl.deleteBuffer(this.bookShadowRadiusVbo);
    gl.deleteBuffer(this.bookShadowAlphaVbo);
    gl.deleteVertexArray(this.activeLinesVao);
    gl.deleteBuffer(this.activeLinesVbo);
    gl.deleteVertexArray(this.activeDiscsVao);
    gl.deleteBuffer(this.activeDiscsVbo);
    gl.deleteProgram(this.terrainProgram);
    gl.deleteProgram(this.riverProgram);
    gl.deleteProgram(this.floraProgram);
    gl.deleteProgram(this.shadowProgram);
    gl.deleteProgram(this.bankArtProgram);
    gl.deleteProgram(this.bookProgram);
    gl.deleteProgram(this.lineProgram);
  }
}
