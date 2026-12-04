import * as Phaser from 'phaser';
import { GAME_CONFIG, TILE_HEIGHT } from '@/config/game.config';
import { RoomType } from '@/config/rooms';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { ROOM_CATALOG, STARTING_FOOTPRINT } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { RoomTypeId } from '@/sim/types';
import { CameraController } from '@/systems/CameraController';
import { DeckRenderer } from '@/systems/DeckRenderer';
import { GridInteraction } from '@/systems/GridInteraction';
import { HudToolMode, SimHud } from '@/ui/SimHud';
import { isoToScreen } from '@/utils/isometric';

/**
 * Playable isometric multi-deck cruise scene:
 * Combines Michael's iso floor/wall/camera scaffold with ionoi's voyage loop,
 * progression unlocks, Smart Manager + manual room micro, and chaotic story events.
 */
export class ShipDeckScene extends Phaser.Scene {
  private deckManager!: DeckManager;
  private sim!: GameSim;
  private hud!: SimHud;

  private floorGraphics!: Phaser.GameObjects.Graphics;
  private roomGraphics!: Phaser.GameObjects.Graphics;
  private hoverGraphics!: Phaser.GameObjects.Graphics;
  private selectGraphics!: Phaser.GameObjects.Graphics;
  private wallGraphicsByKey = new Map<string, Phaser.GameObjects.Graphics>();
  /** Pooled room text labels keyed by room.id (zero per-tick Text allocations!). */
  private roomLabelsById = new Map<string, Phaser.GameObjects.Text>();
  private lastRoomRenderSig = '';
  private cameraController!: CameraController;

  private gridOffsetX = 0;
  private gridOffsetY = 0;

  private hoveredCell: { x: number; y: number } | null = null;
  private hoveredEdge: { x: number; y: number; edge: WallEdge } | null = null;
  private selectedCell: { x: number; y: number } | null = null;

  private toolMode: HudToolMode = 'select';
  private buildRoomType: RoomTypeId = 'bunk';
  /** Drag-to-zone rectangle endpoints when toolMode === 'build'. */
  private zoneDragStart: { x: number; y: number } | null = null;
  private zoneDragEnd: { x: number; y: number } | null = null;
  /** First click of Michael's two-click orthogonal wall placement; null when idle. */
  private wallStart: { x: number; y: number; edge: WallEdge } | null = null;
  private wallPreviewEnd: { x: number; y: number } | null = null;

  private roomRedrawAccum = 0;
  private keyAbort: AbortController | null = null;

  constructor() {
    super('ShipDeckScene');
  }

  create(): void {
    this.deckManager = new DeckManager(
      STARTING_FOOTPRINT.width,
      STARTING_FOOTPRINT.height,
      STARTING_FOOTPRINT.decks
    );
    this.seedStarterWalls();

    this.floorGraphics = this.add.graphics().setDepth(0);
    this.roomGraphics = this.add.graphics().setDepth(2);
    this.selectGraphics = this.add.graphics().setDepth(4);
    this.hoverGraphics = this.add.graphics().setDepth(5);

    this.sim = new GameSim({
      onResizeFootprint: (w, h) => {
        this.deckManager.resizeFootprint(w, h);
        this.centerGrid();
        this.redraw();
      },
      onAddDeck: () => {
        const newZ = this.deckManager.addDeck();
        this.deckManager.setActiveDeck(newZ);
        this.clearSelectionHover();
        this.redraw();
      },
      onRoomsChanged: () => {
        this.redrawRooms();
      },
    });

    this.centerGrid();
    this.redraw();

    this.cameras.main.setBackgroundColor(GAME_CONFIG.backgroundColor);
    // Start zoomed in nicely on the small 6x4 starter Coastal Bucket
    this.cameras.main.setZoom(1.35);
    this.input.mouse?.disableContextMenu();

    this.cameraController = new CameraController(
      () => this.cameras.main,
      () => this.input
    );
    this.cameraController.init();

    this.input.on('pointerdown', this.onPointerDown);
    this.input.on('pointerup', this.onPointerUp);
    this.input.on('pointermove', this.onPointerMove);
    this.scale.on('resize', this.onResize);

    this.hud = new SimHud(this.sim, {
      getDeckInfo: () => ({
        activeDeck: this.deckManager.getActiveDeck(),
        deckCount: this.deckManager.getDeckCount(),
        width: this.deckManager.getWidth(),
        height: this.deckManager.getHeight(),
      }),
      onDeckUp: () => this.stepDeck(1),
      onDeckDown: () => this.stepDeck(-1),
      onSelectTool: (mode, roomType) => {
        this.toolMode = mode;
        if (roomType) this.buildRoomType = roomType;
        this.cancelWallPlacement();
        this.hoveredEdge = null;
        this.redrawHover();
      },
      getSelectedCell: () => this.selectedCell,
    });

    this.wireKeyboardShortcuts();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanup, this);

    // Signal OpenGame SDK (if hosted on opengame.io) that the first playable frame is ready.
    (window as unknown as { og?: { ready?: () => void } }).og?.ready?.();
  }

  update(_time: number, delta: number): void {
    this.sim.tick(delta / 1000);
    // Refresh room cleanliness bars / broken alerts ~4x/sec while sailing
    this.roomRedrawAccum += delta;
    if (this.roomRedrawAccum >= 250) {
      this.roomRedrawAccum = 0;
      if (this.sim.getSnapshot().phase === 'sailing') {
        this.redrawRooms();
      }
    }
  }

  private readonly cleanup = (): void => {
    this.keyAbort?.abort();
    this.keyAbort = null;
    this.hud?.dispose();
    this.cameraController?.dispose();
    this.input?.off('pointerdown', this.onPointerDown);
    this.input?.off('pointerup', this.onPointerUp);
    this.input?.off('pointermove', this.onPointerMove);
    this.scale?.off('resize', this.onResize);
  };

  private readonly onResize = (): void => {
    this.centerGrid();
    this.redraw();
  };

  private wireKeyboardShortcuts(): void {
    this.keyAbort?.abort();
    this.keyAbort = new AbortController();
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        const key = e.key.toLowerCase();
        if (key === 'q' || e.key === 'PageDown') {
          this.stepDeck(-1);
        } else if (key === 'e' || e.key === 'PageUp') {
          this.stepDeck(1);
        } else if (key === 'escape') {
          if (this.wallStart) {
            this.cancelWallPlacement();
          } else if (this.hud.closeMenus()) {
            // Closed open top/bottom submenu drawer
          } else {
            this.toolMode = 'select';
            this.zoneDragStart = null;
            this.zoneDragEnd = null;
            this.hud.setToolState('select');
            this.redrawHover();
          }
        } else if (key === ' ') {
          const snap = this.sim.getSnapshot();
          if (snap.phase === 'sailing' && !snap.activeEvent) {
            e.preventDefault();
            this.sim.setSpeed(snap.speed === 0 ? 1 : 0);
          }
        } else if (key === '1') {
          if (this.sim.getSnapshot().phase === 'sailing') this.sim.setSpeed(1);
        } else if (key === '2') {
          if (this.sim.getSnapshot().phase === 'sailing') this.sim.setSpeed(2);
        }
      },
      { signal: this.keyAbort.signal }
    );
  }

  private stepDeck(delta: number): void {
    if (delta > 0) this.deckManager.deckUp();
    else this.deckManager.deckDown();
    this.cancelWallPlacement();
    this.clearSelectionHover();
    this.redraw();
    this.hud.forceRefresh();
  }

  private seedStarterWalls(): void {
    // Frame the starter Coastal Bucket's back bulkhead & cabin partitions with Mike's extruded 3D walls!
    const w = this.deckManager.getWidth();
    const h = this.deckManager.getHeight();
    // Back bulkhead along top-left & top-right hull edges (leaves front open for clear iso view)
    for (let x = 0; x < w; x++) this.deckManager.addWall(x, 0, 0, 0);
    for (let y = 0; y < h; y++) this.deckManager.addWall(0, y, 3, 0);
    // Partition wall separating 1A & 1B Single Cabins + wall dividing cabins from walkway
    this.deckManager.addWall(0, 0, 1, 0);
    this.deckManager.addWall(1, 0, 1, 0);
  }

  private centerGrid(): void {
    const w = this.deckManager.getWidth();
    const h = this.deckManager.getHeight();
    const first = isoToScreen(0, 0);
    const last = isoToScreen(w - 1, h - 1);
    const midX = (first.x + last.x) / 2;
    const midY = (first.y + last.y) / 2;
    const viewW = this.scale.width || GAME_CONFIG.width;
    const viewH = this.scale.height || GAME_CONFIG.height;
    this.gridOffsetX = viewW / 2 - midX;
    this.gridOffsetY = viewH / 2 - midY - TILE_HEIGHT * 0.5;
  }

  private redraw(): void {
    DeckRenderer.drawFloor(this.deckManager, this.floorGraphics, this.gridOffsetX, this.gridOffsetY);
    this.redrawRooms();
    this.redrawWalls();
    this.redrawSelection();
    this.redrawHover();
  }

  private redrawRooms(force = false): void {
    const z = this.deckManager.getActiveDeck();
    const snap = this.sim.getSnapshot();
    const roomsOnDeck = snap.rooms.filter((r) => r.z === z);
    const manualByRoomId = new Map<string, string>();
    for (const s of snap.staff) {
      if (s.assignedRoomId) manualByRoomId.set(s.assignedRoomId, s.name.split(' ')[0]);
    }

    const sig = `${z}|${Math.round(this.gridOffsetX)},${Math.round(this.gridOffsetY)}|` +
      roomsOnDeck
        .map(
          (r) =>
            `${r.id}:${r.cells.length}:${r.x},${r.y}:${r.broken ? 1 : 0}:${Math.round(r.cleanliness / 5)}:${manualByRoomId.get(r.id) ?? ''}`
        )
        .join(';');

    if (!force && sig === this.lastRoomRenderSig) return;
    this.lastRoomRenderSig = sig;

    const manualRoomIds = new Set(manualByRoomId.keys());
    this.syncDeckManagerRoomTypes(snap.rooms);
    DeckRenderer.drawRooms(
      roomsOnDeck,
      manualRoomIds,
      this.roomGraphics,
      this.gridOffsetX,
      this.gridOffsetY
    );

    // Reuse pooled Phaser.Text objects — centered across each multi-cell zone
    const visibleIds = new Set<string>();
    for (const room of roomsOnDeck) {
      visibleIds.add(room.id);
      const def = ROOM_CATALOG[room.typeId];
      let sumX = 0;
      let sumY = 0;
      for (const cell of room.cells) {
        const p = isoToScreen(cell.x, cell.y);
        sumX += p.x;
        sumY += p.y;
      }
      const n = Math.max(1, room.cells.length);
      const tx = Math.round(sumX / n + this.gridOffsetX);
      const ty = Math.round(sumY / n + this.gridOffsetY - 2);
      const assignedFirst = manualByRoomId.get(room.id);
      const capTag =
        def.staffCapacity > 0
          ? `${def.staffCapacity}crew`
          : def.countMode === 'per_room'
            ? `${def.capacity}p`
            : `${room.cells.length * def.servePerCell}cap`;
      const line2 = room.broken
        ? '! CLOG'
        : assignedFirst
          ? `★ ${assignedFirst}`
          : room.cells.length === 1
            ? def.shortLabel
            : `${def.shortLabel} (${capTag})`;
      const content = `${room.code}\n${line2}`;
      const color = room.broken ? '#ffebee' : assignedFirst ? '#fff8c4' : '#ffffff';

      let label = this.roomLabelsById.get(room.id);
      if (!label) {
        label = this.add
          .text(tx, ty, content, {
            fontFamily: '"Segoe UI", sans-serif',
            fontSize: '10px',
            fontStyle: 'bold',
            color,
            align: 'center',
            stroke: '#0a121b',
            strokeThickness: 3,
          })
          .setOrigin(0.5, 0.5)
          .setDepth(6);
        this.roomLabelsById.set(room.id, label);
      } else {
        if (label.x !== tx || label.y !== ty) label.setPosition(tx, ty);
        if (label.text !== content) label.setText(content);
        if (label.style.color !== color) label.setColor(color);
        if (!label.visible) label.setVisible(true);
      }
    }

    for (const [id, label] of this.roomLabelsById) {
      if (!visibleIds.has(id)) {
        label.destroy();
        this.roomLabelsById.delete(id);
      }
    }
  }

  private redrawWalls(): void {
    const active = DeckRenderer.drawWalls(
      this.deckManager,
      (coordKey, depth) => {
        let g = this.wallGraphicsByKey.get(coordKey);
        if (!g) {
          g = this.add.graphics();
          this.wallGraphicsByKey.set(coordKey, g);
        }
        g.setDepth(depth);
        return g;
      },
      this.gridOffsetX,
      this.gridOffsetY
    );
    for (const [key, g] of this.wallGraphicsByKey) {
      if (!active.has(key)) {
        g.destroy();
        this.wallGraphicsByKey.delete(key);
      }
    }
  }

  private redrawSelection(): void {
    this.selectGraphics.clear();
    if (!this.selectedCell) return;
    GridInteraction.fillCellHighlight(
      this.selectedCell.x,
      this.selectedCell.y,
      this.selectGraphics,
      this.gridOffsetX,
      this.gridOffsetY,
      0xffcc33,
      0.26
    );
    GridInteraction.drawCellHighlight(
      this.selectedCell.x,
      this.selectedCell.y,
      this.selectGraphics,
      this.gridOffsetX,
      this.gridOffsetY,
      0xffcc33,
      0.95,
      2.5
    );
  }

  private redrawHover(): void {
    this.hoverGraphics.clear();
    if (this.toolMode === 'wall') {
      const preview = this.getWallPreviewSegments();
      if (preview.length > 0) {
        for (const seg of preview) {
          DeckRenderer.drawWallOnEdge(
            this.hoverGraphics,
            seg.x,
            seg.y,
            seg.edge,
            this.gridOffsetX,
            this.gridOffsetY,
            { ghost: true }
          );
        }
        return;
      }
      if (this.hoveredEdge) {
        DeckRenderer.drawWallOnEdge(
          this.hoverGraphics,
          this.hoveredEdge.x,
          this.hoveredEdge.y,
          this.hoveredEdge.edge,
          this.gridOffsetX,
          this.gridOffsetY,
          { ghost: true }
        );
      }
      return;
    }
    if (this.toolMode === 'build' && this.zoneDragStart && this.zoneDragEnd) {
      const z = this.deckManager.getActiveDeck();
      const rect = DeckManager.normalizeRect(this.zoneDragStart, this.zoneDragEnd);
      const blockedByWall = this.deckManager.hasInteriorWallInRect(rect, z);
      const accent = ROOM_CATALOG[this.buildRoomType].accentColor;
      let hasOverlap = false;
      for (let x = rect.x0; x <= rect.x1; x++) {
        for (let y = rect.y0; y <= rect.y1; y++) {
          if (this.sim.getRoomAt(x, y, z)) hasOverlap = true;
        }
      }
      const invalid = blockedByWall || hasOverlap;
      const color = invalid ? 0xe57373 : accent;
      for (let x = rect.x0; x <= rect.x1; x++) {
        for (let y = rect.y0; y <= rect.y1; y++) {
          GridInteraction.fillCellHighlight(
            x,
            y,
            this.hoverGraphics,
            this.gridOffsetX,
            this.gridOffsetY,
            color,
            invalid ? 0.38 : 0.34
          );
          GridInteraction.drawCellHighlight(
            x,
            y,
            this.hoverGraphics,
            this.gridOffsetX,
            this.gridOffsetY,
            color,
            0.95,
            2
          );
        }
      }
      return;
    }

    if (this.hoveredCell) {
      const z = this.deckManager.getActiveDeck();
      const occupied = Boolean(this.sim.getRoomAt(this.hoveredCell.x, this.hoveredCell.y, z));
      let color = 0xffff66;
      if (this.toolMode === 'build') {
        color = occupied ? 0xff5252 : ROOM_CATALOG[this.buildRoomType].accentColor;
      } else if (this.toolMode === 'demolish') {
        color = occupied ? 0xff5252 : 0x8fa0b3;
      }
      GridInteraction.fillCellHighlight(
        this.hoveredCell.x,
        this.hoveredCell.y,
        this.hoverGraphics,
        this.gridOffsetX,
        this.gridOffsetY,
        color,
        0.24
      );
      GridInteraction.drawCellHighlight(
        this.hoveredCell.x,
        this.hoveredCell.y,
        this.hoverGraphics,
        this.gridOffsetX,
        this.gridOffsetY,
        color,
        0.85,
        2
      );
    }
  }

  private getWallPreviewSegments(): { x: number; y: number; edge: WallEdge }[] {
    if (!this.wallStart || !this.wallPreviewEnd) return [];
    return DeckManager.orthogonalWallLine(
      this.wallStart,
      this.wallPreviewEnd.x,
      this.wallPreviewEnd.y,
      this.deckManager.getWidth(),
      this.deckManager.getHeight()
    );
  }

  private readonly onPointerDown = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.rightButtonDown()) {
      if (this.wallStart) this.cancelWallPlacement();
      return;
    }
    if (!pointer.leftButtonDown()) return;

    this.updateHover(pointer);
    const z = this.deckManager.getActiveDeck();

    if (this.toolMode === 'wall') {
      this.handleWallClick();
      return;
    }

    if (this.toolMode === 'build' && this.hoveredCell) {
      this.zoneDragStart = { ...this.hoveredCell };
      this.zoneDragEnd = { ...this.hoveredCell };
      this.redrawHover();
      return;
    }

    if (this.toolMode === 'demolish' && this.hoveredCell) {
      const res = this.sim.removeRoom(this.hoveredCell.x, this.hoveredCell.y, z);
      if (!res.ok && res.message) this.hud.showToast(res.message, 'err');
      else this.redrawRooms(true);
      return;
    }

    if (this.toolMode === 'select' && this.hoveredCell) {
      this.selectedCell = { ...this.hoveredCell };
      this.redrawSelection();
      this.hud.forceRefresh();
    }
  };

  private readonly onPointerUp = (pointer: Phaser.Input.Pointer): void => {
    if (this.toolMode === 'build' && this.zoneDragStart && this.zoneDragEnd) {
      const z = this.deckManager.getActiveDeck();
      const rect = DeckManager.normalizeRect(this.zoneDragStart, this.zoneDragEnd);
      if (this.deckManager.hasInteriorWallInRect(rect, z)) {
        this.hud.showToast(
          'Blocked by interior wall! Perimeter walls are OK, or clear the wall first.',
          'err'
        );
        this.zoneDragStart = null;
        this.zoneDragEnd = null;
        this.redrawHover();
        return;
      }
      const expandCabin = Boolean((pointer.event as MouseEvent | undefined)?.shiftKey);
      const res = this.sim.placeZoneRect(
        this.buildRoomType,
        rect.x0,
        rect.y0,
        rect.x1,
        rect.y1,
        z,
        expandCabin
      );
      if (!res.ok && res.message) {
        this.hud.showToast(res.message, 'err');
      } else {
        this.selectedCell = { ...this.zoneDragStart };
        this.redrawRooms(true);
        this.redrawSelection();
      }
      this.zoneDragStart = null;
      this.zoneDragEnd = null;
      this.redrawHover();
    }
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.cameraController.isPanning()) return;
    this.updateHover(pointer);
    if (this.toolMode === 'build' && this.zoneDragStart && this.hoveredCell) {
      if (
        !this.zoneDragEnd ||
        this.zoneDragEnd.x !== this.hoveredCell.x ||
        this.zoneDragEnd.y !== this.hoveredCell.y
      ) {
        this.zoneDragEnd = { ...this.hoveredCell };
        this.redrawHover();
      }
    }
  };

  private handleWallClick(): void {
    if (!this.wallStart) {
      if (!this.hoveredEdge) return;
      this.wallStart = { ...this.hoveredEdge };
      this.wallPreviewEnd = { x: this.hoveredEdge.x, y: this.hoveredEdge.y };
      this.redrawHover();
      return;
    }

    const end = this.wallPreviewEnd ?? this.hoveredCell;
    if (!end) return;

    const segs = DeckManager.orthogonalWallLine(
      this.wallStart,
      end.x,
      end.y,
      this.deckManager.getWidth(),
      this.deckManager.getHeight()
    );
    if (segs.length === 1) {
      // Clicking the same single edge twice toggles (lets you punch doorways or erase a wall!)
      this.deckManager.toggleWall(segs[0].x, segs[0].y, segs[0].edge);
    } else {
      for (const seg of segs) {
        this.deckManager.addWall(seg.x, seg.y, seg.edge);
      }
    }
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.redrawWalls();
    this.redrawHover();
  }

  private cancelWallPlacement(): void {
    if (!this.wallStart) return;
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.redrawHover();
  }

  private updateHover(pointer: Phaser.Input.Pointer): void {
    const cell = GridInteraction.getCellAtPointer(
      pointer,
      this.cameras.main,
      this.deckManager.getWidth(),
      this.deckManager.getHeight(),
      this.gridOffsetX,
      this.gridOffsetY
    );

    if (!cell) {
      if (this.hoveredCell || this.hoveredEdge) {
        this.hoveredCell = null;
        this.hoveredEdge = null;
        this.redrawHover();
      }
      return;
    }

    if (this.toolMode === 'wall') {
      const edge = GridInteraction.getNearestEdge(
        cell.x,
        cell.y,
        pointer,
        this.cameras.main,
        this.gridOffsetX,
        this.gridOffsetY
      ) as WallEdge;
      let dirty = false;
      if (
        !this.hoveredEdge ||
        this.hoveredEdge.x !== cell.x ||
        this.hoveredEdge.y !== cell.y ||
        this.hoveredEdge.edge !== edge
      ) {
        this.hoveredEdge = { x: cell.x, y: cell.y, edge };
        this.hoveredCell = cell;
        dirty = true;
      }
      if (this.wallStart) {
        if (
          !this.wallPreviewEnd ||
          this.wallPreviewEnd.x !== cell.x ||
          this.wallPreviewEnd.y !== cell.y
        ) {
          this.wallPreviewEnd = { x: cell.x, y: cell.y };
          dirty = true;
        }
      }
      if (dirty) this.redrawHover();
      return;
    }

    this.hoveredEdge = null;
    if (!this.hoveredCell || this.hoveredCell.x !== cell.x || this.hoveredCell.y !== cell.y) {
      this.hoveredCell = cell;
      this.redrawHover();
    }
  }

  private syncDeckManagerRoomTypes(rooms: readonly { typeId: RoomTypeId; z: number; cells: { x: number; y: number }[] }[]): void {
    const w = this.deckManager.getWidth();
    const h = this.deckManager.getHeight();
    const decks = this.deckManager.getDeckCount();
    const toDeckRoomType = (typeId: RoomTypeId): RoomType => {
      if (typeId === 'staff_cabin') return 'staff';
      const cat = ROOM_CATALOG[typeId].category;
      if (cat === 'cabin') return 'passenger';
      if (cat === 'food') return 'food';
      if (cat === 'fun') return 'entertainment';
      return 'staff';
    };

    for (let z = 0; z < decks; z++) {
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          const prev = this.deckManager.getCell(x, y, z);
          if (prev?.roomType) this.deckManager.setCell(x, y, { ...prev, roomType: undefined }, z);
        }
      }
    }
    for (const room of rooms) {
      if (room.z >= decks) continue;
      const rt = toDeckRoomType(room.typeId);
      for (const c of room.cells) {
        if (c.x < w && c.y < h) {
          const prev = this.deckManager.getCell(c.x, c.y, room.z) ?? {};
          this.deckManager.setCell(c.x, c.y, { ...prev, roomType: rt }, room.z);
        }
      }
    }
  }

  private clearSelectionHover(): void {
    this.selectedCell = null;
    this.hoveredCell = null;
    this.hoveredEdge = null;
    this.zoneDragStart = null;
    this.zoneDragEnd = null;
  }
}
