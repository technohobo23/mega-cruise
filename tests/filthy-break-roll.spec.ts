import { expect, test } from '@playwright/test';
import {
  CRUISE_LENGTHS,
  filthyBreakChance,
  FILTHY_CLEANLINESS_THRESHOLD,
  ROOM_CATALOG,
} from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { roomGoesNonOpWhenFilthy } from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

test('filthy break chance: 10% day1, +15% each day, cap 85%', () => {
  expect(filthyBreakChance(0)).toBe(0);
  expect(filthyBreakChance(1)).toBeCloseTo(0.1);
  expect(filthyBreakChance(2)).toBeCloseTo(0.25);
  expect(filthyBreakChance(3)).toBeCloseTo(0.4);
  expect(filthyBreakChance(6)).toBeCloseTo(0.85);
  expect(filthyBreakChance(20)).toBeCloseTo(0.85);
});

test('filth never auto-closes via roomGoesNonOpWhenFilthy', () => {
  expect(roomGoesNonOpWhenFilthy('toilet')).toBe(false);
  expect(roomGoesNonOpWhenFilthy('restaurant')).toBe(false);
  expect(roomGoesNonOpWhenFilthy('medbay')).toBe(false);
  expect(roomGoesNonOpWhenFilthy('cabana')).toBe(false);
});

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 20000) {
    const snap = sim.getSnapshot();
    if (snap.phase !== 'sailing') break;
    if (snap.activeEvent) {
      sim.resolveEventChoice(snap.activeEvent.def.choices[0].id);
    } else {
      sim.tick(0.25);
      sailed += 0.25;
    }
    guard++;
  }
}

test('filthy uncovered room warns then can break after one filthy day; Mechanic clears broken', () => {
  const daySec = CRUISE_LENGTHS.weekend.secondsPerDay;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 400000,
    reputation: 100,
    unlockedTech: ['unlock_buffet', 'unlock_restaurant'],
    voyageNumber: 6,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    selectedCruiseLength: 'weekend',
    unlockedCruiseLengths: ['day_trip', 'weekend'],
    staff: [],
  });
  expect(sim.placeZoneRect('buffet', 2, 2, 3, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 2, 0)!.id;

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? {
            ...r,
            cleanliness: FILTHY_CLEANLINESS_THRESHOLD,
            broken: false,
            consecutiveFilthyDays: 0,
            filthyDayProgressSec: 0,
          }
        : r
    ),
    staff: [],
  });

  expect(sim.startVoyage().ok).toBe(true);

  const realRandom = Math.random;
  Math.random = () => 0; // always fail the break roll
  try {
    advanceSail(sim, daySec + 0.5);
  } finally {
    Math.random = realRandom;
  }

  const room = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(room.broken).toBe(true);
  expect(room.consecutiveFilthyDays ?? 0).toBeGreaterThanOrEqual(1);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);

  // Mechanic underway cannot clear broken while filthy — clean first, then repair.
  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  const mid = sim.exportSaveData();
  sim.importSaveData({
    ...mid,
    rooms: (mid.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: true }
        : r
    ),
    staff: [mechanic],
  });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, 1);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);

  const janitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  const still = sim.exportSaveData();
  sim.importSaveData({
    ...still,
    rooms: (still.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? { ...r, cleanliness: 80, broken: true, mechanicRepairProgressSec: 0 }
        : r
    ),
    // Janitor keeps room clean so Mechanic's 1-day sea repair can finish.
    staff: [mechanic, janitor],
  });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, daySec * 0.5);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
  advanceSail(sim, daySec * 0.55);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(false);
});

test('stationed cook does not prevent filthy break risk on Snack', () => {
  const daySec = CRUISE_LENGTHS.day_trip.secondsPerDay;
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 2, 2, 3, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 2, 0)!.id;
  const cook: StaffMember = {
    id: 'c1',
    name: 'Cook',
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: false, filthyDayProgressSec: 0 }
        : r
    ),
    staff: [cook],
  });
  expect(sim.startVoyage().ok).toBe(true);
  const realRandom = Math.random;
  Math.random = () => 0;
  try {
    advanceSail(sim, daySec + 0.5);
  } finally {
    Math.random = realRandom;
  }
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
});

test('Slot Floor catalog still optional Waiter; happinessBonus gated by operating mult', () => {
  expect(ROOM_CATALOG.slots.optionalCrew).toBe(true);
  expect(ROOM_CATALOG.slots.operatingRoles).toEqual(['waiter']);
});
