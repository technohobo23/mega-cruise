import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { roomSpendStaffFactor } from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

/** Snack → Buffet → Michelin on 3×2 → ceil(6/4) = 2 chefs required. */
function placeMichelin3x2(sim: GameSim): string {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 500000,
    reputation: 100,
    unlockedTech: ['unlock_buffet', 'unlock_restaurant'],
    voyageNumber: 8,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const snack = sim.getRoomAt(1, 3, 0)!;
  expect(sim.upgradeRoomZone(snack.id, 'buffet')).toEqual({ ok: true });
  expect(sim.upgradeRoomZone(snack.id, 'restaurant')).toEqual({ ok: true });
  const michelin = sim.getRoomAt(1, 3, 0)!;
  expect(michelin.typeId).toBe('restaurant');
  expect(michelin.cells.length).toBe(6);
  return michelin.id;
}

function chef(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Chef ${id}`,
    role: 'chef',
    wagePerDay: 140,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

function waiter(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Waiter ${id}`,
    role: 'waiter',
    wagePerDay: 70,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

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

test('Michelin catalog: strict chef Fed; Waiter optional spend; no combo Fun inflate', () => {
  const def = ROOM_CATALOG.restaurant;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.operatingRoles).toEqual(['chef']);
  expect(def.spendRoles).toEqual(['waiter']);
  expect(def.spendStaffBonus).toBe(ROOM_CATALOG.slots.spendStaffBonus);
  expect(def.comboRole).toBeFalsy();
  expect(def.cellsPerStaff).toBe(4);
});

test('0 chefs → 0% Fed (CLOSED)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMichelin3x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 of 2 chefs → exactly 50% Fed; Waiter does not inflate Fed', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMichelin3x2(sim);
  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [chef('c1', id), waiter('w1', id)],
  });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(1);
  expect(info.multiplier).toBe(0.5);
  expect(info.spendCoveringStaffCount).toBeGreaterThan(0);
  expect(roomSpendStaffFactor('restaurant', info)).toBe(ROOM_CATALOG.restaurant.spendStaffBonus);
});

test('Waiter alone does not open Michelin; 2 chefs → 100% Fed + spend bump', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMichelin3x2(sim);

  sim.importSaveData({ ...sim.exportSaveData(), staff: [waiter('w1', id)] });
  const waiterOnly = sim.computeRoomStaffingMap()[id];
  expect(waiterOnly.multiplier).toBe(0);
  expect(waiterOnly.status).toBe('closed');

  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [chef('c1', id), chef('c2', id), waiter('w1', id)],
  });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.multiplier).toBe(1);
  expect(full.coveringStaffCount).toBe(2);
  expect(roomSpendStaffFactor('restaurant', full)).toBe(ROOM_CATALOG.restaurant.spendStaffBonus);
  expect(full.label.toLowerCase()).toContain('service spend');
});

test('uncovered filthy Michelin stays open until a filthy-day break roll', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMichelin3x2(sim);
  expect(sim.placeRoom('bunk', 6, 1, 0).ok).toBe(true);

  const save = sim.exportSaveData();
  const rooms = save.rooms as RoomInstance[];
  sim.importSaveData({
    ...save,
    rooms: rooms.map((r) =>
      r.id === id ? { ...r, cleanliness: 5, broken: false, filthyDayProgressSec: 0 } : r
    ),
    staff: [],
  });

  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, 2);
  const room = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(room.cleanliness).toBeLessThanOrEqual(4);
  expect(room.broken).toBe(false);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);
  expect(sim.computeRoomStaffingMap()[id].status).toBe('closed');
});
