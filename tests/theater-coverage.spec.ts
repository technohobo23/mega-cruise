import { expect, test } from '@playwright/test';
import { CRUISE_LENGTHS, DIRT_FULL_SWING, ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { roomSpendStaffFactor } from '@/sim/staffing';
import type { RoomInstance, StaffMember } from '@/sim/types';

const DAY_SEC = CRUISE_LENGTHS.day_trip.secondsPerDay;

/** Show lounge → Grand Theater on 4×4 → ceil(16/5) = 4 entertainers required. */
function placeTheater4x4(sim: GameSim): string {
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 500000,
    reputation: 100,
    unlockedTech: ['unlock_theater'],
    voyageNumber: 8,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    staff: [],
  });
  expect(sim.placeZoneRect('show_lounge', 1, 1, 4, 4, 0).ok).toBe(true);
  const room = sim.getRoomAt(1, 1, 0)!;
  expect(room.cells.length).toBe(16);
  expect(sim.upgradeRoomZone(room.id, 'theater')).toEqual({ ok: true });
  const theater = sim.getRoomAt(1, 1, 0)!;
  expect(theater.typeId).toBe('theater');
  expect(theater.cells.length).toBe(16);
  return theater.id;
}

function entertainer(id: string, roomId: string): StaffMember {
  return {
    id,
    name: `Entertainer ${id}`,
    role: 'entertainer',
    wagePerDay: 120,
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

test('Grand Theater catalog: strict entertainer Fun; Bartender optional show-bar spend', () => {
  const def = ROOM_CATALOG.theater;
  expect(def.unstaffedMultiplier).toBe(0);
  expect(def.strictCoverageThroughput).toBe(true);
  expect(def.operatingRoles).toEqual(['entertainer']);
  expect(def.spendRoles).toEqual(['bartender']);
  expect(def.spendStaffBonus).toBe(ROOM_CATALOG.slots.spendStaffBonus);
  expect(def.comboRole).toBeFalsy();
  expect(def.cellsPerStaff).toBe(5);
});

test('0 entertainers → 0% Fun (CLOSED)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeTheater4x4(sim);
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(4);
  expect(info.coveringStaffCount).toBe(0);
  expect(info.multiplier).toBe(0);
  expect(info.status).toBe('closed');
});

test('2 of 4 entertainers → exactly 50% Fun (no bartender Fun inflate)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeTheater4x4(sim);
  sim.importSaveData({
    ...sim.exportSaveData(),
    staff: [
      entertainer('e1', id),
      entertainer('e2', id),
      {
        id: 'bar-1',
        name: 'Bar',
        role: 'bartender',
        wagePerDay: 90,
        assignedRoomId: id,
        assignedRoomIds: [id],
        activeRoomId: id,
        tipsEarned: 0,
      },
    ],
  });
  const info = sim.computeRoomStaffingMap()[id];
  expect(info.requiredStaffCount).toBe(4);
  expect(info.coveringStaffCount).toBe(2);
  expect(info.multiplier).toBe(0.5);
  expect(info.status).toBe('understaffed');
  expect(info.spendCoveringStaffCount).toBeGreaterThan(0);
  expect(roomSpendStaffFactor('theater', info)).toBe(ROOM_CATALOG.theater.spendStaffBonus);
});

test('Bartender on Theater bumps spend only — Fun stays entertainer coverage', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeTheater4x4(sim);
  const bartender: StaffMember = {
    id: 'bar-1',
    name: 'Bar',
    role: 'bartender',
    wagePerDay: 90,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };

  sim.importSaveData({ ...sim.exportSaveData(), staff: [bartender] });
  const barOnly = sim.computeRoomStaffingMap()[id];
  expect(barOnly.multiplier).toBe(0);
  expect(barOnly.status).toBe('closed');
  expect(barOnly.spendCoveringStaffCount).toBeGreaterThan(0);

  const crew = [
    entertainer('e1', id),
    entertainer('e2', id),
    entertainer('e3', id),
    entertainer('e4', id),
    bartender,
  ];
  sim.importSaveData({ ...sim.exportSaveData(), staff: crew });
  const full = sim.computeRoomStaffingMap()[id];
  expect(full.multiplier).toBe(1);
  expect(full.coveringStaffCount).toBe(4);
  expect(roomSpendStaffFactor('theater', full)).toBe(ROOM_CATALOG.theater.spendStaffBonus);
  expect(full.label.toLowerCase()).toContain('drink spend');
});

test('uncovered filthy theater goes non-op (broken) after one voyage day', () => {
  expect(DIRT_FULL_SWING).toBe(100);
  expect(DAY_SEC).toBe(24);

  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const id = placeTheater4x4(sim);
  // Need a cabin so the voyage can board guests.
  expect(sim.placeRoom('bunk', 6, 1, 0).ok).toBe(true);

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
  // From cleanliness 5, uncovered swing hits ≤4 then breaks well before a full day.
  advanceSail(sim, 2);
  const theater = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(theater.cleanliness).toBeLessThanOrEqual(4);
  expect(theater.broken).toBe(true);
  expect(sim.computeRoomStaffingMap()[id].multiplier).toBe(0);
  expect(sim.computeRoomStaffingMap()[id].status).toBe('closed');
});
