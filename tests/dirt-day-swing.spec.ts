import { expect, test } from '@playwright/test';
import { CRUISE_LENGTHS, DIRT_FULL_SWING, ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

const DAY_SEC = CRUISE_LENGTHS.day_trip.secondsPerDay;
/** Stay under the first leg event checkpoint (~34%) so event cleanliness deltas don't skew the swing. */
const SAMPLE_SEC = 6;
const EXPECTED_DELTA = (DIRT_FULL_SWING / DAY_SEC) * SAMPLE_SEC; // 25 on Day Tripper

/** Advance until `seconds` of sailing sim-time have applied (event resolves don't count). */
function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 5000) {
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

test('dirt swing constant matches one voyage-day full range', () => {
  expect(DIRT_FULL_SWING).toBe(100);
  expect(DAY_SEC).toBe(24);
  expect(EXPECTED_DELTA).toBeCloseTo(25, 8);
  expect(ROOM_CATALOG.snack.strictCoverageThroughput).toBe(true);
});

test('uncovered toilet / cabin / snack fall at one-day swing rate', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, staff: [] });
  expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('toilet', 3, 1, 4, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const bunkId = sim.getRoomAt(1, 1, 0)!.id;
  const toiletId = sim.getRoomAt(3, 1, 0)!.id;
  const snackId = sim.getRoomAt(1, 3, 0)!.id;

  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, SAMPLE_SEC);
  const rooms = Object.fromEntries(sim.getSnapshot().rooms.map((r) => [r.id, r]));
  for (const id of [bunkId, toiletId, snackId]) {
    expect(rooms[id].cleanliness).toBeCloseTo(100 - EXPECTED_DELTA, 0);
  }
});

test('janitor / HK coverage climbs at one-day swing rate', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, staff: [] });
  expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('toilet', 3, 1, 4, 1, 0).ok).toBe(true);
  const bunkId = sim.getRoomAt(1, 1, 0)!.id;
  const toiletId = sim.getRoomAt(3, 1, 0)!.id;

  const staff: StaffMember[] = [
    {
      id: 'hk-1',
      name: 'HK',
      role: 'housekeeping',
      wagePerDay: 140,
      assignedRoomId: bunkId,
      assignedRoomIds: [bunkId],
      activeRoomId: bunkId,
      tipsEarned: 0,
    },
    {
      id: 'jan-1',
      name: 'Jan',
      role: 'janitor',
      wagePerDay: 120,
      assignedRoomId: toiletId,
      assignedRoomIds: [toiletId],
      activeRoomId: toiletId,
      tipsEarned: 0,
    },
  ];
  sim.importSaveData({ ...sim.exportSaveData(), staff });
  const dirty = sim.exportSaveData();
  const dirtyRooms = dirty.rooms as RoomInstance[];
  sim.importSaveData({
    ...dirty,
    rooms: dirtyRooms.map((r) =>
      r.id === bunkId || r.id === toiletId ? { ...r, cleanliness: 0, broken: false } : r
    ),
  });

  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, SAMPLE_SEC);
  const rooms = Object.fromEntries(sim.getSnapshot().rooms.map((r) => [r.id, r]));
  expect(rooms[bunkId].cleanliness).toBeCloseTo(EXPECTED_DELTA, 0);
  expect(rooms[toiletId].cleanliness).toBeCloseTo(EXPECTED_DELTA, 0);
});

test('snack with cook but no janitor still dirties; Fed mult stays cook coverage', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, staff: [] });
  expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  sim.importSaveData({
    ...sim.exportSaveData(),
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
    ],
  });

  expect(sim.computeRoomStaffingMap()[snackId].multiplier).toBe(0.5);
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, SAMPLE_SEC);
  const snack = sim.getSnapshot().rooms.find((r) => r.id === snackId)!;
  expect(snack.cleanliness).toBeCloseTo(100 - EXPECTED_DELTA, 0);
  expect(sim.computeRoomStaffingMap()[snackId].multiplier).toBe(0.5);
});
