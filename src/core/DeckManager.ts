/**
 * Multi-deck grid store. Every deck shares one X/Y footprint —
 * resizing or adding decks never allows mismatched sizes.
 */

import { RoomType, roomFloorColor } from '@/config/rooms';

export type WallEdge = 0 | 1 | 2 | 3; // top, right, bottom, left

/** Player stairs placement mode from the Stairs dock popup. */
export type StairMode = 'column' | 'up_down' | 'up' | 'down';

/** Per-cell stair graphic written by a placement mode (may differ across decks). */
export type StairGraphic = 'column' | 'up_down' | 'up' | 'down';

export interface StairCell {
  x: number;
  y: number;
  z: number;
  graphic: StairGraphic;
}

export interface DeckCell {
  /** Optional floor tint override; undefined = checkerboard. */
  color?: number;
  /** Designated room; each cell is at most one room. */
  roomType?: RoomType;
}

export interface GridRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type RoomValidationReason = 'wall' | 'overlap';

export interface RoomValidation {
  ok: boolean;
  reason?: RoomValidationReason;
}

export interface DeckFootprint {
  width: number;
  height: number;
}

export class DeckManager {
  private footprint: DeckFootprint;
  /** Per-deck cell maps keyed `"x,y"`. */
  private decks: Map<string, DeckCell>[] = [];
  /** Per-deck solid wall segments keyed `"x,y,edge"`. Block pathfinding. */
  private walls: Map<string, true>[] = [];
  /** Per-deck cabin doors keyed like walls. Block room merge; walkable. */
  private doors: Map<string, true>[] = [];
  /** Per-deck player stairs keyed `"x,y"`. Walkable corridor seeds; block rooms. */
  private stairs: Map<string, StairGraphic>[] = [];
  private activeDeck = 0;

  constructor(width: number, height: number, deckCount: number) {
    if (width < 1 || height < 1) {
      throw new Error('Deck footprint must be at least 1×1');
    }
    if (deckCount < 1) {
      throw new Error('At least one deck is required');
    }
    this.footprint = { width, height };
    for (let i = 0; i < deckCount; i++) {
      this.decks.push(new Map());
      this.walls.push(new Map());
      this.doors.push(new Map());
      this.stairs.push(new Map());
    }
  }

  getFootprint(): DeckFootprint {
    return { ...this.footprint };
  }

  getWidth(): number {
    return this.footprint.width;
  }

  getHeight(): number {
    return this.footprint.height;
  }

  getDeckCount(): number {
    return this.decks.length;
  }

  getActiveDeck(): number {
    return this.activeDeck;
  }

  /**
   * Switch Z level. Clamped to [0, deckCount-1].
   * Returns the new active deck index.
   */
  setActiveDeck(z: number): number {
    this.activeDeck = clamp(z, 0, this.decks.length - 1);
    return this.activeDeck;
  }

  deckUp(): number {
    return this.setActiveDeck(this.activeDeck + 1);
  }

  deckDown(): number {
    return this.setActiveDeck(this.activeDeck - 1);
  }

  /**
   * Add a new top deck that clones the shared footprint.
   * Always succeeds for size (footprint is shared by construction).
   */
  addDeck(): number {
    this.decks.push(new Map());
    this.walls.push(new Map());
    this.doors.push(new Map());
    this.stairs.push(new Map());
    return this.decks.length - 1;
  }

  /**
   * Resize the shared X/Y footprint for ALL decks at once.
   * Rejects non-positive sizes. Trims cells/walls that fall outside the new bounds.
   */
  resizeFootprint(width: number, height: number): void {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error(`Invalid footprint ${width}×${height}; must be positive integers`);
    }
    // Shared footprint rule: one size applies to every deck.
    this.footprint = { width, height };
    for (let z = 0; z < this.decks.length; z++) {
      this.trimDeckToFootprint(z);
    }
  }

  private trimDeckToFootprint(z: number): void {
    const { width, height } = this.footprint;
    const cells = this.decks[z];
    for (const key of [...cells.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        cells.delete(key);
      }
    }
    const wallMap = this.walls[z];
    for (const key of [...wallMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        wallMap.delete(key);
      }
    }
    const doorMap = this.doors[z];
    for (const key of [...doorMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        doorMap.delete(key);
      }
    }
    const stairMap = this.stairs[z];
    for (const key of [...stairMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        stairMap.delete(key);
      }
    }
  }

  getCell(x: number, y: number, z = this.activeDeck): DeckCell | undefined {
    return this.decks[z]?.get(`${x},${y}`);
  }

  setCell(x: number, y: number, data: DeckCell, z = this.activeDeck): void {
    this.assertInBounds(x, y);
    this.decks[z].set(`${x},${y}`, data);
  }

  private wallKey(x: number, y: number, edge: WallEdge): string {
    return `${x},${y},${edge}`;
  }

  /** Canonical shared-edge keys (same adjacency rules as PLT GridManager). */
  private allWallKeys(x: number, y: number, edge: WallEdge): string[] {
    const keys = [this.wallKey(x, y, edge)];
    const { width, height } = this.footprint;
    if (edge === 0 && y - 1 >= 0) keys.push(this.wallKey(x, y - 1, 2));
    if (edge === 1 && x + 1 < width) keys.push(this.wallKey(x + 1, y, 3));
    if (edge === 2 && y + 1 < height) keys.push(this.wallKey(x, y + 1, 0));
    if (edge === 3 && x - 1 >= 0) keys.push(this.wallKey(x - 1, y, 1));
    return keys;
  }

  /** Solid bulkhead — blocks pathfinding and room merge. */
  hasWall(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    const map = this.walls[z];
    return this.allWallKeys(x, y, edge).some((k) => map.has(k));
  }

  /** Cabin door — blocks room merge/overlap; walkable for passengers & staff. */
  hasDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    const map = this.doors[z];
    return this.allWallKeys(x, y, edge).some((k) => map.has(k));
  }

  /** Wall or door — room boundary / zone bleed / adjacency merge. */
  hasBarrier(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    return this.hasWall(x, y, edge, z) || this.hasDoor(x, y, edge, z);
  }

  /**
   * True when an orthogonal neighboring cell pair is separated by a wall or door.
   * (dx,dy) must be a unit step: (±1,0) or (0,±1).
   */
  hasWallBetween(x: number, y: number, nx: number, ny: number, z = this.activeDeck): boolean {
    const dx = nx - x;
    const dy = ny - y;
    if (dx === 1 && dy === 0) return this.hasBarrier(x, y, 1, z);
    if (dx === -1 && dy === 0) return this.hasBarrier(x, y, 3, z);
    if (dx === 0 && dy === 1) return this.hasBarrier(x, y, 2, z);
    if (dx === 0 && dy === -1) return this.hasBarrier(x, y, 0, z);
    return false;
  }

  private clearEdgeKeys(map: Map<string, true>, x: number, y: number, edge: WallEdge): void {
    for (const k of this.allWallKeys(x, y, edge)) map.delete(k);
  }

  toggleWall(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y);
    const map = this.walls[z];
    const existing = this.allWallKeys(x, y, edge).find((k) => map.has(k));
    if (existing) {
      map.delete(existing);
      return false;
    }
    // Solid wall replaces a door on the same edge.
    this.clearEdgeKeys(this.doors[z], x, y, edge);
    map.set(this.wallKey(x, y, edge), true);
    return true;
  }

  /** Add a wall segment if missing. Returns true when newly added. */
  addWall(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y);
    if (this.hasWall(x, y, edge, z)) return false;
    this.clearEdgeKeys(this.doors[z], x, y, edge);
    this.walls[z].set(this.wallKey(x, y, edge), true);
    return true;
  }

  /**
   * Single-click door: toggle on this edge. Replaces a solid wall if present.
   * Returns true when a door now exists on the edge.
   */
  toggleDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y);
    const map = this.doors[z];
    const existing = this.allWallKeys(x, y, edge).find((k) => map.has(k));
    if (existing) {
      map.delete(existing);
      return false;
    }
    this.clearEdgeKeys(this.walls[z], x, y, edge);
    map.set(this.wallKey(x, y, edge), true);
    return true;
  }

  /** Remove door if present. Returns true when something was removed. */
  removeDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y);
    const map = this.doors[z];
    const existing = this.allWallKeys(x, y, edge).find((k) => map.has(k));
    if (!existing) return false;
    map.delete(existing);
    return true;
  }

  /**
   * Orthogonal edge run locked to the start edge's axis/orientation.
   * Top/bottom (0/2) extend along X at start.y; left/right (3/1) along Y at start.x.
   * No L-bends or perpendicular stubs.
   */
  static orthogonalWallLine(
    start: { x: number; y: number; edge: WallEdge },
    endX: number,
    endY: number,
    width: number,
    height: number
  ): { x: number; y: number; edge: WallEdge }[] {
    const segs: { x: number; y: number; edge: WallEdge }[] = [];
    if (start.edge === 0 || start.edge === 2) {
      const y = start.y;
      if (y < 0 || y >= height) return segs;
      const x0 = Math.min(start.x, endX);
      const x1 = Math.max(start.x, endX);
      for (let x = x0; x <= x1; x++) {
        if (x >= 0 && x < width) segs.push({ x, y, edge: start.edge });
      }
    } else {
      const x = start.x;
      if (x < 0 || x >= width) return segs;
      const y0 = Math.min(start.y, endY);
      const y1 = Math.max(start.y, endY);
      for (let y = y0; y <= y1; y++) {
        if (y >= 0 && y < height) segs.push({ x, y, edge: start.edge });
      }
    }
    return segs;
  }

  /** Unique wall segments for the active (or given) deck, deduped by shared edges. */
  getWallSegments(z = this.activeDeck): { x: number; y: number; edge: WallEdge }[] {
    return this.collectEdgeSegments(this.walls[z]);
  }

  /** Unique door segments for the active (or given) deck, deduped by shared edges. */
  getDoorSegments(z = this.activeDeck): { x: number; y: number; edge: WallEdge }[] {
    return this.collectEdgeSegments(this.doors[z]);
  }

  private collectEdgeSegments(
    map: Map<string, true>
  ): { x: number; y: number; edge: WallEdge }[] {
    const seen = new Set<string>();
    const result: { x: number; y: number; edge: WallEdge }[] = [];
    for (const key of map.keys()) {
      const [xs, ys, es] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      const edge = Number(es) as WallEdge;
      const canonical = this.allWallKeys(x, y, edge).sort()[0];
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push({ x, y, edge });
    }
    return result;
  }

  static normalizeRect(
    a: { x: number; y: number },
    b: { x: number; y: number }
  ): GridRect {
    return {
      x0: Math.min(a.x, b.x),
      y0: Math.min(a.y, b.y),
      x1: Math.max(a.x, b.x),
      y1: Math.max(a.y, b.y),
    };
  }

  getRoomType(x: number, y: number, z = this.activeDeck): RoomType | undefined {
    return this.getCell(x, y, z)?.roomType;
  }

  /**
   * Interior walls or doors (shared by two cells inside the rect) block placement.
   * Perimeter / bordering barriers are allowed.
   */
  hasInteriorWallInRect(rect: GridRect, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (y > y0 && this.hasBarrier(x, y, 0, z)) return true;
        if (x < x1 && this.hasBarrier(x, y, 1, z)) return true;
        if (y < y1 && this.hasBarrier(x, y, 2, z)) return true;
        if (x > x0 && this.hasBarrier(x, y, 3, z)) return true;
      }
    }
    return false;
  }

  hasRoomOverlapInRect(rect: GridRect, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (this.getRoomType(x, y, z)) return true;
      }
    }
    return false;
  }

  validateRoomRect(rect: GridRect, z = this.activeDeck): RoomValidation {
    if (this.hasInteriorWallInRect(rect, z)) return { ok: false, reason: 'wall' };
    if (this.hasRoomOverlapInRect(rect, z)) return { ok: false, reason: 'overlap' };
    return { ok: true };
  }

  /**
   * Designate every cell in the rect as `type` when validation passes.
   * Returns false when blocked (no cells changed).
   */
  designateRoom(rect: GridRect, type: RoomType, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    this.assertInBounds(x0, y0);
    this.assertInBounds(x1, y1);
    if (!this.validateRoomRect(rect, z).ok) return false;

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const prev = this.getCell(x, y, z) ?? {};
        this.setCell(
          x,
          y,
          {
            ...prev,
            roomType: type,
            color: roomFloorColor(type, x, y),
          },
          z
        );
      }
    }
    return true;
  }

  /** Reserved Boarding Gangway entry tile (Deck 0). Same XY footprint on every deck. */
  getGangwayCell(): { x: number; y: number } {
    return { x: Math.floor(this.footprint.width / 2), y: 0 };
  }

  /** True when (x,y) is the boarding gangway on deck 0. */
  isBoardingGangway(x: number, y: number, z = this.activeDeck): boolean {
    if (z !== 0) return false;
    const gw = this.getGangwayCell();
    return x === gw.x && y === gw.y;
  }

  hasStair(x: number, y: number, z = this.activeDeck): boolean {
    return this.stairs[z]?.has(`${x},${y}`) ?? false;
  }

  getStairGraphic(x: number, y: number, z = this.activeDeck): StairGraphic | null {
    return this.stairs[z]?.get(`${x},${y}`) ?? null;
  }

  /** Stairs + boarding gangway — rooms cannot occupy these cells. */
  isReservedAccessCell(x: number, y: number, z = this.activeDeck): boolean {
    return this.isBoardingGangway(x, y, z) || this.hasStair(x, y, z);
  }

  getStairsOnDeck(z = this.activeDeck): { x: number; y: number; graphic: StairGraphic }[] {
    const map = this.stairs[z];
    if (!map) return [];
    const out: { x: number; y: number; graphic: StairGraphic }[] = [];
    for (const [key, graphic] of map) {
      const [xs, ys] = key.split(',');
      out.push({ x: Number(xs), y: Number(ys), graphic });
    }
    return out;
  }

  setStair(x: number, y: number, graphic: StairGraphic, z = this.activeDeck): void {
    this.assertInBounds(x, y);
    this.stairs[z].set(`${x},${y}`, graphic);
  }

  clearStair(x: number, y: number, z = this.activeDeck): boolean {
    return this.stairs[z]?.delete(`${x},${y}`) ?? false;
  }

  /**
   * Cells a stair placement mode would write, relative to the targeted deck cell.
   * Returns null when the mode cannot apply (e.g. Up with no higher deck).
   * Up/Down writes whichever neighbors exist (needs at least one).
   */
  planStairPlacement(
    mode: StairMode,
    x: number,
    y: number,
    z = this.activeDeck
  ): { x: number; y: number; z: number; graphic: StairGraphic }[] | null {
    this.assertInBounds(x, y);
    const deckCount = this.decks.length;
    if (mode === 'column') {
      const cells: { x: number; y: number; z: number; graphic: StairGraphic }[] = [];
      for (let dz = 0; dz < deckCount; dz++) {
        cells.push({ x, y, z: dz, graphic: 'column' });
      }
      return cells;
    }
    if (mode === 'up_down') {
      const cells: { x: number; y: number; z: number; graphic: StairGraphic }[] = [
        { x, y, z, graphic: 'up_down' },
      ];
      if (z + 1 < deckCount) cells.push({ x, y, z: z + 1, graphic: 'down' });
      if (z - 1 >= 0) cells.push({ x, y, z: z - 1, graphic: 'up' });
      // Need at least one vertical neighbor — single-deck ships use Stair Column instead.
      if (cells.length < 2) return null;
      return cells;
    }
    if (mode === 'up') {
      if (z + 1 >= deckCount) return null;
      return [
        { x, y, z, graphic: 'up' },
        { x, y, z: z + 1, graphic: 'down' },
      ];
    }
    // down
    if (z - 1 < 0) return null;
    return [
      { x, y, z, graphic: 'down' },
      { x, y, z: z - 1, graphic: 'up' },
    ];
  }

  /**
   * Unzoned empty tiles, painted Hallway zones, and stair cells form walkable corridors.
   * BFS seeds from the boarding gangway (deck 0) and every player stair on the deck.
   * Every non-hallway room must touch a reachable corridor tile across an open edge.
   */
  computeHallwayConnectivity(
    roomsOnDeck: { id: string; typeId?: string; cells: { x: number; y: number }[] }[],
    z = this.activeDeck
  ): {
    gangway: { x: number; y: number };
    reachableHallwayKeys: Set<string>;
    connectedRoomIds: string[];
    disconnectedRoomIds: string[];
  } {
    const { width, height } = this.footprint;
    const gangway = this.getGangwayCell();
    const occupied = new Set<string>();
    const hallwayCells = new Set<string>();
    for (const r of roomsOnDeck) {
      for (const c of r.cells) {
        const key = `${c.x},${c.y}`;
        occupied.add(key);
        if (r.typeId === 'hallway') hallwayCells.add(key);
      }
    }
    // Stairs stay walkable even if a stale room tag somehow overlapped.
    const stairKeys = new Set(this.getStairsOnDeck(z).map((s) => `${s.x},${s.y}`));
    const isWalkable = (key: string) =>
      stairKeys.has(key) || hallwayCells.has(key) || !occupied.has(key);

    const reachableHallwayKeys = new Set<string>();
    const queue: { x: number; y: number }[] = [];
    const seed = (x: number, y: number) => {
      const key = `${x},${y}`;
      if (!isWalkable(key) || reachableHallwayKeys.has(key)) return;
      reachableHallwayKeys.add(key);
      queue.push({ x, y });
    };

    // Deck 0 always seeds from the boarding gangway. Upper decks seed from stairs;
    // keep mid-bow walkable as a legacy shaft seed when empty so older layouts still route.
    if (z === 0) seed(gangway.x, gangway.y);
    else if (isWalkable(`${gangway.x},${gangway.y}`)) seed(gangway.x, gangway.y);
    for (const s of this.getStairsOnDeck(z)) seed(s.x, s.y);

    const dirs: { dx: number; dy: number; edge: WallEdge }[] = [
      { dx: 0, dy: -1, edge: 0 },
      { dx: 1, dy: 0, edge: 1 },
      { dx: 0, dy: 1, edge: 2 },
      { dx: -1, dy: 0, edge: 3 },
    ];

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      for (const d of dirs) {
        const nx = cur.x + d.dx;
        const ny = cur.y + d.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (this.hasWall(cur.x, cur.y, d.edge, z)) continue;
        const nk = `${nx},${ny}`;
        if (!isWalkable(nk) || reachableHallwayKeys.has(nk)) continue;
        reachableHallwayKeys.add(nk);
        queue.push({ x: nx, y: ny });
      }
    }

    const connectedRoomIds: string[] = [];
    const disconnectedRoomIds: string[] = [];
    for (const room of roomsOnDeck) {
      // Hallway zones are corridors themselves — they are never "blocked from the Gangway".
      if (room.typeId === 'hallway') continue;
      let connected = false;
      for (const c of room.cells) {
        for (const d of dirs) {
          const nx = c.x + d.dx;
          const ny = c.y + d.dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (this.hasWall(c.x, c.y, d.edge, z)) continue;
          if (reachableHallwayKeys.has(`${nx},${ny}`)) {
            connected = true;
            break;
          }
        }
        if (connected) break;
      }
      if (connected) connectedRoomIds.push(room.id);
      else disconnectedRoomIds.push(room.id);
    }

    return { gangway, reachableHallwayKeys, connectedRoomIds, disconnectedRoomIds };
  }

  /**
   * Fast wall-aware tile BFS so passengers and crew walk along hallways and through doorways
   * instead of clipping through solid bulkheads.
   */
  findTilePath(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    z = this.activeDeck
  ): { x: number; y: number }[] {
    const { width, height } = this.footprint;
    const startX = clamp(Math.round(sx), 0, width - 1);
    const startY = clamp(Math.round(sy), 0, height - 1);
    const goalX = clamp(Math.round(tx), 0, width - 1);
    const goalY = clamp(Math.round(ty), 0, height - 1);
    if (startX === goalX && startY === goalY) return [{ x: goalX, y: goalY }];

    const dirs: { dx: number; dy: number; edge: WallEdge }[] = [
      { dx: 0, dy: -1, edge: 0 },
      { dx: 1, dy: 0, edge: 1 },
      { dx: 0, dy: 1, edge: 2 },
      { dx: -1, dy: 0, edge: 3 },
    ];

    const visited = new Int16Array(width * height).fill(-1);
    const queueX: number[] = [startX];
    const queueY: number[] = [startY];
    const startIdx = startY * width + startX;
    visited[startIdx] = startIdx;

    let head = 0;
    let found = false;
    while (head < queueX.length) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;
      if (cx === goalX && cy === goalY) {
        found = true;
        break;
      }
      const cIdx = cy * width + cx;
      for (const d of dirs) {
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (this.hasWall(cx, cy, d.edge, z)) continue;
        const nIdx = ny * width + nx;
        if (visited[nIdx] !== -1) continue;
        visited[nIdx] = cIdx;
        queueX.push(nx);
        queueY.push(ny);
      }
    }

    // Unreachable goals used to return a fake single-tile path that made NPCs
    // clip through walls / look like they teleported. Stay put instead.
    if (!found) return [];
    const path: { x: number; y: number }[] = [];
    let cur = goalY * width + goalX;
    while (cur !== startIdx) {
      path.push({ x: cur % width, y: Math.floor(cur / width) });
      cur = visited[cur];
    }
    path.reverse();
    return path;
  }

  exportAllWalls(): { x: number; y: number; edge: WallEdge; z: number }[] {
    const out: { x: number; y: number; edge: WallEdge; z: number }[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const seg of this.getWallSegments(z)) {
        out.push({ ...seg, z });
      }
    }
    return out;
  }

  exportAllDoors(): { x: number; y: number; edge: WallEdge; z: number }[] {
    const out: { x: number; y: number; edge: WallEdge; z: number }[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const seg of this.getDoorSegments(z)) {
        out.push({ ...seg, z });
      }
    }
    return out;
  }

  exportAllStairs(): StairCell[] {
    const out: StairCell[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const s of this.getStairsOnDeck(z)) {
        out.push({ ...s, z });
      }
    }
    return out;
  }

  /** Wipe every wall, door, and stair on every deck (fresh redesign after buying a new vessel). */
  clearAllWallsAndDoors(): void {
    for (let z = 0; z < this.walls.length; z++) {
      this.walls[z].clear();
      this.doors[z].clear();
      this.stairs[z].clear();
    }
  }

  /** Clear roomType tags from every cell (sim rooms are the source of truth). */
  clearAllRoomCellTags(): void {
    for (let z = 0; z < this.decks.length; z++) {
      for (const [key, cell] of this.decks[z]) {
        if (cell.roomType !== undefined) {
          const { roomType: _rt, ...rest } = cell;
          void _rt;
          this.decks[z].set(key, rest);
        }
      }
    }
  }

  importAllWalls(
    width: number,
    height: number,
    deckCount: number,
    walls: { x: number; y: number; edge: WallEdge; z: number }[],
    doors: { x: number; y: number; edge: WallEdge; z: number }[] = [],
    stairs: StairCell[] = []
  ): void {
    this.footprint = { width, height };
    this.decks = [];
    this.walls = [];
    this.doors = [];
    this.stairs = [];
    for (let i = 0; i < deckCount; i++) {
      this.decks.push(new Map());
      this.walls.push(new Map());
      this.doors.push(new Map());
      this.stairs.push(new Map());
    }
    this.activeDeck = 0;
    for (const w of walls) {
      if (w.z >= 0 && w.z < deckCount && w.x >= 0 && w.x < width && w.y >= 0 && w.y < height) {
        this.addWall(w.x, w.y, w.edge, w.z);
      }
    }
    for (const d of doors) {
      if (d.z >= 0 && d.z < deckCount && d.x >= 0 && d.x < width && d.y >= 0 && d.y < height) {
        this.toggleDoor(d.x, d.y, d.edge, d.z);
      }
    }
    for (const s of stairs) {
      if (
        s.z >= 0 &&
        s.z < deckCount &&
        s.x >= 0 &&
        s.x < width &&
        s.y >= 0 &&
        s.y < height &&
        (s.graphic === 'column' || s.graphic === 'up_down' || s.graphic === 'up' || s.graphic === 'down')
      ) {
        this.setStair(s.x, s.y, s.graphic, s.z);
      }
    }
  }

  private assertInBounds(x: number, y: number): void {
    if (x < 0 || y < 0 || x >= this.footprint.width || y >= this.footprint.height) {
      throw new Error(
        `Cell (${x},${y}) outside shared footprint ${this.footprint.width}×${this.footprint.height}`
      );
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
