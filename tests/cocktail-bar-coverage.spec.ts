import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { StaffMember } from '@/sim/types';

/** Upgrade snack → cocktail on a 3×2 footprint → ceil(6/4) = 2 bartenders required. */
function placeCocktail3x2(sim: GameSim): string {
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 3, 0)!;
  expect(sim.upgradeRoomZone(room.id, 'cocktail_bar')).toEqual({ ok: true });
  const cocktail = sim.getRoomAt(1, 3, 0)!;
  expect(cocktail.typeId).toBe('cocktail_bar');
  expect(cocktail.cells.length).toBe(6);
  return cocktail.id;
}

function bartender(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Bartender ${id}`,
    role: 'bartender',
    wagePerDay: 90,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

test('Cocktail Bar catalog: strict bartender coverage; janitor not required for serve', () => {
  const def = ROOM_CATALOG.cocktail_bar;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.optionalCrew).toBeFalsy();
  expect(def.operatingRoles).toEqual(['bartender']);
  expect(def.cellsPerStaff).toBe(4);
  expect(def.preferredRole).toBe('bartender');
});

test('0 bartenders → 0% throughput (CLOSED); no unstaffed cocktail floor', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeCocktail3x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 of 2 bartenders → exactly 50% (proportional only)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeCocktail3x2(sim);
  sim.importSaveData({ ...sim.exportSaveData(), staff: [bartender('b1', id)] });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(1);
  expect(info.multiplier).toBe(0.5);
  expect(info.status).toBe('understaffed');
});

test('2 of 2 bartenders → 100%; janitor alone does not open the cocktail bar', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeCocktail3x2(sim);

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
    staff: [bartender('b1', id), bartender('b2', id)],
  });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.requiredStaffCount).toBe(2);
  expect(full.coveringStaffCount).toBe(2);
  expect(full.multiplier).toBe(1);
  expect(full.status).toBe('staffed');
});
