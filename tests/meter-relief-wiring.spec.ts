import { expect, test } from '@playwright/test';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { structuralMeterRates } from '@/sim/opsSatisfaction';
import type { RoomEnvInfo, RoomInstance, RoomStaffingInfo } from '@/sim/types';

function room(
  id: string,
  typeId: RoomInstance['typeId'],
  cells: { x: number; y: number }[]
): RoomInstance {
  return {
    id,
    code: id.toUpperCase(),
    typeId,
    x: cells[0].x,
    y: cells[0].y,
    z: 0,
    cells,
    cleanliness: 100,
    broken: false,
  };
}

function staffing(rooms: RoomInstance[], mult = 1): Record<string, RoomStaffingInfo> {
  const out: Record<string, RoomStaffingInfo> = {};
  for (const r of rooms) {
    out[r.id] = {
      roomId: r.id,
      status: 'staffed',
      multiplier: mult,
      rawCapacity: r.cells.length,
      effectiveCapacity: r.cells.length,
      requiredStaffCount: 0,
      coveringStaffCount: 0,
      label: 'Staffed',
    };
  }
  return out;
}

function env(rooms: RoomInstance[]): Record<string, RoomEnvInfo> {
  const out: Record<string, RoomEnvInfo> = {};
  for (const r of rooms) {
    out[r.id] = {
      roomId: r.id,
      hasOceanView: false,
      oceanViewScore: 0,
      fareViewBonusPct: 0,
      noiseDb: 0,
      isNoisy: false,
      hygieneScore: r.cleanliness,
      isSmelly: false,
    };
  }
  return out;
}

test('same-category rooms with different relief move Fed/Fun differently', () => {
  // Snack hungerRelief 2.6 vs buffet 4.8 — same footprint/serve/staff → buffet feeds more.
  expect(ROOM_CATALOG.buffet.hungerRelief).toBeGreaterThan(ROOM_CATALOG.snack.hungerRelief);
  const cells = [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 3, y: 1 },
    { x: 4, y: 1 },
  ];
  const snackOnly = [room('snack', 'snack', cells)];
  const buffetOnly = [room('buffet', 'buffet', cells)];
  const base = { demandPassengers: 8, chaosRating: 1 };

  const snackRates = structuralMeterRates({
    rooms: snackOnly,
    staffing: staffing(snackOnly),
    roomEnv: env(snackOnly),
    ...base,
  });
  const buffetRates = structuralMeterRates({
    rooms: buffetOnly,
    staffing: staffing(buffetOnly),
    roomEnv: env(buffetOnly),
    ...base,
  });
  expect(buffetRates.foodRatio).toBeGreaterThan(snackRates.foodRatio);
  expect(buffetRates.hungerRate).toBeGreaterThan(snackRates.hungerRate);

  // Slots boredomRelief 2.9 vs show_lounge 3.8 — show raises Fun more at equal throughput.
  expect(ROOM_CATALOG.show_lounge.boredomRelief).toBeGreaterThan(ROOM_CATALOG.slots.boredomRelief);
  const funCells = [
    { x: 1, y: 2 },
    { x: 2, y: 2 },
    { x: 3, y: 2 },
    { x: 4, y: 2 },
  ];
  const slotsOnly = [room('slots', 'slots', funCells)];
  const showOnly = [room('show', 'show_lounge', funCells)];
  const slotsRates = structuralMeterRates({
    rooms: slotsOnly,
    staffing: staffing(slotsOnly),
    roomEnv: env(slotsOnly),
    ...base,
  });
  const showRates = structuralMeterRates({
    rooms: showOnly,
    staffing: staffing(showOnly),
    roomEnv: env(showOnly),
    ...base,
  });
  expect(showRates.funRatio).toBeGreaterThan(slotsRates.funRatio);
  expect(showRates.boredomRate).toBeGreaterThan(slotsRates.boredomRate);
});

test('bars raise Fed via hungerRelief (not only Fun)', () => {
  expect(ROOM_CATALOG.cocktail_bar.hungerRelief).toBeGreaterThan(0);
  expect(ROOM_CATALOG.cocktail_bar.boredomRelief).toBeGreaterThan(0);
  const cells = [
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 3, y: 1 },
    { x: 4, y: 1 },
  ];
  const bar = [room('bar', 'cocktail_bar', cells)];
  const rates = structuralMeterRates({
    rooms: bar,
    staffing: staffing(bar),
    roomEnv: env(bar),
    demandPassengers: 8,
    chaosRating: 1,
  });
  expect(rates.foodRatio).toBeGreaterThan(0);
  expect(rates.funRatio).toBeGreaterThan(0);
});
