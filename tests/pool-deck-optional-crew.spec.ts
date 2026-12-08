import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import {
  isJanitorEligibleRoom,
  ROLE_ELIGIBLE_ROOM_TYPES,
  roomSpendStaffFactor,
} from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

function placePoolDeck(sim: GameSim): string {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    reputation: 100,
    unlockedTech: ['unlock_pool'],
    voyageNumber: 4,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    staff: [],
  });
  expect(sim.placeZoneRect('pool', 2, 3, 5, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(2, 3, 0)!;
  expect(room.typeId).toBe('pool');
  return room.id;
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

test('Pool Deck catalog: full Fun unstaffed; waiter optional spend; no bartender ops', () => {
  const def = ROOM_CATALOG.pool;
  expect(def.unstaffedMultiplier).toBe(1);
  expect(def.optionalCrew).toBe(true);
  expect(def.spendStaffBonus).toBe(1.12);
  expect(def.operatingRoles).toEqual(['waiter']);
  expect(def.preferredRole).toBe('waiter');
  expect(ROLE_ELIGIBLE_ROOM_TYPES.waiter).toContain('pool');
  expect(ROLE_ELIGIBLE_ROOM_TYPES.bartender).not.toContain('pool');
  expect(isJanitorEligibleRoom({ typeId: 'pool' })).toBe(true);
});

test('unstaffed Pool Deck keeps 100% Fun and does not require crew fill', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placePoolDeck(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.multiplier).toBe(1);
  expect(info.requiredStaffCount).toBe(0);
  expect(info.status).toBe('staffed');
  expect(info.label.toLowerCase()).toContain('self-serve');
  expect(roomSpendStaffFactor('pool', info)).toBe(1);
});

test('Waiter on Pool Deck bumps spend only — Fun stays at 100%', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placePoolDeck(sim);
  const waiter: StaffMember = {
    id: 'waiter-pool',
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
  expect(roomSpendStaffFactor('pool', info)).toBe(ROOM_CATALOG.pool.spendStaffBonus);
  expect(info.label.toLowerCase()).toContain('drink spend');
});

test('bartender alone does not staff Pool Deck; filthy uncovered deck stays operational', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placePoolDeck(sim);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);

  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [
      {
        id: 'bar-1',
        name: 'Bart',
        role: 'bartender',
        wagePerDay: 90,
        assignedRoomId: id,
        assignedRoomIds: [id],
        activeRoomId: id,
        tipsEarned: 0,
      },
    ],
  });
  const bartOnly = sim.computeRoomStaffingMap()[id];
  expect(bartOnly.coveringStaffCount).toBe(0);
  expect(bartOnly.multiplier).toBe(1);
  expect(roomSpendStaffFactor('pool', bartOnly)).toBe(1);

  const save = sim.exportSaveData();
  const rooms = save.rooms as RoomInstance[];
  sim.importSaveData({
    ...save,
    rooms: rooms.map((r) =>
      r.id === id ? { ...r, cleanliness: 5, broken: false } : r
    ),
    staff: [],
  });

  expect(sim.startVoyage().ok).toBe(true);
  advanceSail(sim, 2);
  const room = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(room.cleanliness).toBeLessThanOrEqual(4);
  expect(room.broken).toBe(false);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(1);
});
