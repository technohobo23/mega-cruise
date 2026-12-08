/**
 * Staff eligibility, housekeeping cell budget, janitor cell budget,
 * and cabin size-fit helpers.
 */

import {
  CABIN_DIRT_PENALTY,
  CABIN_IDEAL_CELLS,
  CABIN_SIZE_PENALTY,
  HOUSEKEEPING_BUDGET,
  JANITOR_CELL_BUDGET,
  ROOM_CATALOG,
  STAFF_ROLE_INFO,
} from '@/sim/data/catalog';
import {
  CabinSizeFit,
  LegacyStaffRole,
  RoomCategory,
  RoomInstance,
  RoomStaffingInfo,
  RoomTypeId,
  StaffMember,
  StaffRole,
} from '@/sim/types';
import { SPECIALTY_RESTAURANT_IDS } from '@/sim/data/foodVenues';

export type CabinSizeFitInfo = {
  fit: CabinSizeFit;
  idealMin: number;
  idealMax: number;
  cells: number;
  /** Distance outside range (negative = below min, positive = above max, 0 in range). */
  delta: number;
  cellsOff: number;
  /** Happiness target drag from this cabin while occupied (0 unless undersize). */
  happyDrag: number;
  /** Ticket fare quality mult for this cabin's berths (1 unless undersize). */
  fareMult: number;
  /** Onboard cabin spend mult (1 in-range/oversize; undersize uses flat penalty). */
  spendMult: number;
  /**
   * Soft player-facing size copy when outside the ideal range.
   * Never includes numeric happiness / spend / fare penalty amounts.
   */
  hint: string | null;
};

const PASSENGER_CABIN_IDS: RoomTypeId[] = ['bunk', 'cabin', 'deluxe_cabin'];

/** Categories janitors may cover (food / entertainment / utility; toilets included). */
const JANITOR_CATEGORIES: ReadonlySet<RoomCategory> = new Set(['food', 'fun', 'utility']);

/**
 * Canonical role → room-type assignment matrix (chips + smart dispatch).
 * Keep in sync with ROOM_CATALOG preferredRole / operatingRoles.
 * Janitor eligibility is category-based via `isJanitorEligibleRoom` (not this list alone).
 */
export const ROLE_ELIGIBLE_ROOM_TYPES: Record<StaffRole, readonly RoomTypeId[]> = {
  housekeeping: ['bunk', 'cabin', 'deluxe_cabin'],
  janitor: ['toilet'],
  short_order_cook: ['snack', 'buffet', 'hot_dog_stand', 'pizza_stand', 'sushi_bar', ...SPECIALTY_RESTAURANT_IDS],
  bartender: ['bar', 'cocktail_bar', 'cabana', 'theater'],
  chef: ['restaurant', 'sushi_bar', ...SPECIALTY_RESTAURANT_IDS],
  waiter: ['restaurant', ...SPECIALTY_RESTAURANT_IDS, 'slots', 'blackjack', 'pool'],
  dealer: ['blackjack'],
  medic: ['medbay'],
  entertainer: ['show_lounge', 'theater'],
  builder: [],
  mechanic: [],
};

export function isPassengerCabin(typeId: RoomTypeId): boolean {
  return PASSENGER_CABIN_IDS.includes(typeId);
}

/**
 * Onboard spend staffing factor. Optional-crew rooms (Slot Floor, Pool Deck) use
 * `spendStaffBonus` scaled by covering share so Fun can stay 100% unstaffed while a
 * Waiter nudges drink spend. Blackjack / Theater use `spendCoveringStaffCount`.
 * Fractional float coverage → proportional bump (one floater split across rooms).
 */
export function roomSpendStaffFactor(
  typeId: RoomTypeId,
  staffing:
    | Pick<RoomStaffingInfo, 'coveringStaffCount' | 'multiplier' | 'spendCoveringStaffCount'>
    | undefined
): number {
  const def = ROOM_CATALOG[typeId];
  if (def.spendStaffBonus != null) {
    const covering =
      staffing?.spendCoveringStaffCount ?? staffing?.coveringStaffCount ?? 0;
    const share = Math.min(1, Math.max(0, covering));
    if (share <= 0) return 1;
    return Math.min(1.45, 1 + (def.spendStaffBonus - 1) * share);
  }
  return Math.min(1.45, Math.max(0, staffing?.multiplier ?? 1));
}

/**
 * Rooms guests may walk into / idle in. Crew Cabins and the Brig are crew-only;
 * Medical Bay stays guest-accessible.
 */
export function isPassengerAccessibleRoom(typeId: RoomTypeId): boolean {
  if (typeId === 'staff_cabin' || typeId === 'brig') return false;
  const category = ROOM_CATALOG[typeId]?.category;
  if (category === 'ops' && typeId !== 'medbay') return false;
  return true;
}

export function filterPassengerAccessibleRooms(
  rooms: readonly RoomInstance[]
): RoomInstance[] {
  return rooms.filter((room) => isPassengerAccessibleRoom(room.typeId));
}

/** Crew cabins never generate dirt / cleanliness decay. */
export function isCrewCabin(typeId: RoomTypeId): boolean {
  return typeId === 'staff_cabin';
}

/**
 * Rooms that never track dirt / never auto-break (hallway carpet, changing cubicles, crew bunks).
 */
export function isNeverDirtyRoom(typeId: RoomTypeId): boolean {
  return typeId === 'hallway' || typeId === 'changing_room' || isCrewCabin(typeId);
}

/**
 * Food, entertainment (fun), and utility rooms — including toilets — plus Medbay & Brig.
 * Not passenger/crew cabins, hallways, changing rooms, or other ops.
 */
export function isJanitorEligibleRoom(room: Pick<RoomInstance, 'typeId'>): boolean {
  if (isPassengerCabin(room.typeId) || isNeverDirtyRoom(room.typeId)) return false;
  if (room.typeId === 'medbay' || room.typeId === 'brig') return true;
  return JANITOR_CATEGORIES.has(ROOM_CATALOG[room.typeId].category);
}

/**
 * @deprecated Filth no longer auto-closes rooms. Break risk uses filthy-day rolls
 * (`filthyBreakChance`) for any dirtyable room. Kept as always-false for old tests.
 */
export function roomGoesNonOpWhenFilthy(_typeId: RoomTypeId): boolean {
  return false;
}

/**
 * Roles that share one floating pool so one auto crew member cannot fully cover
 * multiple rooms at once (e.g. Cocktail ops + Theater show-bar spend).
 */
export const SHARED_SERVICE_SPEND_ROLES: readonly StaffRole[] = ['waiter', 'bartender'];

/**
 * True when an unassigned Waiter/Bartender should share one demand pool for this room.
 * Includes: optional-crew (slots/pool), spend-only (theater/blackjack/specialty),
 * and required Bartender rooms (bar / cocktail / cabana) so one floater cannot
 * staff a cocktail AND fully bump theater spend.
 */
export function roomWantsSharedServiceRole(
  typeId: RoomTypeId,
  role: StaffRole
): boolean {
  if (!SHARED_SERVICE_SPEND_ROLES.includes(role)) return false;
  const def = ROOM_CATALOG[typeId];
  if (def.spendRoles?.includes(role)) return true;
  if (def.optionalCrew && def.operatingRoles?.includes(role)) return true;
  if (role === 'bartender' && def.operatingRoles?.includes('bartender')) return true;
  return false;
}

/** Housekeeping coverage cost = cabin footprint in cells. */
export function housekeepingCellCostForRoom(room: Pick<RoomInstance, 'cells'>): number {
  return Math.max(1, room.cells.length);
}

/** Janitor coverage cost = room footprint in cells. */
export function janitorCellCostForRoom(room: Pick<RoomInstance, 'cells'>): number {
  return Math.max(1, room.cells.length);
}

export function getCabinIdealRange(
  typeId: RoomTypeId
): { min: number; max: number } | null {
  return CABIN_IDEAL_CELLS[typeId] ?? null;
}

/** @deprecated Prefer getCabinIdealRange — returns range min for legacy callers. */
export function getCabinIdealCells(typeId: RoomTypeId): number | null {
  return getCabinIdealRange(typeId)?.min ?? null;
}

function formatIdealRange(min: number, max: number): string {
  return `${min}–${max}`;
}

/**
 * Cabin size-fit vs catalog ideal range. Placement stays allowed when off-range;
 * only undersize (below min) applies happyDrag / fareMult / spendMult.
 * Oversize (above max) is neutral for guests — HK cell budget covers the layout tax.
 */
export function getCabinSizeFit(room: RoomInstance): CabinSizeFitInfo | null {
  if (!isPassengerCabin(room.typeId)) return null;
  const range = getCabinIdealRange(room.typeId);
  const idealMin = range?.min ?? ROOM_CATALOG[room.typeId].minCells;
  const idealMax = range?.max ?? idealMin;
  const cells = room.cells.length;

  if (cells >= idealMin && cells <= idealMax) {
    return {
      fit: 'ideal',
      idealMin,
      idealMax,
      cells,
      delta: 0,
      cellsOff: 0,
      happyDrag: 0,
      fareMult: 1,
      spendMult: 1,
      hint: null,
    };
  }

  const label = ROOM_CATALOG[room.typeId].shortLabel;
  const rangeLabel = formatIdealRange(idealMin, idealMax);

  if (cells > idealMax) {
    // Oversize: no direct guest spend / happy / fare penalty — soft UX only.
    return {
      fit: 'oversize',
      idealMin,
      idealMax,
      cells,
      delta: cells - idealMax,
      cellsOff: cells - idealMax,
      happyDrag: 0,
      fareMult: 1,
      spendMult: 1,
      hint: `Not ideal for ${label} — a bit roomy (prefer ${rangeLabel} cells).`,
    };
  }

  const cellsOff = idealMin - cells;
  const p = CABIN_SIZE_PENALTY;
  const happyDrag = Math.min(p.happyDragPerCabinCap, cellsOff * p.undersizeHappyPerCell);
  const fareMult = Math.max(p.fareMultFloor, 1 - cellsOff * p.fareMultPerCellOff);
  const spendMult = p.undersizeSpendMult;

  return {
    fit: 'undersize',
    idealMin,
    idealMax,
    cells,
    delta: -cellsOff,
    cellsOff,
    happyDrag,
    fareMult,
    spendMult,
    // Soft copy only — sim still applies undersize spend/fare/happy elsewhere.
    hint: `A bit too small for ${label} — not ideal (prefer ${rangeLabel} cells).`,
  };
}

/** Ship-wide happiness target drag from occupied undersized cabins (capped). */
export function sumCabinSizeHappyDrag(
  rooms: readonly RoomInstance[],
  passengersAboard: number
): number {
  if (passengersAboard <= 0) return 0;
  let sum = 0;
  for (const room of rooms) {
    const fit = getCabinSizeFit(room);
    if (fit?.fit === 'undersize') sum += fit.happyDrag;
  }
  return Math.min(CABIN_SIZE_PENALTY.shipHappyCap, sum);
}

/**
 * Cabin onboard spend cleanliness factor (spotless → 1, filthy → spendAtFilthy).
 * Used instead of the shared room cleanFactor for passenger cabins.
 */
export function cabinDirtSpendMult(cleanliness: number): number {
  const t = clamp01(cleanliness / 100);
  return CABIN_DIRT_PENALTY.spendAtFilthy + (1 - CABIN_DIRT_PENALTY.spendAtFilthy) * t;
}

/** Per-cabin Happy target drag from dirt (0 at clean 100 → happyDragAtFilthy at 0). */
export function cabinDirtHappyDrag(cleanliness: number): number {
  return CABIN_DIRT_PENALTY.happyDragAtFilthy * (1 - clamp01(cleanliness / 100));
}

/** Ship-wide Happy target drag from occupied dirty passenger cabins (capped). */
export function sumCabinDirtHappyDrag(
  rooms: readonly RoomInstance[],
  passengersAboard: number
): number {
  if (passengersAboard <= 0) return 0;
  let sum = 0;
  for (const room of rooms) {
    if (!isPassengerCabin(room.typeId) || room.broken) continue;
    sum += cabinDirtHappyDrag(room.cleanliness);
  }
  return Math.min(CABIN_DIRT_PENALTY.shipHappyCap, sum);
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function getAssignedRoomIds(member: StaffMember): string[] {
  if (member.role === 'housekeeping' || member.role === 'janitor') {
    return member.assignedRoomIds?.length ? [...member.assignedRoomIds] : [];
  }
  if (member.assignedRoomId) return [member.assignedRoomId];
  return member.assignedRoomIds?.length ? [...member.assignedRoomIds] : [];
}

export function isStaffAssignedToRoom(member: StaffMember, roomId: string): boolean {
  return getAssignedRoomIds(member).includes(roomId);
}

export function housekeepingCellsUsed(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  let used = 0;
  for (const id of getAssignedRoomIds(member)) {
    const room = rooms.find((r) => r.id === id);
    if (room) used += housekeepingCellCostForRoom(room);
  }
  return used;
}

export function housekeepingBudgetRemaining(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  return Math.max(0, HOUSEKEEPING_BUDGET - housekeepingCellsUsed(member, rooms));
}

export function janitorCellsUsed(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  let used = 0;
  for (const id of getAssignedRoomIds(member)) {
    const room = rooms.find((r) => r.id === id);
    if (room) used += janitorCellCostForRoom(room);
  }
  return used;
}

export function janitorBudgetRemaining(
  member: StaffMember,
  rooms: readonly RoomInstance[]
): number {
  return Math.max(0, JANITOR_CELL_BUDGET - janitorCellsUsed(member, rooms));
}

/** Map legacy save role ids onto current StaffRole values. */
export function normalizeStaffRole(raw: string | undefined | null): StaffRole {
  if (raw === 'busboy') return 'short_order_cook';
  if (raw && raw in STAFF_ROLE_INFO) return raw as StaffRole;
  return 'janitor';
}

/** Rooms a role may be stationed to (chip list — no all-rooms dump). */
export function getEligibleRoomsForRole(
  role: StaffRole,
  rooms: readonly RoomInstance[]
): RoomInstance[] {
  if (role === 'janitor') {
    return rooms.filter((r) => isJanitorEligibleRoom(r));
  }
  if (role === 'mechanic') {
    return rooms.filter((r) => {
      const category = ROOM_CATALOG[r.typeId].category;
      return category !== 'cabin' && category !== 'hallway' && r.typeId !== 'staff_cabin';
    });
  }
  if (role === 'builder') return [];
  const allowed = new Set(ROLE_ELIGIBLE_ROOM_TYPES[role] ?? []);
  return rooms.filter((r) => allowed.has(r.typeId));
}

export function eligibleAssignmentHint(role: StaffRole, eligibleCount: number): string {
  const label = STAFF_ROLE_INFO[role].label;
  if (eligibleCount <= 0) {
    switch (role) {
      case 'housekeeping':
        return `${label}: zone Passenger Cabins to assign coverage.`;
      case 'janitor':
        return `${label}: zone food, entertainment, or toilets/utility to assign.`;
      case 'short_order_cook':
        return `${label}: zone a food stand, Sushi Bar, restaurant or Buffet to assign.`;
      case 'bartender':
        return `${label}: zone a Bar, Cocktail Bar, Cabana or Grand Theater show-bar to assign.`;
      case 'entertainer':
        return `${label}: zone a Show Lounge or Grand Theater to assign.`;
      case 'mechanic':
        return `${label}: build a service room to maintain.`;
      case 'builder':
        return `${label}: global Drydock role — no room station needed.`;
      case 'chef':
        return `${label}: zone a restaurant or Sushi Bar to assign.`;
      case 'waiter':
        return `${label}: zone a restaurant, Slot Floor, Pool Deck or Blackjack to assign.`;
      case 'dealer':
        return `${label}: zone Blackjack to assign.`;
      case 'medic':
        return `${label}: zone a Medical Bay to assign.`;
      default:
        return `${label}: no eligible rooms yet.`;
    }
  }
  if (role === 'housekeeping') {
    return `Can cover passenger cabins (budget ${HOUSEKEEPING_BUDGET} cells by cabin size). ${eligibleCount} cabin${eligibleCount === 1 ? '' : 's'} available.`;
  }
  if (role === 'janitor') {
    return `Can cover food / entertainment / utility (budget ${JANITOR_CELL_BUDGET} cells by room size). ${eligibleCount} room${eligibleCount === 1 ? '' : 's'} available.`;
  }
  if (role === 'short_order_cook') {
    return `Can be assigned to ${eligibleCount} food stand, sushi, restaurant or buffet zone${eligibleCount === 1 ? '' : 's'}.`;
  }
  if (role === 'bartender') {
    return `Can be assigned to ${eligibleCount} bar, cocktail, cabana or Grand Theater show-bar zone${eligibleCount === 1 ? '' : 's'}.`;
  }
  if (role === 'waiter') {
    return `Can be assigned to ${eligibleCount} restaurant, Slot Floor, Pool Deck or Blackjack zone${eligibleCount === 1 ? '' : 's'}.`;
  }
  if (role === 'entertainer') {
    return `Can cover ${eligibleCount} show lounge${eligibleCount === 1 ? '' : 's'} or Grand Theater${eligibleCount === 1 ? '' : 's'}.`;
  }
  if (role === 'mechanic') {
    return `Can maintain ${eligibleCount} service room${eligibleCount === 1 ? '' : 's'} and auto-prioritizes breakdowns.`;
  }
  return `Can be assigned to ${eligibleCount} eligible room${eligibleCount === 1 ? '' : 's'}.`;
}

/**
 * Passenger cabins with no housekeeping coverage (hand-stationed and/or voyage-locked auto).
 * `extraCoveredIds` is typically voyage-dispatch locks for unassigned HK.
 */
export function getUncoveredCabinIds(
  rooms: readonly RoomInstance[],
  staff: readonly StaffMember[],
  extraCoveredIds?: Iterable<string>
): Set<string> {
  const covered = new Set<string>(extraCoveredIds ?? []);
  for (const m of staff) {
    if (m.role !== 'housekeeping') continue;
    for (const id of getAssignedRoomIds(m)) covered.add(id);
  }
  const uncovered = new Set<string>();
  for (const r of rooms) {
    if (!isPassengerCabin(r.typeId)) continue;
    if (!covered.has(r.id)) uncovered.add(r.id);
  }
  return uncovered;
}

/**
 * Janitor-eligible rooms with no janitor coverage (hand-stationed and/or voyage-locked auto).
 */
export function getUncoveredJanitorRoomIds(
  rooms: readonly RoomInstance[],
  staff: readonly StaffMember[],
  extraCoveredIds?: Iterable<string>
): Set<string> {
  const covered = new Set<string>(extraCoveredIds ?? []);
  for (const m of staff) {
    if (m.role !== 'janitor') continue;
    for (const id of getAssignedRoomIds(m)) covered.add(id);
  }
  const uncovered = new Set<string>();
  for (const r of rooms) {
    if (!isJanitorEligibleRoom(r)) continue;
    if (!covered.has(r.id)) uncovered.add(r.id);
  }
  return uncovered;
}

export function normalizeStaffMember(
  raw: StaffMember & { role?: LegacyStaffRole | string }
): StaffMember {
  const role = normalizeStaffRole(raw.role);
  const ids = Array.isArray(raw.assignedRoomIds) ? [...raw.assignedRoomIds] : [];
  if (raw.assignedRoomId && !ids.includes(raw.assignedRoomId)) {
    ids.unshift(raw.assignedRoomId);
  }
  const multiCover = role === 'housekeeping' || role === 'janitor';
  const assignedRoomId = multiCover
    ? ids[0] ?? null
    : raw.assignedRoomId ?? ids[0] ?? null;
  const wagePerDay =
    typeof raw.wagePerDay === 'number' && Number.isFinite(raw.wagePerDay)
      ? raw.wagePerDay
      : typeof raw.wagePerLeg === 'number'
        ? raw.wagePerLeg
        : STAFF_ROLE_INFO[role].wagePerDay;
  return {
    ...raw,
    role,
    wagePerDay,
    assignedRoomId,
    assignedRoomIds: multiCover ? ids : assignedRoomId ? [assignedRoomId] : [],
  };
}
