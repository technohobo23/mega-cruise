import { expect, test } from '@playwright/test';
import { FILTHY_CLEANLINESS_THRESHOLD } from '@/sim/data/catalog';
import { PORT_CATALOG } from '@/sim/data/ports';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance } from '@/sim/types';

function clearEvent(sim: GameSim): void {
  const event = sim.getSnapshot().activeEvent;
  if (!event) return;
  const choice = event.def.choices.find((c) => sim.isChoiceAvailable(c));
  if (choice) sim.resolveEventChoice(choice.id);
}

function advanceUntilDocked(sim: GameSim): void {
  let guard = 0;
  while (sim.getSnapshot().phase === 'sailing' && guard < 80000) {
    clearEvent(sim);
    if (sim.getSnapshot().phase !== 'sailing') break;
    if (sim.getSnapshot().activeEvent) break;
    sim.tick(0.25);
    guard++;
  }
}

test('returnToDrydock keeps filthy broken with zero staff (no silent tidy)', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({
    ...sim.exportSaveData(),
    funds: 300000,
    staff: [],
    selectedCruiseLength: 'day_trip',
    selectedRoute: [PORT_CATALOG[0].id],
  });
  expect(sim.placeZoneRect('snack', 1, 3, 3, 4, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 8, 1, 0).ok).toBe(true);
  const id = sim.getRoomAt(1, 3, 0)!.id;

  const save = sim.exportSaveData();
  sim.importSaveData({
    ...save,
    rooms: (save.rooms as RoomInstance[]).map((r) =>
      r.id === id
        ? {
            ...r,
            cleanliness: FILTHY_CLEANLINESS_THRESHOLD,
            broken: true,
            mechanicRepairProgressSec: 0,
          }
        : r
    ),
    staff: [],
    selectedCruiseLength: 'day_trip',
    selectedRoute: [PORT_CATALOG[0].id],
  });

  expect(sim.startVoyage().ok).toBe(true);
  advanceUntilDocked(sim);
  expect(sim.getSnapshot().phase).toBe('docked');

  const docked = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(docked.broken).toBe(true);
  expect(docked.cleanliness).toBeLessThanOrEqual(FILTHY_CLEANLINESS_THRESHOLD);

  sim.returnToDrydock();
  expect(sim.getSnapshot().phase).toBe('drydock');
  const afterReturn = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(afterReturn.broken).toBe(true);
  expect(afterReturn.cleanliness).toBe(docked.cleanliness);

  // Zero staff drydock tick still does nothing.
  sim.setSpeed(1);
  sim.tick(0.25);
  const afterTick = sim.getSnapshot().rooms.find((r) => r.id === id)!;
  expect(afterTick.broken).toBe(true);
  expect(afterTick.cleanliness).toBe(docked.cleanliness);
});
