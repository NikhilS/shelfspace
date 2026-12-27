import {type LandscapePropKind} from './valleyTypes';

/**
 * Generates a crisp 1024x512 (4x2 = 8 species) minimalist editorial monoline ink
 * botanical sprite atlas on an offscreen Canvas2D for GPU instancing.
 *
 * Mirrors book(ish)'s existing spot illustration aesthetic (consistent espresso-black
 * monoline ink + ONE restrained flat offset geometric spot-color shape in muted
 * sage-teal or warm terracotta clay — zero cluttered brushwork or heavy washes).
 *
 * Tile index layout (row 0 = top, row 1 = bottom):
 * 0: Minimal Mediterranean Cypress Pair
 * 1: Minimal Broadleaf Oak Cloud-Tree
 * 2: Minimal Geometric Alpine Fir
 * 3: Minimal Curved Oasis Date Palm
 * 4: Minimal Segmented Jade Bamboo
 * 5: Minimal Arched Olive Grove Tree
 * 6: Minimal Terracotta Autumn Maple
 * 7: Minimal Riparian River Reeds
 */
export const BOTANICAL_ATLAS_COLS = 4;
export const BOTANICAL_ATLAS_ROWS = 2;
const TILE_SIZE = 256;

const INK = '#1C1917';
const SAGE = '#6B8E82';
const TERRACOTTA = '#B54D2B';

export const PROP_KIND_TO_TILE: Record<LandscapePropKind, number> = {
  cypress: 0,
  oak: 1,
  pine: 2,
  palm: 3,
  bamboo: 4,
  olive: 5,
  maple: 6,
  reed: 7,
};

function setMonolineStyle(ctx: CanvasRenderingContext2D, width = 4.2): void {
  ctx.strokeStyle = INK;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function drawGroundTick(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  halfW: number,
): void {
  setMonolineStyle(ctx, 3.2);
  ctx.beginPath();
  ctx.moveTo(cx - halfW, y);
  ctx.lineTo(cx + halfW, y);
  ctx.stroke();
}

function drawCypressTile(ctx: CanvasRenderingContext2D): void {
  // Flat offset muted sage-teal teardrop accent behind main spire
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = SAGE;
  ctx.beginPath();
  ctx.moveTo(116, 44);
  ctx.bezierCurveTo(142, 92, 140, 174, 116, 206);
  ctx.bezierCurveTo(92, 174, 90, 92, 116, 44);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Tall minimalist cypress spire
  setMonolineStyle(ctx, 4.2);
  ctx.beginPath();
  ctx.moveTo(108, 40);
  ctx.bezierCurveTo(134, 92, 132, 176, 108, 206);
  ctx.bezierCurveTo(84, 176, 82, 92, 108, 40);
  ctx.closePath();
  ctx.stroke();

  // Clean central stem & base
  ctx.beginPath();
  ctx.moveTo(108, 128);
  ctx.lineTo(108, 232);
  ctx.stroke();

  // Companion smaller spire for witty rhythmic balance
  ctx.beginPath();
  ctx.moveTo(160, 102);
  ctx.bezierCurveTo(178, 136, 178, 190, 160, 212);
  ctx.bezierCurveTo(142, 190, 142, 136, 160, 102);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(160, 172);
  ctx.lineTo(160, 232);
  ctx.stroke();

  drawGroundTick(ctx, 134, 232, 46);
}

function drawOakTile(ctx: CanvasRenderingContext2D): void {
  // Single offset sage-teal circle resting gently behind the canopy
  ctx.save();
  ctx.globalAlpha = 0.26;
  ctx.fillStyle = SAGE;
  ctx.beginPath();
  ctx.arc(140, 114, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Minimal editorial cloud-crown silhouette (three clean overlapping arcs)
  setMonolineStyle(ctx, 4.2);
  ctx.beginPath();
  ctx.arc(92, 128, 34, Math.PI * 0.48, Math.PI * 1.62);
  ctx.arc(130, 92, 42, Math.PI * 1.05, Math.PI * 1.98);
  ctx.arc(166, 128, 34, Math.PI * 1.4, Math.PI * 0.52);
  ctx.closePath();
  ctx.stroke();

  // Expressive forked Y-trunk
  ctx.beginPath();
  ctx.moveTo(128, 232);
  ctx.lineTo(128, 138);
  ctx.moveTo(128, 162);
  ctx.lineTo(104, 134);
  ctx.moveTo(128, 152);
  ctx.lineTo(152, 130);
  ctx.stroke();

  drawGroundTick(ctx, 128, 232, 34);
}

function drawPineTile(ctx: CanvasRenderingContext2D): void {
  // Clean geometric offset sage-teal triangle accent
  ctx.save();
  ctx.globalAlpha = 0.26;
  ctx.fillStyle = SAGE;
  ctx.beginPath();
  ctx.moveTo(138, 56);
  ctx.lineTo(186, 198);
  ctx.lineTo(96, 198);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Three crisp architectural chevron tiers on one vertical stem
  setMonolineStyle(ctx, 4.2);
  const tiers = [
    {tipY: 42, baseY: 102, halfW: 34},
    {tipY: 86, baseY: 152, halfW: 50},
    {tipY: 134, baseY: 202, halfW: 66},
  ];
  for (const tier of tiers) {
    ctx.beginPath();
    ctx.moveTo(128 - tier.halfW, tier.baseY);
    ctx.lineTo(128, tier.tipY);
    ctx.lineTo(128 + tier.halfW, tier.baseY);
    ctx.stroke();
  }

  // Straight minimalist spine & trunk
  ctx.beginPath();
  ctx.moveTo(128, 42);
  ctx.lineTo(128, 232);
  ctx.stroke();

  drawGroundTick(ctx, 128, 232, 30);
}

function drawPalmTile(ctx: CanvasRenderingContext2D): void {
  // Subtle terracotta sun disc nestled beside the fronds
  ctx.save();
  ctx.globalAlpha = 0.78;
  ctx.fillStyle = TERRACOTTA;
  ctx.beginPath();
  ctx.arc(170, 74, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Soft muted sage-teal sand swell beneath trunk
  ctx.save();
  ctx.globalAlpha = 0.24;
  ctx.fillStyle = SAGE;
  ctx.beginPath();
  ctx.ellipse(124, 224, 52, 12, 0, Math.PI, Math.PI * 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Single graceful sweeping curved trunk
  setMonolineStyle(ctx, 4.4);
  ctx.beginPath();
  ctx.moveTo(110, 232);
  ctx.quadraticCurveTo(106, 162, 134, 96);
  ctx.stroke();

  // Five clean calligraphic palm frond arcs
  setMonolineStyle(ctx, 3.8);
  const fronds: ReadonlyArray<readonly [number, number, number, number]> = [
    [94, 72, 62, 108],
    [104, 62, 86, 52],
    [146, 58, 174, 58],
    [168, 78, 198, 110],
    [154, 102, 178, 140],
  ];
  for (const [cx, cy, ex, ey] of fronds) {
    ctx.beginPath();
    ctx.moveTo(134, 96);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }

  drawGroundTick(ctx, 118, 232, 36);
}

function drawBambooTile(ctx: CanvasRenderingContext2D): void {
  // Soft vertical sage-teal accent bar offset behind main stalk
  ctx.save();
  ctx.globalAlpha = 0.26;
  ctx.fillStyle = SAGE;
  ctx.fillRect(114, 52, 18, 176);
  ctx.restore();

  setMonolineStyle(ctx, 4.0);
  const stalks = [
    {x: 92, topY: 74, lean: -8, nodes: [116, 158, 198]},
    {x: 128, topY: 44, lean: 4, nodes: [92, 136, 180, 212]},
    {x: 162, topY: 96, lean: 12, nodes: [138, 184]},
  ];

  for (const s of stalks) {
    ctx.beginPath();
    ctx.moveTo(s.x, 232);
    ctx.quadraticCurveTo(s.x + s.lean * 0.4, 148, s.x + s.lean, s.topY);
    ctx.stroke();

    // Crisp horizontal bamboo culm node ticks
    for (const ny of s.nodes) {
      const t = (232 - ny) / Math.max(1, 232 - s.topY);
      const nx = s.x + s.lean * t * t;
      ctx.beginPath();
      ctx.moveTo(nx - 6, ny);
      ctx.lineTo(nx + 6, ny);
      ctx.stroke();
    }
  }

  // Minimalist pointed leaf strokes (radical economy of line)
  setMonolineStyle(ctx, 3.4);
  const leaves: ReadonlyArray<readonly [number, number, number, number]> = [
    [130, 88, 158, 66],
    [130, 88, 162, 82],
    [90, 114, 62, 98],
    [90, 114, 66, 124],
    [168, 136, 196, 120],
  ];
  for (const [x1, y1, x2, y2] of leaves) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo((x1 + x2) * 0.5, y1 - 8, x2, y2);
    ctx.stroke();
  }

  drawGroundTick(ctx, 128, 232, 48);
}

function drawOliveTile(ctx: CanvasRenderingContext2D): void {
  // Flat offset sage-teal oval canopy tint
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = SAGE;
  ctx.beginPath();
  ctx.ellipse(138, 118, 56, 36, -0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Gnarled minimal curved trunk & two graceful boughs
  setMonolineStyle(ctx, 4.2);
  ctx.beginPath();
  ctx.moveTo(122, 232);
  ctx.quadraticCurveTo(136, 192, 124, 144);
  ctx.moveTo(126, 164);
  ctx.quadraticCurveTo(104, 150, 88, 136);
  ctx.moveTo(128, 158);
  ctx.quadraticCurveTo(150, 144, 166, 134);
  ctx.stroke();

  // Open airy monoline canopy contour
  ctx.beginPath();
  ctx.ellipse(126, 114, 58, 36, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Three tiny open blossom circles inside canopy
  setMonolineStyle(ctx, 2.8);
  const buds: ReadonlyArray<readonly [number, number]> = [
    [98, 108],
    [130, 96],
    [156, 116],
  ];
  for (const [bx, by] of buds) {
    ctx.beginPath();
    ctx.arc(bx, by, 4.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawGroundTick(ctx, 126, 232, 34);
}

function drawMapleTile(ctx: CanvasRenderingContext2D): void {
  // Warm flat offset terracotta clay accent circle (iconic autumn character!)
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = TERRACOTTA;
  ctx.beginPath();
  ctx.arc(140, 112, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Crisp minimalist diamond-lobe crown silhouette
  setMonolineStyle(ctx, 4.2);
  ctx.beginPath();
  ctx.moveTo(128, 52);
  ctx.quadraticCurveTo(176, 86, 178, 134);
  ctx.quadraticCurveTo(158, 164, 128, 162);
  ctx.quadraticCurveTo(98, 164, 78, 134);
  ctx.quadraticCurveTo(80, 86, 128, 52);
  ctx.closePath();
  ctx.stroke();

  // Central trunk + delicate Y veins
  ctx.beginPath();
  ctx.moveTo(128, 232);
  ctx.lineTo(128, 102);
  ctx.moveTo(128, 146);
  ctx.lineTo(104, 122);
  ctx.moveTo(128, 138);
  ctx.lineTo(152, 118);
  ctx.stroke();

  drawGroundTick(ctx, 128, 232, 32);
}

function drawReedTile(ctx: CanvasRenderingContext2D): void {
  // Minimal terracotta cattail heads
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = TERRACOTTA;
  ctx.beginPath();
  ctx.ellipse(106, 112, 5.5, 16, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(154, 126, 5.5, 15, 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Five clean rhythmic calligraphic grass strokes
  setMonolineStyle(ctx, 3.8);
  const blades: ReadonlyArray<readonly [number, number, number, number]> = [
    [90, 232, 64, 148],
    [110, 232, 104, 96],
    [128, 232, 130, 82],
    [146, 232, 156, 110],
    [166, 232, 192, 152],
  ];
  for (const [bx, by, tx, ty] of blades) {
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo((bx + tx) * 0.5, (by + ty) * 0.45, tx, ty);
    ctx.stroke();
  }

  // Quiet single horizontal water-ripple line beneath reeds
  setMonolineStyle(ctx, 3.0);
  ctx.beginPath();
  ctx.moveTo(76, 232);
  ctx.lineTo(180, 232);
  ctx.stroke();
}

/**
 * Creates the 1024x512 minimalist editorial line-art botanical sprite sheet canvas.
 */
export function createBotanicalAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = BOTANICAL_ATLAS_COLS * TILE_SIZE;
  canvas.height = BOTANICAL_ATLAS_ROWS * TILE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const painters: ReadonlyArray<(c: CanvasRenderingContext2D) => void> = [
    drawCypressTile,
    drawOakTile,
    drawPineTile,
    drawPalmTile,
    drawBambooTile,
    drawOliveTile,
    drawMapleTile,
    drawReedTile,
  ];

  for (let i = 0; i < painters.length; i++) {
    const col = i % BOTANICAL_ATLAS_COLS;
    const row = Math.floor(i / BOTANICAL_ATLAS_COLS);
    ctx.save();
    ctx.translate(col * TILE_SIZE, row * TILE_SIZE);
    ctx.beginPath();
    ctx.rect(0, 0, TILE_SIZE, TILE_SIZE);
    ctx.clip();
    painters[i](ctx);
    ctx.restore();
  }

  return canvas;
}
