import { CRUISE_LENGTHS, ROOM_CATALOG } from '@/sim/data/catalog';
import { isSpecialtyRestaurant } from '@/sim/data/foodVenues';
import { getAssignedRoomIds, getEligibleRoomsForRole } from '@/sim/staffing';
import type {
  CruiseLengthId,
  RoomEnvInfo,
  RoomInstance,
  RoomStaffingInfo,
  StaffMember,
} from '@/sim/types';

/**
 * Operational satisfaction for Food / Entertainment / Hygiene tips.
 * Derived by projecting the live need-meter rates in GameSim.simulatePassengerStats
 * (+ active staff role boosts from simulateRoomsAndStaff) across the selected cruise horizon.
 */
export type OpsSatisfactionTier = 'nonexistent' | 'lacking' | 'sufficient' | 'abundant';

export interface OpsMeterProjection {
  tier: OpsSatisfactionTier;
  /** Serve / demand ratio used by the associated meter (food, fun, or util+med). */
  coverageRatio: number;
  /** Combined per-second meter delta at current setup (structural + staff boosts). */
  ratePerSec: number;
  /** ratePerSec × projection horizon (cruise days × secondsPerDay, or one day if perpetual). */
  projectedDelta: number;
  horizonSec: number;
}

export interface OpsSatisfactionReport {
  food: OpsMeterProjection;
  entertainment: OpsMeterProjection;
  hygiene: OpsMeterProjection;
  staffing: { covering: number; required: number };
}

/**
 * Sufficient / Abundant require a non-negative projected meter delta (no decline).
 * Kept as 0 so tip labels match live Fed / Fun / Health trajectory under the same inputs.
 * @deprecated Prefer comparing projectedDelta / ratePerSec directly; value is 0 by design.
 */
export const OPS_STABLE_BAND = 0;
/** Projected gain at/above this over the horizon counts as a substantial cushion (Abundant). */
export const OPS_ABUNDANT_CUSHION = 20;
/** Coverage below this is treated as none / very little service (Nonexistent). */
export const OPS_NONEXISTENT_RATIO = 0.12;

export const OPS_TIER_LABEL: Record<OpsSatisfactionTier, string> = {
  nonexistent: 'Nonexistent',
  lacking: 'Lacking',
  sufficient: 'Sufficient',
  abundant: 'Abundant',
};

export type OpsForecastKind = 'food' | 'entertainment' | 'hygiene';

/**
 * Soft Voyage Forecast copy aligned to center ops tip tiers.
 * Sufficient / Abundant → no warn. Never uses exact guest headcounts.
 */
export function opsForecastWarning(
  kind: OpsForecastKind,
  tier: OpsSatisfactionTier
): string | null {
  if (tier === 'sufficient' || tier === 'abundant') return null;

  switch (kind) {
    case 'food':
      return tier === 'nonexistent'
        ? 'No open Food Service yet — zone a Food Area before sailing.'
        : 'Food Service looks thin for this cruise — expand the zone or hire a Short Order Cook/Chef.';
    case 'entertainment':
      return tier === 'nonexistent'
        ? 'No Entertainment yet — add a Slot Floor or lounge for Fun and onboard spend.'
        : 'Entertainment looks thin for this cruise — expand Fun zones or hire dealers/entertainers.';
    case 'hygiene':
      return tier === 'nonexistent'
        ? 'No Ship Head (Toilet) yet — zone a Restroom before sailing.'
        : 'Hygiene looks thin for this cruise — add toilet tiles or keep Heads clean and crewed.';
  }
}

/** End-of-voyage food line using the same qualitative basis as the tip / forecast. */
export function opsFoodDiagnosisLine(tier: OpsSatisfactionTier): string {
  switch (tier) {
    case 'nonexistent':
      return '⚠ Food Service was nonexistent — zone & crew Food next voyage to feed guests & boost spend.';
    case 'lacking':
      return '⚠ Food Service looked thin this cruise — expand the zone or hire a Short Order Cook/Chef.';
    case 'sufficient':
      return '✅ Food Service was sufficient for the voyage.';
    case 'abundant':
      return '✅ Food Service was abundant — guests stayed well fed.';
  }
}

/** Full voyage length in sim seconds; perpetual uses one cruise-day window. */
export function opsProjectionHorizonSec(cruiseLengthId: CruiseLengthId): number {
  const def = CRUISE_LENGTHS[cruiseLengthId];
  if (def.days == null) return def.secondsPerDay;
  return def.days * def.secondsPerDay;
}

export function classifyOpsSatisfactionTier(
  coverageRatio: number,
  projectedDelta: number
): OpsSatisfactionTier {
  if (coverageRatio < OPS_NONEXISTENT_RATIO) return 'nonexistent';
  // Any decline over the cruise horizon is Lacking — Sufficient/Abundant never mean a falling meter.
  if (projectedDelta < -OPS_STABLE_BAND) return 'lacking';
  if (projectedDelta >= OPS_ABUNDANT_CUSHION) return 'abundant';
  return 'sufficient';
}

function staffWorkEfficiency(member: StaffMember, smartManagerEnabled: boolean): number {
  if (getAssignedRoomIds(member).length > 0) return 1.3;
  if (smartManagerEnabled) return 1.0;
  return 0.35;
}

/** Mirror GameSim bartender / entertainer smart-target preference for station-specific boosts. */
function estimateAutoTarget(
  role: StaffMember['role'],
  eligible: readonly RoomInstance[]
): RoomInstance | undefined {
  if (eligible.length === 0) return undefined;
  if (role === 'bartender') {
    return (
      eligible.find((r) => r.typeId === 'cocktail_bar' || r.typeId === 'bar') ??
      eligible.find((r) => r.typeId === 'theater') ??
      eligible.find((r) => r.typeId === 'pool') ??
      eligible[0]
    );
  }
  if (role === 'entertainer') {
    return (
      eligible.find((r) => r.typeId === 'theater') ??
      eligible.find((r) => r.typeId === 'show_lounge') ??
      eligible[0]
    );
  }
  return eligible[0];
}

/**
 * Expected direct meter boosts from staff roles while sailing
 * (mirrors simulateRoomsAndStaff role rates × efficiency, only when a work target exists).
 */
function estimateStaffMeterBoosts(
  rooms: readonly RoomInstance[],
  staff: readonly StaffMember[],
  smartManagerEnabled: boolean
): { hunger: number; boredom: number; health: number } {
  let hunger = 0;
  let boredom = 0;
  let health = 0;

  for (const member of staff) {
    const assignedIds = getAssignedRoomIds(member);
    const eligible = getEligibleRoomsForRole(member.role, rooms).filter((r) => r.cells.length > 0);
    const assignedRoom =
      assignedIds.length > 0 ? rooms.find((r) => r.id === assignedIds[0]) : undefined;
    // Live sim: manual station always targets the assigned room; auto needs an eligible room.
    const target = assignedRoom ?? estimateAutoTarget(member.role, eligible);
    if (!target) continue;
    const efficiency = staffWorkEfficiency(member, smartManagerEnabled);

    switch (member.role) {
      case 'short_order_cook':
        hunger += 1.2 * efficiency;
        break;
      case 'chef':
        hunger += 1.9 * efficiency;
        break;
      case 'bartender': {
        boredom += 1.2 * efficiency;
        // Live only adds the cocktail Fed boost when the active target is a bar.
        if (target.typeId === 'cocktail_bar' || target.typeId === 'bar') {
          hunger += 0.5 * efficiency;
        }
        break;
      }
      case 'dealer':
        boredom += 0.9 * efficiency;
        break;
      case 'entertainer':
        boredom += 1.8 * efficiency;
        break;
      case 'medic':
        health += 1.8 * efficiency;
        break;
      default:
        break;
    }
  }

  return { hunger, boredom, health };
}

/**
 * Structural per-second need deltas from room coverage / cleanliness / smell / broken
 * — same formulas / thresholds as GameSim.simulatePassengerStats (dt = 1).
 * Dirty rooms still reduce serve via the cleanliness efficiency factor.
 */
export function structuralMeterRates(input: {
  rooms: readonly RoomInstance[];
  staffing: Record<string, RoomStaffingInfo>;
  roomEnv: Record<string, RoomEnvInfo>;
  demandPassengers: number;
  chaosRating: number;
}): {
  foodRatio: number;
  funRatio: number;
  utilRatio: number;
  hungerRate: number;
  boredomRate: number;
  healthRate: number;
} {
  let foodServe = 0;
  let funServe = 0;
  let utilServe = 0;
  let medServe = 0;
  let cleanSum = 0;
  let brokenCount = 0;
  let habitableRoomCount = 0;
  let smellyRooms = 0;

  for (const room of input.rooms) {
    const def = ROOM_CATALOG[room.typeId];
    if (room.typeId === 'hallway') continue;
    habitableRoomCount += 1;
    cleanSum += room.cleanliness;
    if (input.roomEnv[room.id]?.isSmelly) smellyRooms += 1;
    if (room.broken) {
      brokenCount += 1;
      continue;
    }
    const staffMult = input.staffing[room.id]?.multiplier ?? 1;
    const eff = (0.45 + (room.cleanliness / 100) * 0.55) * staffMult;
    const areaCap = room.cells.length * def.servePerCell * eff;
    if (def.category === 'food') {
      foodServe += areaCap * (def.id === 'restaurant' || isSpecialtyRestaurant(def.id) ? 1.3 : def.id === 'buffet' ? 1.1 : 0.9);
    }
    if (def.category === 'fun') funServe += areaCap;
    if (def.category === 'utility') utilServe += areaCap;
    if (room.typeId === 'medbay') medServe += areaCap;
  }

  const avgClean = habitableRoomCount > 0 ? cleanSum / habitableRoomCount : 100;
  const pax = Math.max(1, input.demandPassengers);
  const foodRatio = foodServe / pax;
  const funRatio = funServe / pax;
  const utilRatio = (utilServe + medServe * 0.8) / pax;

  const hungerRate = foodRatio >= 0.85 ? (foodRatio - 0.7) * 1.9 : (foodRatio - 0.9) * 3.1;
  const boredomRate =
    funRatio >= 0.65
      ? (funRatio - 0.55) * 1.8
      : (funRatio - 0.7 - input.chaosRating * 0.05) * 2.2;
  const filthPenalty = avgClean < 55 ? (55 - avgClean) * 0.065 : 0;
  const healthRate =
    (utilRatio >= 0.8 ? (utilRatio - 0.7) * 1.4 : (utilRatio - 0.85) * 2.6) -
    filthPenalty -
    brokenCount * 1.6 -
    smellyRooms * 0.35;

  return { foodRatio, funRatio, utilRatio, hungerRate, boredomRate, healthRate };
}

function projectMeter(
  coverageRatio: number,
  ratePerSec: number,
  horizonSec: number
): OpsMeterProjection {
  const projectedDelta = ratePerSec * horizonSec;
  return {
    tier: classifyOpsSatisfactionTier(coverageRatio, projectedDelta),
    coverageRatio,
    ratePerSec,
    projectedDelta,
    horizonSec,
  };
}

export function computeOpsSatisfaction(input: {
  rooms: readonly RoomInstance[];
  staffing: Record<string, RoomStaffingInfo>;
  roomEnv: Record<string, RoomEnvInfo>;
  staff: readonly StaffMember[];
  smartManagerEnabled: boolean;
  /** Guests to size against: passengers while sailing, berths while planning. */
  demandPassengers: number;
  chaosRating: number;
  cruiseLengthId: CruiseLengthId;
}): OpsSatisfactionReport {
  const horizonSec = opsProjectionHorizonSec(input.cruiseLengthId);
  const structural = structuralMeterRates(input);
  const boosts = estimateStaffMeterBoosts(
    input.rooms,
    input.staff,
    input.smartManagerEnabled
  );

  const staffingRooms = Object.values(input.staffing);
  const required = Math.ceil(staffingRooms.reduce((sum, room) => sum + room.requiredStaffCount, 0));
  const covering = Math.min(
    required,
    Math.floor(staffingRooms.reduce((sum, room) => sum + room.coveringStaffCount, 0))
  );

  return {
    food: projectMeter(
      structural.foodRatio,
      structural.hungerRate + boosts.hunger,
      horizonSec
    ),
    entertainment: projectMeter(
      structural.funRatio,
      structural.boredomRate + boosts.boredom,
      horizonSec
    ),
    hygiene: projectMeter(
      structural.utilRatio,
      structural.healthRate + boosts.health,
      horizonSec
    ),
    staffing: { covering, required },
  };
}
