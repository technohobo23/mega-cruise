import { expect, test } from '@playwright/test';
import { CABIN_IDEAL_CELLS, CABIN_SIZE_PENALTY, ROOM_CATALOG } from '@/sim/data/catalog';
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

test('undersize (below min) takes flat 50% spend and speaks the ideal range', () => {
  // Double at 1 cell (< min 2)
  const doubleUnder = getCabinSizeFit(cabin('cabin', cells(1)));
  expect(doubleUnder?.fit).toBe('undersize');
  expect(doubleUnder?.delta).toBeLessThan(0);
  expect(doubleUnder?.spendMult).toBe(0.5);
  expect(ROOM_CATALOG.cabin.spendPerRoom).toBeGreaterThan(0);
  expect(doubleUnder?.hint).toContain('cabin spend −50%');
  expect(doubleUnder?.hint).toContain('ideal 2–6');

  // Deluxe below min 4
  for (const n of [1, 2, 3]) {
    const deluxeUnder = getCabinSizeFit(cabin('deluxe_cabin', cells(n)));
    expect(deluxeUnder?.fit).toBe('undersize');
    expect(deluxeUnder?.spendMult).toBe(0.5);
    expect(deluxeUnder?.hint).toContain('ideal 4–8');
    expect(deluxeUnder?.hint).toContain('cabin spend −50%');
  }

  // Singles min = 1 → never undersize at 1 cell
  const singleIdeal = getCabinSizeFit(cabin('bunk', cells(1)));
  expect(singleIdeal?.fit).toBe('ideal');
  expect(singleIdeal?.spendMult).toBe(1);
});

test('oversize (above max) has no guest spend/happy/fare penalty and no odd-size hint', () => {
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
    expect(fit?.hint, `${typeId}@${n}`).toBeNull();
    expect(fit?.delta, `${typeId}@${n}`).toBeGreaterThan(0);
  }
});
