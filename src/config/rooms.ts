/** Room designation types and floor tints. */

export type RoomType = 'passenger' | 'staff' | 'food' | 'entertainment' | 'hallway';

export const ROOM_TYPES: RoomType[] = ['passenger', 'staff', 'food', 'entertainment', 'hallway'];

export const ROOM_LABELS: Record<RoomType, string> = {
  passenger: 'Passenger cabin',
  staff: 'Crew cabin',
  food: 'Food',
  entertainment: 'Entertainment',
  hallway: 'Hallway',
};

/** Primary floor tint per room type (distinct, readable on maritime decks). */
export const ROOM_COLORS: Record<RoomType, number> = {
  passenger: 0x4a7fd4, // blue
  staff: 0xc49a3c, // amber
  food: 0x4caf7a, // green
  entertainment: 0xc45a9a, // magenta
  hallway: 0x8a97a6, // steel gray
};

/** Slightly darker companion for checkerboard within a room. */
export const ROOM_COLORS_ALT: Record<RoomType, number> = {
  passenger: 0x3d6bb8,
  staff: 0xa88230,
  food: 0x3f9566,
  entertainment: 0xa84c84,
  hallway: 0x778494,
};

export function isRoomType(value: string): value is RoomType {
  return (ROOM_TYPES as string[]).includes(value);
}

export function roomFloorColor(type: RoomType, x: number, y: number): number {
  return (x + y) % 2 === 0 ? ROOM_COLORS[type] : ROOM_COLORS_ALT[type];
}
