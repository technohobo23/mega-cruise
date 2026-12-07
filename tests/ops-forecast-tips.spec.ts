import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';

/** Meter copy that must stay on center ops tips only — not Voyage Forecast / debrief. */
const METER_TIP_RE =
  /food service|entertainment looks|no entertainment|hygiene looks|hygiene was|no open food|no ship head|heads clean|fun zones|slot floor/i;

test('voyage forecast omits Food/Entertainment/Hygiene meter tips', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, reputation: 40 });

  // Cabins only — center tips are nonexistent; forecast must not duplicate meter warns.
  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 3, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 4, 1, 0).ok).toBe(true);

  let snap = sim.getSnapshot();
  expect(snap.opsSatisfaction.food.tier).toBe('nonexistent');
  expect(snap.opsSatisfaction.entertainment.tier).toBe('nonexistent');
  expect(snap.opsSatisfaction.hygiene.tier).toBe('nonexistent');

  for (const w of snap.projectedPL.warnings) {
    expect(w).not.toMatch(METER_TIP_RE);
    expect(w).not.toMatch(/handles\s+\d+\s+of\s+\d+/i);
    expect(w).not.toMatch(/Heads serve\s+\d+\s+of\s+\d+/i);
    expect(w).not.toMatch(/\d+\s+of\s+\d+\s+guests/i);
  }

  // Non-meter warnings (understaffing / cabin fit) can still appear when relevant.
  expect(sim.placeRoom('snack', 2, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 6, 1, 0).ok).toBe(true);
  snap = sim.getSnapshot();
  for (const w of snap.projectedPL.warnings) {
    expect(w).not.toMatch(METER_TIP_RE);
  }
});

test('end-of-voyage debrief omits Food/Entertainment/Hygiene meter lines', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, reputation: 40 });

  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 3, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 4, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('snack', 2, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 6, 1, 0).ok).toBe(true);

  expect(sim.startVoyage().ok).toBe(true);
  sim.returnToDockNow();

  const summary = sim.getSnapshot().lastSummary;
  expect(summary).toBeTruthy();
  for (const line of summary!.diagnosis) {
    expect(line).not.toMatch(METER_TIP_RE);
    expect(line).not.toMatch(/food service was/i);
    expect(line).not.toMatch(/looked thin this cruise/i);
  }
});
