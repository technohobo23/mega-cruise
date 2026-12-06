import { PlacementRotation, RoomTypeId } from '@/sim/types';
import { isCabinType } from '@/systems/CabinMaterials';

/** Matches DeckManager / wall edge indexing: 0=-Y, 1=+X, 2=+Y, 3=-X. */
export type WallEdge = 0 | 1 | 2 | 3;

const EDGE_DELTAS: readonly [number, number, WallEdge][] = [
  [0, -1, 0],
  [1, 0, 1],
  [0, 1, 2],
  [-1, 0, 3],
];

/**
 * Props with a true facing: authored with their back along local −Z
 * (headboard, theater screen, slot cabinets, bar, etc.). Changing booths
 * put the solid back on local +Z instead — see BACK_EDGE_OFFSET.
 */
const DIRECTED_TYPES = new Set<RoomTypeId>([
  'bunk',
  'cabin',
  'deluxe_cabin',
  'staff_cabin',
  'snack',
  'cocktail_bar',
  'slots',
  'toilet',
  'medbay',
  'pool',
  'changing_room',
  'show_lounge',
  'theater',
  'brig',
]);

/** Round tables / islands that do not prefer a wall. */
const UNDIRECTED_TYPES = new Set<RoomTypeId>([
  'restaurant',
  'blackjack',
  'buffet',
]);

/** Whole-footprint or empty templates — no per-cell prop stamps. */
const NO_CELL_FURNITURE = new Set<RoomTypeId>([
  'hallway',
  'waterslide',
  'swimming_pool',
]);

/** Extra quarter-turns so the authored "back" faces the chosen wall edge. */
const BACK_EDGE_OFFSET: Partial<Record<RoomTypeId, number>> = {
  changing_room: 2,
};

export type FurnitureKind = 'directed' | 'undirected' | 'none';

export function furnitureKind(typeId: RoomTypeId): FurnitureKind {
  if (NO_CELL_FURNITURE.has(typeId)) return 'none';
  if (UNDIRECTED_TYPES.has(typeId)) return 'undirected';
  if (DIRECTED_TYPES.has(typeId)) return 'directed';
  return 'directed';
}

export interface FurnitureDecision {
  place: boolean;
  rotation: PlacementRotation;
}

export interface FurnitureQuery {
  typeId: RoomTypeId;
  cell: { x: number; y: number };
  /** Index inside the room's cell list (cabins use 0 for main, 1–2 for annex). */
  cellIndex: number;
  roomCells: readonly { x: number; y: number }[];
  /** Edges of this cell that carry a door (DeckManager.hasDoor). */
  doorEdges?: readonly WallEdge[];
  /**
   * Stable identity for RNG (room id + cell, or ghost footprint key).
   * Same key ⇒ same orientation across frames/reloads.
   */
  seedKey: string;
  /** When true, ignore density/cabin-index filters (annex path). */
  annex?: boolean;
}

/** FNV-ish hash shared with people appearance — stable across sessions. */
export function hashSeed(key: string): number {
  let seed = 2166136261;
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  return seed >>> 0;
}

export function pickStable<T>(options: readonly T[], seedKey: string): T {
  return options[hashSeed(seedKey) % options.length];
}

export function perimeterEdges(
  cell: { x: number; y: number },
  roomCells: readonly { x: number; y: number }[]
): WallEdge[] {
  const cells = new Set(roomCells.map((c) => `${c.x},${c.y}`));
  const edges: WallEdge[] = [];
  for (const [dx, dy, edge] of EDGE_DELTAS) {
    if (!cells.has(`${cell.x + dx},${cell.y + dy}`)) edges.push(edge);
  }
  return edges;
}

export function doorEdgesForCell(
  x: number,
  y: number,
  z: number,
  hasDoor: (x: number, y: number, edge: WallEdge, z: number) => boolean
): WallEdge[] {
  const edges: WallEdge[] = [];
  for (let edge = 0; edge < 4; edge++) {
    if (hasDoor(x, y, edge as WallEdge, z)) edges.push(edge as WallEdge);
  }
  return edges;
}

/**
 * Density / cabin rules that previously lived in ShipRenderer.redrawRooms.
 * Directed props may still be skipped later when they have no wall to face.
 * Cabins should use {@link planCabinModules} instead of raw index checks.
 */
export function cellEligibleForFurniture(
  typeId: RoomTypeId,
  cellIndex: number,
  cellCount: number,
  annex = false
): boolean {
  if (furnitureKind(typeId) === 'none') return false;
  if (annex) return isCabinType(typeId) && cellIndex > 0 && cellIndex <= 2;
  if (isCabinType(typeId)) return cellIndex === 0;
  if (typeId === 'pool' || typeId === 'changing_room') return true;
  if (cellCount <= 2) return true;
  return cellIndex % 2 === 0;
}

export type CabinModule = 'bed' | 'vanity' | 'lounge';

export interface CabinModuleSlot {
  cell: { x: number; y: number };
  cellIndex: number;
  module: CabinModule;
  /** 0 = main bed build; 1 = vanity annex; 2 = lounge annex. */
  moduleIndex: 0 | 1 | 2;
  doorEdges: WallEdge[];
}

const CABIN_MODULE_ORDER: readonly CabinModule[] = ['bed', 'vanity', 'lounge'];

/**
 * Pack bed → vanity → lounge onto door-clear cells (array order), so a door on
 * what used to be "index 2" no longer drops the lounge while index 3 stays empty.
 */
export function planCabinModules(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[]
): CabinModuleSlot[] {
  const isSingle = roomCells.length === 1;
  const slots: CabinModuleSlot[] = [];
  for (let cellIndex = 0; cellIndex < roomCells.length && slots.length < CABIN_MODULE_ORDER.length; cellIndex++) {
    const cell = roomCells[cellIndex];
    const doorEdges = [...doorEdgesFor(cell, cellIndex)];
    // Rule 3: keep door tiles clear in multi-cell cabins.
    if (doorEdges.length > 0 && !isSingle) continue;
    const walls = perimeterEdges(cell, roomCells);
    const doorSet = new Set(doorEdges);
    const solidWalls = walls.filter((edge) => !doorSet.has(edge));
    const candidates = solidWalls.length > 0 ? solidWalls : isSingle ? walls : [];
    if (candidates.length === 0) continue;
    const module = CABIN_MODULE_ORDER[slots.length];
    const moduleIndex = slots.length as 0 | 1 | 2;
    slots.push({ cell, cellIndex, module, moduleIndex, doorEdges });
  }
  return slots;
}

/**
 * Proc-gen orientation + placement for one cell.
 * Ignores saved cell/room rotation so doors and footprint edits update correctly.
 */
export function resolveFurniture(query: FurnitureQuery): FurnitureDecision {
  const kind = furnitureKind(query.typeId);
  if (kind === 'none') return { place: false, rotation: 0 };

  const doorEdges = query.doorEdges ?? [];
  const isSingle = query.roomCells.length === 1;

  // Rule 3: door-adjacent cells in multi-cell rooms stay clear (1×1 still decorates).
  if (doorEdges.length > 0 && !isSingle) return { place: false, rotation: 0 };

  if (!cellEligibleForFurniture(query.typeId, query.cellIndex, query.roomCells.length, query.annex)) {
    return { place: false, rotation: 0 };
  }

  return orientFurniture(query.typeId, query.cell, query.roomCells, doorEdges, query.seedKey, isSingle);
}

/** Wall-backed (or undirected) yaw once a cell is already known to be placeable. */
export function orientFurniture(
  typeId: RoomTypeId,
  cell: { x: number; y: number },
  roomCells: readonly { x: number; y: number }[],
  doorEdges: readonly WallEdge[],
  seedKey: string,
  isSingle = roomCells.length === 1
): FurnitureDecision {
  const kind = furnitureKind(typeId);
  if (kind === 'none') return { place: false, rotation: 0 };

  const walls = perimeterEdges(cell, roomCells);
  const doorSet = new Set(doorEdges);
  const solidWalls = walls.filter((edge) => !doorSet.has(edge));

  if (kind === 'directed') {
    // Prefer solid backs; on 1×1 with only door edges, fall back so Mike's exception still looks furnished.
    const candidates = solidWalls.length > 0 ? solidWalls : isSingle ? walls : [];
    if (candidates.length === 0) return { place: false, rotation: 0 };
    const wall = pickStable(candidates, `${seedKey}:wall`);
    const offset = BACK_EDGE_OFFSET[typeId] ?? 0;
    return { place: true, rotation: ((wall + offset) % 4) as PlacementRotation };
  }

  // Undirected: free to fill interior cells; spin among four facings for variety.
  return { place: true, rotation: pickStable([0, 1, 2, 3], `${seedKey}:spin`) };
}

export function furnitureSeedKey(
  roomKey: string,
  cell: { x: number; y: number },
  annexIndex?: number
): string {
  return annexIndex === undefined
    ? `${roomKey}:${cell.x},${cell.y}`
    : `${roomKey}:${cell.x},${cell.y}:annex${annexIndex}`;
}
