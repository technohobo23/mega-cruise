import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { StaffMember } from '@/sim/types';

/** Snack → Seafood Buffet on 3×2 → ceil(6/4) = 2 short order cooks required. */
function placeBuffet3x2(sim: GameSim): string {
  // Grant buffet tech + Tier-2 unlock (2★ / party vessel) via save.
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    reputation: 100,
    unlockedTech: ['unlock_buffet'],
    voyageNumber: 2,
    vesselClassId: 'party_ferry',
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 3, 0)!;
  expect(sim.upgradeRoomZone(room.id, 'buffet')).toEqual({ ok: true });
  const buffet = sim.getRoomAt(1, 3, 0)!;
  expect(buffet.typeId).toBe('buffet');
  expect(buffet.cells.length).toBe(6);
  return buffet.id;
}

function cook(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Cook ${id}`,
    role: 'short_order_cook',
    wagePerDay: 80,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

test('Seafood Buffet catalog: strict cook coverage; janitor not required for Fed', () => {
  const def = ROOM_CATALOG.buffet;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.optionalCrew).toBeFalsy();
  expect(def.operatingRoles).toEqual(['short_order_cook']);
  expect(def.cellsPerStaff).toBe(4);
  expect(def.preferredRole).toBe('short_order_cook');
});

test('0 cooks → 0% Fed (CLOSED); no unstaffed buffet floor', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeBuffet3x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 of 2 cooks → exactly 50% Fed (proportional only)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeBuffet3x2(sim);
  sim.importSaveData({ ...sim.exportSaveData(), staff: [cook('c1', id)] });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(1);
  expect(info.multiplier).toBe(0.5);
  expect(info.status).toBe('understaffed');
});

test('2 of 2 cooks → 100% Fed; janitor alone does not open the buffet', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeBuffet3x2(sim);

  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [
      {
        id: 'jan-1',
        name: 'Jan',
        role: 'janitor',
        wagePerDay: 70,
        assignedRoomId: id,
        assignedRoomIds: [id],
        activeRoomId: id,
        tipsEarned: 0,
      },
    ],
  });
  const janOnly = sim.computeRoomStaffingMap()[id];
  expect(janOnly.multiplier).toBe(0);
  expect(janOnly.status).toBe('closed');

  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [cook('c1', id), cook('c2', id)],
  });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.coveringStaffCount).toBe(2);
  expect(full.multiplier).toBe(1);
  expect(full.status).toBe('staffed');
});
