import { expect, test } from '@playwright/test';
import { CRUISE_LENGTHS, ROOM_CATALOG } from '@/sim/data/catalog';

/**
 * Day Tripper → Bait Bay (home-port), ideal inside cabin, spotless, self-serve:
 *   voyageSec = day_trip.secondsPerDay = 24 (1 stop)
 *   onboard ≈ spendPerRoom × 1 × 24 / 26   (per_room: flat room stream, not × capacity)
 * Targets match room ticket = capacity × baseFare.
 */
const DAY_TRIP_SEC = CRUISE_LENGTHS.day_trip.secondsPerDay;
const SPEND_DENOM = 26;

function voyageOnboard(spendPerRoom: number): number {
  return (spendPerRoom * DAY_TRIP_SEC) / SPEND_DENOM;
}

test('cabin spendPerRoom is a flat per-room rate calibrated to Day Trip ticket', () => {
  expect(DAY_TRIP_SEC).toBe(24);

  const cases = [
    { id: 'bunk' as const, ticket: 180 },
    { id: 'cabin' as const, ticket: 520 },
    { id: 'deluxe_cabin' as const, ticket: 960 },
  ];

  for (const { id, ticket } of cases) {
    const def = ROOM_CATALOG[id];
    expect(def.countMode).toBe('per_room');
    expect(def.capacity * (def.baseFare ?? 0)).toBe(ticket);
    // spendPerRoom ≈ ticket × 26/24 so one ideal Day Trip yields ~ticket onboard.
    expect(def.spendPerRoom).toBeCloseTo((ticket * SPEND_DENOM) / DAY_TRIP_SEC, 0);
    expect(voyageOnboard(def.spendPerRoom)).toBeCloseTo(ticket, 0);
  }
});
