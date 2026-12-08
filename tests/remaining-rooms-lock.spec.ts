import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import {
  FOOD_VENUE_IDS,
  isSpecialtyRestaurant,
} from '@/sim/data/foodVenues';
import { GameSim } from '@/sim/GameSim';
import {
  isJanitorEligibleRoom,
  isNeverDirtyRoom,
  ROLE_ELIGIBLE_ROOM_TYPES,
  roomGoesNonOpWhenFilthy,
  roomSpendStaffFactor,
} from '@/sim/staffing';
import type { RoomInstance, RoomTypeId, StaffMember } from '@/sim/types';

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

function baseUnlockSave(sim: GameSim) {
  return {
    ...sim.exportSaveData(),
    funds: 500000,
    reputation: 100,
    unlockedTech: [
      'unlock_pool',
      'unlock_buffet',
      'unlock_restaurant',
      'unlock_brig',
      'unlock_theater',
      'unlock_medbay',
    ],
    voyageNumber: 10,
    vesselClassId: 'mega_leviathan',
    hullWidth: 40,
    hullHeight: 16,
    deckCount: 2,
    staff: [],
  };
}

function dirtToBrokenOrNot(
  sim: GameSim,
  roomId: string,
  expectBroken: boolean
): void {
  expect(sim.placeRoom('bunk', 20, 1, 0).ok).toBe(true);
  const save = sim.exportSaveData();
  const rooms = save.rooms as RoomInstance[];
  sim.importSaveData({
    ...save,
    rooms: rooms.map((r) =>
      r.id === roomId ? { ...r, cleanliness: 5, broken: false } : r
    ),
    staff: [],
  });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, 2);
  const room = sim.getSnapshot().rooms.find((r) => r.id === roomId)!;
  expect(room.cleanliness).toBeLessThanOrEqual(4);
  expect(room.broken).toBe(expectBroken);
}

test('leisure pools: no ops roles; janitor dirt; stay open filthy', () => {
  for (const typeId of ['swimming_pool', 'square_pool', 'beach_pool'] as const) {
    const def = ROOM_CATALOG[typeId];
    expect(def.operatingRoles ?? []).toEqual([]);
    expect(def.optionalCrew).toBeFalsy();
    expect(isJanitorEligibleRoom({ typeId })).toBe(true);
    expect(roomGoesNonOpWhenFilthy(typeId)).toBe(false);
  }

  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData(baseUnlockSave(sim));
  expect(sim.placeZoneRect('swimming_pool', 1, 3, 3, 4, 0).ok).toBe(true);
  const id = sim.getRoomAt(1, 3, 0)!.id;
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(1);
  dirtToBrokenOrNot(sim, id, false);
});

test('Waterslide + FlowRider: no entertainer ops; janitor dirt; stay open filthy', () => {
  for (const typeId of ['waterslide', 'flowrider'] as const) {
    const def = ROOM_CATALOG[typeId];
    expect(def.operatingRoles ?? []).toEqual([]);
    expect(def.preferredRole).toBeUndefined();
    expect(ROLE_ELIGIBLE_ROOM_TYPES.entertainer).not.toContain(typeId);
    expect(isJanitorEligibleRoom({ typeId })).toBe(true);
    expect(roomGoesNonOpWhenFilthy(typeId)).toBe(false);
  }
});

test('Cabana: strict bartender coverage; filthy → non-op', () => {
  const def = ROOM_CATALOG.cabana;
  expect(def.operatingRoles).toEqual(['bartender']);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.unstaffedMultiplier).toBe(0);
  expect(roomGoesNonOpWhenFilthy('cabana')).toBe(true);

  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData(baseUnlockSave(sim));
  // 2×2 → ceil(4/4) = 1 bartender required.
  expect(sim.placeZoneRect('cabana', 2, 3, 3, 4, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 3, 0)!.id;
  expect(sim.getRoomAt(2, 3, 0)!.cells.length).toBe(4);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);
  expect(sim.computeRoomStaffingMap()[id].status).toBe('closed');

  const bartender: StaffMember = {
    id: 'b1',
    name: 'Bart',
    role: 'bartender',
    wagePerDay: 90,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  sim.importSaveData({ ...sim.exportSaveData(), staff: [bartender] });
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(1);

  dirtToBrokenOrNot(sim, id, true);
});

test('Food venues: strict coverage; waiter spend on specialty; filthy rules', () => {
  for (const typeId of FOOD_VENUE_IDS) {
    const def = ROOM_CATALOG[typeId];
    expect(def.strictCoverageThroughput).toBe(true);
    expect(def.unstaffedMultiplier).toBe(0);
    expect(def.comboRole).toBeFalsy();
    if (isSpecialtyRestaurant(typeId)) {
      expect(def.spendRoles).toEqual(['waiter']);
      expect(def.spendStaffBonus).toBe(1.12);
      expect(roomGoesNonOpWhenFilthy(typeId)).toBe(true);
    } else if (typeId === 'hot_dog_stand' || typeId === 'pizza_stand') {
      expect(roomGoesNonOpWhenFilthy(typeId)).toBe(false);
      expect(def.spendRoles).toBeFalsy();
    } else if (typeId === 'bar' || typeId === 'sushi_bar') {
      expect(roomGoesNonOpWhenFilthy(typeId)).toBe(true);
    }
  }
  expect(roomGoesNonOpWhenFilthy('snack')).toBe(false);
  expect(roomGoesNonOpWhenFilthy('cocktail_bar')).toBe(true);
  expect(roomGoesNonOpWhenFilthy('buffet')).toBe(true);

  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData(baseUnlockSave(sim));
  // 2×2 → ceil(4/4) = 1 kitchen crew required.
  expect(sim.placeZoneRect('steakhouse', 2, 2, 3, 3, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 2, 0)!.id;
  expect(sim.getRoomAt(2, 2, 0)!.cells.length).toBe(4);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);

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
  const waiter: StaffMember = {
    id: 'w1',
    name: 'Wait',
    role: 'waiter',
    wagePerDay: 70,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  sim.importSaveData({ ...sim.exportSaveData(), staff: [cook] });
  const cookOnly = sim.computeRoomStaffingMap()[id];
  expect(cookOnly.multiplier).toBe(1);
  expect(roomSpendStaffFactor('steakhouse', cookOnly)).toBe(1);

  sim.importSaveData({ ...sim.exportSaveData(), staff: [cook, waiter] });
  const withWaiter = sim.computeRoomStaffingMap()[id];
  expect(withWaiter.multiplier).toBe(1);
  expect(roomSpendStaffFactor('steakhouse', withWaiter)).toBe(1.12);

  dirtToBrokenOrNot(sim, id, true);
});

test('Changing room + hallway never dirty/broken; brig janitor dirt stays open; crew cabin spotless', () => {
  for (const typeId of ['changing_room', 'hallway', 'staff_cabin'] as RoomTypeId[]) {
    expect(isNeverDirtyRoom(typeId)).toBe(true);
    expect(isJanitorEligibleRoom({ typeId })).toBe(false);
    expect(roomGoesNonOpWhenFilthy(typeId)).toBe(false);
  }
  expect(isJanitorEligibleRoom({ typeId: 'brig' })).toBe(true);
  expect(roomGoesNonOpWhenFilthy('brig')).toBe(false);

  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData(baseUnlockSave(sim));
  expect(sim.placeZoneRect('changing_room', 1, 1, 2, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('hallway', 4, 1, 6, 1, 0).ok).toBe(true);
  expect(sim.placeZoneRect('brig', 8, 1, 9, 2, 0).ok).toBe(true);
  expect(sim.placeZoneRect('staff_cabin', 12, 1, 13, 2, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 16, 1, 0).ok).toBe(true);

  const save = sim.exportSaveData();
  const rooms = (save.rooms as RoomInstance[]).map((r) => ({
    ...r,
    cleanliness: 5,
    broken: false,
  }));
  sim.importSaveData({ ...save, rooms, staff: [] });
  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, 2);

  const snap = sim.getSnapshot().rooms;
  const changing = snap.find((r) => r.typeId === 'changing_room')!;
  const hall = snap.find((r) => r.typeId === 'hallway')!;
  const brig = snap.find((r) => r.typeId === 'brig')!;
  const crew = snap.find((r) => r.typeId === 'staff_cabin')!;
  expect(changing.cleanliness).toBe(100);
  expect(changing.broken).toBe(false);
  expect(hall.cleanliness).toBe(100);
  expect(hall.broken).toBe(false);
  expect(crew.cleanliness).toBe(100);
  expect(crew.broken).toBe(false);
  expect(brig.cleanliness).toBeLessThanOrEqual(4);
  expect(brig.broken).toBe(false);
});
