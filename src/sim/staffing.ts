/**
 * Staff eligibility, housekeeping weight budget, and soft cabin size-fit helpers.
 */

import {
  CABIN_IDEAL_CELLS,
  HOUSEKEEPING_BUDGET,
  HOUSEKEEPING_CABIN_WEIGHT,
  ROOM_CATALOG,
  STAFF_ROLE_INFO,
} from '@/sim/data/catalog';
import {
  CabinSizeFit,
  RoomInstance,
  RoomTypeId,
  StaffMember,
  StaffRole,
} from '@/sim/types';

const PASSENGER_CABIN_IDS: RoomTypeId[] = ['bunk', 'cabin', 'deluxe_cabin'];

export function isPassengerCabin(typeId: RoomTypeId): boolean {
  return PASSENGER_CABIN_IDS.includes(typeId);
}

export function housekeepingWeightForRoom(typeId: RoomTypeId): number {
  return HOUSEKEEPING_CABIN_WEIGHT[typeId] ?? 0;
}

export function getCabinIdealCells(typeId: RoomTypeId): number | null {
  return CABIN_IDEAL_CELLS[typeId] ?? null;
}

/** Soft size-fit: ideal when footprint matches catalog ideal; otherwise off (hint only). */
export function getCabinSizeFit(room: RoomInstance): {
  fit: CabinSizeFit;
  ideal: number;
  cells: number;
  hint: string | null;
} | null {
  if (!isPassengerCabin(room.typeId)) return null;
  const ideal = getCabinIdealCells(room.typeId) ?? ROOM_CATALOG[room.typeId].minCells;
  const cells = room.cells.length;
  if (cells === ideal) {
    return { fit: 'ideal', ideal, cells, hint: null };
  }
  const label = ROOM_CATALOG[room.typeId].shortLabel;
  return {
    fit: 'off',
    ideal,
    cells,
    hint: `Size soft-fit: ${cells} cell${cells === 1 ? '' : 's'} (ideal ${ideal} for ${label}). Guests notice — resize when you can.`,
  };
}

export function getAssignedRoomIds(member: StaffMember): string[] {
  if (member.role === 'housekeeping') {
    return member.assignedRoomIds?.length ? [...member.assignedRoomIds] : [];
  }
  if (member.assignedRoomId) return [member.assignedRoomId];
  return member.assignedRoomIds?.length ? [...member.assignedRoomIds] : [];
}

export function isStaffAssignedToRoom(member: StaffMember, roomId: string): boolean {
  return getAssignedRoomIds(member).includes(roomId);
}

export function housekeepingWeightUsed(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  let used = 0;
  for (const id of getAssignedRoomIds(member)) {
    const room = rooms.find((r) => r.id === id);
    if (room) used += housekeepingWeightForRoom(room.typeId);
  }
  return used;
}

export function housekeepingBudgetRemaining(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  return Math.max(0, HOUSEKEEPING_BUDGET - housekeepingWeightUsed(member, rooms));
}

/** Rooms a role may be stationed to (chip list — no all-rooms dump). */
export function getEligibleRoomsForRole(
  role: StaffRole,
  rooms: readonly RoomInstance[]
): RoomInstance[] {
  switch (role) {
    case 'housekeeping':
      return rooms.filter((r) => isPassengerCabin(r.typeId));
    case 'janitor':
      return rooms.filter((r) => {
        const cat = ROOM_CATALOG[r.typeId].category;
        return r.typeId === 'toilet' || cat === 'utility';
      });
    case 'busboy':
      return rooms.filter((r) => ROOM_CATALOG[r.typeId].operatingRoles?.includes('busboy'));
    case 'chef':
      return rooms.filter((r) => ROOM_CATALOG[r.typeId].operatingRoles?.includes('chef'));
    case 'waiter':
      return rooms.filter(
        (r) =>
          ROOM_CATALOG[r.typeId].operatingRoles?.includes('waiter') ||
          ROOM_CATALOG[r.typeId].comboRole === 'waiter' ||
          r.typeId === 'deluxe_cabin' ||
          r.typeId === 'theater'
      );
    case 'dealer':
      return rooms.filter((r) => ROOM_CATALOG[r.typeId].operatingRoles?.includes('dealer'));
    case 'medic':
      return rooms.filter((r) => ROOM_CATALOG[r.typeId].operatingRoles?.includes('medic'));
    default:
      return [];
  }
}

export function eligibleAssignmentHint(role: StaffRole, eligibleCount: number): string {
  const label = STAFF_ROLE_INFO[role].label;
  if (eligibleCount <= 0) {
    if (role === 'housekeeping') return `${label}: zone Passenger Cabins to assign coverage.`;
    if (role === 'janitor') return `${label}: zone Toilets / utility to assign.`;
    return `${label}: no eligible rooms yet.`;
  }
  if (role === 'housekeeping') {
    return `Can cover passenger cabins (budget ${HOUSEKEEPING_BUDGET}: Single ${HOUSEKEEPING_CABIN_WEIGHT.bunk} · Double ${HOUSEKEEPING_CABIN_WEIGHT.cabin} · Deluxe ${HOUSEKEEPING_CABIN_WEIGHT.deluxe_cabin}). ${eligibleCount} cabin${eligibleCount === 1 ? '' : 's'} available.`;
  }
  if (role === 'janitor') {
    return `Can be assigned to ${eligibleCount} toilet/utility room${eligibleCount === 1 ? '' : 's'}.`;
  }
  return `Can be assigned to ${eligibleCount} eligible room${eligibleCount === 1 ? '' : 's'}.`;
}

/** Passenger cabins with no housekeeping weight covering them. */
export function getUncoveredCabinIds(
  rooms: readonly RoomInstance[],
  staff: readonly StaffMember[]
): Set<string> {
  const covered = new Set<string>();
  for (const m of staff) {
    if (m.role !== 'housekeeping') continue;
    for (const id of getAssignedRoomIds(m)) covered.add(id);
  }
  // Also count Smart Manager auto housekeepers as covering dirtiest uncovered — handled at sim time.
  // Manual coverage only for "under-covered" hints when not on auto:
  const uncovered = new Set<string>();
  for (const r of rooms) {
    if (!isPassengerCabin(r.typeId)) continue;
    if (!covered.has(r.id)) uncovered.add(r.id);
  }
  return uncovered;
}

export function normalizeStaffMember(raw: StaffMember): StaffMember {
  const ids = Array.isArray(raw.assignedRoomIds) ? [...raw.assignedRoomIds] : [];
  if (raw.assignedRoomId && !ids.includes(raw.assignedRoomId)) {
    ids.unshift(raw.assignedRoomId);
  }
  const assignedRoomId =
    raw.role === 'housekeeping' ? ids[0] ?? null : raw.assignedRoomId ?? ids[0] ?? null;
  return {
    ...raw,
    assignedRoomId,
    assignedRoomIds: raw.role === 'housekeeping' ? ids : assignedRoomId ? [assignedRoomId] : [],
  };
}
