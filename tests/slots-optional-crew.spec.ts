import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { roomSpendStaffFactor } from '@/sim/staffing';
import type { StaffMember } from '@/sim/types';

function placeSlotsFloor(sim: GameSim): string {
  expect(sim.placeZoneRect('slots', 2, 3, 3, 3, 0).ok).toBe(true);
  return sim.getRoomAt(2, 3, 0)!.id;
}

test('Slot Floor catalog: full Fun unstaffed; waiter is optional spend only', () => {
  const def = ROOM_CATALOG.slots;
  expect(def.unstaffedMultiplier).toBe(1);
  expect(def.optionalCrew).toBe(true);
  expect(def.spendStaffBonus).toBeGreaterThan(1);
  expect(def.operatingRoles).toEqual(['waiter']);
});

test('unstaffed Slot Floor keeps 100% Fun multiplier and does not require crew fill', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, staff: [] });
  const id = placeSlotsFloor(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(1);
  expect(info.requiredStaffCount).toBe(0);
  expect(info.status).toBe('staffed');
  expect(info.label.toLowerCase()).toContain('self-serve');
  expect(roomSpendStaffFactor('slots', info)).toBe(1);
});

test('Waiter on Slot Floor bumps spend only — Fun multiplier stays at 100%', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, staff: [] });
  const id = placeSlotsFloor(sim);
  const waiter: StaffMember = {
    id: 'waiter-slots',
    name: 'Pat Waiter',
    role: 'waiter',
    wagePerDay: 70,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  sim.importSaveData({ ...sim.exportSaveData(), staff: [waiter] });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(1);
  expect(info.coveringStaffCount).toBeGreaterThan(0);
  expect(info.requiredStaffCount).toBe(0);
  expect(roomSpendStaffFactor('slots', info)).toBe(ROOM_CATALOG.slots.spendStaffBonus);
  expect(info.label.toLowerCase()).toContain('drink spend');
});

test('snack understaff math is unchanged by the slots optional-crew pass', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, staff: [] });
  expect(sim.placeZoneRect('snack', 2, 3, 4, 3, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(2, 3, 0)!.id;
  const info = sim.computeRoomStaffingMap()[snackId];
  expect(ROOM_CATALOG.snack.optionalCrew).toBeFalsy();
  expect(info.multiplier).toBe(ROOM_CATALOG.snack.unstaffedMultiplier);
  expect(info.status).toBe('understaffed');
  expect(info.requiredStaffCount).toBeGreaterThan(0);
});
