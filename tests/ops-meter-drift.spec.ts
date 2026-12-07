import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';
import {
  classifyOpsSatisfactionTier,
  computeOpsSatisfaction,
  OPS_ABUNDANT_CUSHION,
  OPS_NONEXISTENT_RATIO,
  structuralMeterRates,
  type OpsSatisfactionTier,
} from '@/sim/opsSatisfaction';
import type { RoomEnvInfo, RoomInstance, RoomStaffingInfo, StaffMember } from '@/sim/types';

function emptyStaffing(rooms: readonly RoomInstance[]): Record<string, RoomStaffingInfo> {
  const out: Record<string, RoomStaffingInfo> = {};
  for (const room of rooms) {
    out[room.id] = {
      roomId: room.id,
      status: 'staffed',
      multiplier: 1,
      rawCapacity: room.cells.length,
      effectiveCapacity: room.cells.length,
      requiredStaffCount: 0,
      coveringStaffCount: 0,
      label: 'Staffed',
    };
  }
  return out;
}

function emptyEnv(rooms: readonly RoomInstance[]): Record<string, RoomEnvInfo> {
  const out: Record<string, RoomEnvInfo> = {};
  for (const room of rooms) {
    out[room.id] = {
      roomId: room.id,
      hasOceanView: false,
      oceanViewScore: 0,
      fareViewBonusPct: 0,
      noiseDb: 0,
      isNoisy: false,
      hygieneScore: room.cleanliness,
      isSmelly: false,
    };
  }
  return out;
}

test('Sufficient/Abundant require non-negative projected meter delta', () => {
  expect(classifyOpsSatisfactionTier(0.5, -0.01)).toBe('lacking');
  expect(classifyOpsSatisfactionTier(0.5, -7.9)).toBe('lacking');
  expect(classifyOpsSatisfactionTier(0.5, 0)).toBe('sufficient');
  expect(classifyOpsSatisfactionTier(0.5, OPS_ABUNDANT_CUSHION - 0.01)).toBe('sufficient');
  expect(classifyOpsSatisfactionTier(0.5, OPS_ABUNDANT_CUSHION)).toBe('abundant');
  expect(classifyOpsSatisfactionTier(OPS_NONEXISTENT_RATIO - 0.01, 50)).toBe('nonexistent');
});

test('computeOpsSatisfaction Sufficient/Abundant ⇒ non-negative food/fun/health rates', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 250000, reputation: 55 });

  // Sparse layout that used to allow mild decline while still labeling Sufficient.
  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 3, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 4, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 5, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('snack', 2, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 6, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('slots', 2, 4, 3, 4, 0).ok).toBe(true);

  const snap = sim.getSnapshot();
  for (const meter of [
    snap.opsSatisfaction.food,
    snap.opsSatisfaction.entertainment,
    snap.opsSatisfaction.hygiene,
  ] as const) {
    if (meter.tier === 'sufficient' || meter.tier === 'abundant') {
      expect(meter.ratePerSec).toBeGreaterThanOrEqual(0);
      expect(meter.projectedDelta).toBeGreaterThanOrEqual(0);
    }
    if (meter.ratePerSec < 0) {
      expect(meter.tier === 'lacking' || meter.tier === 'nonexistent').toBe(true);
    }
  }
});

test('dirty food rooms lower coverage but tip still tracks structural hunger rate sign', () => {
  const cleanSnack: RoomInstance = {
    id: 'snack-clean',
    typeId: 'snack',
    code: 'A1',
    x: 2,
    y: 3,
    z: 0,
    cells: [
      { x: 2, y: 3 },
      { x: 3, y: 3 },
      { x: 4, y: 3 },
      { x: 5, y: 3 },
    ],
    cleanliness: 100,
    broken: false,
  };
  const dirtySnack: RoomInstance = { ...cleanSnack, id: 'snack-dirty', cleanliness: 10 };
  const roomsClean = [cleanSnack];
  const roomsDirty = [dirtySnack];
  const staff: StaffMember[] = [];
  const base = {
    staff,
    smartManagerEnabled: false,
    demandPassengers: 12,
    chaosRating: 1,
    cruiseLengthId: 'day_trip' as const,
  };

  const clean = computeOpsSatisfaction({
    ...base,
    rooms: roomsClean,
    staffing: emptyStaffing(roomsClean),
    roomEnv: emptyEnv(roomsClean),
  });
  const dirty = computeOpsSatisfaction({
    ...base,
    rooms: roomsDirty,
    staffing: emptyStaffing(roomsDirty),
    roomEnv: emptyEnv(roomsDirty),
  });

  expect(dirty.food.coverageRatio).toBeLessThan(clean.food.coverageRatio);
  // Same rule for both: Sufficient/Abundant never decline.
  for (const food of [clean.food, dirty.food]) {
    if (food.tier === 'sufficient' || food.tier === 'abundant') {
      expect(food.ratePerSec).toBeGreaterThanOrEqual(0);
    }
  }
});

test('structuralMeterRates matches simulatePassengerStats threshold branches', () => {
  // Hunger branches flip at foodRatio 0.85; fun at 0.65; util at 0.8 — same as GameSim.
  const rooms: RoomInstance[] = [
    {
      id: 'food',
      typeId: 'buffet',
      code: 'F1',
      x: 1,
      y: 1,
      z: 0,
      cells: [
        { x: 1, y: 1 },
        { x: 2, y: 1 },
      ],
      cleanliness: 100,
      broken: false,
    },
  ];
  const staffing = emptyStaffing(rooms);
  const roomEnv = emptyEnv(rooms);

  const low = structuralMeterRates({
    rooms,
    staffing,
    roomEnv,
    demandPassengers: 40,
    chaosRating: 2,
  });
  expect(low.foodRatio).toBeLessThan(0.85);
  expect(low.hungerRate).toBeCloseTo((low.foodRatio - 0.9) * 3.1, 8);

  const high = structuralMeterRates({
    rooms,
    staffing,
    roomEnv,
    demandPassengers: 2,
    chaosRating: 1,
  });
  expect(high.foodRatio).toBeGreaterThanOrEqual(0.85);
  expect(high.hungerRate).toBeCloseTo((high.foodRatio - 0.7) * 1.9, 8);
  expect(high.hungerRate).toBeGreaterThan(0);
});

test('Sufficient/Abundant food tip matches live Fed trajectory under same inputs', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, reputation: 70 });

  // Compact berths + oversized snack so structural Fed rate is clearly non-negative.
  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 2, 3, 7, 3, 0).ok).toBe(true);
  expect(sim.placeZoneRect('toilet', 6, 1, 7, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('slots', 2, 4, 5, 4, 0).ok).toBe(true);

  const snackId = sim.getRoomAt(2, 3, 0)!.id;
  const slotsId = sim.getRoomAt(2, 4, 0)!.id;
  const toiletId = sim.getRoomAt(6, 1, 0)!.id;
  const saved = sim.exportSaveData();
  sim.importSaveData({
    ...saved,
    staff: [
      {
        id: 'cook-1',
        name: 'Cook',
        role: 'short_order_cook',
        wagePerDay: 80,
        assignedRoomId: snackId,
        assignedRoomIds: [snackId],
        activeRoomId: snackId,
        tipsEarned: 0,
      },
      {
        id: 'waiter-1',
        name: 'Waiter',
        role: 'waiter',
        wagePerDay: 70,
        assignedRoomId: slotsId,
        assignedRoomIds: [slotsId],
        activeRoomId: slotsId,
        tipsEarned: 0,
      },
      {
        id: 'janitor-1',
        name: 'Jan',
        role: 'janitor',
        wagePerDay: 70,
        assignedRoomId: toiletId,
        assignedRoomIds: [toiletId],
        activeRoomId: toiletId,
        tipsEarned: 0,
      },
    ],
  });

  const foodOk: OpsSatisfactionTier[] = ['sufficient', 'abundant'];
  const beforeSail = sim.getSnapshot();
  expect(foodOk).toContain(beforeSail.opsSatisfaction.food.tier);
  expect(beforeSail.opsSatisfaction.food.ratePerSec).toBeGreaterThanOrEqual(0);

  expect(sim.startVoyage().ok).toBe(true);
  const sailing = sim.getSnapshot();
  for (const meter of [
    sailing.opsSatisfaction.food,
    sailing.opsSatisfaction.entertainment,
    sailing.opsSatisfaction.hygiene,
  ] as const) {
    if (meter.tier === 'sufficient' || meter.tier === 'abundant') {
      expect(meter.ratePerSec).toBeGreaterThanOrEqual(0);
      expect(meter.projectedDelta).toBeGreaterThanOrEqual(0);
    }
  }

  const hunger0 = sailing.stats.hunger;
  const boredom0 = sailing.stats.boredom;
  const health0 = sailing.stats.health;
  const foodTier = sailing.opsSatisfaction.food.tier;
  const funTier = sailing.opsSatisfaction.entertainment.tier;
  const hygieneTier = sailing.opsSatisfaction.hygiene.tier;

  for (let i = 0; i < 8; i++) sim.tick(0.05);
  const after = sim.getSnapshot();

  if (foodOk.includes(foodTier)) {
    expect(after.stats.hunger).toBeGreaterThanOrEqual(hunger0 - 1);
  }
  if (foodOk.includes(funTier)) {
    expect(after.stats.boredom).toBeGreaterThanOrEqual(boredom0 - 1);
  }
  if (foodOk.includes(hygieneTier)) {
    expect(after.stats.health).toBeGreaterThanOrEqual(health0 - 1);
  }
});
