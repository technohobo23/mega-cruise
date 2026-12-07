import { expect, test } from '@playwright/test';
import { CABIN_DIRT_PENALTY, ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import {
  cabinDirtHappyDrag,
  cabinDirtSpendMult,
  sumCabinDirtHappyDrag,
} from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

test('cabin dirt helpers: spotless = no Happy drag / full spend; filthy = full penalties', () => {
  expect(cabinDirtHappyDrag(100)).toBe(0);
  expect(cabinDirtHappyDrag(0)).toBe(CABIN_DIRT_PENALTY.happyDragAtFilthy);
  expect(cabinDirtHappyDrag(50)).toBeCloseTo(CABIN_DIRT_PENALTY.happyDragAtFilthy * 0.5, 8);

  expect(cabinDirtSpendMult(100)).toBe(1);
  expect(cabinDirtSpendMult(0)).toBe(CABIN_DIRT_PENALTY.spendAtFilthy);
  expect(cabinDirtSpendMult(50)).toBeCloseTo(
    CABIN_DIRT_PENALTY.spendAtFilthy + (1 - CABIN_DIRT_PENALTY.spendAtFilthy) * 0.5,
    8
  );
});

test('Singles can sail without HK; dirt swing still applies', () => {
  expect(ROOM_CATALOG.bunk.preferredRole).toBe('housekeeping');
  expect(ROOM_CATALOG.bunk.operatingRoles ?? []).toEqual([]);
  expect(ROOM_CATALOG.bunk.servePerCell).toBe(0);
});

test('filthy occupied Singles drag Happy harder than spotless covered ones', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, staff: [] });
  for (let x = 1; x <= 4; x++) {
    expect(sim.placeRoom('bunk', x, 1, 0).ok).toBe(true);
  }
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;
  const cabinIds = [1, 2, 3, 4].map((x) => sim.getRoomAt(x, 1, 0)!.id);

  // Feed guests so Fed does not tank Happy on its own.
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
      } satisfies StaffMember,
      {
        id: 'cook-2',
        name: 'Cook2',
        role: 'short_order_cook',
        wagePerDay: 80,
        assignedRoomId: snackId,
        assignedRoomIds: [snackId],
        activeRoomId: snackId,
        tipsEarned: 0,
      } satisfies StaffMember,
    ],
  });

  const dirty = sim.exportSaveData();
  const dirtyRooms = dirty.rooms as RoomInstance[];
  sim.importSaveData({
    ...dirty,
    rooms: dirtyRooms.map((r) =>
      cabinIds.includes(r.id) ? { ...r, cleanliness: 0, broken: false } : r
    ),
  });

  expect(sumCabinDirtHappyDrag(sim.getSnapshot().rooms, 4)).toBe(
    Math.min(CABIN_DIRT_PENALTY.shipHappyCap, 4 * CABIN_DIRT_PENALTY.happyDragAtFilthy)
  );

  expect(sim.startVoyage().ok).toBe(true);
  // Warm Happy toward target under filthy cabins.
  for (let i = 0; i < 40; i++) {
    const snap = sim.getSnapshot();
    if (snap.activeEvent) sim.resolveEventChoice(snap.activeEvent.def.choices[0].id);
    else sim.tick(0.25);
  }
  const filthyHappy = sim.getSnapshot().stats.happiness;

  // Reset to spotless + HK covering all Singles.
  const fresh = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  fresh.importSaveData({ ...fresh.exportSaveData(), funds: 300000, staff: [] });
  for (let x = 1; x <= 4; x++) {
    expect(fresh.placeRoom('bunk', x, 1, 0).ok).toBe(true);
  }
  expect(fresh.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const snack2 = fresh.getRoomAt(1, 3, 0)!.id;
  const bunkIds = [1, 2, 3, 4].map((x) => fresh.getRoomAt(x, 1, 0)!.id);
  fresh.importSaveData({
    ...fresh.exportSaveData(),
    staff: [
      {
        id: 'cook-1',
        name: 'Cook',
        role: 'short_order_cook',
        wagePerDay: 80,
        assignedRoomId: snack2,
        assignedRoomIds: [snack2],
        activeRoomId: snack2,
        tipsEarned: 0,
      },
      {
        id: 'cook-2',
        name: 'Cook2',
        role: 'short_order_cook',
        wagePerDay: 80,
        assignedRoomId: snack2,
        assignedRoomIds: [snack2],
        activeRoomId: snack2,
        tipsEarned: 0,
      },
      {
        id: 'hk-1',
        name: 'HK',
        role: 'housekeeping',
        wagePerDay: 140,
        assignedRoomId: bunkIds[0],
        assignedRoomIds: bunkIds,
        activeRoomId: bunkIds[0],
        tipsEarned: 0,
      },
    ],
  });
  expect(sumCabinDirtHappyDrag(fresh.getSnapshot().rooms, 4)).toBe(0);
  expect(fresh.startVoyage().ok).toBe(true);
  for (let i = 0; i < 40; i++) {
    const snap = fresh.getSnapshot();
    if (snap.activeEvent) fresh.resolveEventChoice(snap.activeEvent.def.choices[0].id);
    else fresh.tick(0.25);
  }
  const cleanHappy = fresh.getSnapshot().stats.happiness;

  expect(filthyHappy).toBeLessThan(cleanHappy - 5);
});

test('filthy Single cabin earn less onboard spend than spotless', () => {
  const measureFundsDelta = (cleanliness: number) => {
    const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    sim.importSaveData({ ...sim.exportSaveData(), funds: 300000, staff: [] });
    expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
    const bunkId = sim.getRoomAt(1, 1, 0)!.id;
    const save = sim.exportSaveData();
    const rooms = save.rooms as RoomInstance[];
    // Keep HK assigned in both runs so wage/upkeep match; only cleanliness differs.
    sim.importSaveData({
      ...save,
      rooms: rooms.map((r) => (r.id === bunkId ? { ...r, cleanliness, broken: false } : r)),
      staff: [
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
      ],
    });
    expect(sim.startVoyage().ok).toBe(true);
    const before = sim.getSnapshot().funds;
    // Short window: filthy stays near 0; covered spotless stays near 100 (HK climb).
    for (let i = 0; i < 8; i++) {
      const snap = sim.getSnapshot();
      if (snap.activeEvent) sim.resolveEventChoice(snap.activeEvent.def.choices[0].id);
      else sim.tick(0.25);
    }
    return sim.getSnapshot().funds - before;
  };

  const filthyDelta = measureFundsDelta(0);
  const cleanDelta = measureFundsDelta(100);
  expect(cleanDelta).toBeGreaterThan(filthyDelta);
  // Cabin spend floor is 0.25; allow slack for HK climb on the filthy room + shared costs.
  expect(filthyDelta / cleanDelta).toBeLessThan(0.55);
  expect(cabinDirtSpendMult(0) / cabinDirtSpendMult(100)).toBe(CABIN_DIRT_PENALTY.spendAtFilthy);
});
