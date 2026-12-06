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
export const TIAMAT_CROSSWAY = { deck: 9, minX: -6.35, maxX: -1.1, walkColumn: 4 };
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

/** Width is the top deck's core length; every level below gains one stern row. */
export const sternExtension = (decks: number, z: number, rows = STERN_BALCONY_ROWS, vessel?: VesselClassId): number =>
  vessel === 'tiamat' ? 0 : rows * Math.max(0, decks - 1 - z);
export const deckWidth = (width: number, decks: number, z: number, vessel?: VesselClassId): number =>
  width + (vessel === 'tiamat' ? tiamatSternRows(z) : sternExtension(decks, z));
/** Integer column alignment, independent of the original slanted front facade. */
export const deckColumnOffsetX = (z: number, vessel?: VesselClassId): number => vessel === 'tiamat' ? -tiamatSternRows(z) : z * STERN_BALCONY_ROWS;
export const gangwayX = (width: number, decks: number, z = 0, vessel?: VesselClassId): number =>
  Math.floor(width / 2) + (vessel === 'tiamat' ? tiamatSternRows(z) : sternExtension(decks, z));
export const boardingWorldX = (width: number, decks: number, vessel?: VesselClassId): number =>
  gangwayX(width, decks, 0, vessel) + deckColumnOffsetX(0, vessel);

export function savedSternBalconyRows(save: Record<string, unknown>): number {
  return typeof save.sternBalconyRows === 'number' ? save.sternBalconyRows : save.sternBalconyVersion === 1 ? 2 : 0;
}

/** Convert a saved grid once, keeping every authored cell at its original world position. */
export function savedDeckShift(save: Record<string, unknown>, vessel: VesselClassId, decks: number, z: number): number {
  if (vessel !== 'tiamat') return sternExtension(decks, z, STERN_BALCONY_ROWS - savedSternBalconyRows(save));
  if (save.tiamatSternVersion === TIAMAT_STERN_VERSION) return 0;
  if (save.tiamatSternVersion === 1) return z < TIAMAT_STERN.canyonStartDeck ? TIAMAT_STERN.lowerApronRows : 0;
  return tiamatSternRows(z);
}

export function translateDeckRooms(rooms: readonly RoomInstance[], shift: (z: number) => number): RoomInstance[] {
  return rooms.map(room => {
    const dx = shift(room.z);
    return { ...room, x: room.x + dx, cells: room.cells.map(cell => ({ ...cell, x: cell.x + dx })) };
  });
}
