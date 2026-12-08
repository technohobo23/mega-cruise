import { expect, test } from '@playwright/test';
import { RANDOM_ROOM_BREAKDOWN_EVENT_ID } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance } from '@/sim/types';

test('random_room_breakdown stays in the pool and can fire more than once per voyage', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 400000,
    selectedCruiseLength: 'week_liner',
    unlockedCruiseLengths: ['day_trip', 'weekend', 'week_liner'],
    staff: [],
  });
  // Several breakable rooms so repeats can keep finding targets.
  expect(sim.placeZoneRect('snack', 1, 3, 2, 4, 0).ok).toBe(true);
  expect(sim.placeZoneRect('snack', 3, 3, 4, 4, 0).ok).toBe(true);
  expect(sim.placeZoneRect('slots', 5, 3, 7, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 8, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 1, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) => ({
      ...r,
      cleanliness: 90,
      broken: false,
    })),
    staff: [],
  });

  expect(sim.startVoyage().ok).toBe(true);
  // Force several picks on the open leg (default schedule is only 1–2).
  Object.assign(sim, { legEventCheckpoints: [0.12, 0.28, 0.44, 0.6, 0.76] });

  // Bias every roll toward the last weighted entry (breakdown is appended last).
  const origRandom = Math.random;
  Math.random = () => 0.999999;

  let breakdownFires = 0;
  let guard = 0;
  while (sim.getSnapshot().phase === 'sailing' && guard < 80000) {
    guard++;
    const snap = sim.getSnapshot();
    if (snap.activeEvent) {
      if (snap.activeEvent.def.id === RANDOM_ROOM_BREAKDOWN_EVENT_ID) {
        breakdownFires += 1;
      }
      const choiceId = snap.activeEvent.def.choices[0]?.id;
      expect(choiceId).toBeTruthy();
      sim.resolveEventChoice(choiceId!);
      continue;
    }
    sim.tick(0.25);
  }

  Math.random = origRandom;

  expect(breakdownFires).toBeGreaterThan(1);
  expect(sim.getSnapshot().rooms.filter((r) => r.broken).length).toBeGreaterThan(1);
});
