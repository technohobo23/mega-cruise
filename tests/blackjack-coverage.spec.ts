import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { roomSpendStaffFactor } from '@/sim/staffing';
import type { StaffMember } from '@/sim/types';

/** Slots → Blackjack on 3×2 → ceil(6/4) = 2 dealers required. */
function placeBlackjack3x2(sim: GameSim): string {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    reputation: 100,
    unlockedTech: ['unlock_blackjack'],
    voyageNumber: 2,
    vesselClassId: 'party_ferry',
    staff: [],
  });
  expect(sim.placeZoneRect('slots', 1, 3, 3, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 3, 0)!;
  expect(sim.upgradeRoomZone(room.id, 'blackjack')).toEqual({ ok: true });
  const bj = sim.getRoomAt(1, 3, 0)!;
  expect(bj.typeId).toBe('blackjack');
  expect(bj.cells.length).toBe(6);
  return bj.id;
}

function dealer(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Dealer ${id}`,
    role: 'dealer',
    wagePerDay: 100,
    assignedRoomId: roomId,
    assignedRoomIds: [roomId],
    activeRoomId: roomId,
    tipsEarned: 0,
  };
}

test('Blackjack catalog: strict dealer Fun; Waiter optional drink spend', () => {
  const def = ROOM_CATALOG.blackjack;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.optionalCrew).toBeFalsy();
  expect(def.operatingRoles).toEqual(['dealer']);
  expect(def.spendRoles).toEqual(['waiter']);
  expect(def.spendStaffBonus).toBe(ROOM_CATALOG.slots.spendStaffBonus);
  expect(def.cellsPerStaff).toBe(4);
  expect(def.preferredRole).toBe('dealer');
});

test('0 dealers → 0% Fun (CLOSED)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeBlackjack3x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 of 2 dealers → exactly 50% Fun (proportional only; no hands-on inflate)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeBlackjack3x2(sim);
  sim.importSaveData({ ...sim.exportSaveData(), staff: [dealer('d1', id)] });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(2);
  expect(info.coveringStaffCount).toBe(1);
  expect(info.multiplier).toBe(0.5);
  expect(info.status).toBe('understaffed');
});

test('2 of 2 dealers → 100%; janitor alone does not open blackjack', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeBlackjack3x2(sim);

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
    staff: [dealer('d1', id), dealer('d2', id)],
  });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.coveringStaffCount).toBe(2);
  expect(full.multiplier).toBe(1);
  expect(full.status).toBe('staffed');
  expect(roomSpendStaffFactor('blackjack', full)).toBe(1);
});

test('Waiter on Blackjack bumps spend only — Fun stays dealer coverage', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeBlackjack3x2(sim);
  const waiter: StaffMember = {
    id: 'waiter-bj',
    name: 'Pat Waiter',
    role: 'waiter',
    wagePerDay: 70,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };

  // Waiter alone does not open tables.
  sim.importSaveData({ ...sim.exportSaveData(), staff: [waiter] });
  const waiterOnly = sim.computeRoomStaffingMap()[id];
  expect(waiterOnly.multiplier).toBe(0);
  expect(waiterOnly.status).toBe('closed');
  expect(waiterOnly.spendCoveringStaffCount).toBeGreaterThan(0);

  // Full dealers + Waiter: Fun 100%, spend bonus 1.12.
  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [dealer('d1', id), dealer('d2', id), waiter],
  });
  const withWaiter = sim.computeRoomStaffingMap()[id];
  expect(withWaiter.multiplier).toBe(1);
  expect(withWaiter.coveringStaffCount).toBe(2);
  expect(withWaiter.spendCoveringStaffCount).toBeGreaterThan(0);
  expect(roomSpendStaffFactor('blackjack', withWaiter)).toBe(ROOM_CATALOG.blackjack.spendStaffBonus);
  expect(withWaiter.label.toLowerCase()).toContain('drink spend');
});
