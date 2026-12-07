import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { StaffMember } from '@/sim/types';

/** Mike's 3×2 lounge → ceil(6/5) = 2 entertainers required. */
function placeShowLounge3x2(sim: GameSim): string {
  expect(sim.placeZoneRect('show_lounge', 1, 3, 3, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 3, 0)!;
  expect(room.cells.length).toBe(6);
  return room.id;
}

function entertainer(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Entertainer ${id}`,
    role: 'entertainer',
    wagePerDay: 90,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

test('Show Lounge catalog: no soft floor; strict coverage throughput', () => {
  const def = ROOM_CATALOG.show_lounge;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.optionalCrew).toBeFalsy();
  expect(def.operatingRoles).toEqual(['entertainer']);
  expect(def.cellsPerStaff).toBe(5);
});

test('0 entertainers → 0% Fun (CLOSED); no recorded-loop floor', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeShowLounge3x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 of 2 entertainers → exactly 50% Fun (proportional only)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeShowLounge3x2(sim);
  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [entertainer('e1', id)],
  });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(1);
  expect(info.multiplier).toBe(0.5);
  expect(info.status).toBe('understaffed');
});

test('2 of 2 entertainers → 100% Fun; no hands-on inflate above coverage', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, staff: [] });
  const id = placeShowLounge3x2(sim);
  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [entertainer('e1', id), entertainer('e2', id)],
  });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(2);
  expect(info.multiplier).toBe(1);
  expect(info.status).toBe('staffed');
});
