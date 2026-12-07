import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';
import { ROOM_CATALOG } from '@/sim/data/catalog';

function blankSim() {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100_000, rooms: [], staff: [] });
  return sim;
}

test('undo retains exactly ten completed moves and ignores rejected and unchanged actions', () => {
  const sim = blankSim();
  for (let i = 0; i < 11; i++) {
    expect(sim.placeRoom('bunk', i % 10, 1 + Math.floor(i / 10), 0).ok).toBe(true);
    expect(sim.placeRoom('bunk', -1, 1, 0).ok).toBe(false);
    expect(sim.rotateRoom('missing').ok).toBe(false);
    sim.withBuildAction(() => {});
  }
  for (let i = 0; i < 10; i++) expect(sim.undoBuildAction()).toEqual({ ok: true });
  expect(sim.getRooms()).toHaveLength(1);
  expect(sim.getRoomAt(0, 1, 0)?.typeId).toBe('bunk');
  expect(sim.getSnapshot().funds).toBe(100_000 - ROOM_CATALOG.bunk.cost);
  expect(sim.undoBuildAction()).toEqual({ ok: false, message: 'No build moves to undo.' });
  expect(sim.placeRoom('bunk', 2, 3, 0).ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toHaveLength(1);
});

test('nested blueprint edits and multi-room demolition each undo as one move', () => {
  const sim = blankSim();
  sim.withBuildAction(() => {
    expect(sim.placeZoneRect('bunk', 0, 1, 1, 2, 0).ok).toBe(true);
    expect(sim.placeRoomCells('toilet', [{ x: 5, y: 1 }, { x: 5, y: 2 }], 0).ok).toBe(true);
  });
  const placed = structuredClone(sim.getRooms());
  const funds = sim.getSnapshot().funds;
  expect(placed).toHaveLength(2);
  sim.beginBuildAction();
  expect(sim.removeRoom(0, 1, 0).ok).toBe(true);
  expect(sim.removeRoom(5, 1, 0).ok).toBe(true);
  sim.endBuildAction();
  expect(sim.getRooms()).toHaveLength(0);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toEqual(placed);
  expect(sim.getSnapshot().funds).toBe(funds);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toHaveLength(0);
  expect(sim.getSnapshot().funds).toBe(100_000);
  expect(sim.undoBuildAction().ok).toBe(false);
});

test('undo restores replaced hallway carpet, expanded zones and furniture rotations', () => {
  const sim = blankSim();
  expect(sim.placeZoneRect('hallway', 0, 1, 4, 2, 0).ok).toBe(true);
  const carpet = structuredClone(sim.getRooms());
  const funds = sim.getSnapshot().funds;
  expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
  const room = structuredClone(sim.getRoomAt(1, 1, 0)!);
  expect(sim.placeZoneRect('bunk', 1, 1, 2, 2, 0, false, { x: 1, y: 1 }).ok).toBe(true);
  const expanded = structuredClone(sim.getRooms());
  expect(sim.rotateFurniture(room.id, 2, 2).ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toEqual(expanded);
  expect(sim.rotateRoomContents(room.id).ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toEqual(expanded);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRoomAt(1, 1, 0)).toEqual(room);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRooms()).toEqual(carpet);
  expect(sim.getSnapshot().funds).toBe(funds);
});

test('undo reverses construction milestones while preserving later loans', () => {
  const sim = blankSim();
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  const funds = sim.getSnapshot().funds;
  const reputation = sim.getSnapshot().reputation;
  expect(sim.placeRoom('snack', 4, 1, 0).ok).toBe(true);
  expect(sim.exportSaveData().completedMilestones).toContain('ms_first_build');
  const beforeLoan = sim.getSnapshot().funds;
  expect(sim.takeLoan('starter_loan').ok).toBe(true);
  const loanProceeds = sim.getSnapshot().funds - beforeLoan;
  const debt = sim.getSnapshot().debtBalance;
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getSnapshot().funds).toBe(funds + loanProceeds);
  expect(sim.getSnapshot().debtBalance).toBe(debt);
  expect(sim.getSnapshot().reputation).toBe(reputation + 3);
  expect(sim.exportSaveData().completedMilestones).not.toContain('ms_first_build');
  expect(sim.placeRoom('snack', 4, 1, 0).ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getSnapshot().funds).toBe(funds + loanProceeds);
});

test('undo demolition restores crew stations and preserves tips and maintenance', () => {
  const sim = blankSim();
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  const room = structuredClone(sim.getRoomAt(0, 1, 0)!);
  sim.importSaveData({ ...sim.exportSaveData(), staff: [{ id: 'staff-1', name: 'Pat', role: 'housekeeping',
    wagePerDay: 30, tipsEarned: 12, assignedRoomId: room.id, assignedRoomIds: [room.id], activeRoomId: room.id }] });
  expect(sim.removeRoom(0, 1, 0).ok).toBe(true);
  expect(sim.getSnapshot().staff[0].assignedRoomIds).toEqual([]);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRoomAt(0, 1, 0)).toEqual(room);
  expect(sim.getSnapshot().staff[0]).toMatchObject({ tipsEarned: 12,
    assignedRoomId: room.id, assignedRoomIds: [room.id], activeRoomId: room.id });
  expect(sim.rotateRoom(room.id).ok).toBe(true);
  sim.getRoomAt(0, 1, 0)!.cleanliness = 75;
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRoomAt(0, 1, 0)!.cleanliness).toBe(75);
});

test('undo refuses an unaffordable refund reversal without losing its history entry', () => {
  const sim = blankSim();
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  sim.importSaveData({ ...sim.exportSaveData(), funds: 0 });
  expect(sim.removeRoom(0, 1, 0).ok).toBe(true);
  // Spend salvage independently of the build history.
  (sim as unknown as { funds: number }).funds = 0;
  expect(sim.undoBuildAction().ok).toBe(false);
  expect(sim.getRooms()).toHaveLength(0);
  expect(sim.takeLoan('starter_loan').ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(true);
  expect(sim.getRoomAt(0, 1, 0)?.typeId).toBe('bunk');
});

test('undo history resets across save import, hull changes and voyages', () => {
  const sim = blankSim();
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  sim.importSaveData(sim.exportSaveData());
  expect(sim.undoBuildAction().ok).toBe(false);
  expect(sim.rotateRoom(sim.getRooms()[0].id).ok).toBe(true);
  expect(sim.stampVesselDeck().ok).toBe(true);
  expect(sim.undoBuildAction().ok).toBe(false);
  expect(sim.rotateRoom(sim.getRooms()[0].id).ok).toBe(true);
  expect(sim.startVoyage().ok).toBe(true);
  expect(sim.undoBuildAction()).toEqual({ ok: false, message: 'Return to Drydock to undo build moves.' });
  sim.returnToDockNow();
  sim.returnToDrydock();
  expect(sim.undoBuildAction().ok).toBe(false);
});
