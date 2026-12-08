import type { RoomDef, RoomInstance } from '@/sim/types';

/**
 * Maps catalog relief (hunger/boredom/health) × room throughput into the same
 * serve-units the meter ratio curves were tuned against.
 * ~0.35 ≈ old snack food weight 0.9 / snack.hungerRelief 2.6
 *       ≈ 1 / slots.boredomRelief 2.9 for fun-room parity on a starter slots floor.
 */
export const METER_RELIEF_SCALE = 0.35;

/** Cleanliness efficiency shared by live meters and ops tips. */
export function roomCleanEfficiency(cleanliness: number): number {
  return 0.45 + (cleanliness / 100) * 0.55;
}

/**
 * Operating throughput for one room: cells × servePerCell × clean × staff mult.
 * Broken / zero-serve / closed (staffMult ≤ 0) → 0.
 */
export function roomMeterThroughput(
  room: RoomInstance,
  def: RoomDef,
  staffMult: number
): number {
  if (room.broken || def.servePerCell <= 0 || staffMult <= 0) return 0;
  return (
    room.cells.length *
    def.servePerCell *
    roomCleanEfficiency(room.cleanliness) *
    staffMult
  );
}

export interface MeterServeTotals {
  foodServe: number;
  funServe: number;
  healthServe: number;
}

/**
 * Each operating room adds Fed/Fun/Health from its own catalog relief × throughput.
 * Bars (hungerRelief > 0) raise Fed; rooms may also contribute across meters
 * (e.g. cocktail boredom → Fun). Negative healthRelief reduces Health serve.
 */
export function accumulateRoomMeterServe(
  totals: MeterServeTotals,
  room: RoomInstance,
  def: RoomDef,
  staffMult: number
): void {
  const throughput = roomMeterThroughput(room, def, staffMult) * METER_RELIEF_SCALE;
  if (throughput === 0 && def.hungerRelief === 0 && def.boredomRelief === 0 && def.healthRelief === 0) {
    return;
  }
  totals.foodServe += def.hungerRelief * throughput;
  totals.funServe += def.boredomRelief * throughput;
  totals.healthServe += def.healthRelief * throughput;
}

export function emptyMeterServeTotals(): MeterServeTotals {
  return { foodServe: 0, funServe: 0, healthServe: 0 };
}
