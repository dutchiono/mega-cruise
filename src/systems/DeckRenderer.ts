import * as Phaser from 'phaser';
import { TILE_WIDTH, TILE_HEIGHT, WALL_HEIGHT_PX } from '@/config/game.config';
import { getIsometricTilePoints } from '@/utils/isometric';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { DeckOverlayData, getOverlayTileStyle } from '@/sim/DeckOverlays';
import { OverlayMode, RoomInstance, RoomStaffingInfo } from '@/sim/types';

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
   * 3D directional-lit cruise ship bulkhead wall panel (sunlit vs shaded faces + steel kickplate + handrail).
   */
  static drawWallSegment(
    graphics: Phaser.GameObjects.Graphics,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    options?: { ghost?: boolean }
  ): void {
    const a = options?.ghost ? 0.45 : 1;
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

    // Directional lighting: top-left facing walls catch sunlit warm white, top-right facing walls take cool shade!
    const isSunlit = (dx > 0 && dy < 0) || (dx < 0 && dy > 0);
    const wallFill = isSunlit ? 0xedf3f8 : 0xc5d3e0;
    const kickFill = isSunlit ? 0x7e94aa : 0x5c7288;

    // Main painted bulkhead face
    graphics.fillStyle(wallFill, 0.94 * a);
    graphics.fillTriangle(bx0, by0, bx1, by1, ux1, uy1);
    graphics.fillTriangle(bx0, by0, ux1, uy1, ux0, uy0);

    // Lower marine steel kickplate band (bottom 5px)
    const kickH = 5.5;
    graphics.fillStyle(kickFill, 0.92 * a);
    graphics.fillTriangle(bx0, by0, bx1, by1, bx1, by1 - kickH);
    graphics.fillTriangle(bx0, by0, bx1, by1 - kickH, bx0, by0 - kickH);

    // Subtle mid horizontal molding groove
    const midY0 = by0 - h * 0.45;
    const midY1 = by1 - h * 0.45;
    graphics.lineStyle(1, isSunlit ? 0xb4c4d4 : 0x8fa3b8, 0.55 * a);
    graphics.lineBetween(bx0, midY0, bx1, midY1);

    // Crisp sunlit white top cap rail + base shadow
    graphics.lineStyle(2.2, 0xffffff, 0.96 * a);
    graphics.lineBetween(ux0, uy0, ux1, uy1);
    graphics.lineStyle(1.2, 0x26384c, 0.72 * a);
    graphics.lineBetween(bx0, by0, bx1, by1);

    // Structural bulkhead posts
    graphics.lineStyle(2.2, 0x53687e, 0.92 * a);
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

  static drawDoorOnEdge(
    graphics: Phaser.GameObjects.Graphics,
    cellX: number,
    cellY: number,
    edge: WallEdge,
    gridOffsetX: number,
    gridOffsetY: number,
    options?: { ghost?: boolean }
  ): void {
    const c = this.getEdgeCoords(cellX, cellY, edge, gridOffsetX, gridOffsetY);
    this.drawDoorSegment(graphics, c.startX, c.startY, c.endX, c.endY, options);
  }

  /**
   * Cruise cabin door: steel frame stubs + warm wood leaf with porthole & brass knob.
   * Lower than a full bulkhead so the opening reads as a doorway.
   */
  static drawDoorSegment(
    graphics: Phaser.GameObjects.Graphics,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    options?: { ghost?: boolean }
  ): void {
    const a = options?.ghost ? 0.5 : 1;
    const dx = endX - startX;
    const dy = endY - startY;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return;

    const h = WALL_HEIGHT_PX;
    const doorH = h * 0.78;
    const frameT = 0.14; // fraction of edge for each frame stub
    const leaf0 = frameT;
    const leaf1 = 1 - frameT;

    const point = (t: number, elev: number) => ({
      x: startX + dx * t,
      y: startY + dy * t - elev,
    });

    // Frame stubs (left / right) — short solid bulkhead pieces
    const drawStub = (t0: number, t1: number) => {
      const b0 = point(t0, 0);
      const b1 = point(t1, 0);
      const t0u = point(t0, h);
      const t1u = point(t1, h);
      graphics.fillStyle(0xc5d3e0, 0.95 * a);
      graphics.fillTriangle(b0.x, b0.y, b1.x, b1.y, t1u.x, t1u.y);
      graphics.fillTriangle(b0.x, b0.y, t1u.x, t1u.y, t0u.x, t0u.y);
      graphics.lineStyle(1.6, 0x53687e, 0.9 * a);
      graphics.lineBetween(b0.x, b0.y, t0u.x, t0u.y);
      graphics.lineBetween(b1.x, b1.y, t1u.x, t1u.y);
    };
    drawStub(0, leaf0);
    drawStub(leaf1, 1);

    // Transom lintel across the top of the opening
    const lint0 = point(leaf0, doorH);
    const lint1 = point(leaf1, doorH);
    const top0 = point(leaf0, h);
    const top1 = point(leaf1, h);
    graphics.fillStyle(0xd8e4ee, 0.92 * a);
    graphics.fillTriangle(lint0.x, lint0.y, lint1.x, lint1.y, top1.x, top1.y);
    graphics.fillTriangle(lint0.x, lint0.y, top1.x, top1.y, top0.x, top0.y);

    // Wood door leaf
    const db0 = point(leaf0, 0);
    const db1 = point(leaf1, 0);
    const dt0 = point(leaf0, doorH);
    const dt1 = point(leaf1, doorH);
    graphics.fillStyle(0x8b5a2b, 0.96 * a);
    graphics.fillTriangle(db0.x, db0.y, db1.x, db1.y, dt1.x, dt1.y);
    graphics.fillTriangle(db0.x, db0.y, dt1.x, dt1.y, dt0.x, dt0.y);

    // Panel groove
    const mid = 0.5;
    const grooveY = doorH * 0.42;
    graphics.lineStyle(1.2, 0x5c3a1a, 0.65 * a);
    const g0 = point(leaf0 + 0.08, grooveY);
    const g1 = point(leaf1 - 0.08, grooveY);
    graphics.lineBetween(g0.x, g0.y, g1.x, g1.y);

    // Brass knob (offset toward the latch side of the leaf)
    const knobT = leaf0 + (leaf1 - leaf0) * 0.72;
    const knob = point(knobT, doorH * 0.38);
    graphics.fillStyle(0xd4a017, 0.98 * a);
    graphics.fillCircle(knob.x, knob.y, 2.4);

    // Small porthole
    const port = point(mid, doorH * 0.62);
    graphics.fillStyle(0x7ec8e3, 0.85 * a);
    graphics.fillCircle(port.x, port.y, 3.2);
    graphics.lineStyle(1.2, 0x3d5a6c, 0.9 * a);
    graphics.strokeCircle(port.x, port.y, 3.2);

    // Door outline
    graphics.lineStyle(1.4, 0x3e2723, 0.85 * a);
    graphics.lineBetween(db0.x, db0.y, dt0.x, dt0.y);
    graphics.lineBetween(db1.x, db1.y, dt1.x, dt1.y);
    graphics.lineBetween(dt0.x, dt0.y, dt1.x, dt1.y);
    graphics.lineBetween(db0.x, db0.y, db1.x, db1.y);
  }

  /**
   * Draw all walls + doors for the active deck into per-segment graphics (depth-sorted by screen Y).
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
      const coordKey = `w:${Math.round(c.startX)},${Math.round(c.startY)}-${Math.round(c.endX)},${Math.round(c.endY)}`;
      const bottomY = Math.max(c.startY, c.endY);
      const depth = 3 + bottomY * 0.0001;
      const g = acquireGraphics(coordKey, depth);
      g.clear();
      this.drawWallSegment(g, c.startX, c.startY, c.endX, c.endY);
      activeKeys.add(coordKey);
    }
    for (const seg of deckManager.getDoorSegments()) {
      const c = this.getEdgeCoords(seg.x, seg.y, seg.edge, gridOffsetX, gridOffsetY);
      const coordKey = `d:${Math.round(c.startX)},${Math.round(c.startY)}-${Math.round(c.endX)},${Math.round(c.endY)}`;
      const bottomY = Math.max(c.startY, c.endY);
      const depth = 3.05 + bottomY * 0.0001;
      const g = acquireGraphics(coordKey, depth);
      g.clear();
      this.drawDoorSegment(g, c.startX, c.startY, c.endX, c.endY);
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

        // Only tint broken rooms in red; healthy rooms show their rich procedural tileset underneath!
        if (room.broken) {
          graphics.fillStyle(0xb91c1c, 0.48);
          graphics.fillTriangle(pts[0].x, pts[0].y, pts[1].x, pts[1].y, pts[2].x, pts[2].y);
          graphics.fillTriangle(pts[0].x, pts[0].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
        }

        // Crisp outer zone perimeter highlight only on edges not shared with the same room zone
        const neighbors: [number, number][] = [
          [cell.x, cell.y - 1], // edge 0 (top-right)
          [cell.x + 1, cell.y], // edge 1 (bottom-right)
          [cell.x, cell.y + 1], // edge 2 (bottom-left)
          [cell.x - 1, cell.y], // edge 3 (top-left)
        ];
        graphics.lineStyle(borderWidth, borderColor, room.broken || isManual ? 0.96 : 0.72);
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

  /**
   * Oxygen-Not-Included-style tile heatmap overlay painted cleanly across the active isometric deck!
   */
  static drawOverlay(
    mode: OverlayMode,
    data: DeckOverlayData,
    roomsOnDeck: RoomInstance[],
    reachableHallways: Set<string>,
    disconnectedRoomIds: Set<string>,
    roomStaffing: Record<string, RoomStaffingInfo>,
    graphics: Phaser.GameObjects.Graphics,
    gridOffsetX: number,
    gridOffsetY: number
  ): void {
    graphics.clear();
    if (mode === 'normal') return;

    const roomAtCell = new Map<string, RoomInstance>();
    for (const r of roomsOnDeck) {
      for (const c of r.cells) roomAtCell.set(`${c.x},${c.y}`, r);
    }

    for (let y = 0; y < data.height; y++) {
      for (let x = 0; x < data.width; x++) {
        const i = y * data.width + x;
        let color = 0x000000;
        let alpha = 0;

        if (mode === 'flow') {
          const room = roomAtCell.get(`${x},${y}`);
          if (room) {
            const disc = disconnectedRoomIds.has(room.id);
            const st = roomStaffing[room.id];
            if (disc) {
              color = 0xff3d5a;
              alpha = 0.62;
            } else if (st?.status === 'closed') {
              color = 0xff5252;
              alpha = 0.54;
            } else if (st?.status === 'understaffed') {
              color = 0xffb74d;
              alpha = 0.48;
            } else {
              color = 0x22c55e;
              alpha = 0.42;
            }
          } else if (reachableHallways.has(`${x},${y}`)) {
            color = 0x38bdf8;
            alpha = 0.36;
          } else {
            color = 0x475569;
            alpha = 0.45;
          }
        } else {
          const val =
            mode === 'view'
              ? data.oceanView[i]
              : mode === 'noise'
                ? data.noise[i]
                : data.hygiene[i];
          const st = getOverlayTileStyle(mode, val);
          color = st.color;
          alpha = st.alpha;
        }

        if (alpha <= 0) continue;
        const pts = getIsometricTilePoints(x, y).map((p) => ({
          x: p.x + gridOffsetX,
          y: p.y + gridOffsetY,
        }));
        graphics.fillStyle(color, alpha);
        graphics.fillTriangle(pts[0].x, pts[0].y, pts[1].x, pts[1].y, pts[2].x, pts[2].y);
        graphics.fillTriangle(pts[0].x, pts[0].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
        graphics.lineStyle(1, color, Math.min(0.9, alpha + 0.25));
        for (let e = 0; e < 4; e++) {
          const a = pts[e];
          const b = pts[(e + 1) % 4];
          graphics.lineBetween(a.x, a.y, b.x, b.y);
        }
      }
    }
  }
}
