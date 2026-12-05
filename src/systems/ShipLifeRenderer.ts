import * as Phaser from 'phaser';
import {
  DECK_STORY_HEIGHT_PX,
  HULL_KEEL_HEIGHT_PX,
  TILE_HEIGHT,
  TILE_WIDTH,
} from '@/config/game.config';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { RoomInstance, SimSnapshot, StaffRole } from '@/sim/types';
import { OceanRenderer } from '@/systems/OceanRenderer';
import { IsometricProjection, isoToScreen } from '@/utils/isometric';

export type TilePathFinder = (
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  z: number
) => { x: number; y: number }[];

interface PassengerAgent {
  active: boolean;
  gx: number;
  gy: number;
  targetX: number;
  targetY: number;
  path: { x: number; y: number }[];
  targetRoomId: string | null;
  waitSec: number;
  speed: number;
  shirtColor: number;
  phaseOffset: number;
}

interface CrewAgent {
  staffId: string;
  role: StaffRole;
  gx: number;
  gy: number;
  targetX: number;
  targetY: number;
  path: { x: number; y: number }[];
  lastTargetKey: string;
  /** Room id we're committed to until arrival (blocks mid-path repath thrash). */
  commitRoomId: string | null;
  phaseOffset: number;
}

interface FloatingPop {
  active: boolean;
  textObj: Phaser.GameObjects.Text;
  /** Ship grid coordinates keep floating text anchored when the view flips. */
  x: number;
  y: number;
  age: number;
  life: number;
}

const SHIRT_PALETTE = [0xff7043, 0xffca28, 0x26c6da, 0xab47bc, 0x66bb6a, 0xec407a, 0x42a5f5, 0xffa726];

const ROLE_COLORS: Record<StaffRole, { body: number; hat?: number }> = {
  janitor: { body: 0x29b6f6, hat: 0x0277bd },
  housekeeping: { body: 0x8d6e63, hat: 0xffecb3 },
  short_order_cook: { body: 0x26a69a, hat: 0xffffff },
  bartender: { body: 0x8e24aa, hat: 0xffcc80 },
  chef: { body: 0xf5f5f5, hat: 0xffffff },
  waiter: { body: 0x263238, hat: 0xffd54f },
  dealer: { body: 0x2e7d32, hat: 0x69f0ae },
  medic: { body: 0xef5350, hat: 0xffffff },
};

const MAX_PASSENGERS = 44;
const MAX_POPS = 14;

/**
 * Pooled, zero-allocation-per-frame living ship visuals:
 * - Animated ocean swells, harbor pier (Drydock), and scrolling foam wake (Sailing)
 * - Isometric cruise ship hull shell wrapping the W×H deck footprint
 * - Walking passenger tourists & uniformed crew meeples moving between rooms
 * - Pooled floating cash/emote pops (+$24, 🌭, 🎰, 🤢)
 */
export class ShipLifeRenderer {
  private oceanRenderer: OceanRenderer | null = null;
  private oceanBaseSprite: Phaser.GameObjects.TileSprite | null = null;
  private oceanShimmerSprite: Phaser.GameObjects.TileSprite | null = null;
  private lastIntlTexture = false;
  private oceanGraphics: Phaser.GameObjects.Graphics;
  private hullGraphics: Phaser.GameObjects.Graphics;
  private agentGraphics: Phaser.GameObjects.Graphics;

  private passengers: PassengerAgent[] = [];
  private crewById = new Map<string, CrewAgent>();
  private pops: FloatingPop[] = [];

  private timeSec = 0;
  private oceanScroll = 0;
  private lastHullKey = '';
  private popCooldown = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly projection: IsometricProjection) {
    if (scene.game.renderer.type === Phaser.WEBGL) {
      this.oceanRenderer = new OceanRenderer(scene, projection);
    }
    // Retain animated texture water on devices using Phaser's Canvas renderer.
    const sw = Math.max(1920, scene.scale.width || 1280) + 128;
    const sh = Math.max(1200, scene.scale.height || 800) + 128;
    if (!this.oceanRenderer && scene.textures.exists('ocean-water-base')) {
      this.oceanBaseSprite = scene.add
        .tileSprite(0, 0, sw, sh, 'ocean-water-base')
        .setOrigin(0, 0)
        .setScrollFactor(0)
        .setDepth(-4);
    }
    if (!this.oceanRenderer && scene.textures.exists('ocean-water-shimmer')) {
      this.oceanShimmerSprite = scene.add
        .tileSprite(0, 0, sw, sh, 'ocean-water-shimmer')
        .setOrigin(0, 0)
        .setScrollFactor(0)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setAlpha(0.55)
        .setDepth(-3);
    }

    this.oceanGraphics = scene.add.graphics().setDepth(-2);
    this.hullGraphics = scene.add.graphics().setDepth(-1);
    this.agentGraphics = scene.add.graphics().setDepth(5.5);

    // Pre-allocate fixed passenger pool
    for (let i = 0; i < MAX_PASSENGERS; i++) {
      this.passengers.push({
        active: false,
        gx: 0.5,
        gy: 0.5,
        targetX: 0.5,
        targetY: 0.5,
        path: [],
        targetRoomId: null,
        waitSec: 0,
        speed: 1.05 + (i % 5) * 0.14,
        shirtColor: SHIRT_PALETTE[i % SHIRT_PALETTE.length],
        phaseOffset: i * 1.17,
      });
    }

    // Pre-allocate fixed floating text pool
    for (let i = 0; i < MAX_POPS; i++) {
      const textObj = scene.add
        .text(0, 0, '', {
          fontFamily: '"Segoe UI", sans-serif',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#6bcf8e',
          stroke: '#07111b',
          strokeThickness: 3,
        })
        .setOrigin(0.5, 0.5)
        .setDepth(8)
        .setVisible(false);
      this.pops.push({ active: false, textObj, x: 0, y: 0, age: 0, life: 1.3 });
    }
  }

  destroy(): void {
    this.oceanRenderer?.destroy();
    this.oceanBaseSprite?.destroy();
    this.oceanShimmerSprite?.destroy();
    this.oceanGraphics.destroy();
    this.hullGraphics.destroy();
    this.agentGraphics.destroy();
    for (const p of this.pops) p.textObj.destroy();
    this.pops.length = 0;
    this.crewById.clear();
  }

  onResize(viewW: number, viewH: number): void {
    this.oceanRenderer?.fitCamera();
    const w = Math.max(viewW, 1280) + 128;
    const h = Math.max(viewH, 800) + 128;
    this.oceanBaseSprite?.setSize(w, h);
    this.oceanShimmerSprite?.setSize(w, h);
  }

  invalidateHull(): void {
    this.lastHullKey = '';
  }

  /** Drop walking agents after a full layout wipe (e.g. new vessel). */
  resetAgents(): void {
    this.crewById.clear();
    this.passengers.length = 0;
    this.invalidateHull();
  }

  update(
    rawDtSec: number,
    snap: SimSnapshot,
    activeDeck: number,
    width: number,
    height: number,
    offsetX: number,
    activeOffsetY: number,
    baseOffsetY: number,
    findPath?: TilePathFinder
  ): void {
    const dt = Math.min(rawDtSec, 0.1);
    // Mirror the existing hull artwork and wake around the same origin as the deck.
    const scaleX = this.projection.horizontalScale;
    this.hullGraphics.setScale(scaleX, 1).setX(offsetX * (1 - scaleX));
    this.oceanGraphics.setScale(scaleX, 1).setX(offsetX * (1 - scaleX));
    const isSailing = snap.phase === 'sailing';
    const simSpeed = isSailing ? (snap.activeEvent ? 0 : snap.speed) : 1;
    this.timeSec += dt * (simSpeed === 0 ? 0.25 : simSpeed);
    if (isSailing && simSpeed > 0) {
      this.oceanScroll = (this.oceanScroll + dt * 74 * simSpeed) % 160;
    }

    // 1. Stacked multi-deck cruise hull & illuminated lower-deck windows (cached by layout sig!)
    const lowerRoomsSig = snap.rooms
      .filter((r) => r.z < activeDeck)
      .map((r) => `${r.id}:${r.z}:${r.typeId}:${r.cells.length}:${r.broken ? 1 : 0}`)
      .join(',');
    const hullKey = `${scaleX}|${width}x${height}|${Math.round(offsetX)},${Math.round(baseOffsetY)}|${activeDeck}/${snap.deckCount}|${isSailing ? 1 : 0}|${lowerRoomsSig}`;
    if (hullKey !== this.lastHullKey) {
      this.lastHullKey = hullKey;
      this.drawHullShell(snap, width, height, offsetX, baseOffsetY, activeDeck, isSailing);
    }

    // 2. Animated water and hull reflections stay anchored at Deck 0's waterline.
    if (this.oceanRenderer) {
      this.oceanRenderer.update(dt, snap, width, height, offsetX, baseOffsetY);
    } else {
      this.drawOceanAndWake(width, height, offsetX, baseOffsetY, isSailing, snap.inInternationalWaters);
    }

    // 3. Simulate & draw walking passengers + uniformed crew on the active deck's elevation (wall-aware!)
    const roomsOnDeck = snap.rooms.filter((r) => r.z === activeDeck);
    this.updatePassengers(
      dt * (simSpeed || 0.2),
      snap,
      activeDeck,
      roomsOnDeck,
      width,
      height,
      findPath
    );
    this.updateCrew(dt * (simSpeed || 0.2), snap, activeDeck, roomsOnDeck, width, height, findPath);
    this.drawAgentsAndEffects(roomsOnDeck, offsetX, activeOffsetY);

    // 4. Update pooled floating cash/emote pops
    this.updatePops(dt, offsetX, activeOffsetY);
  }

  private drawHullShell(
    snap: SimSnapshot,
    width: number,
    height: number,
    offsetX: number,
    baseOffsetY: number,
    activeDeck: number,
    isSailing: boolean
  ): void {
    const g = this.hullGraphics;
    g.clear();

    const deckY = (z: number) => baseOffsetY - z * DECK_STORY_HEIGHT_PX;

    // Four outer corners of the W×H isometric deck diamond at Deck 0 (waterline base)
    const top0 = isoToScreen(0, 0);
    const right0 = isoToScreen(width - 1, 0);
    const bottom0 = isoToScreen(width - 1, height - 1);
    const left0 = isoToScreen(0, height - 1);

    const cornersAt = (z: number) => {
      const yOff = deckY(z);
      const pTop = { x: top0.x + offsetX, y: top0.y - TILE_HEIGHT / 2 + yOff };
      const pRight = { x: right0.x + TILE_WIDTH / 2 + offsetX, y: right0.y + yOff };
      const pBottom = { x: bottom0.x + offsetX, y: bottom0.y + TILE_HEIGHT / 2 + yOff };
      const pLeft = { x: left0.x - TILE_WIDTH / 2 + offsetX, y: left0.y + yOff };
      // Pointed bow tapers inward slightly on higher superstructure decks for classic liner stepping!
      const bowFactor = Math.max(0.32, 1.18 - z * 0.14);
      const bowTip = {
        x: (pRight.x + pBottom.x) / 2 + TILE_WIDTH * bowFactor,
        y: (pRight.y + pBottom.y) / 2 + TILE_HEIGHT * bowFactor,
      };
      const sternMid = {
        x: (pTop.x + pLeft.x) / 2 - TILE_WIDTH * 0.42,
        y: (pTop.y + pLeft.y) / 2 - TILE_HEIGHT * 0.42,
      };
      return { pTop, pRight, pBottom, pLeft, bowTip, sternMid };
    };

    const c0 = cornersAt(0);
    const keel = HULL_KEEL_HEIGHT_PX;

    // ── A. WOODEN PIER 9 & GANGPLANK (Drydock only, anchored cleanly at Deck 0 waterline) ──
    if (!isSailing) {
      const pierOffX = -30;
      const pierOffY = -15;
      const a = { x: c0.pTop.x + pierOffX - 20, y: c0.pTop.y + pierOffY - 10 };
      const b = { x: c0.pRight.x + pierOffX + 14, y: c0.pRight.y + pierOffY - 22 };
      const c = { x: b.x + 28, y: b.y - 14 };
      const d = { x: a.x + 28, y: a.y - 14 };

      // Pier pilings down into the harbor water
      g.lineStyle(3, 0x3b2a1c, 0.9);
      for (let t = 0.1; t <= 0.95; t += 0.28) {
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        g.lineBetween(px, py, px, py + 24);
      }

      g.fillStyle(0x5c4330, 0.94);
      g.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);
      g.fillTriangle(a.x, a.y, c.x, c.y, d.x, d.y);
      g.lineStyle(2, 0x8b6748, 0.9);
      g.lineBetween(a.x, a.y, b.x, b.y);
      g.lineBetween(c.x, c.y, d.x, d.y);

      // Boarding gangplank connecting Pier 9 straight to Deck 0's Gangway tile!
      const gwTile = isoToScreen(Math.floor(width / 2), 0);
      const gx = gwTile.x + offsetX;
      const gy = gwTile.y - TILE_HEIGHT * 0.25 + deckY(0);
      g.lineStyle(7, 0x9b7a58, 0.96);
      g.lineBetween(gx + pierOffX + 12, gy + pierOffY - 14, gx, gy);
      g.lineStyle(1.5, 0xffe082, 0.75);
      g.lineBetween(gx + pierOffX + 12, gy + pierOffY - 18, gx, gy - 4);
    }

    // The water shader supplies soft contact shadows and distorted reflections.
    // Keep the painted shadow for the Canvas fallback.
    if (!this.oceanRenderer) {
      g.fillStyle(0x040b14, 0.58);
      g.beginPath();
      g.moveTo(c0.pLeft.x - 10, c0.pLeft.y + keel + 8);
      g.lineTo(c0.pBottom.x, c0.pBottom.y + keel + 13);
      g.lineTo(c0.bowTip.x + 10, c0.bowTip.y + keel + 5);
      g.lineTo(c0.pRight.x + 10, c0.pRight.y + keel);
      g.lineTo(c0.pTop.x, c0.pTop.y + 4);
      g.closePath();
      g.fillPath();
    }

    // Deck 0 outer white hull apron (bow & stern foredeck)
    g.fillStyle(0xdbe5ef, 0.95);
    g.beginPath();
    g.moveTo(c0.sternMid.x, c0.sternMid.y);
    g.lineTo(c0.pTop.x, c0.pTop.y - 3);
    g.lineTo(c0.pRight.x + 4, c0.pRight.y);
    g.lineTo(c0.bowTip.x, c0.bowTip.y);
    g.lineTo(c0.pBottom.x, c0.pBottom.y + 4);
    g.lineTo(c0.pLeft.x - 4, c0.pLeft.y);
    g.closePath();
    g.fillPath();

    // Starboard lower hull side (pLeft -> pBottom, dropping down keel px to waterline)
    this.fillQuad(
      g,
      c0.pLeft.x - 4, c0.pLeft.y,
      c0.pBottom.x, c0.pBottom.y + 4,
      c0.pBottom.x, c0.pBottom.y + keel,
      c0.pLeft.x - 4, c0.pLeft.y + keel - 4,
      0x1d3b5c,
      1
    );
    // Upper white hull sheer band along starboard
    this.fillQuad(
      g,
      c0.pLeft.x - 4, c0.pLeft.y,
      c0.pBottom.x, c0.pBottom.y + 4,
      c0.pBottom.x, c0.pBottom.y + 13,
      c0.pLeft.x - 4, c0.pLeft.y + 9,
      0xcbd8e6,
      1
    );

    // Bow lower hull face (pBottom -> bowTip)
    this.fillQuad(
      g,
      c0.pBottom.x, c0.pBottom.y + 4,
      c0.bowTip.x, c0.bowTip.y,
      c0.bowTip.x, c0.bowTip.y + keel - 6,
      c0.pBottom.x, c0.pBottom.y + keel,
      0x152c47,
      1
    );
    this.fillQuad(
      g,
      c0.pBottom.x, c0.pBottom.y + 4,
      c0.bowTip.x, c0.bowTip.y,
      c0.bowTip.x, c0.bowTip.y + 11,
      c0.pBottom.x, c0.pBottom.y + 13,
      0xa7bacd,
      1
    );

    // Lower-deck brass portholes along the dark navy hull band
    const portholeCount = Math.max(3, width);
    for (let i = 0; i < portholeCount; i++) {
      const t = (i + 0.5) / portholeCount;
      const px = (c0.pLeft.x - 4) + (c0.pBottom.x - (c0.pLeft.x - 4)) * t;
      const py = c0.pLeft.y + (c0.pBottom.y + 4 - c0.pLeft.y) * t + 19;
      g.fillStyle(0xffe082, 0.85);
      g.fillCircle(px, py, 2.3);
      g.lineStyle(1, 0x0e1c2e, 0.9);
      g.strokeCircle(px, py, 2.6);
    }

    // Crimson antifouling waterline boot stripe
    g.lineStyle(3.5, 0xc84343, 0.98);
    g.lineBetween(c0.pLeft.x - 4, c0.pLeft.y + keel - 5, c0.pBottom.x, c0.pBottom.y + keel - 1);
    g.lineBetween(c0.pBottom.x, c0.pBottom.y + keel - 1, c0.bowTip.x, c0.bowTip.y + keel - 7);

    // ── C. STACKED LOWER DECK SUPERSTRUCTURE STORIES (z = 0 .. activeDeck - 1) ──
    // Every lower deck rises 42px tall with REAL lit windows/balconies showing the rooms inside!
    for (let z = 0; z < activeDeck; z++) {
      const yBot = deckY(z);
      const yTop = deckY(z + 1);
      const cBot = cornersAt(z);
      const cTop = cornersAt(z + 1);

      // 1. Starboard exterior superstructure wall (pLeft -> pBottom, bright cruise white)
      this.fillQuad(
        g,
        cBot.pLeft.x - 2, cBot.pLeft.y,
        cBot.pBottom.x, cBot.pBottom.y + 2,
        cTop.pBottom.x, cTop.pBottom.y + 2,
        cTop.pLeft.x - 2, cTop.pLeft.y,
        0xe4edf5,
        1
      );

      // 2. Bow-front exterior superstructure wall (pBottom -> pRight, shaded cruise white)
      this.fillQuad(
        g,
        cBot.pBottom.x, cBot.pBottom.y + 2,
        cBot.pRight.x + 2, cBot.pRight.y,
        cTop.pRight.x + 2, cTop.pRight.y,
        cTop.pBottom.x, cTop.pBottom.y + 2,
        0xc6d4e2,
        1
      );

      // 3. Per-tile illuminated windows, balconies & open promenade galleries!
      const roomsOnZ = snap.rooms.filter((r) => r.z === z);
      const findRoom = (gx: number, gy: number) =>
        roomsOnZ.find((r) => r.cells.some((cell) => cell.x === gx && cell.y === gy));

      // Starboard side tiles: y = height - 1, x = 0 .. width - 1
      for (let x = 0; x < width; x++) {
        const scr = isoToScreen(x, height - 1);
        const ax = scr.x - TILE_WIDTH / 2 + offsetX;
        const ay = scr.y + yBot;
        const bx = scr.x + offsetX;
        const by = scr.y + TILE_HEIGHT / 2 + yBot;
        const room = findRoom(x, height - 1);
        this.drawSuperstructureBay(g, ax, ay, bx, by, DECK_STORY_HEIGHT_PX, room, false);
      }

      // Bow-front side tiles: x = width - 1, y = height - 1 .. 0
      for (let y = height - 1; y >= 0; y--) {
        const scr = isoToScreen(width - 1, y);
        const ax = scr.x + offsetX;
        const ay = scr.y + TILE_HEIGHT / 2 + yBot;
        const bx = scr.x + TILE_WIDTH / 2 + offsetX;
        const by = scr.y + yBot;
        const room = findRoom(width - 1, y);
        this.drawSuperstructureBay(g, ax, ay, bx, by, DECK_STORY_HEIGHT_PX, room, true);
      }

      // 4. Deck ceiling overhang shadow & crisp white promenade cornice at yTop
      g.lineStyle(2.5, 0x2a4059, 0.72);
      g.lineBetween(cTop.pLeft.x - 3, cTop.pLeft.y + 3, cTop.pBottom.x, cTop.pBottom.y + 5);
      g.lineBetween(cTop.pBottom.x, cTop.pBottom.y + 5, cTop.pRight.x + 3, cTop.pRight.y + 3);

      g.lineStyle(3, 0xffffff, 0.96);
      g.lineBetween(cTop.pLeft.x - 3, cTop.pLeft.y, cTop.pBottom.x, cTop.pBottom.y + 2);
      g.lineBetween(cTop.pBottom.x, cTop.pBottom.y + 2, cTop.pRight.x + 3, cTop.pRight.y);

      // Subtle navy accent trim line on each deck level
      g.lineStyle(1.5, 0x2b5580, 0.8);
      g.lineBetween(cBot.pLeft.x - 2, cBot.pLeft.y - 3, cBot.pBottom.x, cBot.pBottom.y - 1);
      g.lineBetween(cBot.pBottom.x, cBot.pBottom.y - 1, cBot.pRight.x + 2, cBot.pRight.y - 3);

      // Orange-and-white cruise lifeboats slung along Deck 1's starboard rail!
      if (z === 0 && width >= 4) {
        const boats = Math.min(4, Math.floor(width / 2));
        for (let bIdx = 0; bIdx < boats; bIdx++) {
          const t = (bIdx + 0.55) / (boats + 0.15);
          const lx = cTop.pLeft.x + (cTop.pBottom.x - cTop.pLeft.x) * t;
          const ly = cTop.pLeft.y + (cTop.pBottom.y - cTop.pLeft.y) * t + 7;
          // Lifeboat hull (white bottom, bright orange canopy)
          g.fillStyle(0xff7043, 0.95);
          g.fillEllipse(lx, ly - 1.5, 16, 6.5);
          g.fillStyle(0xf5f8fb, 0.95);
          g.fillEllipse(lx, ly + 1.5, 15, 4.2);
          g.lineStyle(1, 0x3b4d61, 0.85);
          g.strokeEllipse(lx, ly, 16, 7);
        }
      }

      // Vertical corner seam accent at pBottom separating starboard & bow faces
      g.lineStyle(1.5, 0x8ea3b8, 0.85);
      g.lineBetween(cBot.pBottom.x, cBot.pBottom.y + 2, cTop.pBottom.x, cTop.pBottom.y + 2);
      void yTop;
    }

    // ── D. ACTIVE DECK OUTER GUNWALE RIM (crisp white deck lip around active floor) ──
    const cAct = cornersAt(activeDeck);
    g.lineStyle(2.4, 0xffffff, 0.94);
    g.lineBetween(cAct.pLeft.x - 3, cAct.pLeft.y, cAct.pBottom.x, cAct.pBottom.y + 3);
    if (activeDeck === 0) {
      g.lineBetween(cAct.pBottom.x, cAct.pBottom.y + 3, cAct.bowTip.x, cAct.bowTip.y);
      g.lineBetween(cAct.bowTip.x, cAct.bowTip.y, cAct.pRight.x + 3, cAct.pRight.y);
    } else {
      // Upper decks keep a clean unobstructed vertical cruise-ship bridge/bow front above Deck 0's pointed forecastle!
      g.lineBetween(cAct.pBottom.x, cAct.pBottom.y + 3, cAct.pRight.x + 3, cAct.pRight.y);
    }

    // If upper decks exist ABOVE the currently viewed deck, show subtle corner deck-stack columns
    if (activeDeck < snap.deckCount - 1) {
      g.lineStyle(2, 0xd8e8f8, 0.35);
      g.lineBetween(cAct.pTop.x, cAct.pTop.y, cAct.pTop.x, cAct.pTop.y - DECK_STORY_HEIGHT_PX);
      g.lineBetween(cAct.pRight.x + 2, cAct.pRight.y, cAct.pRight.x + 2, cAct.pRight.y - DECK_STORY_HEIGHT_PX);
      g.lineBetween(cAct.pLeft.x - 2, cAct.pLeft.y, cAct.pLeft.x - 2, cAct.pLeft.y - DECK_STORY_HEIGHT_PX);
    }
  }

  /**
   * Draws one isometric tile-width bay on a lower deck's exterior wall:
   * - If a room is built behind this hull tile: glowing window/balcony tinted by the actual room inside!
   * - If empty hallway: recessed shadowed open promenade gallery with crisp white deck railings!
   */
  private drawSuperstructureBay(
    g: Phaser.GameObjects.Graphics,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    storyH: number,
    room: RoomInstance | undefined,
    shadedSide: boolean
  ): void {
    const lerpX = (t: number) => ax + (bx - ax) * t;
    const lerpY = (t: number) => ay + (by - ay) * t;

    if (!room) {
      // Open promenade corridor: dark interior recess visible above white safety railing!
      const t0 = 0.08;
      const t1 = 0.92;
      const hBot = 13;
      const hTop = storyH - 8;
      this.fillQuad(
        g,
        lerpX(t0), lerpY(t0) - hBot,
        lerpX(t1), lerpY(t1) - hBot,
        lerpX(t1), lerpY(t1) - hTop,
        lerpX(t0), lerpY(t0) - hTop,
        shadedSide ? 0x122234 : 0x1a2e45,
        0.92
      );
      // Warm corridor ceiling light strip inside the shadowed walkway
      g.lineStyle(1.5, 0x8ecae6, 0.35);
      g.lineBetween(lerpX(t0 + 0.08), lerpY(t0 + 0.08) - (hTop - 2), lerpX(t1 - 0.08), lerpY(t1 - 0.08) - (hTop - 2));
      // White deck promenade railing bars
      g.lineStyle(1.4, 0xf0f6fc, 0.85);
      g.lineBetween(lerpX(t0), lerpY(t0) - (hBot + 5), lerpX(t1), lerpY(t1) - (hBot + 5));
      g.lineStyle(1, 0xd4e2f0, 0.65);
      g.lineBetween(lerpX(0.5), lerpY(0.5) - hBot, lerpX(0.5), lerpY(0.5) - (hBot + 5));
      return;
    }

    const def = ROOM_CATALOG[room.typeId];
    const isCabin = def.category === 'cabin' || room.typeId === 'staff_cabin';
    const isLuxury = room.typeId === 'deluxe_cabin' || room.typeId === 'cabin';

    // Window proportions: wide panoramic picture windows for Food/Casino/Fun, cozy ocean-view windows for Cabins
    const t0 = isCabin ? 0.16 : 0.1;
    const t1 = isCabin ? 0.84 : 0.9;
    const hBot = isCabin ? 13 : 10;
    const hTop = isCabin ? storyH - 10 : storyH - 7;

    // 1. Dark recessed window frame
    this.fillQuad(
      g,
      lerpX(t0 - 0.04), lerpY(t0 - 0.04) - (hBot - 1.5),
      lerpX(t1 + 0.04), lerpY(t1 + 0.04) - (hBot - 1.5),
      lerpX(t1 + 0.04), lerpY(t1 + 0.04) - (hTop + 1.5),
      lerpX(t0 - 0.04), lerpY(t0 - 0.04) - (hTop + 1.5),
      0x132233,
      0.95
    );

    // 2. Glowing room interior visible through the glass!
    const glassColor = room.broken
      ? 0x9ccc65
      : isCabin
        ? 0xffdf8e
        : def.accentColor;
    const glassAlpha = shadedSide ? 0.78 : 0.92;
    this.fillQuad(
      g,
      lerpX(t0), lerpY(t0) - hBot,
      lerpX(t1), lerpY(t1) - hBot,
      lerpX(t1), lerpY(t1) - hTop,
      lerpX(t0), lerpY(t0) - hTop,
      glassColor,
      glassAlpha
    );

    // 3. Lower interior floor band inside the window (gives depth looking into the room!)
    const floorBandTop = hBot + (hTop - hBot) * 0.34;
    this.fillQuad(
      g,
      lerpX(t0), lerpY(t0) - hBot,
      lerpX(t1), lerpY(t1) - hBot,
      lerpX(t1), lerpY(t1) - floorBandTop,
      lerpX(t0), lerpY(t0) - floorBandTop,
      def.color,
      0.75
    );

    // 4. Tiny interior guest/lamp silhouette inside the lit window
    const midX = lerpX(0.5);
    const midY = lerpY(0.5) - (hBot + (hTop - hBot) * 0.38);
    g.fillStyle(0x1b2838, 0.55);
    g.fillCircle(midX - 2, midY - 3, 2);
    g.fillRect(midX - 4, midY - 1, 4, 4);

    // 5. Glass reflection diagonal highlight + center mullion bar
    g.lineStyle(1.2, 0xffffff, 0.55);
    g.lineBetween(lerpX(t0 + 0.08), lerpY(t0 + 0.08) - (hTop - 2), lerpX(t0 + 0.28), lerpY(t0 + 0.28) - (hBot + 2));
    g.lineStyle(1.2, 0x1a2c40, 0.75);
    g.lineBetween(lerpX(0.5), lerpY(0.5) - hBot, lerpX(0.5), lerpY(0.5) - hTop);

    // 6. Private ocean-view balcony rail for Double Cabins & Deluxe Suites!
    if (isLuxury) {
      const railColor = room.typeId === 'deluxe_cabin' ? 0xffd54f : 0xf4f8fc;
      g.lineStyle(1.8, railColor, 0.95);
      g.lineBetween(lerpX(t0 - 0.05), lerpY(t0 - 0.05) - (hBot + 4), lerpX(t1 + 0.05), lerpY(t1 + 0.05) - (hBot + 4));
      g.lineStyle(1, railColor, 0.7);
      g.lineBetween(lerpX(t0), lerpY(t0) - (hBot - 1), lerpX(t0), lerpY(t0) - (hBot + 4));
      g.lineBetween(lerpX(t1), lerpY(t1) - (hBot - 1), lerpX(t1), lerpY(t1) - (hBot + 4));
    }
  }

  private fillQuad(
    g: Phaser.GameObjects.Graphics,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    color: number,
    alpha: number
  ): void {
    g.fillStyle(color, alpha);
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    g.fillTriangle(x0, y0, x2, y2, x3, y3);
  }

  private drawOceanAndWake(
    width: number,
    height: number,
    offsetX: number,
    offsetY: number,
    isSailing: boolean,
    inIntlWaters: boolean
  ): void {
    // 1. Update parallax GPU TileSprite ocean water!
    if (this.oceanBaseSprite && inIntlWaters !== this.lastIntlTexture) {
      this.lastIntlTexture = inIntlWaters;
      this.oceanBaseSprite.setTexture(inIntlWaters ? 'ocean-water-intl' : 'ocean-water-base');
    }
    const cam = this.scene.cameras.main;
    const driftSpeed = isSailing ? this.oceanScroll : this.timeSec * 8;
    if (this.oceanBaseSprite) {
      this.oceanBaseSprite.tilePositionX = cam.scrollX * 0.85 + driftSpeed * 1.15 * this.projection.horizontalScale;
      this.oceanBaseSprite.tilePositionY = cam.scrollY * 0.85 + driftSpeed * 0.58;
    }
    if (this.oceanShimmerSprite) {
      this.oceanShimmerSprite.tilePositionX =
        cam.scrollX * 0.92 + driftSpeed * 1.6 * this.projection.horizontalScale + Math.sin(this.timeSec * 0.9) * 14;
      this.oceanShimmerSprite.tilePositionY =
        cam.scrollY * 0.92 + driftSpeed * 0.8 + Math.cos(this.timeSec * 0.7) * 8;
      this.oceanShimmerSprite.setAlpha(isSailing ? 0.65 : 0.42);
    }

    const g = this.oceanGraphics;
    g.clear();

    const top = isoToScreen(0, 0);
    const right = isoToScreen(width - 1, 0);
    const bottom = isoToScreen(width - 1, height - 1);
    const left = isoToScreen(0, height - 1);

    const pLeft = { x: left.x - TILE_WIDTH / 2 + offsetX, y: left.y + offsetY };
    const pBottom = { x: bottom.x + offsetX, y: bottom.y + TILE_HEIGHT / 2 + offsetY };
    const pRight = { x: right.x + TILE_WIDTH / 2 + offsetX, y: right.y + offsetY };
    const bowTip = {
      x: (pRight.x + pBottom.x) / 2 + TILE_WIDTH * 1.18,
      y: (pRight.y + pBottom.y) / 2 + TILE_HEIGHT * 1.18,
    };

    // 2. Soft lapping waterline foam ring hugging the ship's steel hull at all times!
    const keel = HULL_KEEL_HEIGHT_PX;
    const lap = Math.sin(this.timeSec * (isSailing ? 6.2 : 2.2)) * 2.5;
    g.lineStyle(isSailing ? 4.5 : 2.8, 0xe0f7ff, isSailing ? 0.52 : 0.34);
    g.lineBetween(pLeft.x - 9 - lap, pLeft.y + keel - 1, pBottom.x, pBottom.y + keel + 4 + lap * 0.5);
    g.lineBetween(pBottom.x, pBottom.y + keel + 4 + lap * 0.5, bowTip.x + 6 + lap, bowTip.y + keel - 4);
    g.lineStyle(1.8, 0xffffff, isSailing ? 0.36 : 0.2);
    g.lineBetween(pLeft.x - 14 - lap * 1.3, pLeft.y + keel + 3, pBottom.x, pBottom.y + keel + 9 + lap);
    g.lineBetween(pBottom.x, pBottom.y + keel + 9 + lap, bowTip.x + 11 + lap * 1.2, bowTip.y + keel);

    // 3. Roaring frothy V-wake & sunlit bow spray plume when actively sailing!
    if (isSailing) {
      const sternX = (top.x + left.x) / 2 + offsetX - TILE_WIDTH * 0.52;
      const sternY = (top.y + left.y) / 2 + offsetY - TILE_HEIGHT * 0.52 + keel * 0.72;

      // Translucent frothy turquoise wake fan behind stern
      g.fillStyle(0xb3ecff, 0.16);
      g.beginPath();
      g.moveTo(sternX, sternY);
      g.lineTo(sternX - 240, sternY - 90);
      g.lineTo(sternX - 210, sternY - 145);
      g.closePath();
      g.fillPath();

      // Twin animated frothy wake ribbons streaming off the stern (-X direction in iso = up-left)
      for (let k = 0; k < 10; k++) {
        const t = ((k / 10 + (this.timeSec * 0.95) % 1) % 1);
        const dist = 14 + t * 260;
        const wx = sternX - dist * 1.05;
        const wy = sternY - dist * 0.52;
        const spread = 14 + t * 56;
        const alpha = (1 - t) * 0.52;
        g.lineStyle(4.2 - t * 2.4, 0xe8faff, alpha);
        g.lineBetween(wx - spread * 0.35, wy + spread * 0.52, wx - spread * 0.35 - 24, wy + spread * 0.52 - 12);
        g.lineBetween(wx + spread * 0.48, wy - spread * 0.25, wx + spread * 0.48 - 24, wy - spread * 0.25 - 12);
        // Center propeller froth bubbles
        g.fillStyle(0xffffff, alpha * 0.65);
        g.fillEllipse(wx, wy, 10 + t * 14, 5 + t * 6);
      }

      // Bow wave spray arcs breaking off the pointed bow stem
      const bowX = bowTip.x;
      const bowY = bowTip.y + keel - 6;
      const pulse = 0.5 + 0.5 * Math.sin(this.timeSec * 9);
      g.lineStyle(3, 0xffffff, 0.48 + pulse * 0.32);
      g.lineBetween(bowX + 2, bowY, bowX - 30 - pulse * 10, bowY + 7);
      g.lineBetween(bowX + 2, bowY, bowX - 12, bowY - 22 - pulse * 7);
      g.fillStyle(0xe8fbff, 0.45 + pulse * 0.25);
      g.fillEllipse(bowX + 3, bowY, 10 + pulse * 6, 5 + pulse * 3);
    }
  }

  private updatePassengers(
    dt: number,
    snap: SimSnapshot,
    activeDeck: number,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number,
    findPath?: TilePathFinder
  ): void {
    // Only spawn walking passengers when actually sailing with boarded guests (empty boat = empty deck!)
    const targetCount =
      snap.phase === 'sailing' && snap.passengers > 0
        ? Math.min(MAX_PASSENGERS, snap.passengers)
        : 0;

    this.popCooldown = Math.max(0, this.popCooldown - dt);

    for (let i = 0; i < MAX_PASSENGERS; i++) {
      const p = this.passengers[i];
      if (i >= targetCount) {
        p.active = false;
        p.path.length = 0;
        continue;
      }

      if (!p.active) {
        p.active = true;
        // Spawn cleanly at the Gangway/Stairs or a room on the active deck
        const gw = snap.hallwayReport.gangwayCell;
        if (roomsOnDeck.length === 0 || i % 2 === 0) {
          p.gx = gw.x;
          p.gy = gw.y;
        } else {
          const startRoom = roomsOnDeck[i % roomsOnDeck.length];
          const startCell = startRoom.cells[0];
          p.gx = startCell.x;
          p.gy = startCell.y;
        }
        this.assignNextPassengerTarget(p, activeDeck, roomsOnDeck, width, height, findPath);
      }

      if (p.waitSec > 0) {
        p.waitSec -= dt;
        if (p.waitSec <= 0) {
          // Spawn a floating cash/emote pop when finishing a visit during sailing!
          if (snap.phase === 'sailing' && this.popCooldown <= 0 && p.targetRoomId) {
            const room = roomsOnDeck.find((r) => r.id === p.targetRoomId);
            if (room) {
              const def = ROOM_CATALOG[room.typeId];
              const st = snap.roomStaffing[room.id];
              if (snap.stats.health < 40 && Math.random() < 0.45) {
                this.spawnPop(p.gx, p.gy, '🤢', '#ff8a80');
              } else if (def.spendPerGuest > 0 && !room.broken && (st?.multiplier ?? 1) > 0) {
                const amt = Math.max(8, Math.round(def.spendPerGuest * 0.55 * (st?.multiplier ?? 1)));
                this.spawnPop(p.gx, p.gy, `+$${amt}`, '#6bcf8e');
              } else if (def.category === 'food') {
                this.spawnPop(p.gx, p.gy, '🌭', '#ffd54f');
              } else if (def.category === 'fun') {
                this.spawnPop(p.gx, p.gy, '🎰', '#e68ae0');
              }
              this.popCooldown = 1.1;
            }
          }
          this.assignNextPassengerTarget(p, activeDeck, roomsOnDeck, width, height, findPath);
        }
        continue;
      }

      // Walk along wall-aware BFS waypoints so passengers use hallways & doorways!
      const wp = p.path.length > 0 ? p.path[0] : { x: p.targetX, y: p.targetY };
      const dx = wp.x - p.gx;
      const dy = wp.y - p.gy;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.08) {
        p.gx = wp.x;
        p.gy = wp.y;
        if (p.path.length > 0) {
          p.path.shift();
        }
        if (p.path.length === 0) {
          p.waitSec = 1.2 + (i % 4) * 0.65;
        }
      } else {
        const step = Math.min(dist, p.speed * dt);
        p.gx += (dx / dist) * step;
        p.gy += (dy / dist) * step;
      }
    }
  }

  private assignNextPassengerTarget(
    p: PassengerAgent,
    activeDeck: number,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number,
    findPath?: TilePathFinder
  ): void {
    let tx = Math.floor(Math.random() * Math.max(1, width));
    let ty = Math.floor(Math.random() * Math.max(1, height));
    if (roomsOnDeck.length > 0 && Math.random() < 0.85) {
      const room = roomsOnDeck[Math.floor(Math.random() * roomsOnDeck.length)];
      const cell = room.cells[Math.floor(Math.random() * room.cells.length)];
      p.targetRoomId = room.id;
      tx = cell.x;
      ty = cell.y;
    } else {
      p.targetRoomId = null;
    }
    p.targetX = clamp(tx + (Math.random() - 0.5) * 0.36, 0.1, width - 0.9);
    p.targetY = clamp(ty + (Math.random() - 0.5) * 0.36, 0.1, height - 0.9);
    if (findPath) {
      const tiles = findPath(p.gx, p.gy, tx, ty, activeDeck);
      p.path = tiles.map((pt, idx) =>
        idx === tiles.length - 1 ? { x: p.targetX, y: p.targetY } : { x: pt.x, y: pt.y }
      );
    } else {
      p.path = [{ x: p.targetX, y: p.targetY }];
    }
  }

  private updateCrew(
    dt: number,
    snap: SimSnapshot,
    activeDeck: number,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number,
    findPath?: TilePathFinder
  ): void {
    void roomsOnDeck;
    const activeIds = new Set<string>();

    for (const member of snap.staff) {
      const roomId =
        member.activeRoomId ??
        (member.role === 'housekeeping' && member.assignedRoomIds?.length
          ? member.assignedRoomIds[0]
          : member.assignedRoomId);
      // Stay on the staff member's assigned deck — never fall back onto rooms on the viewed Z.
      const targetRoom = roomId ? snap.rooms.find((r) => r.id === roomId) : undefined;
      if (!targetRoom || targetRoom.cells.length === 0 || targetRoom.z !== activeDeck) continue;

      activeIds.add(member.id);
      let agent = this.crewById.get(member.id);
      const cell = targetRoom.cells[0];
      const tx = clamp(cell.x + 0.16, 0.1, width - 0.9);
      const ty = clamp(cell.y - 0.12, 0.1, height - 0.9);
      const tKey = `${activeDeck}:${targetRoom.id}:${cell.x},${cell.y}`;

      if (!agent) {
        agent = {
          staffId: member.id,
          role: member.role,
          gx: tx,
          gy: ty,
          targetX: tx,
          targetY: ty,
          path: [],
          lastTargetKey: tKey,
          commitRoomId: targetRoom.id,
          phaseOffset: this.crewById.size * 1.7,
        };
        this.crewById.set(member.id, agent);
      } else {
        const enRoute = agent.path.length > 0;
        const atDest =
          !enRoute &&
          Math.hypot(agent.targetX - agent.gx, agent.targetY - agent.gy) <= 0.08;
        const roomChanged = agent.commitRoomId !== targetRoom.id;
        // Finish the current path before accepting a new room (kills vibrate/oscillate).
        const canRepath =
          agent.lastTargetKey !== tKey && (!enRoute || atDest || !agent.commitRoomId);
        if (canRepath && (roomChanged || !enRoute)) {
          agent.lastTargetKey = tKey;
          agent.commitRoomId = targetRoom.id;
          agent.targetX = tx;
          agent.targetY = ty;
          agent.path = findPath
            ? findPath(agent.gx, agent.gy, cell.x, cell.y, activeDeck).map((pt, idx, arr) =>
                idx === arr.length - 1 ? { x: tx, y: ty } : { x: pt.x, y: pt.y }
              )
            : [{ x: tx, y: ty }];
        }
      }

      const wp = agent.path.length > 0 ? agent.path[0] : { x: agent.targetX, y: agent.targetY };
      const dx = wp.x - agent.gx;
      const dy = wp.y - agent.gy;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.06) {
        const step = Math.min(dist, 1.9 * dt);
        agent.gx += (dx / dist) * step;
        agent.gy += (dy / dist) * step;
      } else if (agent.path.length > 0) {
        agent.path.shift();
      }
    }

    for (const id of [...this.crewById.keys()]) {
      if (!activeIds.has(id)) this.crewById.delete(id);
    }
  }

  private drawAgentsAndEffects(
    roomsOnDeck: RoomInstance[],
    offsetX: number,
    offsetY: number
  ): void {
    const g = this.agentGraphics;
    g.clear();

    // Draw clogged/broken room stink rings
    for (const room of roomsOnDeck) {
      if (!room.broken) continue;
      const c = room.cells[0];
      const scr = this.projection.isoToScreen(c.x, c.y);
      const pulse = (this.timeSec * 1.4) % 1;
      g.lineStyle(2, 0x9ccc65, (1 - pulse) * 0.85);
      g.strokeCircle(scr.x + offsetX, scr.y + offsetY - 8 - pulse * 14, 5 + pulse * 11);
    }

    // Draw active passengers (little vacationer meeples with drop shadow + walk bounce)
    for (let i = 0; i < MAX_PASSENGERS; i++) {
      const p = this.passengers[i];
      if (!p.active) continue;
      const scr = this.projection.isoToScreen(p.gx, p.gy);
      const x = scr.x + offsetX;
      const bounce = p.waitSec > 0 ? 0 : Math.abs(Math.sin(this.timeSec * 9 + p.phaseOffset)) * 2.6;
      const y = scr.y + offsetY - bounce;

      // Drop shadow
      g.fillStyle(0x000000, 0.35);
      g.fillEllipse(x, scr.y + offsetY + 2, 8, 4);
      // Shirt body
      g.fillStyle(p.shirtColor, 1);
      g.fillRoundedRect(x - 3.2, y - 8, 6.4, 7.5, 2);
      // Head
      g.fillStyle(0xffe0b2, 1);
      g.fillCircle(x, y - 10.5, 2.7);
    }

    // Draw uniformed crew meeples (slightly taller + uniform hat + subtle gold halo if stationed)
    for (const agent of this.crewById.values()) {
      const scr = this.projection.isoToScreen(agent.gx, agent.gy);
      const x = scr.x + offsetX;
      const bob = Math.abs(Math.sin(this.timeSec * 6.5 + agent.phaseOffset)) * 1.8;
      const y = scr.y + offsetY - bob;
      const colors = ROLE_COLORS[agent.role];

      g.fillStyle(0x000000, 0.4);
      g.fillEllipse(x, scr.y + offsetY + 2, 10, 5);
      // Subtle work ring
      g.lineStyle(1.3, 0xffd54f, 0.75);
      g.strokeEllipse(x, scr.y + offsetY + 2, 12, 6);
      // Uniform body
      g.fillStyle(colors.body, 1);
      g.fillRoundedRect(x - 3.8, y - 9.5, 7.6, 9, 2);
      // Head
      g.fillStyle(0xffdfb0, 1);
      g.fillCircle(x, y - 12, 3);
      // Role hat/cap
      if (colors.hat !== undefined) {
        g.fillStyle(colors.hat, 1);
        g.fillRoundedRect(x - 3.2, y - 15.8, 6.4, 2.8, 1);
      }
    }
  }

  private spawnPop(x: number, y: number, text: string, color: string): void {
    const slot = this.pops.find((p) => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.age = 0;
    slot.life = 1.25;
    slot.textObj.setText(text).setColor(color).setAlpha(1).setVisible(true);
  }

  private updatePops(dt: number, offsetX: number, offsetY: number): void {
    for (const pop of this.pops) {
      if (!pop.active) continue;
      pop.age += dt;
      if (pop.age >= pop.life) {
        pop.active = false;
        pop.textObj.setVisible(false);
        continue;
      }
      const t = pop.age / pop.life;
      const point = this.projection.isoToScreen(pop.x, pop.y);
      pop.textObj.setPosition(point.x + offsetX, point.y + offsetY - 18 - t * 24).setAlpha(1 - t * t);
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
