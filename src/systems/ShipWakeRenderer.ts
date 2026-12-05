import * as Phaser from 'phaser';
import { ShipWaterMotion, WAKE_SHAPE } from '@/systems/ShipWaterMotion';

/** Canvas fallback: two separate propeller streams, merging only well downstream. */
export function drawShipWake(g: Phaser.GameObjects.Graphics, motion: ShipWaterMotion,
  offsetX: number, offsetY: number): void {
  const hull = motion.geometry;
  if (!hull || motion.wakeStrength < 0.002) return;
  const { wakeOrigin: stern, forward, beam, length } = hull;
  const ax = -forward.y, ay = forward.x;
  const trailLength = length * 2.1, reach = Math.min(trailLength, motion.wakeReach);
  const strength = motion.wakeStrength;

  for (let engine = -1; engine <= 1; engine += 2) {
    const engineSide = beam * (engine < 0 ? WAKE_SHAPE.upperSide : WAKE_SHAPE.lowerSide);
    const enginePhase = engine * 2.7;

    // Each engine owns its submerged wash. Its narrow origin leaves visible
    // undisturbed water between the two streams directly behind the stern.
    for (let i = 0; i < 40; i++) {
      const d = (i + 0.35) / 40 * reach, width = beam * WAKE_SHAPE.width + d * WAKE_SHAPE.spread;
      const bend = engine * Math.sin(d * 0.016 - motion.wakeTime * 0.9)
        * width * 0.08 * (1 - Math.exp(-d / (beam * 0.4)));
      const side = engineSide + bend;
      const x = stern.x - forward.x * d + ax * side;
      const y = stern.y - forward.y * d + ay * side;
      const fade = Math.exp(-d / (length * 0.95))
        * Math.max(0, Math.min(1, (reach - d) / (beam * 0.3)));
      g.fillStyle(0x4c9eae, fade * strength * 0.045);
      g.fillEllipse(offsetX + x, offsetY + y * 0.5, width * 2.0, width);
    }

    // Short, broken fresh cores establish two propellers without painting
    // one opaque white stripe over the entire wake.
    const coreLength = Math.min(reach, length * 0.36);
    for (let i = 0; i < 24; i++) {
      const d = i / 24 * coreLength, next = (i + 0.85) / 24 * coreLength;
      const width = beam * WAKE_SHAPE.width + d * WAKE_SHAPE.spread;
      const side = engineSide + engine * Math.sin(d * 0.019 - motion.wakeTime)
        * width * 0.06 * (1 - Math.exp(-d / (beam * 0.4)));
      const nextWidth = beam * WAKE_SHAPE.width + next * WAKE_SHAPE.spread;
      const nextSide = engineSide + engine * Math.sin(next * 0.019 - motion.wakeTime)
        * nextWidth * 0.06 * (1 - Math.exp(-next / (beam * 0.4)));
      const x = stern.x - forward.x * d + ax * side, y = stern.y - forward.y * d + ay * side;
      const nx = stern.x - forward.x * next + ax * nextSide, ny = stern.y - forward.y * next + ay * nextSide;
      const patch = Phaser.Math.Clamp(0.6 + Math.sin(i * 2.3 - motion.wakeTime * 2 + enginePhase) * 0.6, 0.1, 1);
      const fade = Math.exp(-d / (length * 0.16)) * strength * patch;
      g.lineStyle(width * 1.3, 0x90c8d1, fade * 0.07);
      g.lineBetween(offsetX + x, offsetY + y * 0.5, offsetX + nx, offsetY + ny * 0.5);
      g.lineStyle(width * 0.48, 0xe8f8fa, fade * 0.32);
      g.lineBetween(offsetX + x, offsetY + y * 0.5, offsetX + nx, offsetY + ny * 0.5);
    }

    // Independently seeded foam fragments travel aft and disperse. Their size
    // stays small; old foam fades instead of growing into large circular dots.
    for (let i = 0; i < 130; i++) {
      const seed = Math.sin(i * 127.1 + enginePhase * 19.3) * 43758.5453;
      const seed2 = Math.sin(i * 271.9 - enginePhase * 7.1) * 21473.2347;
      const random = seed - Math.floor(seed), random2 = seed2 - Math.floor(seed2);
      const phase = i * 0.61803398875 + motion.travel / trailLength + engine * 0.173;
      const age = phase - Math.floor(phase), d = age * trailLength;
      if (d > reach) continue;
      const width = beam * WAKE_SHAPE.width + d * WAKE_SHAPE.spread;
      const side = engineSide + (random + random2 - 1) * width * 1.5
        + engine * Math.sin(d * 0.016 - motion.wakeTime * 0.9)
          * width * 0.08 * (1 - Math.exp(-d / (beam * 0.4)));
      const x = stern.x - forward.x * d + ax * side, y = stern.y - forward.y * d + ay * side;
      const fade = Math.min(1, d / (beam * 0.10)) * (1 - age) * Math.exp(-d / (length * 0.68))
        * Math.max(0, Math.min(1, (reach - d) / (beam * 0.3)));
      const size = 1.8 + random * 3.7 + Math.min(age, 0.6) * 2.5;
      g.fillStyle(i % 3 === 0 ? 0xf1fcff : 0xb7dce3, fade * strength * (0.22 + random * 0.28));
      g.fillEllipse(offsetX + x, offsetY + y * 0.5, size * 1.8, size * 0.65);
    }
  }
}
