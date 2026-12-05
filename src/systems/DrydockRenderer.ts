import * as Phaser from 'phaser';
import { DECK_STORY_HEIGHT_PX, GAME_CONFIG } from '@/config/game.config';
import { IsometricProjection, Point2D } from '@/utils/isometric';
import { DrydockWaterRenderer } from '@/systems/DrydockWaterRenderer';

export const DRYDOCK_ARTWORK_KEY = 'pier-9-drydock-outpaint';
export const DRYDOCK_CORE_KEY = 'pier-9-drydock-wide';
const FORWARD_KEY = `${DRYDOCK_CORE_KEY}-blend-forward`;
const REVERSE_KEY = `${DRYDOCK_CORE_KEY}-blend-reverse`;
const OUTER_REVERSE_KEY = `${DRYDOCK_ARTWORK_KEY}-reverse`;

// Original pixels mapped into the outpaint, registered against the sign,
// pallet cart and workbench. Keep the original arrival framing and scale.
const ORIGINAL_FRAME = {
  x: 470.7952113, y: 254.2358738, scaleX: 0.439670764, scaleY: 0.435948609,
};

/** Cached Pier 9 scenery and a dry, supported cradle beneath the live ship. */
export class DrydockRenderer {
  private readonly artwork: Phaser.GameObjects.Image;
  private readonly core: Phaser.GameObjects.Image;
  private readonly cradle: Phaser.GameObjects.Graphics;
  private readonly water: DrydockWaterRenderer;
  private lastLayout = '';
  private lastBounds = '';
  private visible = false;
  private readonly artWidth: number;
  private readonly artHeight: number;
  private readonly coreWidth: number;
  private readonly coreHeight: number;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    const source = scene.textures.get(DRYDOCK_ARTWORK_KEY).getSourceImage() as HTMLImageElement;
    this.artWidth = source.width;
    this.artHeight = source.height;
    const core = scene.textures.get(DRYDOCK_CORE_KEY).getSourceImage() as HTMLImageElement;
    this.coreWidth = core.width;
    this.coreHeight = core.height;
    this.prepareTextures();
    this.artwork = scene.add.image(0, 0, DRYDOCK_ARTWORK_KEY).setOrigin(0, 0).setDepth(-2);
    this.core = scene.add.image(0, 0, FORWARD_KEY).setOrigin(0, 0).setDepth(-1.9);
    this.water = new DrydockWaterRenderer(scene, [this.artwork, this.core]);
    this.cradle = scene.add.graphics().setDepth(-1.1);
    this.setVisible(false);
  }

  setVisible(visible: boolean): void {
    if (this.visible && !visible) {
      this.scene.cameras.main.removeBounds();
      this.lastBounds = '';
    }
    this.visible = visible;
    this.core.setVisible(visible);
    this.artwork.setVisible(visible);
    this.cradle.setVisible(visible);
  }

  update(width: number, height: number, activeDeck: number, offsetX: number,
    activeOffsetY: number, contour: Point2D[], dt: number): void {
    if (!this.visible) return;
    const camera = this.scene.cameras.main;

    const center = this.projection.isoToScreen((width - 1) / 2, (height - 1) / 2);
    const baseY = activeOffsetY + activeDeck * DECK_STORY_HEIGHT_PX;
    const left = this.projection.facingLeft;
    const anchorX = offsetX + center.x, anchorY = baseY + center.y;
    const u = left ? 0.49 : 0.51, v = 0.49;
    // Fit all four edges around the ship's reference anchor. This uses the
    // arrival framing so scenery stays fixed in world space during pan/zoom.
    const frameW = this.scene.scale.width, frameH = this.scene.scale.height;
    const halfW = frameW / GAME_CONFIG.initialZoom / 2;
    const halfH = frameH / GAME_CONFIG.initialZoom / 2;
    const scale = Math.max(
      (anchorX - frameW / 2 + halfW) / (u * this.coreWidth),
      (frameW / 2 + halfW - anchorX) / ((1 - u) * this.coreWidth),
      (anchorY - frameH / 2 + halfH) / (v * this.coreHeight),
      (frameH / 2 + halfH - anchorY) / ((1 - v) * this.coreHeight),
    ) * 1.01;
    this.core.setTexture(left ? FORWARD_KEY : REVERSE_KEY)
      .setOrigin(u, v).setScale(scale).setPosition(anchorX, anchorY);
    const originalU = (ORIGINAL_FRAME.x + 0.49 * this.coreWidth * ORIGINAL_FRAME.scaleX) / this.artWidth;
    const originalV = (ORIGINAL_FRAME.y + v * this.coreHeight * ORIGINAL_FRAME.scaleY) / this.artHeight;
    this.artwork.setTexture(left ? DRYDOCK_ARTWORK_KEY : OUTER_REVERSE_KEY)
      .setOrigin(left ? originalU : 1 - originalU, originalV)
      .setScale(scale / ORIGINAL_FRAME.scaleX, scale / ORIGINAL_FRAME.scaleY)
      .setPosition(anchorX, anchorY);

    const boundsKey = `${frameW}/${frameH}/${anchorX}/${anchorY}/${left}`;
    if (boundsKey !== this.lastBounds) {
      this.lastBounds = boundsKey;
      const bounds = this.artwork.getBounds();
      // The expanded world is larger than the widest camera view. Stop at
      // its outer edge instead of exposing a tiled placeholder beyond it.
      camera.setBounds(bounds.x + 1, bounds.y + 1, bounds.width - 2, bounds.height - 2);
    }

    this.water.update(dt);

    const layout = `${width}/${height}/${activeDeck}/${offsetX}/${activeOffsetY}/${left}`;
    if (layout === this.lastLayout) return;
    this.lastLayout = layout;
    this.drawCradle(contour);
    this.cradle.setPosition(offsetX, activeOffsetY).setScale(this.projection.horizontalScale, 1);
  }

  destroy(): void {
    if (this.visible) this.scene.cameras.main?.removeBounds();
    this.water.destroy();
    this.core.destroy();
    this.artwork.destroy();
    this.cradle.destroy();
  }

  private drawCradle(contour: Point2D[]): void {
    const g = this.cradle;
    g.clear();
    if (contour.length < 2) return;
    // A broad contact shadow lies on concrete, with no waterline foam or reflection.
    for (const [size, alpha] of [[68, 0.015], [44, 0.025], [24, 0.05]]) {
      g.fillStyle(0x171a20, alpha);
      for (const p of contour) g.fillEllipse(p.x + 8, p.y + 24, size * 1.8, size);
    }
    const points = contour.filter((_, i) => i >= 3 && i <= 28 && (i - 3) % 4 === 0);
    g.lineStyle(1.3, 0xe8b735, 0.65);
    g.beginPath();
    points.forEach((p, i) => i === 0 ? g.moveTo(p.x, p.y + 35) : g.lineTo(p.x, p.y + 35));
    g.strokePath();
    for (const { x, y } of points) {
      // Timber-capped steel bilge stands meet the actual painted keel contour.
      g.fillStyle(0x15191e, 0.28).fillEllipse(x + 6, y + 32, 48, 17);
      g.fillStyle(0xd8a62e).fillPoints([
        { x: x - 19, y: y + 27 }, { x, y: y + 18 },
        { x: x + 19, y: y + 27 }, { x, y: y + 36 },
      ], true);
      g.fillStyle(0x45484b).fillPoints([
        { x: x - 14, y: y + 26 }, { x: x - 8, y: y + 2 },
        { x: x + 8, y: y + 2 }, { x: x + 14, y: y + 26 }, { x, y: y + 32 },
      ], true);
      g.lineStyle(2.5, 0xe4b13a).lineBetween(x - 11, y + 25, x - 6, y + 6);
      g.lineBetween(x + 11, y + 25, x + 6, y + 6);
      g.fillStyle(0x80654c).fillRect(x - 12, y, 24, 5);
      g.fillStyle(0xc2ac8d).fillPoints([
        { x: x - 13, y }, { x, y: y - 6 }, { x: x + 13, y }, { x, y: y + 5 },
      ], true);
    }
  }

  private prepareTextures(): void {
    const outer = this.scene.textures.get(DRYDOCK_ARTWORK_KEY).getSourceImage() as HTMLImageElement;
    if (!this.scene.textures.exists(OUTER_REVERSE_KEY)) {
      const reverse = this.scene.textures.createCanvas(OUTER_REVERSE_KEY, outer.width, outer.height);
      if (!reverse) throw new Error('Could not prepare the extended drydock');
      const ctx = reverse.getContext();
      ctx.translate(outer.width, 0); ctx.scale(-1, 1); ctx.drawImage(outer, 0, 0);
      reverse.refresh();
    }
    const source = this.scene.textures.get(DRYDOCK_CORE_KEY).getSourceImage() as HTMLImageElement;
    if (!this.scene.textures.exists(FORWARD_KEY)) {
      const forward = this.scene.textures.createCanvas(FORWARD_KEY, source.width, source.height);
      if (!forward) throw new Error('Could not prepare the drydock scenery');
      forward.getContext().drawImage(source, 0, 0);
      this.blendIntoOutpaint(forward);
    }
    if (this.scene.textures.exists(REVERSE_KEY)) return;
    const reverse = this.scene.textures.createCanvas(REVERSE_KEY, source.width, source.height);
    if (!reverse) throw new Error('Could not prepare the reversed drydock');
    const ctx = reverse.getContext();
    ctx.translate(source.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, 0, 0);
    // Reproject the original painted sign into the opposite wall plane. This
    // preserves its lettering, logo and metal texture without mirroring text.
    const x0 = source.width * 0.2494, x1 = source.width * 0.3224;
    const topLeft = source.height * 0.2593, topRight = source.height * 0.1945;
    const bottomLeft = source.height * 0.3943, bottomRight = source.height * 0.3295;
    const shear = 2 * (topLeft - topRight) / (x1 - x0);
    ctx.save();
    ctx.setTransform(1, shear, 0, 1, source.width - x0 - x1,
      topRight - topLeft - shear * x0);
    ctx.beginPath();
    ctx.moveTo(x0, topLeft); ctx.lineTo(x1, topRight);
    ctx.lineTo(x1, bottomRight); ctx.lineTo(x0, bottomLeft); ctx.closePath();
    ctx.clip();
    ctx.drawImage(source, 0, 0);
    ctx.restore();
    ctx.resetTransform();
    this.blendIntoOutpaint(reverse);
  }

  /** Preserve the sharp original scene while joining its edge to painted scenery. */
  private blendIntoOutpaint(texture: Phaser.Textures.CanvasTexture): void {
    const ctx = texture.getContext(), w = texture.width, h = texture.height;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    for (const [x0, y0, x1, y1] of [[0, 0, w, 0], [0, 0, 0, h]]) {
      const fade = ctx.createLinearGradient(x0, y0, x1, y1);
      fade.addColorStop(0, 'rgba(255,255,255,0)');
      fade.addColorStop(0.055, 'white');
      fade.addColorStop(0.945, 'white');
      fade.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
    texture.refresh();
  }
}
