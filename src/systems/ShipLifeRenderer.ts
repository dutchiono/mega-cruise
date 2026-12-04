import * as Phaser from 'phaser';
import { TILE_HEIGHT, TILE_WIDTH } from '@/config/game.config';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { RoomInstance, SimSnapshot, StaffRole } from '@/sim/types';
import { isoToScreen } from '@/utils/isometric';

interface PassengerAgent {
  active: boolean;
  gx: number;
  gy: number;
  targetX: number;
  targetY: number;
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
  phaseOffset: number;
}

interface FloatingPop {
  active: boolean;
  textObj: Phaser.GameObjects.Text;
  x: number;
  y: number;
  age: number;
  life: number;
}

const SHIRT_PALETTE = [0xff7043, 0xffca28, 0x26c6da, 0xab47bc, 0x66bb6a, 0xec407a, 0x42a5f5, 0xffa726];

const ROLE_COLORS: Record<StaffRole, { body: number; hat?: number }> = {
  janitor: { body: 0x29b6f6, hat: 0x0277bd },
  busboy: { body: 0x26a69a, hat: 0xffffff },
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

  constructor(scene: Phaser.Scene) {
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
    this.oceanGraphics.destroy();
    this.hullGraphics.destroy();
    this.agentGraphics.destroy();
    for (const p of this.pops) p.textObj.destroy();
    this.pops.length = 0;
    this.crewById.clear();
  }

  invalidateHull(): void {
    this.lastHullKey = '';
  }

  update(
    rawDtSec: number,
    snap: SimSnapshot,
    activeDeck: number,
    width: number,
    height: number,
    offsetX: number,
    offsetY: number
  ): void {
    const dt = Math.min(rawDtSec, 0.1);
    const isSailing = snap.phase === 'sailing';
    const simSpeed = isSailing ? (snap.activeEvent ? 0 : snap.speed) : 1;
    this.timeSec += dt * (simSpeed === 0 ? 0.25 : simSpeed);
    if (isSailing && simSpeed > 0) {
      this.oceanScroll = (this.oceanScroll + dt * 74 * simSpeed) % 160;
    }

    // 1. Static/refitted hull silhouette (only redraws on resize / deck change / sailing state)
    const hullKey = `${width}x${height}|${Math.round(offsetX)},${Math.round(offsetY)}|${activeDeck}|${isSailing ? 1 : 0}`;
    if (hullKey !== this.lastHullKey) {
      this.lastHullKey = hullKey;
      this.drawHullShell(width, height, offsetX, offsetY, activeDeck, isSailing);
    }

    // 2. Animated ocean swells, harbor pier (Drydock) or moving wake (Sailing)
    this.drawOceanAndWake(width, height, offsetX, offsetY, isSailing, snap.inInternationalWaters);

    // 3. Simulate & draw walking passengers + uniformed crew on active deck
    const roomsOnDeck = snap.rooms.filter((r) => r.z === activeDeck);
    this.updatePassengers(dt * (simSpeed || 0.2), snap, roomsOnDeck, width, height, offsetX, offsetY);
    this.updateCrew(dt * (simSpeed || 0.2), snap, roomsOnDeck, width, height);
    this.drawAgentsAndEffects(roomsOnDeck, offsetX, offsetY);

    // 4. Update pooled floating cash/emote pops
    this.updatePops(dt);
  }

  private drawHullShell(
    width: number,
    height: number,
    offsetX: number,
    offsetY: number,
    activeDeck: number,
    isSailing: boolean
  ): void {
    const g = this.hullGraphics;
    g.clear();

    // Four outer corners of the W×H isometric deck diamond
    const top = isoToScreen(0, 0);
    const right = isoToScreen(width - 1, 0);
    const bottom = isoToScreen(width - 1, height - 1);
    const left = isoToScreen(0, height - 1);

    const pTop = { x: top.x + offsetX, y: top.y - TILE_HEIGHT / 2 + offsetY };
    const pRight = { x: right.x + TILE_WIDTH / 2 + offsetX, y: right.y + offsetY };
    const pBottom = { x: bottom.x + offsetX, y: bottom.y + TILE_HEIGHT / 2 + offsetY };
    const pLeft = { x: left.x - TILE_WIDTH / 2 + offsetX, y: left.y + offsetY };

    // Pointed ship bow extending along +X (front-right axis) & rounded stern at -X
    const bowTip = {
      x: (pRight.x + pBottom.x) / 2 + TILE_WIDTH * 1.15,
      y: (pRight.y + pBottom.y) / 2 + TILE_HEIGHT * 1.15,
    };
    const sternMid = {
      x: (pTop.x + pLeft.x) / 2 - TILE_WIDTH * 0.42,
      y: (pTop.y + pLeft.y) / 2 - TILE_HEIGHT * 0.42,
    };

    const hullDrop = 24 + activeDeck * 8;

    // Waterline shadow under ship
    g.fillStyle(0x040b14, 0.55);
    g.beginPath();
    g.moveTo(pLeft.x - 8, pLeft.y + hullDrop + 8);
    g.lineTo(pBottom.x, pBottom.y + hullDrop + 12);
    g.lineTo(bowTip.x + 8, bowTip.y + hullDrop + 6);
    g.lineTo(pRight.x + 8, pRight.y + hullDrop + 2);
    g.lineTo(pTop.x, pTop.y + 4);
    g.closePath();
    g.fillPath();

    // Outer white hull deck flange (bow & stern apron)
    g.fillStyle(0xdbe5ef, 0.92);
    g.beginPath();
    g.moveTo(sternMid.x, sternMid.y);
    g.lineTo(pTop.x, pTop.y - 3);
    g.lineTo(pRight.x + 4, pRight.y);
    g.lineTo(bowTip.x, bowTip.y);
    g.lineTo(pBottom.x, pBottom.y + 4);
    g.lineTo(pLeft.x - 4, pLeft.y);
    g.closePath();
    g.fillPath();

    // Starboard lower hull side (pLeft -> pBottom -> bowTip)
    g.fillStyle(0xc4d2e0, 1);
    g.fillTriangle(
      pLeft.x - 4, pLeft.y,
      pBottom.x, pBottom.y + 4,
      pBottom.x, pBottom.y + hullDrop
    );
    g.fillTriangle(
      pLeft.x - 4, pLeft.y,
      pBottom.x, pBottom.y + hullDrop,
      pLeft.x - 4, pLeft.y + hullDrop - 4
    );

    // Bow keel face (pBottom -> bowTip)
    g.fillStyle(0x9fb2c6, 1);
    g.fillTriangle(
      pBottom.x, pBottom.y + 4,
      bowTip.x, bowTip.y,
      bowTip.x, bowTip.y + hullDrop - 6
    );
    g.fillTriangle(
      pBottom.x, pBottom.y + 4,
      bowTip.x, bowTip.y + hullDrop - 6,
      pBottom.x, pBottom.y + hullDrop
    );

    // Navy & crimson cruise waterline stripe
    g.lineStyle(4, 0x1e3f66, 0.95);
    g.lineBetween(pLeft.x - 4, pLeft.y + hullDrop - 9, pBottom.x, pBottom.y + hullDrop - 5);
    g.lineBetween(pBottom.x, pBottom.y + hullDrop - 5, bowTip.x, bowTip.y + hullDrop - 10);

    g.lineStyle(2.5, 0xc84343, 0.95);
    g.lineBetween(pLeft.x - 4, pLeft.y + hullDrop - 4, pBottom.x, pBottom.y + hullDrop);
    g.lineBetween(pBottom.x, pBottom.y + hullDrop, bowTip.x, bowTip.y + hullDrop - 6);

    // Deck outer gunwale rim
    g.lineStyle(2, 0xffffff, 0.85);
    g.lineBetween(pLeft.x - 4, pLeft.y, pBottom.x, pBottom.y + 4);
    g.lineBetween(pBottom.x, pBottom.y + 4, bowTip.x, bowTip.y);
    g.lineBetween(bowTip.x, bowTip.y, pRight.x + 4, pRight.y);

    // Wooden Pier 9 dock alongside port-back side when in Drydock!
    if (!isSailing) {
      const pierOffX = -32;
      const pierOffY = -16;
      const a = { x: pTop.x + pierOffX - 18, y: pTop.y + pierOffY - 10 };
      const b = { x: pRight.x + pierOffX + 12, y: pRight.y + pierOffY - 22 };
      const c = { x: b.x + 26, y: b.y - 13 };
      const d = { x: a.x + 26, y: a.y - 13 };

      g.fillStyle(0x5c4330, 0.92);
      g.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);
      g.fillTriangle(a.x, a.y, c.x, c.y, d.x, d.y);
      g.lineStyle(2, 0x8b6748, 0.9);
      g.lineBetween(a.x, a.y, b.x, b.y);
      g.lineBetween(c.x, c.y, d.x, d.y);

      // Mooring cleats / gangplank ramp to the ship
      const gx = (pTop.x + pRight.x) / 2;
      const gy = (pTop.y + pRight.y) / 2;
      g.lineStyle(6, 0x9b7a58, 0.95);
      g.lineBetween(gx + pierOffX + 8, gy + pierOffY - 12, gx - 2, gy + 4);
    }
  }

  private drawOceanAndWake(
    width: number,
    height: number,
    offsetX: number,
    offsetY: number,
    isSailing: boolean,
    inIntlWaters: boolean
  ): void {
    const g = this.oceanGraphics;
    g.clear();

    const center = isoToScreen((width - 1) / 2, (height - 1) / 2);
    const cx = center.x + offsetX;
    const cy = center.y + offsetY;

    // Animated diagonal sea swells scrolling backward (-X, -Y in iso = ship moving forward +X!)
    const swellColor = inIntlWaters ? 0x6b4ca8 : 0x3b7ea8;
    const scroll = isSailing ? this.oceanScroll : Math.sin(this.timeSec * 1.4) * 6;

    for (let row = -5; row <= 5; row++) {
      for (let col = -4; col <= 4; col++) {
        const baseX = cx + col * 155 + row * 48 - scroll * 1.15;
        const baseY = cy + row * 82 - col * 24 - scroll * 0.58;
        const bob = Math.sin(this.timeSec * 2.2 + row * 1.3 + col * 0.9) * 3;
        const len = isSailing ? 42 : 28;
        const alpha = isSailing ? 0.24 : 0.14;
        g.lineStyle(2, swellColor, alpha);
        g.lineBetween(baseX, baseY + bob, baseX + len, baseY + len * 0.5 + bob);
      }
    }

    // Trailing white foam wake & bow spray when actively sailing!
    if (isSailing) {
      const top = isoToScreen(0, 0);
      const right = isoToScreen(width - 1, 0);
      const bottom = isoToScreen(width - 1, height - 1);
      const left = isoToScreen(0, height - 1);

      const sternX = (top.x + left.x) / 2 + offsetX - TILE_WIDTH * 0.5;
      const sternY = (top.y + left.y) / 2 + offsetY - TILE_HEIGHT * 0.5 + 16;

      // Twin frothy wake ribbons streaming off the stern (-X direction in iso = up-left)
      for (let k = 0; k < 7; k++) {
        const t = ((k / 7 + (this.timeSec * 0.9) % 1) % 1);
        const dist = 16 + t * 210;
        const wx = sternX - dist * 1.05;
        const wy = sternY - dist * 0.52;
        const spread = 12 + t * 44;
        const alpha = (1 - t) * 0.42;
        g.lineStyle(3.5 - t * 2, 0xd8f3ff, alpha);
        g.lineBetween(wx - spread * 0.4, wy + spread * 0.5, wx - spread * 0.4 - 18, wy + spread * 0.5 - 9);
        g.lineBetween(wx + spread * 0.5, wy - spread * 0.25, wx + spread * 0.5 - 18, wy - spread * 0.25 - 9);
      }

      // Bow wave spray at the front tip
      const bowX = (right.x + bottom.x) / 2 + offsetX + TILE_WIDTH * 1.15;
      const bowY = (right.y + bottom.y) / 2 + offsetY + TILE_HEIGHT * 1.15 + 10;
      const pulse = 0.5 + 0.5 * Math.sin(this.timeSec * 8);
      g.lineStyle(2.5, 0xe8f9ff, 0.35 + pulse * 0.3);
      g.lineBetween(bowX, bowY, bowX - 24 - pulse * 8, bowY + 4);
      g.lineBetween(bowX, bowY, bowX - 8, bowY - 16 - pulse * 5);
    }
  }

  private updatePassengers(
    dt: number,
    snap: SimSnapshot,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number,
    offsetX: number,
    offsetY: number
  ): void {
    // Show live passengers during sailing (plus a few boarding guests in drydock so deck feels alive!)
    const targetCount =
      snap.phase === 'sailing'
        ? Math.min(MAX_PASSENGERS, Math.max(3, snap.passengers))
        : Math.min(4, Math.max(1, snap.capacity));

    this.popCooldown = Math.max(0, this.popCooldown - dt);

    for (let i = 0; i < MAX_PASSENGERS; i++) {
      const p = this.passengers[i];
      if (i >= targetCount) {
        p.active = false;
        continue;
      }

      if (!p.active) {
        p.active = true;
        const startRoom = roomsOnDeck[i % Math.max(1, roomsOnDeck.length)];
        const startCell = startRoom?.cells[0];
        p.gx = startCell ? startCell.x + 0.1 : Math.random() * Math.max(1, width - 1);
        p.gy = startCell ? startCell.y + 0.1 : Math.random() * Math.max(1, height - 1);
        this.assignNextPassengerTarget(p, roomsOnDeck, width, height);
      }

      if (p.waitSec > 0) {
        p.waitSec -= dt;
        if (p.waitSec <= 0) {
          // Spawn a floating cash/emote pop when finishing a visit during sailing!
          if (snap.phase === 'sailing' && this.popCooldown <= 0 && p.targetRoomId) {
            const room = roomsOnDeck.find((r) => r.id === p.targetRoomId);
            if (room) {
              const def = ROOM_CATALOG[room.typeId];
              const scr = isoToScreen(p.gx, p.gy);
              if (snap.stats.health < 40 && Math.random() < 0.45) {
                this.spawnPop(scr.x + offsetX, scr.y + offsetY - 18, '🤢', '#ff8a80');
              } else if (def.spendPerGuest > 0 && !room.broken) {
                const amt = Math.max(8, Math.round(def.spendPerGuest * 0.55));
                this.spawnPop(scr.x + offsetX, scr.y + offsetY - 18, `+$${amt}`, '#6bcf8e');
              } else if (def.category === 'food') {
                this.spawnPop(scr.x + offsetX, scr.y + offsetY - 18, '🌭', '#ffd54f');
              } else if (def.category === 'fun') {
                this.spawnPop(scr.x + offsetX, scr.y + offsetY - 18, '🎰', '#e68ae0');
              }
              this.popCooldown = 1.1;
            }
          }
          this.assignNextPassengerTarget(p, roomsOnDeck, width, height);
        }
        continue;
      }

      const dx = p.targetX - p.gx;
      const dy = p.targetY - p.gy;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.08) {
        p.gx = p.targetX;
        p.gy = p.targetY;
        p.waitSec = 1.2 + (i % 4) * 0.65;
      } else {
        const step = Math.min(dist, p.speed * dt);
        p.gx += (dx / dist) * step;
        p.gy += (dy / dist) * step;
      }
    }
  }

  private assignNextPassengerTarget(
    p: PassengerAgent,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number
  ): void {
    if (roomsOnDeck.length > 0 && Math.random() < 0.85) {
      const room = roomsOnDeck[Math.floor(Math.random() * roomsOnDeck.length)];
      const cell = room.cells[Math.floor(Math.random() * room.cells.length)];
      p.targetRoomId = room.id;
      p.targetX = clamp(cell.x + (Math.random() - 0.5) * 0.48, 0.1, width - 0.9);
      p.targetY = clamp(cell.y + (Math.random() - 0.5) * 0.48, 0.1, height - 0.9);
    } else {
      p.targetRoomId = null;
      p.targetX = Math.random() * Math.max(0.5, width - 1);
      p.targetY = Math.random() * Math.max(0.5, height - 1);
    }
  }

  private updateCrew(
    dt: number,
    snap: SimSnapshot,
    roomsOnDeck: RoomInstance[],
    width: number,
    height: number
  ): void {
    const activeIds = new Set<string>();

    for (const member of snap.staff) {
      const roomId = member.assignedRoomId ?? member.activeRoomId;
      const targetRoom = roomsOnDeck.find((r) => r.id === roomId) ?? roomsOnDeck[0];
      if (!targetRoom) continue;

      activeIds.add(member.id);
      let agent = this.crewById.get(member.id);
      const cell = targetRoom.cells[0];
      const tx = clamp(cell.x + 0.16, 0.1, width - 0.9);
      const ty = clamp(cell.y - 0.12, 0.1, height - 0.9);

      if (!agent) {
        agent = {
          staffId: member.id,
          role: member.role,
          gx: tx,
          gy: ty,
          targetX: tx,
          targetY: ty,
          phaseOffset: this.crewById.size * 1.7,
        };
        this.crewById.set(member.id, agent);
      } else {
        agent.targetX = tx;
        agent.targetY = ty;
      }

      const dx = agent.targetX - agent.gx;
      const dy = agent.targetY - agent.gy;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.05) {
        const step = Math.min(dist, 1.8 * dt);
        agent.gx += (dx / dist) * step;
        agent.gy += (dy / dist) * step;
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
      const scr = isoToScreen(c.x, c.y);
      const pulse = (this.timeSec * 1.4) % 1;
      g.lineStyle(2, 0x9ccc65, (1 - pulse) * 0.85);
      g.strokeCircle(scr.x + offsetX, scr.y + offsetY - 8 - pulse * 14, 5 + pulse * 11);
    }

    // Draw active passengers (little vacationer meeples with drop shadow + walk bounce)
    for (let i = 0; i < MAX_PASSENGERS; i++) {
      const p = this.passengers[i];
      if (!p.active) continue;
      const scr = isoToScreen(p.gx, p.gy);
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
      const scr = isoToScreen(agent.gx, agent.gy);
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
    slot.textObj.setText(text).setColor(color).setPosition(x, y).setAlpha(1).setVisible(true);
  }

  private updatePops(dt: number): void {
    for (const pop of this.pops) {
      if (!pop.active) continue;
      pop.age += dt;
      if (pop.age >= pop.life) {
        pop.active = false;
        pop.textObj.setVisible(false);
        continue;
      }
      const t = pop.age / pop.life;
      pop.textObj.setPosition(pop.x, pop.y - t * 24).setAlpha(1 - t * t);
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
