import { PlacementRotation, RoomTypeId } from '@/sim/types';
import { isCabinType } from '@/systems/CabinMaterials';
import { showLoungeStage, showStageOccupies } from '@/systems/ShowLoungeLayout';
import { isFoodVenue } from '@/sim/data/foodVenues';
import { foodServiceSize, type FoodServiceSection } from '@/systems/FoodVenueLayout';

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

/** Round tables, islands and freestanding cabanas that do not prefer a wall. */
const UNDIRECTED_TYPES = new Set<RoomTypeId>([
  'restaurant',
  'blackjack',
  'buffet',
  'cabana',
]);

/** Whole-footprint or empty templates — no per-cell prop stamps. */
const NO_CELL_FURNITURE = new Set<RoomTypeId>([
  'hallway',
  'waterslide',
  'swimming_pool',
  'square_pool',
  'beach_pool',
]);

/** Extra quarter-turns so the authored "back" faces the chosen wall edge. */
const BACK_EDGE_OFFSET: Partial<Record<RoomTypeId, number>> = {
  changing_room: 2,
};

/**
 * Mesh variant stamped into a cell. Room types that split into multiple
 * silhouettes (crew bunk vs locker, toilet stall vs sink, …) pick one per cell.
 */
export type PropVariant =
  | 'default'
  | 'crew_bunk'
  | 'locker'
  | 'toilet_stall'
  | 'sink'
  | 'show_stage'
  | 'show_seats'
  | 'snack_counter'
  | 'round_table'
  | 'buffet_counter'
  | 'food_counter'
  | 'food_service'
  | 'food_table'
  | 'nurse_station'
  | 'medical_bed'
  | 'slots';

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

/** One planned stamp for {@link planRoomProps}. */
export interface PropPlacement {
  cell: { x: number; y: number };
  cellIndex: number;
  variant: PropVariant;
  rotation: PlacementRotation;
  doorEdges: WallEdge[];
  /** Cabin annex index (1 = vanity, 2 = lounge), including crew cabin furnishings. */
  moduleIndex?: 0 | 1 | 2;
  /** Continuous room-wide stage; its selection anchor remains a real room cell. */
  stage?: { position: { x: number; y: number }; width: number; depth: number; area?: number };
  /** One main kitchen, with connected purpose-built sections instead of repeated kiosks. */
  foodService?: FoodServiceSection;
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
 * Wall-span room types ignore this (handled in {@link planRoomProps}).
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
  if (typeId === 'pool' || typeId === 'cabana' || typeId === 'changing_room') return true;
  if (USES_ROOM_PLAN.has(typeId) || isFoodVenue(typeId)) return true;
  if (cellCount <= 2) return true;
  return cellIndex % 2 === 0;
}

/** Room types that use multi-variant {@link planRoomProps} instead of per-cell density. */
const USES_ROOM_PLAN = new Set<RoomTypeId>([
  'staff_cabin',
  'toilet',
  'show_lounge',
  'snack',
  'buffet',
  'slots',
  'medbay',
]);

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

interface IndexedCell {
  cell: { x: number; y: number };
  cellIndex: number;
  doorEdges: WallEdge[];
}

function indexRoom(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[]
): IndexedCell[] {
  return roomCells.map((cell, cellIndex) => ({
    cell,
    cellIndex,
    doorEdges: [...doorEdgesFor(cell, cellIndex)],
  }));
}

function isDoorClear(entry: IndexedCell, isSingle: boolean): boolean {
  return entry.doorEdges.length === 0 || isSingle;
}

/**
 * Optional built-bulkhead query. Ship decks are a blank slate — perimeter ≠ wall.
 * When provided, wall-span prefers edges with a real wall and skips open openings.
 */
export type BuiltWallQuery = (cell: { x: number; y: number }, edge: WallEdge) => boolean;

function solidWallsFor(
  entry: IndexedCell,
  roomCells: readonly { x: number; y: number }[],
  hasBuiltWall?: BuiltWallQuery
): WallEdge[] {
  const walls = perimeterEdges(entry.cell, roomCells);
  const doorSet = new Set(entry.doorEdges);
  return walls.filter((edge) => {
    if (doorSet.has(edge)) return false;
    // Prefer real bulkheads when the deck query is available; never treat a
    // wall-less opening as a backable edge.
    if (hasBuiltWall) return hasBuiltWall(entry.cell, edge);
    return true;
  });
}

/** Door-clear cells that expose a solid (preferably built) perimeter edge. */
export function cellsOnWall(
  roomCells: readonly { x: number; y: number }[],
  edge: WallEdge,
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  hasBuiltWall?: BuiltWallQuery
): IndexedCell[] {
  const isSingle = roomCells.length === 1;
  return indexRoom(roomCells, doorEdgesFor).filter((entry) => {
    if (!isDoorClear(entry, isSingle)) return false;
    return solidWallsFor(entry, roomCells, hasBuiltWall).includes(edge);
  });
}

/** Ranked solid wall edges that have at least one placeable cell. */
export function availableWalls(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  exclude: ReadonlySet<WallEdge> = new Set(),
  hasBuiltWall?: BuiltWallQuery
): { edge: WallEdge; cells: IndexedCell[] }[] {
  const walls: { edge: WallEdge; cells: IndexedCell[] }[] = [];
  for (let edge = 0; edge < 4; edge++) {
    if (exclude.has(edge as WallEdge)) continue;
    const cells = cellsOnWall(roomCells, edge as WallEdge, doorEdgesFor, hasBuiltWall);
    if (cells.length > 0) walls.push({ edge: edge as WallEdge, cells });
  }
  walls.sort((a, b) => b.cells.length - a.cells.length || a.edge - b.edge);
  return walls;
}

function pickWallEdge(
  walls: { edge: WallEdge; cells: IndexedCell[] }[],
  seedKey: string
): { edge: WallEdge; cells: IndexedCell[] } | null {
  if (walls.length === 0) return null;
  // Prefer the longest wall; break ties with a stable seed so similar rooms vary.
  const longest = walls[0].cells.length;
  const top = walls.filter((w) => w.cells.length === longest);
  return pickStable(top, `${seedKey}:wallpick`);
}

function rotationToWall(typeId: RoomTypeId, wall: WallEdge): PlacementRotation {
  const offset = BACK_EDGE_OFFSET[typeId] ?? 0;
  return ((wall + offset) % 4) as PlacementRotation;
}

/** Opposite edge (0↔2, 1↔3). */
function oppositeEdge(edge: WallEdge): WallEdge {
  return ((edge + 2) % 4) as WallEdge;
}

function takenKey(cell: { x: number; y: number }): string {
  return `${cell.x},${cell.y}`;
}

/**
 * Span one decoration along every door-clear cell of a chosen perimeter wall.
 * Prefers real built bulkheads — never backs against a wall-less opening when walls exist.
 */
function planWallSpan(
  typeId: RoomTypeId,
  variant: PropVariant,
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  exclude: ReadonlySet<WallEdge> = new Set(),
  taken: Set<string> = new Set(),
  hasBuiltWall?: BuiltWallQuery
): { placements: PropPlacement[]; wall: WallEdge | null } {
  // First pass: only built walls. Fallback to perimeter-minus-door only when none exist
  // (ghost preview / tests without a deck wall map).
  let walls = availableWalls(roomCells, doorEdgesFor, exclude, hasBuiltWall);
  if (walls.length === 0 && hasBuiltWall) {
    walls = availableWalls(roomCells, doorEdgesFor, exclude, undefined);
  }
  const picked = pickWallEdge(walls, seedKey);
  if (!picked) return { placements: [], wall: null };
  const placements: PropPlacement[] = [];
  const rotation = rotationToWall(typeId, picked.edge);
  for (const entry of picked.cells) {
    const key = takenKey(entry.cell);
    if (taken.has(key)) continue;
    taken.add(key);
    placements.push({
      cell: entry.cell,
      cellIndex: entry.cellIndex,
      variant,
      rotation,
      doorEdges: entry.doorEdges,
    });
  }
  return { placements, wall: picked.edge };
}

/**
 * Dual wall-span: primary variant on one wall, secondary on a different wall.
 * Used by crew bunks+lockers and toilet stalls+sinks.
 */
function planDualWallSpan(
  typeId: RoomTypeId,
  primary: PropVariant,
  secondary: PropVariant,
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const taken = new Set<string>();
  const first = planWallSpan(
    typeId, primary, roomCells, doorEdgesFor, `${seedKey}:${primary}`, new Set(), taken, hasBuiltWall
  );
  const exclude = new Set<WallEdge>();
  if (first.wall !== null) {
    exclude.add(first.wall);
    // Prefer the opposite wall when available so bunks and lockers face different sides.
    let walls = availableWalls(roomCells, doorEdgesFor, exclude, hasBuiltWall);
    if (walls.length === 0 && hasBuiltWall) {
      walls = availableWalls(roomCells, doorEdgesFor, exclude, undefined);
    }
    const opposite = walls.find((w) => w.edge === oppositeEdge(first.wall!));
    // Prefer the opposite wall so bunks/lockers (or stalls/sinks) face different sides.
    if (opposite && opposite.cells.some((c) => !taken.has(takenKey(c.cell)))) {
      const rotation = rotationToWall(typeId, opposite.edge);
      const placements = [...first.placements];
      for (const entry of opposite.cells) {
        const key = takenKey(entry.cell);
        if (taken.has(key)) continue;
        taken.add(key);
        placements.push({
          cell: entry.cell,
          cellIndex: entry.cellIndex,
          variant: secondary,
          rotation,
          doorEdges: entry.doorEdges,
        });
      }
      return placements;
    }
  }
  const second = planWallSpan(
    typeId, secondary, roomCells, doorEdgesFor, `${seedKey}:${secondary}`, exclude, taken, hasBuiltWall
  );
  return [...first.placements, ...second.placements];
}

/** Bathroom fixtures keep their tiles when a doorway is added to a multi-cell room. */
function planToilet(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  // Allocate stalls and sinks from the room footprint so adding a door cannot
  // erase or replace fixtures. Built walls affect facing only; door tiles keep
  // their fixtures with the open front aimed at the entrance.
  const doors = new Map(roomCells.map((cell, index) => [takenKey(cell), [...doorEdgesFor(cell, index)]]));
  return planDualWallSpan('toilet', 'toilet_stall', 'sink', roomCells, () => [], seedKey)
    .map(slot => {
      const doorEdges = doors.get(takenKey(slot.cell))!;
      const walls = solidWallsFor({ ...slot, doorEdges }, roomCells, hasBuiltWall);
      const rotation = walls.length && !walls.includes(slot.rotation)
        ? pickStable(walls, furnitureSeedKey(seedKey, slot.cell)) : slot.rotation;
      return { ...slot, doorEdges,
        rotation: doorEdges.length ? oppositeEdge(doorEdges[0]) : rotation };
    });
}

/** Reserve one nursing desk, then separate bed spaces; tiny bays retain both beside doors. */
function planMedicalBay(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const entries = indexRoom(roomCells, doorEdgesFor);
  const doorCells = entries.filter(entry => entry.doorEdges.length);
  const clear = entries.filter(entry => !entry.doorEdges.length);
  // With only two spaces, a doorway shares a furnished tile, as in the bathroom planner.
  const usable = clear.length >= 2 ? clear : entries;
  const distanceToDoor = (entry: IndexedCell) => doorCells.length
    ? Math.min(...doorCells.map(door => Math.abs(door.cell.x - entry.cell.x) + Math.abs(door.cell.y - entry.cell.y))) : 0;
  usable.sort((a, b) => distanceToDoor(a) - distanceToDoor(b) || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
  return usable.map((entry, index) => {
    let walls = solidWallsFor(entry, roomCells, hasBuiltWall);
    if (!walls.length) walls = solidWallsFor(entry, roomCells);
    const rotation = entry.doorEdges.length ? oppositeEdge(entry.doorEdges[0])
      : walls.includes(0) ? 0 : walls.length ? pickStable(walls, furnitureSeedKey(seedKey, entry.cell)) : 0;
    return { ...entry, variant: index === 0 ? 'nurse_station' : 'medical_bed', rotation };
  });
}

/** Keep the designed crew desk and lounge in the seeded wall-span layout. */
function planCrewCabin(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const placements = planDualWallSpan('staff_cabin', 'crew_bunk', 'locker', roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  const entries = indexRoom(roomCells, doorEdgesFor);
  for (const moduleIndex of [1, 2] as const) {
    const taken = new Set(placements.map(slot => takenKey(slot.cell)));
    const vacant = entries.filter(entry => isDoorClear(entry, roomCells.length === 1) &&
      !taken.has(takenKey(entry.cell)) && solidWallsFor(entry, roomCells).length > 0);
    if (vacant.length > 0) {
      const entry = pickStable(vacant, `${seedKey}:crew-annex:${moduleIndex}`);
      const built = solidWallsFor(entry, roomCells, hasBuiltWall);
      const walls = built.length > 0 ? built : solidWallsFor(entry, roomCells);
      placements.push({ ...entry, variant: 'default', moduleIndex,
        rotation: rotationToWall('staff_cabin', pickStable(walls, `${seedKey}:crew-annex-wall:${moduleIndex}`)) });
      continue;
    }
    // Small rooms need a desk and lounge instead of filling every tile with
    // repeated beds and lockers. Always retain a bunk with its integrated locker.
    const bunks = placements.filter(slot => slot.variant === 'crew_bunk');
    const lockers = placements.filter(slot => slot.variant === 'locker');
    const candidates = bunks.length > lockers.length && bunks.length > 1 ? bunks
      : lockers.length > 0 ? lockers : bunks.length > 1 ? bunks : [];
    if (candidates.length === 0) continue;
    const slot = pickStable(candidates, `${seedKey}:crew-annex:${moduleIndex}`);
    placements[placements.indexOf(slot)] = { ...slot, variant: 'default', moduleIndex };
  }
  return placements;
}

/**
 * Yaw so local −Z points from `from` toward `to` (cell space; y → world Z).
 * Chair fronts and directed backs both use local −Z.
 */
export function rotationFacingToward(
  from: { x: number; y: number },
  to: { x: number; y: number },
  fallback: PlacementRotation = 0
): PlacementRotation {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dy) >= Math.abs(dx)) return (dy > 0 ? 2 : 0);
  return (dx > 0 ? 1 : 3);
}

/**
 * One centered stage grows with the footprint. Seating follows the complete layout.
 */
function planShowLounge(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  hasBuiltWall?: BuiltWallQuery,
  roomRotation: PlacementRotation = 0
): PropPlacement[] {
  const entries = indexRoom(roomCells, doorEdgesFor);
  const doors = new Map(entries.map(entry => [takenKey(entry.cell), entry.doorEdges]));
  const stage = showLoungeStage(roomCells, roomRotation, cell => doors.get(takenKey(cell)) ?? [], hasBuiltWall);
  const isSingle = roomCells.length === 1;
  const placements: PropPlacement[] = stage ? [{
    cell: stage.cell, cellIndex: roomCells.findIndex(c => c.x === stage.cell.x && c.y === stage.cell.y),
    variant: 'show_stage', rotation: stage.rotation, doorEdges: doors.get(takenKey(stage.cell)) ?? [],
    stage: { position: stage.position, width: stage.width, depth: stage.depth },
  }] : [];
  for (const entry of entries) {
    if (!isDoorClear(entry, isSingle)) continue;
    if (stage && showStageOccupies(stage, entry.cell)) continue;
    // Chair mesh faces local −Z (same as directed backs). Aim −Z at the stage.
    const rotation = stage ? rotationFacingToward(entry.cell, stage.position, stage.rotation) : roomRotation;
    placements.push({
      cell: entry.cell,
      cellIndex: entry.cellIndex,
      variant: 'show_seats',
      rotation,
      doorEdges: entry.doorEdges,
    });
  }
  return placements;
}

/**
 * Intermittent undirected fill (~half of remaining door-clear cells).
 */
function planIntermittentTables(
  remaining: IndexedCell[],
  seedKey: string,
  variant: PropVariant = 'round_table'
): PropPlacement[] {
  const placements: PropPlacement[] = [];
  for (const entry of remaining) {
    const key = `${seedKey}:table:${entry.cell.x},${entry.cell.y}`;
    if (hashSeed(key) % 2 !== 0) continue;
    placements.push({
      cell: entry.cell,
      cellIndex: entry.cellIndex,
      variant,
      rotation: pickStable([0, 1, 2, 3], `${key}:spin`),
      doorEdges: entry.doorEdges,
    });
  }
  return placements;
}

/**
 * Snack: hot-dog counter wall-spans; round tables intermittently fill the rest.
 */
function planSnack(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const taken = new Set<string>();
  const counters = planWallSpan(
    'snack', 'snack_counter', roomCells, doorEdgesFor, `${seedKey}:counter`, new Set(), taken, hasBuiltWall
  );
  const isSingle = roomCells.length === 1;
  const remaining = indexRoom(roomCells, doorEdgesFor).filter(
    (entry) => isDoorClear(entry, isSingle) && !taken.has(takenKey(entry.cell))
  );
  return [...counters.placements, ...planIntermittentTables(remaining, seedKey)];
}

/** Kitchens face into the room; dining tiles keep entrances and circulation clear. */
function planFoodVenue(
  typeId: RoomTypeId,
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  // A wall may contain gaps or an inside corner. Split it into straight, contiguous runs.
  const runsAlong = (built?: BuiltWallQuery) => availableWalls(roomCells, doorEdgesFor, new Set(), built)
    .flatMap(wall => {
      const horizontal = wall.edge % 2 === 0;
      const byLine = new Map<number, IndexedCell[]>();
      for (const entry of wall.cells) {
        const line = horizontal ? entry.cell.y : entry.cell.x;
        if (!byLine.has(line)) byLine.set(line, []);
        byLine.get(line)!.push(entry);
      }
      const runs: { edge: WallEdge; cells: IndexedCell[] }[] = [];
      for (const entries of byLine.values()) {
        entries.sort((a, b) => horizontal ? a.cell.x - b.cell.x : a.cell.y - b.cell.y);
        let previous: IndexedCell | undefined;
        for (const entry of entries) {
          if (!previous || Math.abs(entry.cell.x - previous.cell.x) + Math.abs(entry.cell.y - previous.cell.y) !== 1)
            runs.push({ edge: wall.edge, cells: [] });
          runs[runs.length - 1].cells.push(entry);
          previous = entry;
        }
      }
      return runs;
    });
  const desired = foodServiceSize(roomCells.length);
  let runs = runsAlong(hasBuiltWall);
  if (hasBuiltWall && Math.max(0, ...runs.map(run => run.cells.length)) < desired) {
    const perimeter = runsAlong();
    if (Math.max(0, ...perimeter.map(run => run.cells.length)) > Math.max(0, ...runs.map(run => run.cells.length)))
      runs = perimeter;
  }
  const longest = Math.max(0, ...runs.map(run => run.cells.length));
  const chosen = runs.length ? pickStable(runs.filter(run => run.cells.length === longest), `${seedKey}:kitchen`) : null;
  const count = Math.min(desired, longest);
  const start = chosen ? Math.floor((chosen.cells.length - count) / 2) : 0;
  const main = Math.floor((count - 1) / 2);
  const format: FoodServiceSection['format'] = count <= 1 ? 'kiosk' : roomCells.length <= 8 ? 'counter' : 'kitchen';
  const counters: PropPlacement[] = chosen ? chosen.cells.slice(start, start + count).map((entry, index) => ({
    ...entry, variant: index === main ? 'food_counter' : 'food_service',
    rotation: rotationToWall(typeId, chosen.edge),
    foodService: { format, index, count, role: index === main ? 'main'
      : index === count - 1 && count >= 4 ? 'wash' : index < main ? 'prep' : 'pickup' },
  })) : [];
  const taken = new Set(counters.map(slot => takenKey(slot.cell)));
  const remaining = indexRoom(roomCells, doorEdgesFor).filter(entry =>
    isDoorClear(entry, roomCells.length === 1) && !taken.has(takenKey(entry.cell)));
  const tables = planIntermittentTables(remaining, seedKey, 'food_table');
  if (!tables.length && remaining.length) {
    const entry = pickStable(remaining, `${seedKey}:dining`);
    tables.push({ ...entry, variant: 'food_table', rotation: pickStable([0, 1, 2, 3], `${seedKey}:dining-turn`) });
  }
  return [...counters, ...tables];
}

/**
 * Longest axis-aligned chord of door-clear cells (a full row or column span).
 */
function longestSpanLines(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[]
): { axis: 'x' | 'y'; coord: number; cells: IndexedCell[] }[] {
  const isSingle = roomCells.length === 1;
  const clear = indexRoom(roomCells, doorEdgesFor).filter((e) => isDoorClear(e, isSingle));
  const byY = new Map<number, IndexedCell[]>();
  const byX = new Map<number, IndexedCell[]>();
  for (const entry of clear) {
    (byY.get(entry.cell.y) ?? (byY.set(entry.cell.y, []), byY.get(entry.cell.y)!)).push(entry);
    (byX.get(entry.cell.x) ?? (byX.set(entry.cell.x, []), byX.get(entry.cell.x)!)).push(entry);
  }
  const lines: { axis: 'x' | 'y'; coord: number; cells: IndexedCell[] }[] = [];
  for (const [y, cells] of byY) {
    cells.sort((a, b) => a.cell.x - b.cell.x);
    lines.push({ axis: 'x', coord: y, cells });
  }
  for (const [x, cells] of byX) {
    cells.sort((a, b) => a.cell.y - b.cell.y);
    lines.push({ axis: 'y', coord: x, cells });
  }
  lines.sort((a, b) => b.cells.length - a.cells.length || a.coord - b.coord);
  return lines;
}

/**
 * Interior chord span with optional parallel back-to-back neighbor.
 * Skips cells already in `taken`. Used by buffet and slots.
 */
function planBackToBackSpan(
  variant: PropVariant,
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  taken: Set<string>
): PropPlacement[] {
  const isSingle = roomCells.length === 1;
  const freeLines = longestSpanLines(roomCells, doorEdgesFor)
    .map((line) => ({
      ...line,
      cells: line.cells.filter((c) => !taken.has(takenKey(c.cell)) && isDoorClear(c, isSingle)),
    }))
    .filter((line) => line.cells.length > 0)
    .sort((a, b) => b.cells.length - a.cells.length || a.coord - b.coord);
  if (freeLines.length === 0) return [];

  const primary = pickStable(
    freeLines.filter((l) => l.cells.length === freeLines[0].cells.length),
    `${seedKey}:b2b-line`
  );
  const neighbor = freeLines.find(
    (l) =>
      l !== primary &&
      l.axis === primary.axis &&
      Math.abs(l.coord - primary.coord) === 1 &&
      l.cells.length > 0
  );

  let primaryRot: PlacementRotation;
  let neighborRot: PlacementRotation | null = null;
  if (neighbor) {
    // Backs meet between the two lines.
    if (primary.axis === 'x') {
      if (primary.coord < neighbor.coord) {
        primaryRot = 2;
        neighborRot = 0;
      } else {
        primaryRot = 0;
        neighborRot = 2;
      }
    } else if (primary.coord < neighbor.coord) {
      primaryRot = 1;
      neighborRot = 3;
    } else {
      primaryRot = 3;
      neighborRot = 1;
    }
  } else {
    primaryRot = pickStable(
      primary.axis === 'x' ? [0, 2] : [1, 3],
      `${seedKey}:b2b-face`
    ) as PlacementRotation;
  }

  const placements: PropPlacement[] = [];
  for (const entry of primary.cells) {
    taken.add(takenKey(entry.cell));
    placements.push({
      cell: entry.cell,
      cellIndex: entry.cellIndex,
      variant,
      rotation: primaryRot,
      doorEdges: entry.doorEdges,
    });
  }
  if (neighbor && neighborRot !== null) {
    for (const entry of neighbor.cells) {
      const key = takenKey(entry.cell);
      if (taken.has(key)) continue;
      taken.add(key);
      placements.push({
        cell: entry.cell,
        cellIndex: entry.cellIndex,
        variant,
        rotation: neighborRot,
        doorEdges: entry.doorEdges,
      });
    }
  }
  return placements;
}

/**
 * Buffet counters: span a full row/column. Prefer a wall-backed line; otherwise
 * place an interior span and orient backs against a parallel neighbor line when
 * one exists (back-to-back), else a seeded cross-axis facing.
 */
function planBuffet(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const taken = new Set<string>();
  const isSingle = roomCells.length === 1;
  const placements: PropPlacement[] = [];

  // Prefer a true wall span when the room has perimeter cells.
  const wallSpan = planWallSpan(
    'buffet', 'buffet_counter', roomCells, doorEdgesFor, `${seedKey}:buffet-wall`, new Set(), taken, hasBuiltWall
  );
  if (wallSpan.placements.length > 0) {
    placements.push(...wallSpan.placements);
  } else {
    placements.push(
      ...planBackToBackSpan('buffet_counter', roomCells, doorEdgesFor, seedKey, taken)
    );
  }

  const remaining = indexRoom(roomCells, doorEdgesFor).filter(
    (entry) => isDoorClear(entry, isSingle) && !taken.has(takenKey(entry.cell))
  );
  return [...placements, ...planIntermittentTables(remaining, seedKey)];
}

/**
 * Slots: wall-span banks on the perimeter AND buffet-style back-to-back banks
 * on leftover door-clear cells (not wall-span alone).
 */
function planSlots(
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery
): PropPlacement[] {
  const taken = new Set<string>();
  // 1) Wall-span along one perimeter wall (prefer built bulkheads).
  const wall = planWallSpan(
    'slots', 'slots', roomCells, doorEdgesFor, `${seedKey}:slots-wall`, new Set(), taken, hasBuiltWall
  );
  const placements = [...wall.placements];
  // 2) Also try the opposite wall when free cells remain.
  if (wall.wall !== null) {
    const exclude = new Set<WallEdge>([wall.wall]);
    const opposite = planWallSpan(
      'slots', 'slots', roomCells, doorEdgesFor, `${seedKey}:slots-opp`, exclude, taken, hasBuiltWall
    );
    placements.push(...opposite.placements);
  }
  // 3) Interior leftover: back-to-back banks (same rule as buffet counters).
  placements.push(
    ...planBackToBackSpan('slots', roomCells, doorEdgesFor, `${seedKey}:slots`, taken)
  );
  return placements;
}

/**
 * Room-wide prop planner. Handles wall-span, fill-other-cells, face-target,
 * intermittent fill, back-to-back buffet, and passenger-cabin packing.
 */
export function planRoomProps(
  typeId: RoomTypeId,
  roomCells: readonly { x: number; y: number }[],
  doorEdgesFor: (cell: { x: number; y: number }, cellIndex: number) => readonly WallEdge[],
  seedKey: string,
  hasBuiltWall?: BuiltWallQuery,
  roomRotation: PlacementRotation = 0
): PropPlacement[] {
  if (furnitureKind(typeId) === 'none') return [];

  // Passenger cabins keep bed → vanity → lounge packing.
  if (typeId === 'bunk' || typeId === 'cabin' || typeId === 'deluxe_cabin') {
    const plan = planCabinModules(roomCells, doorEdgesFor);
    const placements: PropPlacement[] = [];
    for (const slot of plan) {
      const facing = orientFurniture(
        typeId, slot.cell, roomCells, slot.doorEdges,
        furnitureSeedKey(seedKey, slot.cell, slot.moduleIndex || undefined)
      );
      if (!facing.place) continue;
      placements.push({
        cell: slot.cell,
        cellIndex: slot.cellIndex,
        variant: 'default',
        rotation: facing.rotation,
        doorEdges: slot.doorEdges,
        moduleIndex: slot.moduleIndex,
      });
    }
    return placements;
  }

  if (typeId === 'staff_cabin') {
    return planCrewCabin(roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  }
  if (typeId === 'toilet') {
    return planToilet(roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  }
  if (typeId === 'medbay') return planMedicalBay(roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  if (typeId === 'show_lounge') return planShowLounge(roomCells, doorEdgesFor, hasBuiltWall, roomRotation);
  if (typeId === 'theater') return planShowLounge(roomCells, doorEdgesFor, hasBuiltWall, roomRotation)
    .map(slot => slot.stage ? { ...slot, stage: { ...slot.stage, area: roomCells.length } } : slot);
  if (typeId === 'snack') return planSnack(roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  if (isFoodVenue(typeId)) return planFoodVenue(typeId, roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  if (typeId === 'buffet') return planBuffet(roomCells, doorEdgesFor, seedKey, hasBuiltWall);
  if (typeId === 'slots') return planSlots(roomCells, doorEdgesFor, seedKey, hasBuiltWall);

  // Legacy per-cell path for cocktail bar, pool, etc.
  const placements: PropPlacement[] = [];
  roomCells.forEach((cell, cellIndex) => {
    const doorEdges = [...doorEdgesFor(cell, cellIndex)];
    const decision = resolveFurniture({
      typeId,
      cell,
      cellIndex,
      roomCells,
      doorEdges,
      seedKey: furnitureSeedKey(seedKey, cell),
    });
    if (!decision.place) return;
    placements.push({
      cell,
      cellIndex,
      variant: 'default',
      rotation: decision.rotation,
      doorEdges,
    });
  });
  return placements;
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
