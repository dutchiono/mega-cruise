import * as THREE from 'three';
import { DeckManager, WallEdge } from '@/core/DeckManager';
import { ROOM_CATALOG, staffBunksForRoom } from '@/sim/data/catalog';
import { DeckOverlayData, getOverlayTileStyle } from '@/sim/DeckOverlays';
import { OverlayMode, PlacementRotation, RoomInstance, RoomTypeId, SimSnapshot } from '@/sim/types';
import { DeckMaterials } from '@/systems/DeckMaterials';
import { RoomModels } from '@/systems/RoomModels';
import { DECK_HEIGHT, deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

export interface EdgeCell { x: number; y: number; edge: WallEdge }
export interface HighlightCell { x: number; y: number; color: number }
export interface PlacementPreview { typeId: RoomTypeId; rotation: PlacementRotation; cells: { x: number; y: number; rotation?: PlacementRotation }[] }

/** Real 3D hull, deck cutaways, room furnishings, bulkheads, and build previews. */
export class ShipRenderer {
  readonly root = new THREE.Group();
  private hull = new THREE.Group();
  private floors = new THREE.Group();
  private gangway = new THREE.Group();
  private rooms = new THREE.Group();
  private walls = new THREE.Group();
  private overlays = new THREE.Group();
  private labels = new THREE.Group();
  private preview = new THREE.Group();
  private selection = new THREE.Group();
  private materials: DeckMaterials;
  private models: RoomModels;
  private hullSignature = '';
  private roomSignature = '';
  private labelSignature = '';
  private floorGeometry = new THREE.PlaneGeometry(1, 1);
  private transparentMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private ghostMaterials = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  private elevation = deckElevation(0);

  constructor(scene: THREE.Scene, private readonly assets: ThreeAssets) {
    this.materials = new DeckMaterials(assets);
    this.models = new RoomModels(assets);
    this.floorGeometry.rotateX(-Math.PI / 2);
    this.gangway.name = 'gangway-marker';
    this.root.add(this.hull, this.floors, this.rooms, this.walls, this.overlays, this.labels, this.preview, this.selection, this.gangway);
    scene.add(this.root);
  }

  redraw(deck: DeckManager, snap: SimSnapshot): void {
    this.elevation = deckElevation(deck.getActiveDeck());
    const stairsSig = deck
      .getStairsOnDeck(deck.getActiveDeck())
      .map((s) => `${s.x},${s.y},${s.graphic}`)
      .sort()
      .join(';');
    const signature = `${deck.getWidth()},${deck.getHeight()},${deck.getActiveDeck()},${deck.getDeckCount()}|${stairsSig}`;
    if (signature !== this.hullSignature) {
      this.hullSignature = signature;
      this.buildHull(deck.getWidth(), deck.getHeight(), deck.getActiveDeck());
      this.buildFloor(deck);
      this.roomSignature = '';
      this.labelSignature = '';
    }
    this.redrawRooms(deck, snap);
    this.redrawWalls(deck);
    this.gangway.visible = deck.getActiveDeck() === 0 && snap.phase === 'drydock';
  }

  redrawRooms(deck: DeckManager, snap: SimSnapshot): void {
    this.elevation = deckElevation(deck.getActiveDeck());
    const rooms = snap.rooms.filter((room) => room.z === deck.getActiveDeck());
    const signature = `${this.elevation}|` + rooms.map((r) => `${r.id}:${r.typeId}:${r.rotation ?? 0}:${r.cells.map((c) => `${c.x},${c.y},${c.rotation ?? ''}`).join('/')}`).join(';');
    if (signature === this.roomSignature) return;
    this.roomSignature = signature;
    this.assets.clear(this.rooms);
    this.rooms.position.y = this.elevation;
    const tiles = new Map<RoomTypeId, { x: number; y: number }[]>();
    for (const room of rooms) {
      let list = tiles.get(room.typeId);
      if (!list) tiles.set(room.typeId, list = []);
      list.push(...room.cells);
      const cells = new Set(room.cells.map((cell) => `${cell.x},${cell.y}`));
      room.cells.forEach((cell, index) => {
        for (const [dx, dy, edge] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]]) {
          if (!cells.has(`${cell.x + dx},${cell.y + dy}`)) {
            const x = cell.x + dx * 0.48;
            const z = cell.y + dy * 0.48;
            const horizontal = edge === 0 || edge === 2;
            this.assets.box(this.rooms, x, 0.035, z, horizontal ? 0.99 : 0.035, 0.055,
              horizontal ? 0.035 : 0.99, room.typeId === 'pool' ? 0xeee4c9 : ROOM_CATALOG[room.typeId].accentColor);
          }
        }
        const isCabin = ROOM_CATALOG[room.typeId].category === 'cabin' || room.typeId === 'staff_cabin';
        const showFurniture = room.typeId !== 'hallway' && (isCabin ? index === 0 : cell.rotation !== undefined || (room.typeId === 'pool' ? index % 4 === 0 : room.cells.length <= 2 || index % 2 === 0));
        if (showFurniture) this.models.build(room.typeId, this.rooms, cell.x, cell.y, cell.rotation ?? room.rotation ?? 0);
      });
    }
    this.assets.batch(this.rooms);
    for (const [type, cells] of tiles) this.addTiles(this.rooms, cells, this.materials.room(type), 0.018);
  }

  private addTiles(parent: THREE.Group, cells: { x: number; y: number }[], material: THREE.Material, y: number): void {
    const mesh = new THREE.InstancedMesh(this.floorGeometry, material, cells.length);
    const matrix = new THREE.Matrix4();
    cells.forEach((cell, index) => {
      matrix.makeTranslation(cell.x, y, cell.y);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  private buildFloor(deck: DeckManager): void {
    this.assets.clear(this.floors);
    this.assets.clear(this.gangway);
    this.floors.position.y = this.elevation;
    this.gangway.position.y = this.elevation;
    const cells: { x: number; y: number }[] = [];
    for (let x = 0; x < deck.getWidth(); x++) for (let y = 0; y < deck.getHeight(); y++) cells.push({ x, y });
    this.addTiles(this.floors, cells, this.materials.teak, 0);
    // Thin grid seams keep construction readable without dominating the deck artwork.
    const vertices: number[] = [];
    for (let x = 0; x <= deck.getWidth(); x++) vertices.push(x - 0.5, 0.008, -0.5, x - 0.5, 0.008, deck.getHeight() - 0.5);
    for (let y = 0; y <= deck.getHeight(); y++) vertices.push(-0.5, 0.008, y - 0.5, deck.getWidth() - 0.5, 0.008, y - 0.5);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x8e7658, transparent: true, opacity: 0.27 }));
    lines.userData.ownedGeometry = lines.userData.ownedMaterial = true;
    this.floors.add(lines);
    const gangway = deck.getGangwayCell();
    const z = deck.getActiveDeck();
    // #24: orange drydock-only gangway marker on D0 (separate group, toggled by phase).
    if (z === 0) {
      this.cell(this.gangway, gangway.x, gangway.y, 0xff8c24, 0.65, 0.08).renderOrder = 6;
      const label = this.assets.label('GANGWAY', '#ffad5c', 1.15);
      label.position.set(gangway.x, 0.4, gangway.y);
      this.gangway.add(label);
      this.cell(this.floors, gangway.x, gangway.y, 0xd3ac58, 0.28, 0.023);
    }
    // #25: player-placed stairs tint + mesh on every stair cell.
    for (const stair of deck.getStairsOnDeck(z)) {
      this.cell(this.floors, stair.x, stair.y, 0xd3ac58, 0.28, 0.023);
      this.drawStairMesh(stair.x, stair.y, stair.graphic);
    }
    // Legacy mid-bow shaft on upper decks (empty reserved walkway) until the player places stairs.
    if (z > 0 && !deck.hasStair(gangway.x, gangway.y)) {
      this.cell(this.floors, gangway.x, gangway.y, 0xd3ac58, 0.22, 0.02);
    }
  }

  private drawStairMesh(x: number, y: number, graphic: 'column' | 'up_down' | 'up' | 'down'): void {
    const steps = graphic === 'down' ? 5 : 7;
    const stepH = graphic === 'up' || graphic === 'up_down' || graphic === 'column' ? 0.105 : 0.08;
    const startY = graphic === 'down' ? y - 0.2 : y - 0.35;
    for (let i = 0; i < steps; i++) {
      const rise = graphic === 'down' ? (steps - 1 - i) * 0.055 + 0.04 : i * 0.065 + 0.04;
      this.assets.box(this.floors, x, rise, startY + i * stepH, 0.65, 0.08, 0.1, 0xd8d5c2);
    }
  }

  private outline(width: number, height: number): THREE.Shape {
    // The complete rectangular gameplay grid sits inside a curved, non-buildable bow/stern apron.
    const shape = new THREE.Shape();
    const top = -0.72;
    const bottom = height - 0.28;
    const center = (height - 1) / 2;
    shape.moveTo(-0.6, -top);
    shape.lineTo(width - 0.4, -top);
    shape.bezierCurveTo(width + 0.6, -top, width + 1.95, -center + height * 0.16, width + 2.15, -center);
    shape.bezierCurveTo(width + 1.95, -center - height * 0.16, width + 0.6, -bottom, width - 0.4, -bottom);
    shape.lineTo(-0.6, -bottom);
    shape.quadraticCurveTo(-1.85, -bottom, -1.85, -center);
    shape.quadraticCurveTo(-1.85, -top, -0.6, -top);
    return shape;
  }

  private shell(shape: THREE.Shape, base: number, height: number, color: number): void {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.045, bevelThickness: 0.035, curveSegments: 12 });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, base, 0);
    const mesh = new THREE.Mesh(geometry, this.assets.material(color, 0.08, 0.48));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.ownedGeometry = true;
    this.hull.add(mesh);
  }

  private buildHull(width: number, height: number, activeDeck: number): void {
    const a = this.assets;
    a.clear(this.hull);
    const shape = this.outline(width, height);
    this.shell(shape, -0.48, 0.68, 0x193b50);
    this.shell(shape, 0.19, 0.055, 0xc5a264);
    this.shell(shape, 0.26, 0.55, 0xe4e4d5);
    this.shell(shape, 0.79, 0.06, 0xc4ae87);
    for (let deck = 0; deck < activeDeck; deck++) {
      const y = deckElevation(deck);
      this.shell(shape, y - 0.015, DECK_HEIGHT - 0.1, 0xe9e8da);
      this.shell(shape, y + DECK_HEIGHT - 0.18, 0.09, 0x34576a);
      for (let x = 0; x < width; x++) {
        for (const z of [-0.755, height - 0.245]) {
          a.box(this.hull, x, y + 0.62, z, 0.6, 0.42, 0.045, 0x2a6174, 0.2);
          a.box(this.hull, x, y + 0.64, z + (z < 0 ? -0.03 : 0.03), 0.5, 0.29, 0.02, 0x9dc2bc, 0.35);
        }
      }
    }
    if (activeDeck > 0) this.shell(shape, this.elevation - 0.14, 0.095, 0xd6c39d);
    // Nautical handrails follow the curved silhouette, leaving the gangway entrance open.
    const path = shape.getPoints(32);
    const gateX = Math.floor(width / 2);
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      const q = path[(i + 1) % path.length];
      if (Math.abs(p.x - q.x) > 2) {
        const length = p.distanceTo(q);
        const steps = Math.ceil(length / 0.7);
        for (let k = 0; k < steps; k++) {
          const t = k / steps;
          const next = (k + 1) / steps;
          const px = THREE.MathUtils.lerp(p.x, q.x, t);
          const pz = -THREE.MathUtils.lerp(p.y, q.y, t);
          const nx = THREE.MathUtils.lerp(p.x, q.x, next);
          const nz = -THREE.MathUtils.lerp(p.y, q.y, next);
          if (pz < 0 && Math.abs((px + nx) / 2 - gateX) < 0.7) continue;
          this.rail(px, pz, nx, nz);
        }
      } else this.rail(p.x, -p.y, q.x, -q.y);
    }
    // Stern wheelhouse and radar create a recognizable vessel silhouette.
    const center = (height - 1) / 2;
    a.box(this.hull, -1.05, this.elevation + 0.31, center, 0.92, 0.62, Math.max(1.7, height * 0.45), 0xecebdd);
    a.box(this.hull, -0.565, this.elevation + 0.42, center, 0.035, 0.28, Math.max(1.5, height * 0.4), 0x386d7c, 0.25);
    a.box(this.hull, -1.05, this.elevation + 0.66, center, 1.08, 0.1, Math.max(1.9, height * 0.49), 0xe9e5d4);
    a.cylinder(this.hull, -1.05, this.elevation + 1.15, center, 0.045, 0.9, 0xe9e5d4, 0.5);
    a.box(this.hull, -1.05, this.elevation + 1.51, center, 0.72, 0.035, 0.06, 0x607a7d, 0.5);
    a.box(this.hull, -1.02, this.elevation + 1.29, center + 0.22, 0.025, 0.26, 0.36, 0xd16a51);
    // Bow bollards, a brass capstan, and a recessed blue foredeck accent.
    a.cylinder(this.hull, width + 0.65, this.elevation + 0.09, center, 0.3, 0.18, 0x9c8150, 0.55);
    for (const dz of [-0.5, 0.5]) {
      a.cylinder(this.hull, width + 0.1, this.elevation + 0.1, center + dz, 0.1, 0.2, 0x334f5a, 0.4);
      a.box(this.hull, width + 0.1, this.elevation + 0.22, center + dz, 0.21, 0.045, 0.08, 0x334f5a, 0.4);
    }
    // Hull fenders and portholes sit beneath the playable floor.
    for (let x = 0; x < width; x += 2) for (const z of [-0.79, height - 0.21]) {
      const porthole = a.cylinder(this.hull, x, 0.53, z, 0.24, 0.055, 0xbba16d, 0.6);
      porthole.rotation.x = Math.PI / 2;
      const glass = a.cylinder(this.hull, x, 0.53, z + (z < 0 ? -0.035 : 0.035), 0.16, 0.02, 0x2b5c70, 0.3);
      glass.rotation.x = Math.PI / 2;
    }
    a.batch(this.hull);
    const name = a.label('MEGA CRUISE', '#fff3ce', 2.1, true);
    name.position.set(width * 0.44, 0.34, height - 0.05);
    this.hull.add(name);
  }

  private rail(x: number, z: number, nx: number, nz: number): void {
    const length = Math.hypot(nx - x, nz - z);
    const yaw = -Math.atan2(nz - z, nx - x);
    for (const h of [0.19, 0.38]) {
      const rail = this.assets.box(this.hull, (x + nx) / 2, this.elevation + h, (z + nz) / 2, length + 0.025, 0.026, 0.026, h > 0.3 ? 0xd0b682 : 0xe2e4d7, 0.35);
      rail.rotation.y = yaw;
    }
    this.assets.box(this.hull, x, this.elevation + 0.19, z, 0.027, 0.38, 0.027, 0xe2e4d7, 0.35);
  }

  redrawWalls(deck: DeckManager): void {
    this.assets.clear(this.walls);
    this.walls.position.y = this.elevation;
    for (const segment of deck.getWallSegments()) this.wall(this.walls, segment, false);
    for (const segment of deck.getDoorSegments()) this.wall(this.walls, segment, true);
    this.assets.batch(this.walls);
  }

  private wall(parent: THREE.Group, segment: EdgeCell, door: boolean, ghost = false, ghostColor = 0x70d5c5): void {
    const horizontal = segment.edge === 0 || segment.edge === 2;
    const x = segment.x + (segment.edge === 1 ? 0.5 : segment.edge === 3 ? -0.5 : 0);
    const z = segment.y + (segment.edge === 2 ? 0.5 : segment.edge === 0 ? -0.5 : 0);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    if (!horizontal) group.rotation.y = Math.PI / 2;
    parent.add(group);
    const a = this.assets;
    if (door) {
      for (const dx of [-0.4, 0.4]) a.box(group, dx, 0.38, 0, 0.19, 0.76, 0.09, 0xe7e3cf);
      a.box(group, 0, 0.77, 0, 1.02, 0.12, 0.11, 0xd3b87b);
      a.box(group, 0, 0.02, 0, 0.58, 0.035, 0.12, 0x66a699);
    } else {
      a.box(group, 0, 0.34, 0, 1.025, 0.68, 0.085, 0xe7e4d7);
      a.box(group, 0, 0.71, 0, 1.045, 0.065, 0.11, 0xd0b47c);
      a.box(group, 0, 0.075, 0.049, 1.02, 0.1, 0.018, 0x567875);
    }
    if (ghost) group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.material = this.transparent(ghostColor, 0.52);
    });
  }

  updateLabels(deck: DeckManager, snap: SimSnapshot, focusIds: Set<string>): void {
    const z = deck.getActiveDeck();
    this.gangway.visible = z === 0 && snap.phase === 'drydock';
    const rooms = snap.rooms.filter((room) => room.z === z);
    const disconnected = new Set(snap.hallwayReport.disconnectedRoomIds);
    const stairsSig = deck
      .getStairsOnDeck(z)
      .map((s) => `${s.x},${s.y},${s.graphic}`)
      .sort()
      .join(';');
    const signature = `${z}|${stairsSig}|${[...focusIds].join(',')}|` + rooms.map((r) => `${r.id}:${r.code}:${r.typeId}:${r.cells.length}:${r.broken}:${Math.floor(r.cleanliness / 5)}:${disconnected.has(r.id)}:${snap.roomStaffing[r.id]?.status}:${snap.roomStaffing[r.id]?.multiplier}:${snap.roomStaffing[r.id]?.requiredStaffCount}:${snap.roomStaffing[r.id]?.coveringStaffCount}`).join(';') + snap.staff.map((s) => `${s.id}:${s.assignedRoomId}:${s.assignedRoomIds?.join(',')}`).join(';');
    if (signature === this.labelSignature) return;
    this.labelSignature = signature;
    this.assets.clear(this.labels);
    for (const room of rooms) {
      const focused = focusIds.has(room.id);
      const staffing = snap.roomStaffing[room.id];
      let detail = '';
      if (focused) {
        const member = snap.staff.find((s) => s.assignedRoomId === room.id || s.assignedRoomIds?.includes(room.id));
        const bunks = staffBunksForRoom(room.typeId, room.cells.length);
        detail = disconnected.has(room.id) ? ' / NO HALL' : room.broken ? ' / BLOCKED' :
          staffing?.status === 'closed' ? ' / NO CREW' : member ? ` / ${member.name.split(' ')[0]}` :
          bunks ? ` / +${bunks} bunks` : staffing?.status === 'understaffed' ? ` / ${Math.round(staffing.multiplier * 100)}% crew` : ` / ${ROOM_CATALOG[room.typeId].shortLabel}`;
      }
      const warning = disconnected.has(room.id) || room.broken || staffing?.status === 'closed';
      const required = staffing?.requiredStaffCount ?? 0;
      const covering = Math.min(required, Math.round((staffing?.coveringStaffCount ?? 0) * 10) / 10);
      const needsCrew = required > 0 && staffing?.status !== 'staffed' && staffing?.status !== 'boosted';
      const staffTag = required > 0 ? ` ${needsCrew ? '! ' : ''}${covering}/${required}` : '';
      const label = this.assets.label(`${room.code}${staffTag}${detail}`, warning ? '#ffb3a0' : needsCrew ? '#ffd08a' : '#fff5dc', focused ? 2.2 : staffTag ? 1.35 : 0.85);
      const center = room.cells.reduce((p, c) => ({ x: p.x + c.x, y: p.y + c.y }), { x: 0, y: 0 });
      label.position.set(center.x / room.cells.length, this.elevation + (focused ? 1.15 : 0.98), center.y / room.cells.length);
      this.labels.add(label);
      if (room.cleanliness < 85 || warning) for (const cell of room.cells) {
        this.cell(this.labels, cell.x, cell.y, warning ? 0xe56c57 : 0xd9b45b, 0.16, this.elevation + 0.032);
      }
    }
    // D0 boarding label lives on the #24 gangway marker group (drydock-only).
    const gangway = deck.getGangwayCell();
    if (z > 0 && !deck.hasStair(gangway.x, gangway.y)) {
      const label = this.assets.label('STAIRS', '#ffe3a0', 0.95);
      label.position.set(gangway.x, this.elevation + 0.4, gangway.y);
      this.labels.add(label);
    }
    for (const stair of deck.getStairsOnDeck(z)) {
      const text =
        stair.graphic === 'up'
          ? 'UP'
          : stair.graphic === 'down'
            ? 'DOWN'
            : stair.graphic === 'up_down'
              ? 'UP/DN'
              : 'STAIRS';
      const label = this.assets.label(text, '#ffe3a0', 0.85);
      label.position.set(stair.x, this.elevation + 0.4, stair.y);
      this.labels.add(label);
    }
  }

  overlay(mode: OverlayMode, data: DeckOverlayData, rooms: RoomInstance[], snap: SimSnapshot, reachable: Set<string>): void {
    this.assets.clear(this.overlays);
    if (mode === 'normal') return;
    const roomAt = new Map<string, RoomInstance>();
    rooms.forEach((r) => r.cells.forEach((c) => roomAt.set(`${c.x},${c.y}`, r)));
    for (let y = 0; y < data.height; y++) for (let x = 0; x < data.width; x++) {
      let color: number;
      let alpha: number;
      if (mode === 'flow') {
        const zone = roomAt.get(`${x},${y}`);
        const room = zone?.typeId === 'hallway' ? undefined : zone;
        color = room ? snap.hallwayReport.disconnectedRoomIds.includes(room.id) || snap.roomStaffing[room.id]?.status === 'closed' ? 0xff5252 : snap.roomStaffing[room.id]?.status === 'understaffed' ? 0xffb74d : 0x22c55e : reachable.has(`${x},${y}`) ? 0x38bdf8 : 0x475569;
        alpha = 0.5;
      } else {
        const values = mode === 'view' ? data.oceanView : mode === 'noise' ? data.noise : data.hygiene;
        ({ color, alpha } = getOverlayTileStyle(mode, values[y * data.width + x]));
      }
      this.cell(this.overlays, x, y, color, alpha, this.elevation + 0.045);
    }
  }

  /**
   * Build / wall / door / demolish / paste preview.
   * 4th arg is either demolish (boolean) from Clear tool, or placement furniture ghosts from #17 rotation.
   */
  highlight(
    cells: HighlightCell[],
    walls: EdgeCell[] = [],
    door = false,
    demolishOrPlacements: boolean | PlacementPreview[] = false,
    doors: EdgeCell[] = []
  ): void {
    this.assets.clear(this.preview);
    this.preview.position.y = this.elevation;
    for (const cell of cells) this.cell(this.preview, cell.x, cell.y, cell.color, 0.4, 0.065);
    const demolish = demolishOrPlacements === true;
    const placements = Array.isArray(demolishOrPlacements) ? demolishOrPlacements : [];
    const ghostColor = demolish ? 0xf27765 : 0x70d5c5;
    for (const wall of walls) this.wall(this.preview, wall, door, true, ghostColor);
    for (const segment of doors) this.wall(this.preview, segment, true, true, ghostColor);
    if (placements.length) {
      const furniture = new THREE.Group();
      for (const placement of placements) {
        const cell = placement.cells[0];
        if (cell) this.models.build(placement.typeId, furniture, cell.x, cell.y, cell.rotation ?? placement.rotation);
      }
      furniture.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
        let ghost = this.ghostMaterials.get(object.material);
        if (!ghost) {
          ghost = object.material.clone();
          ghost.transparent = true;
          ghost.opacity = 0.5;
          ghost.depthWrite = false;
          this.ghostMaterials.set(object.material, ghost);
        }
        object.material = ghost;
      });
      this.assets.batch(furniture);
      furniture.traverse((object) => { object.castShadow = false; object.renderOrder = 6; });
      this.preview.add(furniture);
    }
  }

  select(cell: { x: number; y: number } | null): void {
    this.assets.clear(this.selection);
    if (cell) this.cell(this.selection, cell.x, cell.y, 0xffd475, 0.38, this.elevation + 0.055);
  }

  private transparent(color: number, opacity: number): THREE.MeshBasicMaterial {
    const key = `${color}:${opacity}`;
    let material = this.transparentMaterials.get(key);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      this.transparentMaterials.set(key, material);
    }
    return material;
  }

  private cell(parent: THREE.Group, x: number, z: number, color: number, alpha: number, y: number): THREE.Mesh {
    const mesh = new THREE.Mesh(this.floorGeometry, this.transparent(color, alpha));
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.975);
    mesh.renderOrder = 5;
    parent.add(mesh);
    return mesh;
  }

  dispose(): void {
    [this.hull, this.floors, this.rooms, this.walls, this.overlays, this.labels, this.preview, this.selection, this.gangway].forEach((group) => this.assets.clear(group));
    this.root.removeFromParent();
    this.materials.dispose();
    this.floorGeometry.dispose();
    this.transparentMaterials.forEach((material) => material.dispose());
    this.ghostMaterials.forEach((material) => material.dispose());
  }
}
