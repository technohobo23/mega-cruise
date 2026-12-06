import type { RoomInstance, VesselClassId } from '@/sim/types';

export const STERN_BALCONY_ROWS = 1;
export const STERN_BALCONY_VERSION = 2;
export const DECK_CLEAR_HEIGHT = 0.7;
export const DECK_PLATE_THICKNESS = 0.14;
export const DECK_HEIGHT = DECK_CLEAR_HEIGHT + DECK_PLATE_THICKNESS;
export const SLANTED_WINDOW_RAKE = (DECK_CLEAR_HEIGHT - 0.04) / 1.27;
export const TIAMAT_STERN_VERSION = 2;
/** Solid lower stern and the open canyon between the upper accommodation wings. */
export const TIAMAT_STERN = { promenadeDeck: 2, canyonStartDeck: 3, canyonLength: 14, wingWidth: 4,
  depth: 7.4, setback: 0.08, lowerApronRows: 3 };
/** Crossway slab in shared-grid world X (rake-only deckOffsetX); covers walkColumn 4. */
export const TIAMAT_CROSSWAY = { deck: 9, minX: -6.35, maxX: 0.05, walkColumn: 4 };
/** Fixed funnel island on the top deck, immediately forward of the canyon. */
export const TIAMAT_STACKS = { centerX: TIAMAT_STERN.canyonLength + 4.2,
  minX: 15, maxX: 21, minY: 1, maxY: 10 };
export const TIAMAT_BRIDGE = { aftColumns: 4 };

/** Full construction columns within the rounded stern, including the enlarged lower apron. */
export const tiamatSternRows = (z: number): number =>
  Math.max(0, Math.floor(TIAMAT_STERN.depth - z * (TIAMAT_STERN.setback + SLANTED_WINDOW_RAKE) - 0.5))
  + (z < TIAMAT_STERN.canyonStartDeck ? TIAMAT_STERN.lowerApronRows : 0);

export function tiamatSternProfile(height: number, z: number) {
  const originalStern = -TIAMAT_STERN.depth + z * (TIAMAT_STERN.setback + SLANTED_WINDOW_RAKE)
    - (z < TIAMAT_STERN.canyonStartDeck ? TIAMAT_STERN.lowerApronRows : 0);
  return { x: originalStern + tiamatSternRows(z),
    radius: Math.min(z >= TIAMAT_STERN.canyonStartDeck ? 1.6 : 2.2, height * 0.2, -originalStern - 0.6) };
}

/**
 * Shared X/Y footprint: every deck uses the same width. Per-level stern/balcony growth
 * is visual-only (Tiamat meshes / window rake), never a mismatched grid size.
 */
export const sternExtension = (_decks: number, _z: number, _rows = STERN_BALCONY_ROWS, _vessel?: VesselClassId): number => 0;
export const deckWidth = (width: number, _decks?: number, _z?: number, _vessel?: VesselClassId): number => width;
/** Integer column alignment — constant across Z so the shared grid stays registered. */
export const deckColumnOffsetX = (_z: number, _vessel?: VesselClassId): number => 0;
export const gangwayX = (width: number, _decks?: number, _z = 0, _vessel?: VesselClassId): number =>
  Math.floor(width / 2);
export const boardingWorldX = (width: number, decks: number, vessel?: VesselClassId): number =>
  gangwayX(width, decks, 0, vessel) + deckColumnOffsetX(0, vessel);

export function savedSternBalconyRows(save: Record<string, unknown>): number {
  return typeof save.sternBalconyRows === 'number' ? save.sternBalconyRows : save.sternBalconyVersion === 1 ? 2 : 0;
}

/** No per-level grid shift under the shared-footprint rule. */
export function savedDeckShift(_save: Record<string, unknown>, _vessel: VesselClassId, _decks: number, _z: number): number {
  return 0;
}

export function translateDeckRooms(rooms: readonly RoomInstance[], shift: (z: number) => number): RoomInstance[] {
  return rooms.map(room => {
    const dx = shift(room.z);
    return { ...room, x: room.x + dx, cells: room.cells.map(cell => ({ ...cell, x: cell.x + dx })) };
  });
}
