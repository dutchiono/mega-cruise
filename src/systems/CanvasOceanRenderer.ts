import * as Phaser from 'phaser';
import { SimSnapshot } from '@/sim/types';
import { IsometricProjection } from '@/utils/isometric';
import { ShipWaterMotion } from '@/systems/ShipWaterMotion';

// Simplex value/derivative equations follow Gustavson and McEwan's psrdnoise;
// see WaterNoiseGLSL.ts for the MIT attribution and license.
// Evaluated in world space without repeating image tiles.
const GRADIENT_X = new Float32Array(64);
const GRADIENT_Y = new Float32Array(64);
for (let i = 0; i < 64; i++) {
  GRADIENT_X[i] = Math.cos(i * Math.PI / 32);
  GRADIENT_Y[i] = Math.sin(i * Math.PI / 32);
}

/** Reduced-resolution procedural water for devices without WebGL. */
export class CanvasOceanRenderer {
  readonly image: Phaser.GameObjects.Image;
  private readonly texture: Phaser.Textures.CanvasTexture;
  private pixels: ImageData;
  private elapsed = 1;
  private lastView = '';
  private gradientX = 0;
  private gradientY = 0;
  private destroyed = false;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    const texture = scene.textures.createCanvas(`ocean-canvas-${scene.sys.settings.key}`, 384, 240);
    if (!texture) throw new Error('Could not prepare the Canvas ocean');
    this.texture = texture;
    this.pixels = texture.getContext().createImageData(384, 240);
    this.image = scene.add.image(0, 0, texture.key).setOrigin(0, 0).setDepth(-4);
  }

  fitCamera(): void {
    const c = this.scene.cameras.main;
    const width = c.width / c.zoom + 4, height = c.height / c.zoom + 4;
    this.image.setPosition(c.scrollX + (c.width - c.width / c.zoom) * c.originX - 2,
      c.scrollY + (c.height - c.height / c.zoom) * c.originY - 2).setDisplaySize(width, height);
  }

  update(dt: number, snap: SimSnapshot, motion: ShipWaterMotion): void {
    this.fitCamera();
    this.elapsed += dt;
    const view = `${this.image.x}/${this.image.y}/${this.image.displayWidth}/${this.image.displayHeight}/${snap.inInternationalWaters}/${this.projection.horizontalScale}`;
    if (this.elapsed < 1 / 15 && view === this.lastView) return;
    this.elapsed = 0;
    this.lastView = view;
    const width = 384, height = Math.max(128, Math.min(384, Math.round(width * this.image.displayHeight / this.image.displayWidth)));
    if (this.texture.height !== height) {
      const displayWidth = this.image.displayWidth, displayHeight = this.image.displayHeight;
      this.texture.setSize(width, height);
      this.pixels = this.texture.getContext().createImageData(width, height);
      this.image.setTexture(this.texture.key).setDisplaySize(displayWidth, displayHeight);
    }
    const heading = motion.geometry?.forward;
    const alongX = (heading?.x ?? Math.SQRT1_2) * this.projection.horizontalScale;
    const alongY = heading?.y ?? Math.SQRT1_2;
    const acrossX = -alongY, acrossY = alongX;
    const sourceLength = Math.hypot(0.88, 0.47);
    const sourceNormalX = 0.88 / sourceLength, sourceNormalY = 0.47 / sourceLength;
    const sourceTangentX = -sourceNormalY, sourceTangentY = sourceNormalX;
    const dx = alongX * motion.travel, dy = alongY * motion.travel;
    const stepX = this.image.displayWidth / width, stepY = this.image.displayHeight * 2 / height;
    const time = motion.seaTime;
    const cos0 = Math.cos(time * 0.12), sin0 = Math.sin(time * 0.12);
    const cos1 = Math.cos(-time * 0.19), sin1 = Math.sin(-time * 0.19);
    const bendCos = Math.cos(time * 0.017), bendSin = Math.sin(time * 0.017);
    const packetCos = Math.cos(-time * 0.011), packetSin = Math.sin(-time * 0.011);
    const secondaryLength = Math.hypot(0.8480481, 0.5299193);
    const secondaryX = 0.8480481 / secondaryLength, secondaryY = 0.5299193 / secondaryLength;
    const data = this.pixels.data;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const worldX = this.image.x + (x + 0.5) * stepX + dx;
      const worldY = this.image.y * 2 + (y + 0.5) * stepY + dy;
      const across = worldX * acrossX + worldY * acrossY;
      const along = worldX * alongX + worldY * alongY;
      // Rotate the entire existing material, including both noise scales and
      // color variation, so its dominant wave crests follow the wake.
      const px = sourceNormalX * across + sourceTangentX * along;
      const py = sourceNormalY * across + sourceTangentY * along;
      const u = px * 0.8660254 + py * 0.5, v = -px * 0.5 + py * 0.8660254;
      const value = this.simplex(u * 0.039 - time * 0.08, v * 0.026 + 3.7, cos0, sin0);
      const du = this.gradientX * 0.039 * 0.95, dv = this.gradientY * 0.026 * 0.95;
      let sx = du * 0.8660254 - dv * 0.5, sy = du * 0.5 + dv * 0.8660254;
      // Compact fine facets break up the longer, wake-aligned macro crests.
      const u1 = px * 0.6946584 + py * 0.7193398, v1 = px * -0.7193398 + py * 0.6946584;
      this.simplex(u1 * 0.091 + time * 0.06, v1 * 0.062 + 17.3, cos1, sin1);
      sx += this.gradientX * 0.091 * 0.18 * 0.6946584 + this.gradientY * 0.062 * 0.18 * -0.7193398;
      sy += this.gradientX * 0.091 * 0.18 * 0.7193398 + this.gradientY * 0.062 * 0.18 * 0.6946584;
      this.waveGradient(px / 120, py / 120, sourceNormalX, sourceNormalY, 1.137, 0.14, 0.53, 0.4,
        time, bendCos, bendSin, packetCos, packetSin);
      sx += this.gradientX * 0.55; sy += this.gradientY * 0.55;
      this.waveGradient(px / 120, py / 120, secondaryX, secondaryY, 1.793, 0.062, 0.76, 2.7,
        time, bendCos, bendSin, packetCos, packetSin);
      sx += this.gradientX * 0.55; sy += this.gradientY * 0.55;
      const sourceGradientX = sx * 0.65, sourceGradientY = sy * 0.65;
      // Bring the combined source derivative back into world space once,
      // keeping the surface normal and its lighting in the same rigid frame.
      const gradientAcross = sourceGradientX * sourceNormalX + sourceGradientY * sourceNormalY;
      const gradientAlong = sourceGradientX * sourceTangentX + sourceGradientY * sourceTangentY;
      const nx = -(acrossX * gradientAcross + alongX * gradientAlong);
      const nz = -(acrossY * gradientAcross + alongY * gradientAlong);
      const invLength = 1 / Math.sqrt(1 + nx * nx + nz * nz);
      const fresnel = 0.0204 + 0.9796 * Math.pow(1 - Math.max(0, (0.5 + nz * 0.8660254) * invLength), 5);
      const glint = Math.pow(Math.max(0, ((nx * -0.149 + 0.987 + nz * 0.048) * invLength - 0.988) / 0.012), 3);
      const offshore = snap.inInternationalWaters ? 0.82 : 1;
      const i = (y * width + x) * 4;
      data[i] = 19 + value * 2 + fresnel * 95 + glint * 65;
      data[i + 1] = (65 + value * 5) * offshore + fresnel * 95 + glint * 63;
      data[i + 2] = 93 + value * 5 + fresnel * 90 + glint * 58;
      data[i + 3] = 255;
    }
    this.texture.getContext().putImageData(this.pixels, 0, 0);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.image.destroy();
    this.scene.textures.remove(this.texture.key);
  }

  /** Analytic slopes of bent wave packets, sharing the GPU macro-wave field. */
  private waveGradient(x: number, y: number, dirX: number, dirY: number,
    frequency: number, amplitude: number, speed: number, phaseOffset: number,
    time: number, bendCos: number, bendSin: number, packetCos: number, packetSin: number): void {
    const bx = x * dirX + y * dirY, by = -x * dirY + y * dirX;
    const bend = this.simplex(bx * 0.48 + phaseOffset * 7.1,
      by * 0.34 + phaseOffset * 3.7, bendCos, bendSin);
    const phaseAlong = frequency + this.gradientX * 0.48 * 0.65;
    const phaseAcross = this.gradientY * 0.34 * 0.65;
    const phaseGradientX = dirX * phaseAlong - dirY * phaseAcross;
    const phaseGradientY = dirY * phaseAlong + dirX * phaseAcross;
    const phase = bx * frequency + bend * 0.65 - time * speed + phaseOffset;
    const packet = this.simplex(bx * 0.23 + phaseOffset * 11.3,
      by * 0.31 - phaseOffset * 5.9, packetCos, packetSin);
    const t = Math.max(0, Math.min(1, (packet + 0.55) / 1.1));
    const envelope = 0.15 + 0.85 * t * t * (3 - 2 * t);
    const envelopeDerivative = 0.85 * 6 * t * (1 - t) / 1.1;
    const envelopeGradientX = envelopeDerivative
      * (dirX * this.gradientX * 0.23 - dirY * this.gradientY * 0.31);
    const envelopeGradientY = envelopeDerivative
      * (dirY * this.gradientX * 0.23 + dirX * this.gradientY * 0.31);
    const crest = Math.sin(phase) + 0.22 * Math.sin(phase * 2);
    const crestDerivative = Math.cos(phase) + 0.44 * Math.cos(phase * 2);
    this.gradientX = amplitude * (phaseGradientX * crestDerivative * envelope + envelopeGradientX * crest);
    this.gradientY = amplitude * (phaseGradientY * crestDerivative * envelope + envelopeGradientY * crest);
  }

  private simplex(x: number, y: number, cos: number, sin: number): number {
    const u = x + y * 0.5, i = Math.floor(u), j = Math.floor(y);
    const middleX = u - i >= y - j ? 1 : 0, middleY = 1 - middleX;
    this.gradientX = this.gradientY = 0;
    let value = 0;
    for (let corner = 0; corner < 3; corner++) {
      const cx = i + (corner === 0 ? 0 : corner === 1 ? middleX : 1);
      const cy = j + (corner === 0 ? 0 : corner === 1 ? middleY : 1);
      const ox = x - (cx - cy * 0.5), oy = y - cy;
      const w = Math.max(0, 0.8 - ox * ox - oy * oy);
      let hash = Math.imul(cx, 374761393) ^ Math.imul(cy, 668265263);
      hash = Math.imul(hash ^ hash >>> 13, 1274126177);
      const index = (hash ^ hash >>> 16) & 63;
      const gx = GRADIENT_X[index] * cos - GRADIENT_Y[index] * sin;
      const gy = GRADIENT_X[index] * sin + GRADIENT_Y[index] * cos;
      const dot = gx * ox + gy * oy, w3 = w * w * w, w4 = w3 * w;
      value += w4 * dot;
      this.gradientX += w4 * gx - 8 * w3 * dot * ox;
      this.gradientY += w4 * gy - 8 * w3 * dot * oy;
    }
    this.gradientX *= 10.9; this.gradientY *= 10.9;
    return value * 10.9;
  }
}
