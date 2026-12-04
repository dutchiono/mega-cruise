import Phaser from 'phaser';
import {
  DEFAULT_DECK_COUNT,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  GAME_CONFIG,
  TILE_HEIGHT,
} from '@/config/game.config';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { CameraController } from '@/systems/CameraController';
import { DeckRenderer } from '@/systems/DeckRenderer';
import { GridInteraction } from '@/systems/GridInteraction';
import { isoToScreen } from '@/utils/isometric';

type ToolMode = 'select' | 'wall';

/**
 * Playable multi-deck scaffold: diamond floor, extruded walls, hover/select,
 * pan/zoom, and Z-level deck switching with shared footprint.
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
  private isPaintingWalls = false;
  private lastPaintedEdgeKey: string | null = null;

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
    this.input.on('pointerup', this.onPointerUp);
    this.input.on('pointermove', this.onPointerMove);

    this.wireDomUi();
    this.syncHud();
  }

  shutdown(): void {
    this.domAbort?.abort();
    this.domAbort = null;
    this.cameraController?.dispose();
    this.input.off('pointerdown', this.onPointerDown);
    this.input.off('pointerup', this.onPointerUp);
    this.input.off('pointermove', this.onPointerMove);
  }

  private centerGrid(): void {
    const w = this.deckManager.getWidth();
    const h = this.deckManager.getHeight();
    const first = isoToScreen(0, 0);
    const last = isoToScreen(w - 1, h - 1);
    const midX = (first.x + last.x) / 2;
    const midY = (first.y + last.y) / 2;
    this.gridOffsetX = GAME_CONFIG.width / 2 - midX;
    this.gridOffsetY = GAME_CONFIG.height / 2 - midY - TILE_HEIGHT;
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
    if (this.toolMode === 'wall' && this.hoveredEdge) {
      DeckRenderer.drawWallOnEdge(
        this.hoverGraphics,
        this.hoveredEdge.x,
        this.hoveredEdge.y,
        this.hoveredEdge.edge,
        this.gridOffsetX,
        this.gridOffsetY,
        { ghost: true }
      );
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

  private readonly onPointerDown = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.rightButtonDown()) return;
    if (!pointer.leftButtonDown()) return;

    this.updateHover(pointer);

    if (this.toolMode === 'wall' && this.hoveredEdge) {
      this.isPaintingWalls = true;
      this.lastPaintedEdgeKey = null;
      this.paintWallEdge(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge);
      return;
    }

    if (this.toolMode === 'select' && this.hoveredCell) {
      this.selectedCell = { ...this.hoveredCell };
      this.redrawSelection();
      this.syncHud();
    }
  };

  private readonly onPointerUp = (): void => {
    this.isPaintingWalls = false;
    this.lastPaintedEdgeKey = null;
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.cameraController.isPanning()) return;
    this.updateHover(pointer);
    if (this.isPaintingWalls && pointer.leftButtonDown() && this.toolMode === 'wall' && this.hoveredEdge) {
      this.paintWallEdge(this.hoveredEdge.x, this.hoveredEdge.y, this.hoveredEdge.edge);
    }
  };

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
      if (
        !this.hoveredEdge ||
        this.hoveredEdge.x !== cell.x ||
        this.hoveredEdge.y !== cell.y ||
        this.hoveredEdge.edge !== edge
      ) {
        this.hoveredEdge = { x: cell.x, y: cell.y, edge };
        this.hoveredCell = cell;
        this.redrawHover();
      }
      return;
    }

    this.hoveredEdge = null;
    if (!this.hoveredCell || this.hoveredCell.x !== cell.x || this.hoveredCell.y !== cell.y) {
      this.hoveredCell = cell;
      this.redrawHover();
    }
  }

  private paintWallEdge(x: number, y: number, edge: WallEdge): void {
    const key = `${x},${y},${edge}`;
    const allKeys = [
      key,
      // Stabilize paint stroke against shared-edge flip-flop while dragging.
      ...this.neighborEdgeKeys(x, y, edge),
    ].sort()[0];
    if (this.lastPaintedEdgeKey === allKeys) return;
    this.lastPaintedEdgeKey = allKeys;
    this.deckManager.toggleWall(x, y, edge);
    this.redrawWalls();
  }

  private neighborEdgeKeys(x: number, y: number, edge: WallEdge): string[] {
    const keys: string[] = [];
    if (edge === 0) keys.push(`${x},${y - 1},2`);
    if (edge === 1) keys.push(`${x + 1},${y},3`);
    if (edge === 2) keys.push(`${x},${y + 1},0`);
    if (edge === 3) keys.push(`${x - 1},${y},1`);
    return keys;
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
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('deck-down', 'click', () => {
      this.deckManager.deckDown();
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('add-deck', 'click', () => {
      // New decks always inherit the shared footprint.
      const z = this.deckManager.addDeck();
      this.deckManager.setActiveDeck(z);
      this.clearSelectionHover();
      this.redraw();
      this.syncHud();
    });
    on('tool-select', 'click', () => this.setTool('select'));
    on('tool-wall', 'click', () => this.setTool('wall'));

    on('resize-apply', 'click', () => {
      const wInput = document.getElementById('footprint-w') as HTMLInputElement | null;
      const hInput = document.getElementById('footprint-h') as HTMLInputElement | null;
      const status = document.getElementById('footprint-status');
      const w = Number(wInput?.value);
      const h = Number(hInput?.value);
      try {
        this.deckManager.resizeFootprint(w, h);
        this.centerGrid();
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

  private setTool(mode: ToolMode): void {
    this.toolMode = mode;
    this.isPaintingWalls = false;
    this.lastPaintedEdgeKey = null;
    this.hoveredEdge = null;
    document.getElementById('tool-select')?.classList.toggle('active', mode === 'select');
    document.getElementById('tool-wall')?.classList.toggle('active', mode === 'wall');
    this.redrawHover();
    this.syncHud();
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
      sel.textContent = this.selectedCell
        ? `Selected (${this.selectedCell.x}, ${this.selectedCell.y}, z=${z})`
        : 'No cell selected';
    }

    const tip = document.getElementById('tool-tip');
    if (tip) {
      tip.textContent =
        this.toolMode === 'wall'
          ? 'Wall tool: click/drag near a tile edge. Right-drag pans · wheel zooms.'
          : 'Select tool: click a cell. Right-drag pans · wheel zooms.';
    }
  }
}
