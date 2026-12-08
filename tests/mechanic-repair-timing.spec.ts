import { expect, test } from '@playwright/test';
import {
  CRUISE_LENGTHS,
  EVENT_BREAK_CURVE_SAMPLES,
  FILTHY_CLEANLINESS_THRESHOLD,
  eventBreakChance,
  mechanicDensity,
} from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

const DAY_SEC = CRUISE_LENGTHS.weekend.secondsPerDay;

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 40000) {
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

test('event-break curve: Mechanics÷decks (exact samples)', () => {
  expect(mechanicDensity(0, 2)).toBe(0);
  expect(mechanicDensity(1, 2)).toBe(0.5);
  expect(mechanicDensity(2, 1)).toBe(2);
  expect(mechanicDensity(1, 0)).toBe(1); // decks floored at 1

  expect(eventBreakChance(0)).toBe(1);
  expect(eventBreakChance(0.5)).toBeCloseTo(1 / 2.25, 6);
  expect(eventBreakChance(1)).toBeCloseTo(0.25, 6);
  expect(eventBreakChance(2)).toBeCloseTo(1 / 9, 6);
  expect(eventBreakChance(3)).toBeCloseTo(1 / 16, 6);

  expect(EVENT_BREAK_CURVE_SAMPLES.map((s) => s.density)).toEqual([0, 0.5, 1, 1.5, 2, 3]);
});

test('drydock: assigned cleaner instant-cleans; Mechanic instant-repairs clean broken; no staff = nothing', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  const cabinId = sim.getRoomAt(8, 1, 0)!.id;
  sim.setSpeed(1);

  // No staff → nothing.
  let save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: 20, broken: true }
        : r.id === cabinId
          ? { ...r, cleanliness: 30, broken: false }
          : r
    ),
    staff: [],
  });
  sim.setSpeed(1);
  sim.tick(0.25);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(20);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === cabinId)!.cleanliness).toBe(30);

  const janitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: snackId,
    assignedRoomIds: [snackId],
    activeRoomId: snackId,
    tipsEarned: 0,
  };
  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };

  // Assigned janitor alone: instant clean, still broken until Mechanic.
  save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: true }
        : r
    ),
    staff: [janitor],
  });
  sim.setSpeed(1);
  sim.tick(0.25);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(100);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);

  // Mechanic aboard: instant repair now that clean.
  save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    staff: [janitor, mechanic],
  });
  sim.setSpeed(1);
  sim.tick(0.25);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(false);
});

test('at sea: clean broken takes 1 voyage-day with Mechanic; filthy broken waits for clean', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    selectedCruiseLength: 'weekend',
    unlockedCruiseLengths: ['day_trip', 'weekend'],
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(1, 3, 0)!.id;
  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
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

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? {
            ...r,
            cleanliness: FILTHY_CLEANLINESS_THRESHOLD,
            broken: true,
            mechanicRepairProgressSec: 0,
          }
        : r
    ),
    // No janitor: stays filthy → Mechanic cannot start repair.
    staff: [mechanic],
  });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, DAY_SEC + 1);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);

  const mid = sim.exportSaveData();
  sim.importSaveData({
    ...mid,
    rooms: (mid.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? { ...r, cleanliness: 80, broken: true, mechanicRepairProgressSec: 0 }
        : r
    ),
    // Janitor coverage keeps room clean so 1-day sea repair can finish.
    staff: [mechanic, janitor],
  });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, DAY_SEC * 0.9);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(true);
  advanceSail(sim, DAY_SEC * 0.2);
  expect(sim.getSnapshot().rooms.find((r) => r.id === id)!.broken).toBe(false);
});

test('snapshot exposes Mechanics÷decks event-break prevention for UI', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    deckCount: 2,
    staff: [
      {
        id: 'm1',
        name: 'Mac',
        role: 'mechanic',
        wagePerDay: 300,
        assignedRoomId: null,
        assignedRoomIds: [],
        activeRoomId: null,
        tipsEarned: 0,
      },
    ],
  });
  const ebp = sim.getSnapshot().eventBreakPrevention;
  expect(ebp.measure).toBe('mechanics_per_deck');
  expect(ebp.mechanics).toBe(1);
  expect(ebp.decks).toBe(2);
  expect(ebp.density).toBe(0.5);
  expect(ebp.chance).toBeCloseTo(eventBreakChance(0.5), 6);
  expect(ebp.curve.length).toBeGreaterThanOrEqual(4);
});
