import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { isJanitorEligibleRoom } from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

/** 2×2 Medbay → ceil(4/4) = 1 medic required. */
function placeMedbay2x2(sim: GameSim): string {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    reputation: 100,
    unlockedTech: ['unlock_medbay'],
    voyageNumber: 8,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    staff: [],
  });
  expect(sim.placeZoneRect('medbay', 1, 3, 2, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 3, 0)!;
  expect(room.typeId).toBe('medbay');
  expect(room.cells.length).toBe(4);
  return room.id;
}

function medic(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Medic ${id}`,
    role: 'medic',
    wagePerDay: 160,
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

test('Medbay catalog: strict medic Health coverage; janitor-eligible for dirt', () => {
  const def = ROOM_CATALOG.medbay;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.operatingRoles).toEqual(['medic']);
  expect(def.cellsPerStaff).toBe(4);
  expect(isJanitorEligibleRoom({ typeId: 'medbay' })).toBe(true);
});

test('0 medics → 0% Health (CLOSED)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMedbay2x2(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(1);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('1 medic → 100% Health; janitor alone does not open Medbay', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMedbay2x2(sim);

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

  sim.importSaveData({ ...sim.exportSaveData(), staff: [medic('m1', id)] });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.requiredStaffCount).toBe(1);
  expect(full.coveringStaffCount).toBe(1);
  expect(full.multiplier).toBe(1);
  expect(full.status).toBe('staffed');
});

test('uncovered filthy Medbay stays open until a filthy-day break roll', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeMedbay2x2(sim);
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
  // Filth never auto-closes — still needs medic for Health, but not broken yet.
  expect(room.broken).toBe(false);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);
  expect(sim.computeRoomStaffingMap()[id].status).toBe('closed');
});
