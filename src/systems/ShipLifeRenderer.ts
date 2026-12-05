import * as Phaser from 'phaser';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { RoomInstance, SimSnapshot, StaffRole } from '@/sim/types';
import { OceanRenderer } from '@/systems/OceanRenderer';
import { DrydockRenderer } from '@/systems/DrydockRenderer';
import { ShipHullRenderer } from '@/systems/ShipHullRenderer';
import { IsometricProjection } from '@/utils/isometric';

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
  private drydockRenderer: DrydockRenderer;
  private oceanRenderer: OceanRenderer | null = null;
  private oceanBaseSprite: Phaser.GameObjects.TileSprite | null = null;
  private oceanShimmerSprite: Phaser.GameObjects.TileSprite | null = null;
  private lastIntlTexture = false;
  private oceanGraphics: Phaser.GameObjects.Graphics;
  private hullRenderer: ShipHullRenderer;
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
    this.drydockRenderer = new DrydockRenderer(scene, projection);
    this.hullRenderer = new ShipHullRenderer(scene, projection);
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
    this.drydockRenderer.destroy();
    this.oceanRenderer?.destroy();
    this.oceanBaseSprite?.destroy();
    this.oceanShimmerSprite?.destroy();
    this.oceanGraphics.destroy();
    this.hullRenderer.destroy();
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
    findPath?: TilePathFinder
  ): void {
    const dt = Math.min(rawDtSec, 0.1);
    // Mirror the existing hull artwork and wake around the same origin as the deck.
    const scaleX = this.projection.horizontalScale;
    this.oceanGraphics.setScale(scaleX, 1).setX(offsetX * (1 - scaleX));
    const isSailing = snap.phase === 'sailing';
    const simSpeed = isSailing ? (snap.activeEvent ? 0 : snap.speed) : 1;
    this.timeSec += dt * (simSpeed === 0 ? 0.25 : simSpeed);
    if (isSailing && simSpeed > 0) {
      this.oceanScroll = (this.oceanScroll + dt * 74 * simSpeed) % 160;
    }

    // 1. Reference hull artwork, cached by footprint and the active cutaway deck.
    const hullKey = `${width}x${height}|${activeDeck}`;
    if (hullKey !== this.lastHullKey) {
      this.lastHullKey = hullKey;
      this.hullRenderer.draw(width, height, activeDeck);
    }
    this.hullRenderer.position(offsetX, activeOffsetY);

    // Pier 9 is drained for refits. A completed voyage remains afloat until
    // the player enters drydock from the debrief.
    const inDrydock = snap.phase === 'drydock';
    this.drydockRenderer.setVisible(inDrydock);
    this.oceanRenderer?.setVisible(!inDrydock);
    this.oceanBaseSprite?.setVisible(!inDrydock);
    this.oceanShimmerSprite?.setVisible(!inDrydock);
    this.oceanGraphics.setVisible(!inDrydock);
    if (inDrydock) {
      this.drydockRenderer.update(width, height, activeDeck, offsetX, activeOffsetY,
        this.hullRenderer.getWaterline(), dt);
    } else if (this.oceanRenderer) {
      this.oceanRenderer.update(dt, snap, offsetX, activeOffsetY, this.hullRenderer.getWaterline());
    } else {
      this.drawOceanAndWake(offsetX, activeOffsetY, isSailing, snap.inInternationalWaters);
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

  private drawOceanAndWake(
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

    const waterline = this.hullRenderer.getWaterline();
    if (waterline.length < 2) return;
    const sternPoint = waterline[0];
    const bowPoint = waterline[waterline.length - 1];
    const bowTip = { x: bowPoint.x + offsetX, y: bowPoint.y + offsetY };

    // Follow the painted keel rather than the previous angular boat geometry.
    const lap = Math.sin(this.timeSec * (isSailing ? 6.2 : 2.2)) * 1.5;
    g.lineStyle(isSailing ? 3.5 : 2, 0xe0f7ff, isSailing ? 0.42 : 0.2);
    g.beginPath();
    waterline.forEach((p, i) => {
      const x = p.x + offsetX, y = p.y + offsetY + 2 + lap;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokePath();

    // 3. Roaring frothy V-wake & sunlit bow spray plume when actively sailing!
    if (isSailing) {
      const sternX = sternPoint.x + offsetX;
      const sternY = sternPoint.y + offsetY;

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
      const bowY = bowTip.y;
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
