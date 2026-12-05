import * as THREE from 'three';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { RoomInstance, SimSnapshot, StaffRole } from '@/sim/types';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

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


const SHIRT_PALETTE = [0xe89058, 0xe9c15b, 0x58a9a8, 0x9c7aaf, 0x7eab78, 0xd77c92, 0x6a94bd, 0xd4a16a];
const ROLE_COLORS: Record<StaffRole, { body: number; hat: number }> = {
  janitor: { body: 0x528eaa, hat: 0x294f65 }, housekeeping: { body: 0x8a6b59, hat: 0xf6e2ae },
  short_order_cook: { body: 0x4d9387, hat: 0xf7f1df }, bartender: { body: 0x83648f, hat: 0xf5e0b7 },
  chef: { body: 0xf0eedc, hat: 0xffffff }, waiter: { body: 0x344856, hat: 0xe8d29e },
  dealer: { body: 0x34745c, hat: 0xdeb96d }, medic: { body: 0xd27c78, hat: 0xf5eee1 },
  entertainer: { body: 0x7e57c2, hat: 0xffd54f },
  builder: { body: 0xf9a825, hat: 0xfff176 },
  mechanic: { body: 0x546e7a, hat: 0x90a4ae },
};
const MAX_PASSENGERS = 44;

/** Wall-aware passenger and staff behavior retained from the simulation's original presentation. */
export class ShipAgents {
  private passengers: PassengerAgent[] = [];
  private crewById = new Map<string, CrewAgent>();
  private timeSec = 0;
  private popCooldown = 0;
  private activeDeck = -1;
  private boxes: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private boxCount = 0;
  private headCount = 0;
  private local = new THREE.Object3D();
  private base = new THREE.Matrix4();
  private combined = new THREE.Matrix4();
  private color = new THREE.Color();
  private pops: { sprite: THREE.Sprite; age: number; x: number; y: number; z: number }[] = [];

  constructor(private readonly scene: THREE.Scene, private readonly assets: ThreeAssets) {
    const material = assets.material(0xffffff, 0, 0.8);
    this.boxes = new THREE.InstancedMesh(assets.boxGeometry, material, 2048);
    this.heads = new THREE.InstancedMesh(assets.sphereGeometry, material, 512);
    this.boxes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.boxes.castShadow = this.heads.castShadow = true;
    this.boxes.frustumCulled = this.heads.frustumCulled = false;
    this.boxes.count = this.heads.count = 0;
    scene.add(this.boxes, this.heads);
    this.resetAgents();
  }

  resetAgents(): void {
    this.crewById.clear();
    this.passengers = Array.from({ length: MAX_PASSENGERS }, (_, i) => ({
      active: false, gx: 0, gy: 0, targetX: 0, targetY: 0, path: [], targetRoomId: null,
      waitSec: 0, speed: 1.05 + i % 5 * 0.14, shirtColor: SHIRT_PALETTE[i % SHIRT_PALETTE.length], phaseOffset: i * 1.17,
    }));
    this.pops.forEach((p) => { p.sprite.removeFromParent(); p.sprite.material.map?.dispose(); p.sprite.material.dispose(); });
    this.pops = [];
  }

  update(dt: number, snap: SimSnapshot, activeDeck: number, width: number, height: number, findPath: TilePathFinder): void {
    if (this.activeDeck !== activeDeck) { this.activeDeck = activeDeck; this.resetAgents(); }
    const speed = snap.phase === 'sailing' ? snap.activeEvent ? 0 : snap.speed : 1;
    const step = dt * speed;
    this.timeSec += step;
    const rooms = snap.rooms.filter((room) => room.z === activeDeck);
    this.updatePassengers(step, snap, activeDeck, rooms, width, height, findPath);
    this.updateCrew(step, snap, activeDeck, rooms, width, height, findPath);
    this.boxCount = this.headCount = 0;
    for (const passenger of this.passengers) {
      if (passenger.active) this.person(passenger.gx, passenger.gy, passenger.shirtColor, passenger.path,
        passenger.waitSec > 0 ? 0 : Math.sin(this.timeSec * 9 + passenger.phaseOffset), null);
    }
    for (const agent of this.crewById.values()) this.person(agent.gx, agent.gy, ROLE_COLORS[agent.role].body,
      agent.path, agent.path.length ? Math.sin(this.timeSec * 10 + agent.phaseOffset) : 0, ROLE_COLORS[agent.role].hat);
    this.boxes.count = this.boxCount;
    this.heads.count = this.headCount;
    this.boxes.instanceMatrix.needsUpdate = this.heads.instanceMatrix.needsUpdate = true;
    if (this.boxes.instanceColor) this.boxes.instanceColor.needsUpdate = true;
    if (this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const pop = this.pops[i];
      pop.age += dt;
      if (pop.age >= 1.6) {
        pop.sprite.removeFromParent(); pop.sprite.material.map?.dispose(); pop.sprite.material.dispose(); this.pops.splice(i, 1);
      } else {
        pop.sprite.position.set(pop.x, pop.y + pop.age * 0.5, pop.z);
        pop.sprite.material.opacity = Math.min(1, (1.6 - pop.age) * 2);
      }
    }
  }

  private person(x: number, z: number, shirt: number, path: { x: number; y: number }[], swing: number, hat: number | null): void {
    if (this.boxCount > 2038 || this.headCount >= 512) return;
    const target = path[0];
    const yaw = target ? Math.atan2(target.x - x, target.y - z) : 0;
    this.local.position.set(x, deckElevation(this.activeDeck) + 0.025, z);
    this.local.rotation.set(0, yaw, 0);
    this.local.scale.setScalar(1);
    this.local.updateMatrix(); this.base.copy(this.local.matrix);
    const skin = 0xe4bb91;
    this.part(false, 0, 0.28, 0, 0.17, 0.2, 0.105, shirt);
    this.part(true, 0, 0.46, 0, 0.145, 0.16, 0.145, skin);
    this.part(false, 0, 0.52, -0.015, 0.15, 0.055, 0.12, hat ?? 0x5e4735);
    for (const side of [-1, 1]) {
      this.part(false, side * 0.047, 0.105, swing * side * 0.025, 0.063, 0.18, 0.075, 0x344c5d, swing * side * 0.4);
      this.part(false, side * 0.113, 0.27, -swing * side * 0.03, 0.045, 0.17, 0.05, skin, -swing * side * 0.4);
    }
  }

  private part(head: boolean, x: number, y: number, z: number, w: number, h: number, d: number, color: number, angle = 0): void {
    const mesh = head ? this.heads : this.boxes;
    const index = head ? this.headCount++ : this.boxCount++;
    this.local.position.set(x, y, z); this.local.rotation.set(angle, 0, 0); this.local.scale.set(w, h, d); this.local.updateMatrix();
    this.combined.multiplyMatrices(this.base, this.local.matrix);
    mesh.setMatrixAt(index, this.combined);
    mesh.setColorAt(index, this.color.setHex(color));
  }

  private spawnPop(x: number, z: number, text: string, color: string): void {
    if (this.pops.length >= 14) return;
    const sprite = this.assets.label(text, color, 0.95);
    const y = deckElevation(this.activeDeck) + 1.0;
    sprite.position.set(x, y, z);
    this.scene.add(sprite);
    this.pops.push({ sprite, age: 0, x, y, z });
  }

  dispose(): void {
    this.resetAgents();
    this.boxes.removeFromParent(); this.heads.removeFromParent();
    this.boxes.dispose(); this.heads.dispose();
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
        ((member.role === 'housekeeping' || member.role === 'janitor') &&
        member.assignedRoomIds?.length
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

}

function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
