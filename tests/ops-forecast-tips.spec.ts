import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';
import {
  opsFoodDiagnosisLine,
  opsForecastWarning,
  type OpsSatisfactionTier,
} from '@/sim/opsSatisfaction';

test('ops forecast warnings stay qualitative (no X of Y guests)', () => {
  const tiers: OpsSatisfactionTier[] = ['nonexistent', 'lacking', 'sufficient', 'abundant'];
  for (const tier of tiers) {
    for (const kind of ['food', 'entertainment', 'hygiene'] as const) {
      const warn = opsForecastWarning(kind, tier);
      if (tier === 'sufficient' || tier === 'abundant') {
        expect(warn).toBeNull();
      } else {
        expect(warn).toBeTruthy();
        expect(warn!).not.toMatch(/\d+\s+of\s+\d+/);
        expect(warn!.toLowerCase()).not.toContain('guests');
      }
    }
    expect(opsFoodDiagnosisLine(tier)).not.toMatch(/\d+\s+of\s+\d+/);
  }
});

test('voyage forecast food/hygiene/entertainment warns share tip tiers', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 200000, reputation: 40 });

  // Cabins only — Food / Hygiene / Entertainment should be nonexistent on tip + forecast.
  expect(sim.placeRoom('bunk', 2, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 3, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('bunk', 4, 1, 0).ok).toBe(true);

  let snap = sim.getSnapshot();
  expect(snap.opsSatisfaction.food.tier).toBe('nonexistent');
  expect(snap.projectedPL.warnings).toContainEqual(
    opsForecastWarning('food', 'nonexistent')
  );
  expect(snap.projectedPL.warnings).toContainEqual(
    opsForecastWarning('hygiene', snap.opsSatisfaction.hygiene.tier)
  );

  // Add snack + toilet + stationed cook; tip and forecast food lines must still agree.
  expect(sim.placeRoom('snack', 2, 3, 0).ok).toBe(true);
  expect(sim.placeRoom('toilet', 6, 1, 0).ok).toBe(true);
  const snackId = sim.getRoomAt(2, 3, 0)!.id;
  const saved = sim.exportSaveData();
  sim.importSaveData({
    ...saved,
    staff: [
      {
        id: 'cook-1',
        name: 'Cook',
        role: 'short_order_cook',
        wagePerDay: 80,
        assignedRoomId: snackId,
        assignedRoomIds: [snackId],
        activeRoomId: snackId,
        tipsEarned: 0,
      },
    ],
  });

  snap = sim.getSnapshot();
  const foodWarn = opsForecastWarning('food', snap.opsSatisfaction.food.tier);
  const hygieneWarn = opsForecastWarning('hygiene', snap.opsSatisfaction.hygiene.tier);
  const funWarn = opsForecastWarning('entertainment', snap.opsSatisfaction.entertainment.tier);

  if (foodWarn) expect(snap.projectedPL.warnings).toContainEqual(foodWarn);
  else expect(snap.projectedPL.warnings.some((w) => w.toLowerCase().includes('food'))).toBe(false);

  if (hygieneWarn) expect(snap.projectedPL.warnings).toContainEqual(hygieneWarn);
  if (funWarn) {
    // Fun warn is lower priority and may be dropped once the warn list is full.
    expect(
      snap.projectedPL.warnings.includes(funWarn) || snap.projectedPL.warnings.length >= 3
    ).toBe(true);
  }

  for (const w of snap.projectedPL.warnings) {
    expect(w).not.toMatch(/handles\s+\d+\s+of\s+\d+/i);
    expect(w).not.toMatch(/Heads serve\s+\d+\s+of\s+\d+/i);
    expect(w).not.toMatch(/\d+\s+of\s+\d+\s+guests/i);
  }
});
