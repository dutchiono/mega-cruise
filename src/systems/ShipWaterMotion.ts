import { SimSnapshot } from '@/sim/types';
import { Point2D } from '@/utils/isometric';

/** Authored attachment and width ratios, shared by WebGL and Canvas water. */
export const WAKE_SHAPE = {
  upperSide: -0.16,
  lowerSide: 0.36,
  width: 0.07,
  spread: 0.049,
} as const;

/** Ship coordinates on the water plane, before the view's X mirror and 2:1 projection. */
export interface ShipWaterGeometry {
  stern: Point2D;
  /** Painted rear-edge midpoint, where the visible propeller trails attach. */
  wakeOrigin: Point2D;
  bow: Point2D;
  forward: Point2D;
  beam: number;
  length: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class ShipWaterMotion {
  seaTime = 0;
  wakeTime = 0;
  travel = 0;
  speed = 0;
  wakeStrength = 0;
  wakeReach = 0;
  geometry: ShipWaterGeometry | null = null;
  private wasSailing = false;

  update(dt: number, snap: SimSnapshot, geometry: ShipWaterGeometry | null): void {
    this.seaTime += dt;
    if (geometry) this.geometry = geometry;
    const sailing = snap.phase === 'sailing';
    if (snap.phase === 'drydock') {
      this.speed = this.wakeStrength = this.wakeReach = 0;
      this.wasSailing = false;
      return;
    }
    if (sailing && !this.wasSailing) this.wakeReach = 0;
    this.wasSailing = sailing;
    // Pause/events freeze voyage motion; the surrounding sea remains alive.
    if (sailing && (snap.speed === 0 || snap.activeEvent)) return;
    const elapsed = dt * (sailing ? snap.speed : 1);
    this.speed += ((sailing ? 1 : 0) - this.speed) * (1 - Math.exp(-elapsed * 1.4));
    this.wakeStrength += ((sailing ? 1 : 0) - this.wakeStrength)
      * (1 - Math.exp(-elapsed * (sailing ? 1.2 : 0.55)));
    const distance = elapsed * this.speed * 125;
    this.travel += distance;
    this.wakeReach = Math.min(this.wakeReach + distance, (this.geometry?.length ?? 500) * 3.2);
    this.wakeTime += elapsed;
  }
}
