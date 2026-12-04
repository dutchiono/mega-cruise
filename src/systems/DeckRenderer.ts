import * as Phaser from 'phaser';
import { TILE_WIDTH, TILE_HEIGHT, WALL_HEIGHT_PX } from '@/config/game.config';
import { getIsometricTilePoints } from '@/utils/isometric';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { RoomInstance } from '@/sim/types';

/** Deck floor tint pairs (checkerboard) per Z — cool maritime palette. */
const DECK_PALETTES: [number, number][] = [
  [0x3d6b8c, 0x355f7c], // deck 0 — deep blue
  [0x4a7a6a, 0x3f6b5c], // deck 1 — sea green
  [0x6b5a4a, 0x5c4d40], // deck 2 — teak
  [0x5a6b8c, 0x4d5c7a], // deck 3+
];

/**
 * Diamond floor + extruded wall draw.
 * Floor from PLT `GridRenderer.drawCell`; walls adapted from PLT chain-link fence extrusion
 * (solid panels instead of mesh — same screen-Y vertical extrude).
 */
export class DeckRenderer {
  static drawFloor(
    deckManager: DeckManager,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number
  ): void {
    graphics.clear();
    const width = deckManager.getWidth();
    const height = deckManager.getHeight();
    const z = deckManager.getActiveDeck();
    const palette = DECK_PALETTES[z % DECK_PALETTES.length];

    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        this.drawCell(x, y, deckManager.getCell(x, y, z), graphics, gridOffsetX, gridOffsetY, palette);
      }
    }
  }

  static drawCell(
    gridX: number,
    gridY: number,
    cellData: { color?: number } | undefined,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number,
    palette: [number, number]
  ): void {
    const screenX = (gridX - gridY) * (TILE_WIDTH / 2) + gridOffsetX;
    const screenY = (gridX + gridY) * (TILE_HEIGHT / 2) + gridOffsetY;

    const topX = screenX;
    const topY = screenY - TILE_HEIGHT / 2;
    const rightX = screenX + TILE_WIDTH / 2;
    const rightY = screenY;
    const bottomX = screenX;
    const bottomY = screenY + TILE_HEIGHT / 2;
    const leftX = screenX - TILE_WIDTH / 2;
    const leftY = screenY;

    const color =
      cellData?.color !== undefined
        ? cellData.color
        : (gridX + gridY) % 2 === 0
          ? palette[0]
          : palette[1];

    graphics.fillStyle(color, 1);
    graphics.fillTriangle(topX, topY, rightX, rightY, bottomX, bottomY);
    graphics.fillTriangle(topX, topY, bottomX, bottomY, leftX, leftY);

    graphics.lineStyle(1, 0x1a2433, 0.45);
    graphics.lineBetween(topX, topY, rightX, rightY);
    graphics.lineBetween(rightX, rightY, bottomX, bottomY);
    graphics.lineBetween(bottomX, bottomY, leftX, leftY);
    graphics.lineBetween(leftX, leftY, topX, topY);
  }

  private static getEdgeCoords(
    cellX: number,
    cellY: number,
    edge: WallEdge,
    gridOffsetX: number,
    gridOffsetY: number
  ): { startX: number; startY: number; endX: number; endY: number } {
    const points = getIsometricTilePoints(cellX, cellY).map((p) => ({
      x: p.x + gridOffsetX,
      y: p.y + gridOffsetY,
    }));
    const start = points[edge];
    const end = points[(edge + 1) % 4];
    return { startX: start.x, startY: start.y, endX: end.x, endY: end.y };
  }

  /**
   * Solid extruded wall panel (PLT fence extrude adapted — posts + filled face).
   */
  static drawWallSegment(
    graphics: Phaser.GameObjects.Graphics,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    options?: { ghost?: boolean }
  ): void {
    const a = options?.ghost ? 0.4 : 1;
    const dx = endX - startX;
    const dy = endY - startY;
    if (Math.hypot(dx, dy) < 1e-3) return;

    const h = WALL_HEIGHT_PX;
    const bx0 = startX;
    const by0 = startY;
    const bx1 = endX;
    const by1 = endY;
    const ux0 = bx0;
    const uy0 = by0 - h;
    const ux1 = bx1;
    const uy1 = by1 - h;

    // Filled face (two triangles) — screen-vertical extrude like PLT fences.
    graphics.fillStyle(0xc8d0d8, 0.88 * a);
    graphics.fillTriangle(bx0, by0, bx1, by1, ux1, uy1);
    graphics.fillTriangle(bx0, by0, ux1, uy1, ux0, uy0);

    // Top rail + base
    graphics.lineStyle(1.5, 0xe8eef4, 0.95 * a);
    graphics.lineBetween(ux0, uy0, ux1, uy1);
    graphics.lineStyle(1, 0x8a939c, 0.7 * a);
    graphics.lineBetween(bx0, by0, bx1, by1);

    // Corner posts
    graphics.lineStyle(2.5, 0x5a6570, 0.95 * a);
    graphics.lineBetween(bx0, by0, ux0, uy0);
    graphics.lineBetween(bx1, by1, ux1, uy1);
  }

  static drawWallOnEdge(
    graphics: Phaser.GameObjects.Graphics,
    cellX: number,
    cellY: number,
    edge: WallEdge,
    gridOffsetX: number,
    gridOffsetY: number,
    options?: { ghost?: boolean }
  ): void {
    const c = this.getEdgeCoords(cellX, cellY, edge, gridOffsetX, gridOffsetY);
    this.drawWallSegment(graphics, c.startX, c.startY, c.endX, c.endY, options);
  }

  /**
   * Draw all walls for the active deck into per-segment graphics (depth-sorted by screen Y).
   */
  static drawWalls(
    deckManager: DeckManager,
    acquireGraphics: (coordKey: string, depth: number) => Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number
  ): Set<string> {
    const activeKeys = new Set<string>();
    for (const seg of deckManager.getWallSegments()) {
      const c = this.getEdgeCoords(seg.x, seg.y, seg.edge, gridOffsetX, gridOffsetY);
      const coordKey = `${Math.round(c.startX)},${Math.round(c.startY)}-${Math.round(c.endX)},${Math.round(c.endY)}`;
      const bottomY = Math.max(c.startY, c.endY);
      const depth = 3 + bottomY * 0.0001;
      const g = acquireGraphics(coordKey, depth);
      g.clear();
      this.drawWallSegment(g, c.startX, c.startY, c.endX, c.endY);
      activeKeys.add(coordKey);
    }
    return activeKeys;
  }

  /**
   * Colorized isometric floor zones for the active deck.
   * Each multi-cell room paints its floor tiles with its zone color + clean outer perimeter border.
   */
  static drawRooms(
    roomsOnDeck: RoomInstance[],
    manualRoomIds: Set<string>,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number
  ): void {
    graphics.clear();

    for (const room of roomsOnDeck) {
      const def = ROOM_CATALOG[room.typeId];
      const fillColor = room.broken ? 0x992b2b : def.color;
      const isManual = manualRoomIds.has(room.id);
      const borderColor = room.broken ? 0xff5252 : isManual ? 0xffd54f : def.accentColor;
      const borderWidth = room.broken || isManual ? 2.4 : 1.7;

      const cellSet = new Set(room.cells.map((c) => `${c.x},${c.y}`));
      let sumX = 0;
      let sumY = 0;

      for (const cell of room.cells) {
        const pts = getIsometricTilePoints(cell.x, cell.y).map((p) => ({
          x: p.x + gridOffsetX,
          y: p.y + gridOffsetY,
        }));
        const cx = (pts[0].x + pts[2].x) / 2;
        const cy = (pts[0].y + pts[2].y) / 2;
        sumX += cx;
        sumY += cy;

        // Colorized floor diamond
        graphics.fillStyle(fillColor, 0.86);
        graphics.fillTriangle(pts[0].x, pts[0].y, pts[1].x, pts[1].y, pts[2].x, pts[2].y);
        graphics.fillTriangle(pts[0].x, pts[0].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);

        // Subtle inner grid tint
        graphics.lineStyle(1, darkenColor(fillColor, 0.7), 0.4);
        for (let i = 0; i < 4; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % 4];
          graphics.lineBetween(a.x, a.y, b.x, b.y);
        }

        // Crisp outer zone perimeter only on edges not shared with the same room zone
        const neighbors: [number, number][] = [
          [cell.x, cell.y - 1], // edge 0 (top-right)
          [cell.x + 1, cell.y], // edge 1 (bottom-right)
          [cell.x, cell.y + 1], // edge 2 (bottom-left)
          [cell.x - 1, cell.y], // edge 3 (top-left)
        ];
        graphics.lineStyle(borderWidth, borderColor, 0.95);
        for (let edge = 0; edge < 4; edge++) {
          const [nx, ny] = neighbors[edge];
          if (!cellSet.has(`${nx},${ny}`)) {
            const a = pts[edge];
            const b = pts[(edge + 1) % 4];
            graphics.lineBetween(a.x, a.y, b.x, b.y);
          }
        }
      }

      // Cleanliness indicator bar centered on the zone when below 85%
      if (room.cleanliness < 85 && room.cells.length > 0) {
        const zcx = sumX / room.cells.length;
        const zcy = sumY / room.cells.length;
        const barW = 28;
        const barX = zcx - barW / 2;
        const barY = zcy + 9;
        graphics.fillStyle(0x0b1118, 0.85);
        graphics.fillRect(barX, barY, barW, 3.5);
        const pct = Math.max(0, Math.min(1, room.cleanliness / 100));
        const fillCol = pct < 0.35 ? 0xff5252 : pct < 0.65 ? 0xffb74d : 0x6bcf8e;
        graphics.fillStyle(fillCol, 1);
        graphics.fillRect(barX, barY, barW * pct, 3.5);
      }
    }
  }
}

function darkenColor(hex: number, factor: number): number {
  const r = Math.max(0, Math.min(255, Math.floor(((hex >> 16) & 0xff) * factor)));
  const g = Math.max(0, Math.min(255, Math.floor(((hex >> 8) & 0xff) * factor)));
  const b = Math.max(0, Math.min(255, Math.floor((hex & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}
