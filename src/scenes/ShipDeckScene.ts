import * as Phaser from 'phaser';
import {
  DEFAULT_DECK_COUNT,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  GAME_CONFIG,
  TILE_HEIGHT,
} from '@/config/game.config';
import { ROOM_COLORS, ROOM_LABELS, ROOM_TYPES, RoomType } from '@/config/rooms';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { CameraController } from '@/systems/CameraController';
import { DeckRenderer } from '@/systems/DeckRenderer';
import { GridInteraction } from '@/systems/GridInteraction';
import { isoToScreen } from '@/utils/isometric';

type ToolMode = 'select' | 'wall' | 'room';

/**
 * Playable multi-deck scaffold: diamond floor, extruded walls, hover/select,
 * pan/zoom, Z-level decks, and two-click room designation.
 */
export class ShipDeckScene extends Phaser.Scene {
  private deckManager!: DeckManager;
  private floorGraphics!: Phaser.GameObjects.Graphics;
  private hoverGraphics!: Phaser.GameObjects.Graphics;
  private selectGraphics!: Phaser.GameObjects.Graphics;
  private wallGraphicsByKey = new Map<string, Phaser.GameObjects.Graphics>();
  private cameraController!: CameraController;

  private gridOffsetX = 0;
  private gridOffsetY = 0;

  private hoveredCell: { x: number; y: number } | null = null;
  private hoveredEdge: { x: number; y: number; edge: WallEdge } | null = null;
  private selectedCell: { x: number; y: number } | null = null;

  private toolMode: ToolMode = 'select';
  private activeRoomType: RoomType | null = null;

  /** First click of two-click wall placement; null when idle. */
  private wallStart: { x: number; y: number; edge: WallEdge } | null = null;
  /** Last valid cell used as the orthogonal wall-line end while placing. */
  private wallPreviewEnd: { x: number; y: number } | null = null;

  /** First click of two-click room placement. */
  private roomStart: { x: number; y: number } | null = null;
  private roomPreviewEnd: { x: number; y: number } | null = null;

  private domAbort: AbortController | null = null;

  constructor() {
    super('ShipDeckScene');
  }

  create(): void {
    this.deckManager = new DeckManager(
      DEFAULT_DECK_WIDTH,
      DEFAULT_DECK_HEIGHT,
      DEFAULT_DECK_COUNT
    );

    this.floorGraphics = this.add.graphics();
    this.floorGraphics.setDepth(0);
    this.hoverGraphics = this.add.graphics();
    this.hoverGraphics.setDepth(5);
    this.selectGraphics = this.add.graphics();
    this.selectGraphics.setDepth(4);

    this.centerGrid();
    this.redraw();

    this.cameras.main.setBackgroundColor(GAME_CONFIG.backgroundColor);
    this.input.mouse?.disableContextMenu();

    this.cameraController = new CameraController(
      () => this.cameras.main,
      () => this.input
    );
    this.cameraController.init();

    this.input.on('pointerdown', this.onPointerDown);
    this.input.on('pointermove', this.onPointerMove);
    this.input.keyboard?.on('keydown-ESC', this.onEscape);
    this.scale.on('resize', this.onResize);

    this.wireDomUi();
    this.syncHud();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanup, this);
    (window as unknown as { og?: { ready?: () => void } }).og?.ready?.();
  }

  private readonly onResize = (): void => {
    this.centerGrid();
    this.redraw();
  };

  private readonly cleanup = (): void => {
    this.domAbort?.abort();
    this.domAbort = null;
    this.cameraController?.dispose();
    this.input?.off('pointerdown', this.onPointerDown);
    this.input?.off('pointermove', this.onPointerMove);
    this.input?.keyboard?.off('keydown-ESC', this.onEscape);
    this.scale?.off('resize', this.onResize);
  };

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
    this.gridOffsetY = viewH / 2 - midY - TILE_HEIGHT;
  }

  private redraw(): void {
    DeckRenderer.drawFloor(this.deckManager, this.floorGraphics, this.gridOffsetX, this.gridOffsetY);
    this.redrawWalls();
    this.redrawSelection();
    this.redrawHover();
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
      0.3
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

    if (this.toolMode === 'room' && this.activeRoomType) {
      this.drawRoomGhost();
      return;
    }

    if (this.hoveredCell) {
      GridInteraction.fillCellHighlight(
        this.hoveredCell.x,
        this.hoveredCell.y,
        this.hoverGraphics,
        this.gridOffsetX,
        this.gridOffsetY,
        0xffff66,
        0.18
      );
      GridInteraction.drawCellHighlight(
        this.hoveredCell.x,
        this.hoveredCell.y,
        this.hoverGraphics,
        this.gridOffsetX,
        this.gridOffsetY,
        0xffff00,
        0.75,
        2
      );
    }
  }

  private drawRoomGhost(): void {
    if (!this.activeRoomType) return;

    const start = this.roomStart;
    const end = this.roomPreviewEnd ?? this.hoveredCell;
    if (!start || !end) {
      if (this.hoveredCell) {
        GridInteraction.fillCellHighlight(
          this.hoveredCell.x,
          this.hoveredCell.y,
          this.hoverGraphics,
          this.gridOffsetX,
          this.gridOffsetY,
          ROOM_COLORS[this.activeRoomType],
          0.28
        );
        GridInteraction.drawCellHighlight(
          this.hoveredCell.x,
          this.hoveredCell.y,
          this.hoverGraphics,
          this.gridOffsetX,
          this.gridOffsetY,
          ROOM_COLORS[this.activeRoomType],
          0.9,
          2
        );
      }
      return;
    }

    const rect = DeckManager.normalizeRect(start, end);
    const valid = this.deckManager.validateRoomRect(rect).ok;
    const fill = valid ? ROOM_COLORS[this.activeRoomType] : 0xe57373;
    const fillAlpha = valid ? 0.32 : 0.4;
    const stroke = valid ? ROOM_COLORS[this.activeRoomType] : 0xff5252;

    for (let x = rect.x0; x <= rect.x1; x++) {
      for (let y = rect.y0; y <= rect.y1; y++) {
        GridInteraction.fillCellHighlight(
          x,
          y,
          this.hoverGraphics,
          this.gridOffsetX,
          this.gridOffsetY,
          fill,
          fillAlpha
        );
      }
    }
    for (let x = rect.x0; x <= rect.x1; x++) {
      for (let y = rect.y0; y <= rect.y1; y++) {
        GridInteraction.drawCellHighlight(
          x,
          y,
          this.hoverGraphics,
          this.gridOffsetX,
          this.gridOffsetY,
          stroke,
          0.95,
          valid ? 2 : 2.5
        );
      }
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
      this.cancelInProgressPlacement();
      return;
    }
    if (!pointer.leftButtonDown()) return;

    this.updateHover(pointer);

    if (this.toolMode === 'wall') {
      this.handleWallClick();
      return;
    }

    if (this.toolMode === 'room') {
      this.handleRoomClick();
      return;
    }

    if (this.hoveredCell) {
      this.selectedCell = { ...this.hoveredCell };
      this.redrawSelection();
      this.syncHud();
    }
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.cameraController.isPanning()) return;
    this.updateHover(pointer);
  };

  private readonly onEscape = (): void => {
    this.cancelInProgressPlacement();
  };

  private cancelInProgressPlacement(): void {
    const hadWall = !!this.wallStart;
    const hadRoom = !!this.roomStart;
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.roomStart = null;
    this.roomPreviewEnd = null;
    if (hadWall || hadRoom) {
      this.redrawHover();
      this.syncHud();
    }
  }

  private handleWallClick(): void {
    if (!this.wallStart) {
      if (!this.hoveredEdge) return;
      this.wallStart = { ...this.hoveredEdge };
      this.wallPreviewEnd = { x: this.hoveredEdge.x, y: this.hoveredEdge.y };
      this.redrawHover();
      this.syncHud();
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
    for (const seg of segs) {
      this.deckManager.addWall(seg.x, seg.y, seg.edge);
    }
    this.wallStart = null;
    this.wallPreviewEnd = null;
    this.redrawWalls();
    this.redrawHover();
    this.syncHud();
  }

  private handleRoomClick(): void {
    if (!this.activeRoomType) return;

    if (!this.roomStart) {
      if (!this.hoveredCell) return;
      this.roomStart = { ...this.hoveredCell };
      this.roomPreviewEnd = { ...this.hoveredCell };
      this.redrawHover();
      this.syncHud();
      return;
    }

    const end = this.roomPreviewEnd ?? this.hoveredCell;
    if (!end) return;

    const rect = DeckManager.normalizeRect(this.roomStart, end);
    if (!this.deckManager.validateRoomRect(rect).ok) {
      // Invalid ghost: ignore confirm; keep placement in progress.
      this.redrawHover();
      this.syncHud();
      return;
    }

    this.deckManager.designateRoom(rect, this.activeRoomType);
    this.roomStart = null;
    this.roomPreviewEnd = null;
    this.redraw();
    this.syncHud();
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
    let dirty =
      !this.hoveredCell || this.hoveredCell.x !== cell.x || this.hoveredCell.y !== cell.y;
    this.hoveredCell = cell;

    if (this.toolMode === 'room' && this.roomStart) {
      if (
        !this.roomPreviewEnd ||
        this.roomPreviewEnd.x !== cell.x ||
        this.roomPreviewEnd.y !== cell.y
      ) {
        this.roomPreviewEnd = { x: cell.x, y: cell.y };
        dirty = true;
      }
    }

    if (dirty) this.redrawHover();
  }

  private wireDomUi(): void {
    this.domAbort?.abort();
    this.domAbort = new AbortController();
    const { signal } = this.domAbort;

    const on = (id: string, event: string, fn: () => void) => {
      document.getElementById(id)?.addEventListener(event, fn, { signal });
    };

    on('deck-up', 'click', () => {
      this.deckManager.deckUp();
      this.cancelInProgressPlacement();
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('deck-down', 'click', () => {
      this.deckManager.deckDown();
      this.cancelInProgressPlacement();
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('add-deck', 'click', () => {
      const z = this.deckManager.addDeck();
      this.deckManager.setActiveDeck(z);
      this.cancelInProgressPlacement();
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('tool-select', 'click', () => this.setTool('select'));
    on('tool-wall', 'click', () => this.setTool('wall'));

    for (const type of ROOM_TYPES) {
      on(`tool-room-${type}`, 'click', () => this.setRoomTool(type));
    }

    on('resize-apply', 'click', () => {
      const wInput = document.getElementById('footprint-w') as HTMLInputElement | null;
      const hInput = document.getElementById('footprint-h') as HTMLInputElement | null;
      const status = document.getElementById('footprint-status');
      const w = Number(wInput?.value);
      const h = Number(hInput?.value);
      try {
        this.deckManager.resizeFootprint(w, h);
        this.centerGrid();
        this.cancelInProgressPlacement();
        this.clearSelectionHover();
        this.redraw();
        this.syncHud();
        if (status) {
          status.textContent = `All ${this.deckManager.getDeckCount()} decks are now ${w}×${h}.`;
          status.className = 'ok';
        }
      } catch (err) {
        if (status) {
          status.textContent = err instanceof Error ? err.message : 'Resize failed';
          status.className = 'err';
        }
      }
    });
  }

  private setTool(mode: 'select' | 'wall'): void {
    this.toolMode = mode;
    this.activeRoomType = null;
    this.cancelInProgressPlacement();
    this.hoveredEdge = null;
    this.syncToolButtons();
    this.redrawHover();
    this.syncHud();
  }

  private setRoomTool(type: RoomType): void {
    this.toolMode = 'room';
    this.activeRoomType = type;
    this.cancelInProgressPlacement();
    this.hoveredEdge = null;
    this.syncToolButtons();
    this.redrawHover();
    this.syncHud();
  }

  private syncToolButtons(): void {
    document.getElementById('tool-select')?.classList.toggle('active', this.toolMode === 'select');
    document.getElementById('tool-wall')?.classList.toggle('active', this.toolMode === 'wall');
    for (const type of ROOM_TYPES) {
      document
        .getElementById(`tool-room-${type}`)
        ?.classList.toggle('active', this.toolMode === 'room' && this.activeRoomType === type);
    }
  }

  private clearSelectionHover(): void {
    this.selectedCell = null;
    this.hoveredCell = null;
    this.hoveredEdge = null;
  }

  private syncHud(): void {
    const z = this.deckManager.getActiveDeck();
    const count = this.deckManager.getDeckCount();
    const fp = this.deckManager.getFootprint();

    const deckLabel = document.getElementById('deck-label');
    if (deckLabel) deckLabel.textContent = `Deck ${z + 1} / ${count}`;

    const fpLabel = document.getElementById('footprint-label');
    if (fpLabel) fpLabel.textContent = `${fp.width} × ${fp.height} (all decks)`;

    const wInput = document.getElementById('footprint-w') as HTMLInputElement | null;
    const hInput = document.getElementById('footprint-h') as HTMLInputElement | null;
    if (wInput) wInput.value = String(fp.width);
    if (hInput) hInput.value = String(fp.height);

    const sel = document.getElementById('selection-label');
    if (sel) {
      if (this.selectedCell) {
        const room = this.deckManager.getRoomType(this.selectedCell.x, this.selectedCell.y);
        const roomBit = room ? ` · ${ROOM_LABELS[room]}` : '';
        sel.textContent = `Selected (${this.selectedCell.x}, ${this.selectedCell.y}, z=${z})${roomBit}`;
      } else {
        sel.textContent = 'No cell selected';
      }
    }

    const tip = document.getElementById('tool-tip');
    if (tip) {
      if (this.toolMode === 'wall') {
        tip.textContent = this.wallStart
          ? 'Wall tool: move for a straight preview, click to place. Esc / right-click cancels.'
          : 'Wall tool: click an edge to start, then click again to place a straight wall.';
      } else if (this.toolMode === 'room' && this.activeRoomType) {
        const label = ROOM_LABELS[this.activeRoomType];
        tip.textContent = this.roomStart
          ? `${label}: size the rectangle, click to confirm (red = blocked). Esc / right-click cancels.`
          : `${label}: click a start cell, then click again to place the room.`;
      } else {
        tip.textContent = 'Select tool: click a cell. Right-drag pans · wheel zooms.';
      }
    }
  }
}
