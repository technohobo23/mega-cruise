import type { RoomInstance, VesselClassId } from '@/sim/types';

export const STERN_BALCONY_ROWS = 1;
export const STERN_BALCONY_VERSION = 4;
export const DECK_CLEAR_HEIGHT = 0.7;
export const DECK_PLATE_THICKNESS = 0.14;
export const DECK_HEIGHT = DECK_CLEAR_HEIGHT + DECK_PLATE_THICKNESS;
export const SLANTED_WINDOW_RAKE = (DECK_CLEAR_HEIGHT - 0.04) / 1.27;
export const TIAMAT_STERN_VERSION = 2;
/** Solid lower stern and the open canyon between the upper accommodation wings. */
export const TIAMAT_STERN = { promenadeDeck: 2, canyonStartDeck: 3, canyonLength: 14, wingWidth: 4,
  depth: 7.4, setback: 0.08, lowerApronRows: 3 };
/** Crossway slab in shared-grid world X; its full-square landing is column 0. */
export const TIAMAT_CROSSWAY = { deck: 9, minX: -6.35, maxX: 0.65, walkColumn: 0 };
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

/** The core is the top deck; each lower level gains one usable stern row. Tiamat keeps its authored grid. */
export const sternExtension = (decks: number, z: number, rows = STERN_BALCONY_ROWS, vessel?: VesselClassId): number =>
  vessel === 'tiamat' ? 0 : rows * Math.max(0, decks - 1 - z);
export const deckWidth = (width: number, decks = 1, z = 0, vessel?: VesselClassId): number =>
  width + sternExtension(decks, z, STERN_BALCONY_ROWS, vessel);
/** Whole-square construction grid; the fractional remainder is confined to the two ends. */
export const deckColumnOffsetX = (z: number, vessel?: VesselClassId): number =>
  vessel === 'tiamat' ? 0 : Math.floor(z * STERN_BALCONY_ROWS / 2);
/** Each one-square reduction steps the exterior inward by half a square at each end. */
export const deckShellOffsetX = (z: number, vessel?: VesselClassId): number =>
  vessel === 'tiamat' ? 0 : z * STERN_BALCONY_ROWS / 2;
export const deckEdgeRemainder = (z: number, vessel?: VesselClassId): number =>
  deckShellOffsetX(z, vessel) - deckColumnOffsetX(z, vessel);
/** Half squares at the ends are floor finish, rather than full construction sites. */
export const isPartialDeckCell = (x: number, z: number, vessel?: VesselClassId, y?: number, height?: number): boolean =>
  deckEdgeRemainder(z, vessel) > 0 && (x === 0 || x === 1 && (y === 0 || y === (height ?? 0) - 1));
export const gangwayX = (width: number, decks = 1, z = 0, vessel?: VesselClassId): number =>
  Math.floor(width / 2) + sternExtension(decks, 0, STERN_BALCONY_ROWS, vessel) - deckColumnOffsetX(z, vessel);
export const boardingWorldX = (width: number, decks: number, vessel?: VesselClassId): number =>
  gangwayX(width, decks, 0, vessel) + deckColumnOffsetX(0, vessel);

export function savedSternBalconyRows(save: Record<string, unknown>): number {
  return typeof save.sternBalconyRows === 'number' ? save.sternBalconyRows : save.sternBalconyVersion === 1 ? 2 : 0;
}

/** Version 2 also wrote sternBalconyRows=1 while using a shared grid; distinguish it by version. */
export function savedDeckShift(save: Record<string, unknown>, vessel: VesselClassId, decks: number, z: number): number {
  return Number(save.sternBalconyVersion ?? 0) >= 3 ? 0
    : sternExtension(decks, z, STERN_BALCONY_ROWS, vessel);
}

export function translateDeckRooms(rooms: readonly RoomInstance[], shift: (z: number) => number): RoomInstance[] {
  return rooms.map(room => {
    const dx = shift(room.z);
    return { ...room, x: room.x + dx, cells: room.cells.map(cell => ({ ...cell, x: cell.x + dx })) };
  });
}
