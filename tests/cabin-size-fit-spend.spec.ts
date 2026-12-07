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

test('undersize cabins take a flat 50% onboard spend mult; singles never undersize at 1 cell', () => {
  expect(CABIN_IDEAL_CELLS.bunk).toBe(1);
  expect(CABIN_IDEAL_CELLS.cabin).toBe(2);
  expect(CABIN_IDEAL_CELLS.deluxe_cabin).toBe(3);
  expect(CABIN_SIZE_PENALTY.undersizeSpendMult).toBe(0.5);

  const singleIdeal = getCabinSizeFit(cabin('bunk', cells(1)));
  expect(singleIdeal?.fit).toBe('ideal');
  expect(singleIdeal?.spendMult).toBe(1);

  // Double at 1 cell (< ideal 2) → undersize spend 0.5
  const doubleUnder = getCabinSizeFit(cabin('cabin', cells(1)));
  expect(doubleUnder?.fit).toBe('off');
  expect(doubleUnder?.delta).toBeLessThan(0);
  expect(doubleUnder?.spendMult).toBe(0.5);
  expect(ROOM_CATALOG.cabin.spendPerRoom).toBeGreaterThan(0);
  expect(doubleUnder?.hint).toContain('cabin spend −50%');

  // Deluxe at 1 or 2 cells (< ideal 3) → same flat undersize spend
  for (const n of [1, 2]) {
    const deluxeUnder = getCabinSizeFit(cabin('deluxe_cabin', cells(n)));
    expect(deluxeUnder?.delta).toBeLessThan(0);
    expect(deluxeUnder?.spendMult).toBe(0.5);
    expect(deluxeUnder?.hint).toContain('cabin spend −50%');
  }
});

test('oversize cabin spend still uses soft per-cell drain, not the undersize flat', () => {
  const oversize = getCabinSizeFit(cabin('cabin', cells(4))); // ideal 2 → +2
  expect(oversize?.delta).toBeGreaterThan(0);
  const expected = Math.max(
    CABIN_SIZE_PENALTY.spendMultFloor,
    1 - 2 * CABIN_SIZE_PENALTY.spendMultPerCellOff
  );
  expect(oversize?.spendMult).toBeCloseTo(expected, 5);
  expect(oversize?.spendMult).toBeGreaterThan(CABIN_SIZE_PENALTY.undersizeSpendMult);
});
