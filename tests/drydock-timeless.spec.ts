import { expect, test } from '@playwright/test';
import { FILTHY_CLEANLINESS_THRESHOLD } from '@/sim/data/catalog';
import { PORT_CATALOG } from '@/sim/data/ports';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, StaffMember } from '@/sim/types';

test('drydock clean/repair runs while paused (speed 0) via hire — not tick', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    reputation: 100, // Tier 2+ unlocks Mechanic
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  // Crew cabin bunks = cells (need room for janitor + mechanic).
  expect(sim.placeZoneRect('staff_cabin', 5, 3, 7, 4, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    reputation: 100,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: FILTHY_CLEANLINESS_THRESHOLD, broken: true }
        : r
    ),
    staff: [],
  });
  sim.setSpeed(0);
  expect(sim.getSnapshot().speed).toBe(0);
  expect(sim.getSnapshot().timeFrozen).toBe(true);

  // Tick while paused must not clean.
  sim.tick(1);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(
    FILTHY_CLEANLINESS_THRESHOLD
  );
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);

  // Hire janitor while paused → instant clean (still broken without Mechanic).
  const hire = sim.hireStaff('janitor');
  expect(hire.ok).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.cleanliness).toBe(100);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(true);

  const hireM = sim.hireStaff('mechanic');
  expect(hireM.ok).toBe(true);
  expect(sim.getSnapshot().rooms.find((r) => r.id === snackId)!.broken).toBe(false);
  expect(sim.getSnapshot().speed).toBe(0);
});

test('drydock clock does not advance at any speed', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(sim.getSnapshot().phase).toBe('drydock');
  expect(sim.getSnapshot().timeOfDay).toBe(9);
  expect(sim.getSnapshot().timeFrozen).toBe(true);

  for (const speed of [0, 1, 2] as const) {
    sim.setSpeed(speed);
    for (let i = 0; i < 40; i++) sim.tick(0.25);
    expect(sim.getSnapshot().timeOfDay).toBe(9);
  }
});

test('returnToDrydock applies instant work with existing staff', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    selectedCruiseLength: 'day_trip',
    selectedRoute: [PORT_CATALOG[0].id],
    staff: [],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(1, 3, 0)!.id;

  const janitor: StaffMember = {
    id: 'j1',
    name: 'Jan',
    role: 'janitor',
    wagePerDay: 120,
    assignedRoomId: null,
    assignedRoomIds: [],
    activeRoomId: null,
    tipsEarned: 0,
  };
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
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === snackId
        ? { ...r, cleanliness: 100, broken: false }
        : r
    ),
    staff: [janitor, mechanic],
    selectedCruiseLength: 'day_trip',
    selectedRoute: [PORT_CATALOG[0].id],
  });

  expect(sim.startVoyage().ok).toBe(true);
  let guard = 0;
  while (sim.getSnapshot().phase === 'sailing' && guard < 80000) {
    const snap = sim.getSnapshot();
    if (snap.activeEvent) {
      const choice = snap.activeEvent.def.choices.find((c) => sim.isChoiceAvailable(c));
      if (choice) sim.resolveEventChoice(choice.id);
      else break;
    } else {
      sim.tick(0.25);
    }
    guard++;
  }
  expect(sim.getSnapshot().phase).toBe('docked');

  // Filthy broken at dock — staff already aboard.
  const live = (sim as unknown as { rooms: RoomInstance[] }).rooms.find((r) => r.id === snackId)!;
  live.cleanliness = FILTHY_CLEANLINESS_THRESHOLD;
  live.broken = true;

  sim.returnToDrydock();
  expect(sim.getSnapshot().phase).toBe('drydock');
  expect(sim.getSnapshot().timeFrozen).toBe(true);
  const room = sim.getSnapshot().rooms.find((r) => r.id === snackId)!;
  expect(room.cleanliness).toBe(100);
  expect(room.broken).toBe(false);
});
