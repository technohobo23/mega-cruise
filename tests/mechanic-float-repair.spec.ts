import { expect, test } from '@playwright/test';
import { FILTHY_CLEANLINESS_THRESHOLD } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

function advanceSail(sim: GameSim, seconds: number): void {
  let sailed = 0;
  let guard = 0;
  while (sailed < seconds - 1e-6 && guard < 20000) {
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

test('unassigned Mechanic floats — repairs clean event-break in a room they were not locked to', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 400000,
    reputation: 100,
    vesselClassId: 'mega_leviathan',
    hullWidth: 30,
    hullHeight: 12,
    deckCount: 1,
    unlockedTech: ['unlock_buffet', 'unlock_restaurant', 'smart_manager'],
    smartManagerEnabled: true,
    staff: [],
  });
  expect(sim.placeZoneRect('buffet', 2, 2, 3, 3, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 6, 2, 8, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 12, 1, 0).ok).toBe(true);
  const buffetId = sim.getRoomAt(2, 2, 0)!.id;
  const snackId = sim.getRoomAt(6, 2, 0)!.id;

  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) => {
      if (r.id === buffetId) return { ...r, cleanliness: 100, broken: false };
      // Clean event-break on snack — Mechanic must float here (not voyage-locked to buffet).
      if (r.id === snackId) {
        return {
          ...r,
          cleanliness: FILTHY_CLEANLINESS_THRESHOLD + 20,
          broken: true,
        };
      }
      return r;
    }),
    staff: [mechanic],
    smartManagerEnabled: true,
    unlockedTech: ['unlock_buffet', 'unlock_restaurant', 'smart_manager'],
  });

  expect(sim.startVoyage().ok).toBe(true);
  // Mechanics must not receive a voyage lock.
  const staffing = sim.computeRoomStaffingMap();
  expect(staffing[buffetId].dirtCovered).toBe(false);
  expect(staffing[snackId].dirtCovered).toBe(false);

  advanceSail(sim, 2);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(false);
  expect(sim.getSnapshot().rooms.find((r) => r.id === buffetId)!.broken).toBe(false);
});

test('Mechanic never counts as dirt coverage even when active in a room', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 200000,
    unlockedTech: ['unlock_buffet'],
    staff: [],
  });
  expect(sim.placeZoneRect('buffet', 2, 2, 3, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(2, 2, 0)!.id;
  const mechanic: StaffMember = {
    id: 'm1',
    name: 'Mac',
    role: 'mechanic',
    wagePerDay: 300,
    assignedRoomId: id,
    assignedRoomIds: [id],
    activeRoomId: id,
    tipsEarned: 0,
  };
  sim.importSaveData({ ...sim.exportSaveData(), staff: [mechanic] });
  expect(sim.startVoyage().ok).toBe(true);
  expect(sim.computeRoomStaffingMap()[id].dirtCovered).toBe(false);
});
