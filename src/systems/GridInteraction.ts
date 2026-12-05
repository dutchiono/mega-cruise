import * as Phaser from 'phaser';
import { IsometricProjection } from '@/utils/isometric';

/**
 * Pointer → grid conversion and highlight helpers.
 * Ported from parking-lot-tycoon `GridInteractionHandler`.
 */
export class GridInteraction {
  constructor(private readonly projection: IsometricProjection) {}

  getCellAtPointer(
    pointer: Phaser.Input.Pointer,
    camera: Phaser.Cameras.Scene2D.Camera,
    gridWidth: number,
    gridHeight: number,
    gridOffsetX: number,
    gridOffsetY: number
  ): { x: number; y: number } | null {
    const world = camera.getWorldPoint(pointer.x, pointer.y);
    const iso = this.projection.screenToIso(world.x - gridOffsetX, world.y - gridOffsetY);
    const gridX = Math.round(iso.x);
    const gridY = Math.round(iso.y);
    if (gridX >= 0 && gridX < gridWidth && gridY >= 0 && gridY < gridHeight) {
      return { x: gridX, y: gridY };
    }
    return null;
  }

  /** Nearest logical ship edge, independent of the current view direction. */
  getNearestEdge(
    gridX: number,
    gridY: number,
    pointer: Phaser.Input.Pointer,
    camera: Phaser.Cameras.Scene2D.Camera,
    gridOffsetX: number,
    gridOffsetY: number
  ): number {
    const world = camera.getWorldPoint(pointer.x, pointer.y);
    const points = this.projection.getIsometricTilePoints(gridX, gridY).map((p) => ({
      x: p.x + gridOffsetX,
      y: p.y + gridOffsetY,
    }));

    const edges = [
      { idx: 0, p1: points[0], p2: points[1] },
      { idx: 1, p1: points[1], p2: points[2] },
      { idx: 2, p1: points[2], p2: points[3] },
      { idx: 3, p1: points[3], p2: points[0] },
    ];

    let minDist = Infinity;
    let nearest = 0;
    for (const edge of edges) {
      const dx = edge.p2.x - edge.p1.x;
      const dy = edge.p2.y - edge.p1.y;
      const lengthSq = dx * dx + dy * dy;
      if (lengthSq === 0) continue;
      const t = Math.max(
        0,
        Math.min(1, ((world.x - edge.p1.x) * dx + (world.y - edge.p1.y) * dy) / lengthSq)
      );
      const projX = edge.p1.x + t * dx;
      const projY = edge.p1.y + t * dy;
      const dist = Math.hypot(world.x - projX, world.y - projY);
      if (dist < minDist) {
        minDist = dist;
        nearest = edge.idx;
      }
    }
    return nearest;
  }

  drawCellHighlight(
    gridX: number,
    gridY: number,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number,
    color = 0xffff00,
    alpha = 0.7,
    lineWidth = 2
  ): void {
    const points = this.projection.getIsometricTilePoints(gridX, gridY).map((p) => ({
      x: p.x + gridOffsetX,
      y: p.y + gridOffsetY,
    }));
    graphics.lineStyle(lineWidth, color, alpha);
    for (let i = 0; i < 4; i++) {
      const a = points[i];
      const b = points[(i + 1) % 4];
      graphics.lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  drawEdgeHighlight(
    gridX: number,
    gridY: number,
    edge: number,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number,
    color = 0x4fc3f7,
    alpha = 0.85,
    lineWidth = 3
  ): void {
    const points = this.projection.getIsometricTilePoints(gridX, gridY).map((p) => ({
      x: p.x + gridOffsetX,
      y: p.y + gridOffsetY,
    }));
    const start = points[edge];
    const end = points[(edge + 1) % 4];
    graphics.lineStyle(lineWidth, color, alpha);
    graphics.lineBetween(start.x, start.y, end.x, end.y);
  }

  fillCellHighlight(
    gridX: number,
    gridY: number,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number,
    color = 0xffff00,
    alpha = 0.25
  ): void {
    const points = this.projection.getIsometricTilePoints(gridX, gridY).map((p) => ({
      x: p.x + gridOffsetX,
      y: p.y + gridOffsetY,
    }));
    graphics.fillStyle(color, alpha);
    graphics.fillTriangle(points[0].x, points[0].y, points[1].x, points[1].y, points[2].x, points[2].y);
    graphics.fillTriangle(points[0].x, points[0].y, points[2].x, points[2].y, points[3].x, points[3].y);
  }
}
