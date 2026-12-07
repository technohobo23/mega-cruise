import { expect, test } from '@playwright/test';
import { CABIN_IDEAL_CELLS, CABIN_SIZE_PENALTY, ROOM_CATALOG } from '@/sim/data/catalog';
import { GameSim } from '@/sim/GameSim';
import { getCabinSizeFit } from '@/sim/staffing';
import type { RoomInstance } from '@/sim/types';

function cabin(
  typeId: 'bunk' | 'cabin' | 'deluxe_cabin',
  cells: Array<{ x: number; y: number }>
): RoomInstance {
  return {
    id: `${typeId}-${cells.length}`,
    code: typeId.toUpperCase(),
    typeId,
    x: cells[0].x,
    y: cells[0].y,
    z: 0,
    cells,
    cleanliness: 100,
    broken: false,
  };
}

function cells(n: number): Array<{ x: number; y: number }> {
  return Array.from({ length: n }, (_, i) => ({ x: i, y: 0 }));
}

test('cabin ideal ranges are Single 1–4, Double 2–6, Deluxe 4–8', () => {
  expect(CABIN_IDEAL_CELLS.bunk).toEqual({ min: 1, max: 4 });
  expect(CABIN_IDEAL_CELLS.cabin).toEqual({ min: 2, max: 6 });
  expect(CABIN_IDEAL_CELLS.deluxe_cabin).toEqual({ min: 4, max: 8 });
  expect(CABIN_SIZE_PENALTY.undersizeSpendMult).toBe(0.5);
});

test('fit at inclusive range bounds is ideal with full spend', () => {
  const cases: Array<{ typeId: 'bunk' | 'cabin' | 'deluxe_cabin'; n: number }> = [
    { typeId: 'bunk', n: 1 },
    { typeId: 'bunk', n: 4 },
    { typeId: 'cabin', n: 2 },
    { typeId: 'cabin', n: 6 },
    { typeId: 'deluxe_cabin', n: 4 },
    { typeId: 'deluxe_cabin', n: 8 },
  ];
  for (const { typeId, n } of cases) {
    const fit = getCabinSizeFit(cabin(typeId, cells(n)));
    expect(fit?.fit, `${typeId}@${n}`).toBe('ideal');
    expect(fit?.spendMult, `${typeId}@${n}`).toBe(1);
    expect(fit?.fareMult, `${typeId}@${n}`).toBe(1);
    expect(fit?.happyDrag, `${typeId}@${n}`).toBe(0);
    expect(fit?.hint, `${typeId}@${n}`).toBeNull();
    expect(fit?.delta, `${typeId}@${n}`).toBe(0);
  }
});

test('in-range midpoints are ideal with full spend', () => {
  expect(getCabinSizeFit(cabin('bunk', cells(2)))?.fit).toBe('ideal');
  expect(getCabinSizeFit(cabin('cabin', cells(4)))?.spendMult).toBe(1);
  expect(getCabinSizeFit(cabin('deluxe_cabin', cells(6)))?.fit).toBe('ideal');
});

test('undersize keeps 50% spend in sim but soft hint hides penalty amounts', () => {
  // Double at 1 cell (< min 2)
  const doubleUnder = getCabinSizeFit(cabin('cabin', cells(1)));
  expect(doubleUnder?.fit).toBe('undersize');
  expect(doubleUnder?.delta).toBeLessThan(0);
  expect(doubleUnder?.spendMult).toBe(0.5);
  expect(ROOM_CATALOG.cabin.spendPerRoom).toBeGreaterThan(0);
  expect(doubleUnder?.hint).toContain('too small');
  expect(doubleUnder?.hint).toContain('prefer 2–6');
  expect(doubleUnder?.hint).not.toMatch(/%|happiness|spend −|fare −/i);

  // Deluxe below min 4
  for (const n of [1, 2, 3]) {
    const deluxeUnder = getCabinSizeFit(cabin('deluxe_cabin', cells(n)));
    expect(deluxeUnder?.fit).toBe('undersize');
    expect(deluxeUnder?.spendMult).toBe(0.5);
    expect(deluxeUnder?.hint).toContain('prefer 4–8');
    expect(deluxeUnder?.hint).toContain('too small');
    expect(deluxeUnder?.hint).not.toMatch(/%|happiness|spend −|fare −/i);
  }

  // Singles min = 1 → never undersize at 1 cell
  const singleIdeal = getCabinSizeFit(cabin('bunk', cells(1)));
  expect(singleIdeal?.fit).toBe('ideal');
  expect(singleIdeal?.spendMult).toBe(1);
});

test('oversize has no guest spend/happy/fare penalty and a soft not-ideal hint', () => {
  const cases: Array<{ typeId: 'bunk' | 'cabin' | 'deluxe_cabin'; n: number }> = [
    { typeId: 'bunk', n: 5 },
    { typeId: 'cabin', n: 7 },
    { typeId: 'deluxe_cabin', n: 9 },
  ];
  for (const { typeId, n } of cases) {
    const fit = getCabinSizeFit(cabin(typeId, cells(n)));
    expect(fit?.fit, `${typeId}@${n}`).toBe('oversize');
    expect(fit?.spendMult, `${typeId}@${n}`).toBe(1);
    expect(fit?.fareMult, `${typeId}@${n}`).toBe(1);
    expect(fit?.happyDrag, `${typeId}@${n}`).toBe(0);
    expect(fit?.hint, `${typeId}@${n}`).toContain('Not ideal');
    expect(fit?.hint, `${typeId}@${n}`).not.toMatch(/%|happiness|spend −|fare −/i);
    expect(fit?.delta, `${typeId}@${n}`).toBeGreaterThan(0);
  }
});

test('1×1 Single upgrades to Double then Deluxe regardless of minCells', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const single = cabin('bunk', [{ x: 1, y: 1 }]);
  expect(ROOM_CATALOG.cabin.minCells).toBeGreaterThan(1);
  expect(ROOM_CATALOG.deluxe_cabin.minCells).toBeGreaterThan(1);

  expect(
    sim.importSaveData({
      ...sim.exportSaveData(),
      funds: 100_000,
      vesselClassId: 'mega_leviathan',
      hullWidth: 30,
      hullHeight: 12,
      deckCount: 1,
      unlockedTech: ['unlock_cabin', 'unlock_deluxe_cabin'],
      rooms: [single],
      staff: [],
    })
  ).toBe(true);

  // Previously rejected: Double needs minCells 2, Deluxe needs 3.
  expect(sim.upgradeRoomZone(single.id, 'cabin')).toEqual({ ok: true });
  expect(sim.getSnapshot().rooms[0].typeId).toBe('cabin');
  expect(sim.getSnapshot().rooms[0].cells).toHaveLength(1);

  expect(sim.upgradeRoomZone(single.id, 'deluxe_cabin')).toEqual({ ok: true });
  expect(sim.getSnapshot().rooms[0].typeId).toBe('deluxe_cabin');
  expect(sim.getSnapshot().rooms[0].cells).toHaveLength(1);
});
