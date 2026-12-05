import * as Phaser from 'phaser';
import { DECK_STORY_HEIGHT_PX } from '@/config/game.config';
import { IsometricProjection, isoToScreen, Point2D } from '@/utils/isometric';
import type { ShipWaterGeometry } from '@/systems/ShipWaterMotion';

export const SHIP_ARTWORK_KEY = 'reference-ship-hull';

// Measured white deck-inlay corners in reference-hull.png: stern, bow/far,
// bow/near, stern/near. The live 10 x 6 board is fitted to these four anchors.
const ART_BOARD = [
  { x: 1093.076, y: 143.827 },
  { x: 447.586, y: 455.745 },
  { x: 802.918, y: 645.276 },
  { x: 1433.356, y: 324.121 },
];
const ART_COLUMNS = 10;
const ART_ROWS = 6;
const RESOLUTION = 2;

// Physical outer-deck/keel calibration in reference-hull.png, independent of
// the inset playable white rectangle. At source x=900/1000, respectively:
// far deck wood edges y=202/154, near wood/hull joints y=655/606, and keel
// bottoms y=790/746. Their midpoint gives a 137.5px physical hull depth;
// treating the near-side playable boundary as the deck adds ~30 world px to
// that depth and incorrectly shifts the wake toward the camera-facing side.
const ART_HULL_SECTION = {
  x: 950, farDeckY: 178, nearDeckY: 630.5, keelY: 768,
  // Midpoint X of the outer aft deck corners, rather than the playable inset.
  transomX: 1314,
};
// Midpoint of the visible outer stern edge, measured between the far aft
// corner (1117,120) and the near aft turn (1510,320). Attach visible foam here;
// the submerged center lies below this edge and makes the trail look too low.
const ART_WAKE_ORIGIN = { x: (1117 + 1510) / 2, y: (120 + 320) / 2 };

function polygon(points: Point2D[]): Path2D {
  const result = new Path2D();
  points.forEach((p, i) => i ? result.lineTo(p.x, p.y) : result.moveTo(p.x, p.y));
  result.closePath();
  return result;
}

/** Reference artwork surrounding the unchanged, independently interactive board. */
export class ShipHullRenderer {
  private readonly body: Phaser.GameObjects.Image;
  private readonly frontRail: Phaser.GameObjects.Image;
  private readonly bodyKey: string;
  private readonly railKey: string;
  private bodyTexture: Phaser.Textures.CanvasTexture | null = null;
  private railTexture: Phaser.Textures.CanvasTexture | null = null;
  private layoutKey = '';
  private bounds = { x: 0, y: 0, width: 1, height: 1 };
  private waterline: Point2D[] = [];
  private waterGeometry: ShipWaterGeometry | null = null;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    this.bodyKey = `ship-shell-${scene.sys.settings.key}`;
    this.railKey = `${this.bodyKey}-rail`;
    this.body = scene.add.image(0, 0, '__WHITE').setOrigin(0, 0).setDepth(-1).setVisible(false);
    this.frontRail = scene.add.image(0, 0, '__WHITE').setOrigin(0, 0).setDepth(3.8).setVisible(false);
  }

  draw(width: number, height: number, activeDeck: number): void {
    const key = `${width}x${height}/${activeDeck}`;
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    const source = this.scene.textures.get(SHIP_ARTWORK_KEY).getSourceImage() as HTMLImageElement;
    const [top, far, near, stern] = ART_BOARD;
    // Average opposite edges so a small perspective difference in the painting
    // doesn't move the grid or its pointer projection.
    const u = { x: (far.x + near.x - top.x - stern.x) / (2 * ART_COLUMNS),
      y: (far.y + near.y - top.y - stern.y) / (2 * ART_COLUMNS) };
    const v = { x: (stern.x + near.x - top.x - far.x) / (2 * ART_ROWS),
      y: (stern.y + near.y - top.y - far.y) / (2 * ART_ROWS) };
    const center = { x: (top.x + far.x + near.x + stern.x) / 4,
      y: (top.y + far.y + near.y + stern.y) / 4 };
    const origin = { x: center.x - u.x * ART_COLUMNS / 2 - v.x * ART_ROWS / 2,
      y: center.y - u.y * ART_COLUMNS / 2 - v.y * ART_ROWS / 2 };
    const dx = isoToScreen(width / ART_COLUMNS, 0);
    const dy = isoToScreen(0, height / ART_ROWS);
    const determinant = u.x * v.y - u.y * v.x;
    const a = (dx.x * v.y - dy.x * u.y) / determinant;
    const b = (dx.y * v.y - dy.y * u.y) / determinant;
    const c = (dy.x * u.x - dx.x * v.x) / determinant;
    const d = (dy.y * u.x - dx.y * v.x) / determinant;
    const deckTop = isoToScreen(-0.5, -0.5);
    const tx = deckTop.x - a * origin.x - c * origin.y;
    const ty = deckTop.y - b * origin.x - d * origin.y;
    const transform = (x: number, y: number) => ({ x: a * x + c * y + tx, y: b * x + d * y + ty });
    const extent = [[0, 0], [source.width, 0], [source.width, source.height], [0, source.height]]
      .map(([x, y]) => transform(x, y));
    const minX = Math.floor(Math.min(...extent.map(p => p.x))) - 4;
    const minY = Math.floor(Math.min(...extent.map(p => p.y))) - 4;
    const maxX = Math.ceil(Math.max(...extent.map(p => p.x))) + 4;
    const maxY = Math.ceil(Math.max(...extent.map(p => p.y))) + activeDeck * DECK_STORY_HEIGHT_PX + 4;
    this.bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };

    const body = this.getTexture(false), rail = this.getTexture(true);
    const painted = document.createElement('canvas');
    painted.width = body.width;
    painted.height = body.height;
    const painting = painted.getContext('2d');
    if (!painting) throw new Error('Could not prepare the reference boat artwork');
    painting.setTransform(RESOLUTION, 0, 0, RESOLUTION, -minX * RESOLUTION, -minY * RESOLUTION);
    painting.transform(a, b, c, d, tx, ty);
    painting.drawImage(source, 0, 0);
    const artwork = this.extendStories(painted, activeDeck);
    const farCorner = isoToScreen(width - 0.5, -0.5);
    const nearCorner = isoToScreen(width - 0.5, height - 0.5);
    const sternCorner = isoToScreen(-0.5, height - 0.5);
    const foreground = polygon([
      { x: minX, y: sternCorner.y }, sternCorner, nearCorner, farCorner,
      { x: maxX, y: farCorner.y }, { x: maxX, y: maxY }, { x: minX, y: maxY },
    ]);

    for (const [texture, isForeground] of [[body, false], [rail, true]] as const) {
      const ctx = texture.getContext();
      ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, -minX * RESOLUTION, -minY * RESOLUTION);
      ctx.clearRect(minX, minY, this.bounds.width, this.bounds.height);
      ctx.save();
      if (isForeground) ctx.clip(foreground);
      else {
        const background = new Path2D();
        background.rect(minX, minY, this.bounds.width, this.bounds.height);
        background.addPath(foreground);
        ctx.clip(background, 'evenodd');
      }
      ctx.drawImage(artwork, minX, minY, this.bounds.width, this.bounds.height);
      ctx.restore();
      texture.refresh();
    }
    this.body.setTexture(this.bodyKey).setDisplaySize(this.bounds.width, this.bounds.height).setVisible(true);
    this.frontRail.setTexture(this.railKey).setDisplaySize(this.bounds.width, this.bounds.height).setVisible(true);
    this.sampleWaterline(rail);
    const section = ART_HULL_SECTION;
    const centerWaterY = section.keelY - (section.nearDeckY - section.farDeckY) / 2;
    const transomWaterY = centerWaterY + (section.transomX - section.x) * u.y / u.x;
    const physicalStern = transform(section.transomX, transomWaterY);
    const wakeOrigin = transform(ART_WAKE_ORIGIN.x, ART_WAKE_ORIGIN.y);
    const farDeck = transform(section.x, section.farDeckY);
    const nearDeck = transform(section.x, section.nearDeckY);
    this.measureWaterGeometry(painted, width, height, activeDeck, physicalStern, wakeOrigin,
      { x: nearDeck.x - farDeck.x, y: nearDeck.y - farDeck.y });
  }

  position(offsetX: number, activeOffsetY: number): void {
    const flipped = this.projection.facingLeft;
    const x = flipped ? offsetX - this.bounds.x - this.bounds.width : offsetX + this.bounds.x;
    for (const sprite of [this.body, this.frontRail]) {
      sprite.setPosition(x, activeOffsetY + this.bounds.y).setFlipX(flipped);
    }
  }

  getWaterline(): Point2D[] {
    return this.waterline;
  }

  getWaterGeometry(): ShipWaterGeometry | null {
    return this.waterGeometry;
  }

  destroy(): void {
    this.body.destroy();
    this.frontRail.destroy();
    this.bodyTexture?.destroy();
    this.railTexture?.destroy();
    this.bodyTexture = null;
    this.railTexture = null;
  }

  private getTexture(foreground: boolean): Phaser.Textures.CanvasTexture {
    const existing = foreground ? this.railTexture : this.bodyTexture;
    const w = this.bounds.width * RESOLUTION, h = this.bounds.height * RESOLUTION;
    if (existing) {
      if (existing.width !== w || existing.height !== h) existing.setSize(w, h);
      return existing;
    }
    const texture = this.scene.textures.createCanvas(foreground ? this.railKey : this.bodyKey, w, h);
    if (!texture) throw new Error('Could not allocate the reference boat artwork');
    if (foreground) this.railTexture = texture;
    else this.bodyTexture = texture;
    return texture;
  }

  /** Insert painted window bands above one continuous navy keel on taller ships. */
  private extendStories(source: HTMLCanvasElement, stories: number): HTMLCanvasElement {
    if (stories === 0) return source;
    const result = document.createElement('canvas');
    result.width = source.width;
    result.height = source.height;
    const ctx = result.getContext('2d');
    const original = source.getContext('2d');
    if (!ctx || !original) throw new Error('Could not extend the cruise ship hull');
    const storyHeight = DECK_STORY_HEIGHT_PX * RESOLUTION;
    const growth = stories * storyHeight;
    const sourceHeight = source.height - growth;
    const pixels = original.getImageData(0, 0, source.width, sourceHeight).data;
    let previousCut = -1, previousBottom = -1;
    for (let x = 0; x < source.width; x++) {
      let bottom = sourceHeight - 1;
      while (bottom >= 0 && pixels[(bottom * source.width + x) * 4 + 3] < 224) bottom--;
      if (bottom < 0) continue;
      let cut = -1;
      for (let y = bottom; y > Math.max(0, bottom - 45 * RESOLUTION); y--) {
        const i = (y * source.width + x) * 4;
        const navy = pixels[i] < 75 && pixels[i + 1] < 110 && pixels[i + 2] > pixels[i] * 1.15;
        if (navy) cut = y;
        else if (cut !== -1) break;
      }
      if (cut === -1) cut = previousCut === -1 ? bottom - 15 * RESOLUTION : previousCut + bottom - previousBottom;
      cut = Math.max(28 * RESOLUTION, cut);
      previousCut = cut;
      previousBottom = bottom;
      ctx.drawImage(source, x, 0, 1, cut, x, 0, 1, cut);
      for (let level = 0; level < stories; level++) {
        ctx.drawImage(source, x, cut - 27 * RESOLUTION, 1, 25 * RESOLUTION,
          x, cut + level * storyHeight, 1, storyHeight);
      }
      ctx.drawImage(source, x, cut, 1, sourceHeight - cut, x, cut + growth, 1, sourceHeight - cut);
    }
    return result;
  }

  /** Keep the transom on its authored plane and find the painted water-level nose. */
  private measureWaterGeometry(artwork: HTMLCanvasElement, width: number, height: number, activeDeck: number,
    physicalStern: Point2D, wakeOrigin: Point2D, outerDeckSpan: Point2D): void {
    const heading = isoToScreen(1, 0);
    const slope = heading.y / heading.x;
    const planeLength = Math.hypot(heading.x, heading.y * 2);
    const forward = { x: heading.x / planeLength, y: heading.y * 2 / planeLength };
    const storyOffset = activeDeck * DECK_STORY_HEIGHT_PX;
    // The source-calibrated physical transom defines the centerline's water
    // height. The authored isometric longitudinal direction remains unchanged.
    const intercept = physicalStern.y - slope * physicalStern.x;
    const pixels = artwork.getContext('2d')!.getImageData(0, 0, artwork.width, artwork.height).data;
    let last = -Infinity;
    for (let x = 0; x < artwork.width; x++) {
      const worldX = this.bounds.x + x / RESOLUTION;
      if (worldX < physicalStern.x) continue;
      const y = Math.round((worldX * slope + intercept - this.bounds.y) * RESOLUTION);
      if (y >= 0 && y < artwork.height && pixels[(y * artwork.width + x) * 4 + 3] > 224) {
        last = Math.max(last, worldX);
      }
    }
    // At the convex bow, the forward water-plane ray hit is the painted keel's
    // nose. Retain the authored bow center only as a degenerate-asset fallback.
    if (!Number.isFinite(last) || last <= physicalStern.x) {
      last = isoToScreen(width - 0.5, (height - 1) / 2).x;
    }
    // Measure the unextended hull; cutaway stories only shift its local Y.
    const point = (x: number): Point2D => ({ x, y: (x * slope + intercept + storyOffset) * 2 });
    const stern = point(physicalStern.x), bow = point(last);
    // Project the measured outer-deck span perpendicular to the water-plane
    // heading; the playable footprint plus a guessed margin is not hull beam.
    const beam = Math.abs(-outerDeckSpan.x * forward.y + outerDeckSpan.y * 2 * forward.x);
    this.waterGeometry = {
      stern, bow, forward, length: Math.hypot(bow.x - stern.x, bow.y - stern.y),
      wakeOrigin: { x: wakeOrigin.x, y: (wakeOrigin.y + storyOffset) * 2 },
      beam,
      minX: Math.min(...this.waterline.map(p => p.x)), maxX: Math.max(...this.waterline.map(p => p.x)),
      minY: Math.min(...this.waterline.map(p => p.y * 2)), maxY: Math.max(...this.waterline.map(p => p.y * 2)),
    };
  }

  /** Sample the actual painted keel once, so water doesn't trace the old hull. */
  private sampleWaterline(texture: Phaser.Textures.CanvasTexture): void {
    const { width, height } = texture;
    const pixels = texture.getContext().getImageData(0, 0, width, height).data;
    const bottom = new Int32Array(width).fill(-1);
    let first = width, last = 0;
    for (let x = 0; x < width; x++) {
      for (let y = height - 1; y >= 0; y--) {
        if (pixels[(y * width + x) * 4 + 3] > 224) {
          bottom[x] = y;
          first = Math.min(first, x);
          last = Math.max(last, x);
          break;
        }
      }
    }
    this.waterline = [];
    if (last <= first) return;
    for (let i = 0; i < 32; i++) {
      const x = Math.round(first + (last - first) * i / 31);
      this.waterline.push({ x: this.bounds.x + x / RESOLUTION,
        y: this.bounds.y + bottom[x] / RESOLUTION });
    }
  }
}
