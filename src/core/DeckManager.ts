/**
 * Multi-deck grid store. Lower decks gain stern rows; Tiamat retains its shared footprint.
 */

import { RoomType, roomFloorColor } from '@/config/rooms';
import type { PlacementRotation, VesselClassId } from '@/sim/types';
import { isVesselDeckCell, isVesselStructureCell } from '@/sim/VesselDecks';
import { deckCorner, isCornerExteriorEdge } from '@/sim/DeckCorners';
import { deckColumnOffsetX, deckEdgeRemainder, deckWidth, gangwayX, isPartialDeckCell, savedDeckShift, STERN_BALCONY_ROWS, STERN_BALCONY_VERSION } from '@/sim/DeckLayout';
import { deckSurfaceCells, deckSurfacePolygon, isInsideDeckSurface } from '@/systems/DeckSurface';
import { isBridgeDeckCell } from '@/systems/BridgeLayout';
import { ShipLight, shipLightKey, validShipLight } from '@/sim/ShipLights';
import { nearestHullLightMount, underwaterLightContour } from '@/systems/ShipLightPlacement';

export type WallEdge = 0 | 1 | 2 | 3; // top, right, bottom, left
export type WallStyle = 'solid' | 'slanted_solid' | 'window_wall' | 'untinted_window_wall' | 'glass' | 'slanted_glass' | 'tinted_glass' | 'slanted_tinted_glass';
export const isWindowWall = (style?: WallStyle): boolean => style === 'window_wall' || style === 'untinted_window_wall';
export function isGlassWall(style: unknown): style is Exclude<WallStyle, 'solid' | 'slanted_solid'> {
  return style === 'window_wall' || style === 'untinted_window_wall' || style === 'glass' || style === 'slanted_glass' || style === 'tinted_glass' || style === 'slanted_tinted_glass';
}
export const isSlantedWall = (style?: WallStyle): boolean => style === 'slanted_solid' || style === 'slanted_glass' || style === 'slanted_tinted_glass';
export const isTintedWall = (style?: WallStyle): boolean => style === 'window_wall' || style === 'tinted_glass' || style === 'slanted_tinted_glass';
export interface WallSegment { x: number; y: number; edge: WallEdge; style?: WallStyle; bowWindow?: boolean; shape?: 'curved'; curveStyles?: [WallStyle, WallStyle] }
export interface SavedWallSegment extends WallSegment { z: number }
export type RailingStyle = 'metal' | 'glass';
export type RailingTermination = 'regular' | 'sloped';
export interface RailingSegment { x: number; y: number; edge: WallEdge; style: RailingStyle; termination: RailingTermination }
export interface SavedRailingSegment extends RailingSegment { z: number }
type WallPanel = { style: WallStyle; bowWindow?: boolean };

/** A fitted glass join can retain the two adjoining facade finishes. */
export function curvedWallStyles(wall: WallSegment): [WallStyle, WallStyle] {
  return wall.curveStyles ?? [wall.style ?? 'solid', wall.style ?? 'solid'];
}

/** Player stairs placement mode from the Stairs dock popup. */
export type StairMode = 'single' | 'column';

/** Per-cell stair graphic written by a placement mode (may differ across decks). */
export type StairGraphic = 'column' | 'up_down' | 'up' | 'down';

export interface StairCell {
  x: number;
  y: number;
  z: number;
  graphic: StairGraphic;
  rotation?: PlacementRotation;
}

export interface DeckOpening { x: number; y: number; z: number }

export interface DeckCell {
  /** Optional floor tint override; undefined = checkerboard. */
  color?: number;
  /** Designated room; each cell is at most one room. */
  roomType?: RoomType;
}

export interface GridRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type RoomValidationReason = 'wall' | 'overlap' | 'footprint';

export interface RoomValidation {
  ok: boolean;
  reason?: RoomValidationReason;
}

export interface DeckFootprint {
  width: number;
  height: number;
}

export class DeckManager {
  private lights = new Map<string, ShipLight>();
  private hullLightContour?: { revision: number; points: ReturnType<typeof underwaterLightContour> };

  getHullLightMount(x: number, y: number) {
    if (this.hullLightContour?.revision !== this.layoutRevision)
      this.hullLightContour = { revision: this.layoutRevision, points: underwaterLightContour(this) };
    return nearestHullLightMount(this.hullLightContour.points, x, y);
  }

  getLights(z?: number): ShipLight[] {
    return [...this.lights.values()].filter(light => z === undefined || light.z === z).map(light => ({ ...light }));
  }

  canPlaceLight(light: ShipLight): boolean {
    if (!validShipLight(light)) return false;
    if (light.mount === 'underwater') return light.z === 0 && this.getHullLightMount(light.x, light.y) !== null;
    return light.z >= 0 && light.z < this.getDeckCount()
      && this.isDeckingCell(light.x, light.y, light.z) && !this.isStructureCell(light.x, light.y, light.z)
      && (this.isDeckCell(light.x, light.y, light.z) || isInsideDeckSurface(light,
        deckSurfacePolygon(this.vesselClassId, this.getWidth(light.z), this.getHeight(), light.z)))
      && !this.isReservedAccessCell(light.x, light.y, light.z)
      && !this.hasStair(light.x, light.y, light.z) && !this.hasDeckOpening(light.x, light.y, light.z)
      && (light.style !== 'wall_light' || this.hasWall(light.x, light.y, light.rotation, light.z));
  }

  placeLight(light: ShipLight): boolean {
    if (!this.canPlaceLight(light)) return false;
    const key = shipLightKey(light), previous = this.lights.get(key);
    if (previous && previous.color === light.color && previous.intensity === light.intensity) return false;
    this.lights.set(key, { ...light });
    this.layoutChanged();
    return true;
  }

  removeLight(light: ShipLight): boolean {
    if (!this.lights.delete(shipLightKey(light))) return false;
    this.layoutChanged();
    return true;
  }

  importLights(lights: unknown = []): void {
    this.lights.clear();
    if (Array.isArray(lights)) for (const light of lights) if (validShipLight(light)) this.placeLight(light);
    this.layoutChanged();
  }
  private footprint: DeckFootprint;
  /** Per-deck cell maps keyed `"x,y"`. */
  private decks: Map<string, DeckCell>[] = [];
  /** Per-deck solid wall segments keyed `"x,y,edge"`. Block pathfinding. */
  private walls: Map<string, WallPanel>[] = [];
  /** Per-deck cabin doors keyed like walls. Block room merge; walkable. */
  private doors: Map<string, true>[] = [];
  private railings: Map<string, Pick<RailingSegment, 'style' | 'termination'>>[] = [];
  /** Per-deck player stairs keyed `"x,y"`. Walkable corridor seeds; block rooms. */
  private stairs: Map<string, Pick<StairCell, 'graphic' | 'rotation'>>[] = [];
  private deckOpenings: Set<string>[] = [];
  private deckSurfaceCache = new Map<number, { signature: string; cells: Set<string> }>();
  private deckCutoutsCache = new Map<number, { revision: number; cells: { x: number; y: number }[]; keys: Set<string> }>();
  private activeDeck = 0;
  private layoutRevision = 0;
  private shipConnectivityCache: {
    signature: string;
    result: {
      gangway: { x: number; y: number };
      reachableByDeck: Map<number, Set<string>>;
      connectedRoomIds: string[];
      disconnectedRoomIds: string[];
      stairsConnectAllDecks: boolean;
      unreachableDeckZs: number[];
    };
  } | null = null;

  getLayoutRevision(): number { return this.layoutRevision; }

  private layoutChanged(): void {
    this.layoutRevision++;
    this.shipConnectivityCache = null;
  }

  /** Stair graphics that climb to the deck above. */
  static stairGoesUp(graphic: StairGraphic): boolean {
    return graphic === 'up' || graphic === 'up_down' || graphic === 'column';
  }

  /** Stair graphics that descend to the deck below. */
  static stairGoesDown(graphic: StairGraphic): boolean {
    return graphic === 'down' || graphic === 'up_down' || graphic === 'column';
  }

  constructor(width: number, height: number, deckCount: number, private vesselClassId: VesselClassId = 'coastal_bucket') {
    if (width < 1 || height < 1) {
      throw new Error('Deck footprint must be at least 1×1');
    }
    if (deckCount < 1) {
      throw new Error('At least one deck is required');
    }
    this.footprint = { width, height };
    for (let i = 0; i < deckCount; i++) {
      this.decks.push(new Map());
      this.walls.push(new Map());
      this.doors.push(new Map());
      this.railings.push(new Map());
      this.stairs.push(new Map());
      this.deckOpenings.push(new Set());
    }
  }

  getFootprint(z = this.activeDeck): DeckFootprint {
    return { width: this.getWidth(z), height: this.getHeight() };
  }

  getWidth(z = this.activeDeck): number {
    return deckWidth(this.footprint.width, this.getDeckCount(), z, this.vesselClassId);
  }

  getCoreWidth(): number { return this.footprint.width; }

  getHeight(): number {
    return this.footprint.height;
  }

  getVesselClass(): VesselClassId { return this.vesselClassId; }

  setVesselClass(id: VesselClassId): void {
    if (id !== this.vesselClassId) { this.vesselClassId = id; this.layoutChanged(); }
  }

  isBuildableCell(x: number, y: number, z = this.activeDeck): boolean {
    return this.isWalkableCell(x, y, z) && !this.isCornerCell(x, y, z) && !isPartialDeckCell(x, z, this.vesselClassId, y, this.getHeight());
  }

  /** Rounded corners retain passenger floor and accept hallway carpet. */
  isWalkableCell(x: number, y: number, z = this.activeDeck): boolean {
    return this.isDeckCell(x, y, z) && !this.hasDeckOpening(x, y, z);
  }

  isCornerCell(x: number, y: number, z = this.activeDeck): boolean {
    return deckCorner(this.getWidth(z), this.getHeight(), x, y) !== null;
  }

  /** Original footprint, including decking removed by the Balcony tool. */
  isDeckCell(x: number, y: number, z = this.activeDeck): boolean {
    return isVesselDeckCell(this.vesselClassId, this.getWidth(z), this.getHeight(), this.getDeckCount(), x, y, z);
  }

  hasDeckOpening(x: number, y: number, z = this.activeDeck): boolean {
    if (this.deckOpenings[z]?.has(`${x},${y}`)) return true;
    if (x >= 0 && x < this.getWidth(z) && y >= 0 && y < this.getHeight()) return false;
    this.getDeckCutouts(z);
    return this.deckCutoutsCache.get(z)?.keys.has(`${x},${y}`) ?? false;
  }

  /** Erasable floor includes the exterior apron beyond the construction grid. */
  isDeckingCell(x: number, y: number, z = this.activeDeck): boolean {
    if (![x, y, z].every(Number.isInteger) || z < 0 || z >= this.getDeckCount()) return false;
    if (this.isDeckCell(x, y, z)) return true;
    return this.deckSurface(z).has(`${x},${y}`);
  }

  private deckSurface(z: number): Set<string> {
    const signature = `${this.vesselClassId}/${this.getWidth(z)}/${this.getHeight()}`;
    let cached = this.deckSurfaceCache.get(z);
    if (cached?.signature !== signature) {
      cached = { signature, cells: deckSurfaceCells(this.vesselClassId, this.getWidth(z), this.getHeight(), z) };
      this.deckSurfaceCache.set(z, cached);
    }
    return cached.cells;
  }

  /** Retract the old apron beside an erased edge tile so the band hugs the new decking. */
  getDeckCutouts(z = this.activeDeck): { x: number; y: number }[] {
    if (!this.deckOpenings[z]) return [];
    const cached = this.deckCutoutsCache.get(z);
    if (cached?.revision === this.layoutRevision) return cached.cells;
    const keys = new Set(this.deckOpenings[z]);
    const width = this.getWidth(z), height = this.getHeight();
    if (keys.size) for (const key of this.deckSurface(z)) {
      const [x, y] = key.split(',').map(Number);
      if (x >= 0 && x < width && y >= 0 && y < height) continue;
      // The exposed foredeck and Tiamat's large stern terraces are usable floor, not trim.
      if (x >= width && z === 0 || x < 0 && this.vesselClassId === 'tiamat') continue;
      const anchorX = clamp(x, 0, width - 1), anchorY = clamp(y, 0, height - 1);
      if (this.deckOpenings[z].has(`${anchorX},${anchorY}`)
        && !isBridgeDeckCell(this.vesselClassId, width, height, this.getDeckCount(), x, y, z)) keys.add(key);
    }
    const cells = [...keys].map(key => {
      const [x, y] = key.split(',').map(Number); return { x, y };
    });
    this.deckCutoutsCache.set(z, { revision: this.layoutRevision, cells, keys });
    return cells;
  }

  canRemoveDecking(x: number, y: number, z = this.activeDeck): boolean {
    return !this.hasDeckOpening(x, y, z) && this.isRemovableDeckCell(x, y, z);
  }

  private isRemovableDeckCell(x: number, y: number, z: number): boolean {
    return this.isDeckingCell(x, y, z) && !this.isStructureCell(x, y, z)
      && !isBridgeDeckCell(this.vesselClassId, this.getWidth(z), this.getHeight(), this.getDeckCount(), x, y, z)
      && !this.isReservedAccessCell(x, y, z) && !this.getCell(x, y, z)?.roomType;
  }

  removeDecking(x: number, y: number, z = this.activeDeck): boolean {
    if (!this.canRemoveDecking(x, y, z)) return false;
    for (const edge of [0, 1, 2, 3] as WallEdge[]) this.removeRailing(x, y, edge, z);
    for (const [key, light] of this.lights) if (light.mount !== 'underwater' && light.x === x && light.y === y && light.z === z) this.lights.delete(key);
    this.deckOpenings[z].add(`${x},${y}`);
    this.decks[z].delete(`${x},${y}`);
    this.layoutChanged();
    return true;
  }

  restoreDecking(x: number, y: number, z = this.activeDeck): boolean {
    const apron = (x < 0 || x >= this.getWidth(z) || y < 0 || y >= this.getHeight()) && this.hasDeckOpening(x, y, z);
    let restored = this.deckOpenings[z]?.delete(`${x},${y}`) ?? false;
    if (apron) {
      restored = (this.deckOpenings[z]?.delete(`${clamp(x, 0, this.getWidth(z) - 1)},${clamp(y, 0, this.getHeight() - 1)}`) ?? false) || restored;
    }
    if (!restored) return false;
    this.layoutChanged();
    return true;
  }

  getDeckOpenings(z = this.activeDeck): { x: number; y: number }[] {
    return [...(this.deckOpenings[z] ?? [])].map(key => {
      const [x, y] = key.split(',').map(Number);
      return { x, y };
    });
  }

  exportDeckOpenings(): DeckOpening[] {
    return this.deckOpenings.flatMap((_, z) => this.getDeckOpenings(z).map(cell => ({ ...cell, z })));
  }

  importDeckOpenings(openings: readonly DeckOpening[] = []): void {
    this.deckOpenings = this.decks.map(() => new Set());
    this.layoutChanged();
    for (const { x, y, z } of openings) if (this.isRemovableDeckCell(x, y, z)) {
      this.deckOpenings[z].add(`${x},${y}`);
      this.decks[z].delete(`${x},${y}`);
    }
  }

  isStructureCell(x: number, y: number, z = this.activeDeck): boolean {
    return isVesselStructureCell(this.vesselClassId, this.getDeckCount(), x, y, z, this.footprint.width);
  }

  getDeckCount(): number {
    return this.decks.length;
  }

  getActiveDeck(): number {
    return this.activeDeck;
  }

  /**
   * Switch Z level. Clamped to [0, deckCount-1].
   * Returns the new active deck index.
   */
  setActiveDeck(z: number): number {
    this.activeDeck = clamp(z, 0, this.decks.length - 1);
    return this.activeDeck;
  }

  deckUp(): number {
    return this.setActiveDeck(this.activeDeck + 1);
  }

  deckDown(): number {
    return this.setActiveDeck(this.activeDeck - 1);
  }

  /**
   * Add a core-sized top deck, inserting a stern row into each existing lower deck.
   * New decks start empty (no factory bow glazing); lower decks keep their panels.
   */
  addDeck(): number {
    this.layoutChanged();
    if (this.vesselClassId !== 'tiamat') {
      const shift = <T>(map: Map<string, T>): Map<string, T> => new Map([...map].map(([key, value]) => {
        const [x, ...rest] = key.split(',');
        return [[Number(x) + STERN_BALCONY_ROWS, ...rest].join(','), value];
      }));
      this.decks = this.decks.map(shift);
      this.walls = this.walls.map(shift);
      this.doors = this.doors.map(shift);
      this.railings = this.railings.map(shift);
      this.lights = new Map([...this.lights.values()].map(light => {
        const shifted = { ...light, x: light.x < 0 ? light.x : light.x + STERN_BALCONY_ROWS };
        return [shipLightKey(shifted), shifted];
      }));
      this.stairs = this.stairs.map(shift);
      this.deckOpenings = this.deckOpenings.map(cells => new Set([...cells].map(key => {
        const [x, y] = key.split(',').map(Number);
        return `${x + STERN_BALCONY_ROWS},${y}`;
      })));
    }
    this.decks.push(new Map());
    this.walls.push(new Map());
    this.doors.push(new Map());
    this.railings.push(new Map());
    this.stairs.push(new Map());
    this.deckOpenings.push(new Set());
    return this.decks.length - 1;
  }

  /** Move factory bow glazing to its deck's bow edge after a footprint resize. */
  private refreshBowWindows(): void {
    for (let z = 0; z < this.decks.length; z++) {
      const x = this.getWidth(z) - 1;
      const panels = this.getWallSegments(z).filter((s) => s.bowWindow);
      for (const panel of panels) {
        this.clearEdgeKeys(this.walls[z], panel.x, panel.y, panel.edge, z);
        if (panel.y < this.getHeight() && !this.hasBarrier(x, panel.y, 1, z)) {
          this.walls[z].set(this.wallKey(x, panel.y, 1), {
            style: panel.style ?? this.defaultBowStyle(z), bowWindow: true,
          });
        }
      }
    }
  }

  private defaultBowStyle(z: number): WallStyle {
    return z === this.decks.length - 1 ? 'tinted_glass' : 'slanted_tinted_glass';
  }

  /**
   * Resize the core X/Y footprint for all decks, retaining their stern rows.
   * Rejects non-positive sizes. Trims cells/walls that fall outside the new bounds.
   */
  resizeFootprint(width: number, height: number): void {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error(`Invalid footprint ${width}×${height}; must be positive integers`);
    }
    this.layoutChanged();
    const previousHeight = this.getHeight();
    this.footprint = { width, height };
    this.refreshBowWindows();
    for (let z = 0; z < this.decks.length; z++) {
      if (!(this.decks.length > 1 && z === this.decks.length - 1) &&
        this.getWallSegments(z).some((panel) => panel.bowWindow)) {
        for (let y = previousHeight; y < height; y++) this.addWall(this.getWidth(z) - 1, y, 1, z, this.defaultBowStyle(z), true);
      }
      this.trimDeckToFootprint(z);
    }
  }

  private trimDeckToFootprint(z: number): void {
    const { width, height } = this.getFootprint(z);
    for (const [key, light] of this.lights) if (light.z === z && !this.canPlaceLight(light)) this.lights.delete(key);
    for (const key of this.railings[z].keys()) {
      const [x, y] = key.split(',').map(Number);
      if (x < 0 || y < 0 || x >= width || y >= height) this.railings[z].delete(key);
    }
    for (const key of this.deckOpenings[z]) {
      const [x, y] = key.split(',').map(Number);
      if (!this.isDeckingCell(x, y, z)) this.deckOpenings[z].delete(key);
    }
    const cells = this.decks[z];
    for (const key of [...cells.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        cells.delete(key);
      }
    }
    const wallMap = this.walls[z];
    for (const key of [...wallMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        wallMap.delete(key);
      }
    }
    const doorMap = this.doors[z];
    for (const key of [...doorMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        doorMap.delete(key);
      }
    }
    const stairMap = this.stairs[z];
    for (const key of [...stairMap.keys()]) {
      const [xs, ys] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (x < 0 || y < 0 || x >= width || y >= height) {
        stairMap.delete(key);
      }
    }
  }

  getCell(x: number, y: number, z = this.activeDeck): DeckCell | undefined {
    return this.decks[z]?.get(`${x},${y}`);
  }

  setCell(x: number, y: number, data: DeckCell, z = this.activeDeck): void {
    this.assertInBounds(x, y, z);
    this.decks[z].set(`${x},${y}`, data);
  }

  private wallKey(x: number, y: number, edge: WallEdge): string {
    return `${x},${y},${edge}`;
  }

  /** Canonical shared-edge keys (same adjacency rules as PLT GridManager). */
  private allWallKeys(x: number, y: number, edge: WallEdge, z = this.activeDeck): string[] {
    const keys = [this.wallKey(x, y, edge)];
    const { width, height } = this.getFootprint(z);
    if (edge === 0 && y - 1 >= 0) keys.push(this.wallKey(x, y - 1, 2));
    if (edge === 1 && x + 1 < width) keys.push(this.wallKey(x + 1, y, 3));
    if (edge === 2 && y + 1 < height) keys.push(this.wallKey(x, y + 1, 0));
    if (edge === 3 && x - 1 >= 0) keys.push(this.wallKey(x - 1, y, 1));
    return keys;
  }

  /** Solid bulkhead — blocks pathfinding and room merge. */
  hasWall(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    const map = this.walls[z];
    if (this.allWallKeys(x, y, edge, z).some((k) => map.has(k))) return true;
    return this.curveBlocksEdge(x, y, edge, z);
  }

  private curveBlocksEdge(x: number, y: number, edge: WallEdge, z: number): boolean {
    const covers = (cx: number, cy: number, side: number) => {
      const curve = this.getCurvedWall(cx, cy, z);
      return curve && (side === curve.edge || side === (curve.edge + 3) % 4);
    };
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][edge];
    return Boolean(covers(x, y, edge) || covers(x + dx, y + dy, (edge + 2) % 4));
  }

  /** Cabin door — blocks room merge/overlap; walkable for passengers & staff. */
  hasDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    const map = this.doors[z];
    return this.allWallKeys(x, y, edge, z).some((k) => map.has(k));
  }

  /** Wall or door — room boundary / zone bleed / adjacency merge. */
  hasBarrier(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    return this.hasMovementBarrier(x, y, edge, z) || this.hasDoor(x, y, edge, z);
  }

  /** Guardrails block walking and zoning, but do not enclose rooms or muffle sound. */
  hasMovementBarrier(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    return this.hasWall(x, y, edge, z) || this.getRailing(x, y, edge, z) !== null;
  }

  getRailing(x: number, y: number, edge: WallEdge, z = this.activeDeck): RailingSegment | null {
    for (const key of this.allWallKeys(x, y, edge, z)) {
      const panel = this.railings[z]?.get(key);
      if (panel) return { x, y, edge, ...panel };
    }
    return null;
  }

  /** The hull rail sits outside the facade, so an explicit rail can share its grid edge. */
  private isExteriorRailingEdge(x: number, y: number, edge: WallEdge, z: number): boolean {
    return edge === 0 && y === 0 || edge === 1 && x === this.getWidth(z) - 1
      || edge === 2 && y === this.getHeight() - 1 || edge === 3 && x === 0;
  }

  canPlaceRailing(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    if (![x, y, edge, z].every(Number.isInteger) || edge < 0 || edge > 3 || z < 0 || z >= this.getDeckCount()) return false;
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][edge];
    return this.isWalkableCell(x, y, z) && !this.isStructureCell(x, y, z)
      && !this.isReservedAccessCell(x, y, z) && !this.hasStair(x, y, z)
      && !this.hasStair(x + dx, y + dy, z) && !this.isReservedAccessCell(x + dx, y + dy, z)
      && (this.isExteriorRailingEdge(x, y, edge, z) || !this.hasWall(x, y, edge, z))
      && !this.hasDoor(x, y, edge, z);
  }

  addRailing(segment: RailingSegment, z = this.activeDeck): boolean {
    const { x, y, edge, style, termination } = segment;
    if (!this.canPlaceRailing(x, y, edge, z)) return false;
    const previous = this.getRailing(x, y, edge, z);
    if (previous?.style === style && previous.termination === termination) return false;
    this.clearEdgeKeys(this.railings[z], x, y, edge, z);
    this.railings[z].set(this.wallKey(x, y, edge), { style, termination });
    this.layoutChanged();
    return true;
  }

  removeRailing(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    if (!this.getRailing(x, y, edge, z)) return false;
    this.clearEdgeKeys(this.railings[z], x, y, edge, z);
    this.layoutChanged();
    return true;
  }

  getRailings(z = this.activeDeck): RailingSegment[] {
    return this.collectEdgeSegments(this.railings[z], z).map(segment => ({
      ...segment, ...this.railings[z].get(this.wallKey(segment.x, segment.y, segment.edge))!,
    }));
  }

  exportAllRailings(): SavedRailingSegment[] {
    return this.railings.flatMap((_, z) => this.getRailings(z).map(segment => ({ ...segment, z })));
  }

  importRailings(segments: SavedRailingSegment[] = []): void {
    this.railings.forEach(map => map.clear());
    this.layoutChanged();
    if (!Array.isArray(segments)) return;
    for (const segment of segments) {
      if (!segment || ![segment.x, segment.y, segment.z, segment.edge].every(Number.isInteger)
        || segment.style !== 'metal' && segment.style !== 'glass'
        || segment.termination !== 'regular' && segment.termination !== 'sloped') continue;
      this.addRailing(segment, segment.z);
    }
  }

  /**
   * True when every exterior edge of the cell set is sealed by a wall or door.
   * Open-air zones (pools, top-deck parks, incomplete cabins) fail this check.
   */
  isRoomEnclosed(cells: readonly { x: number; y: number }[], z = this.activeDeck): boolean {
    if (cells.length === 0) return false;
    const keys = new Set(cells.map((cell) => `${cell.x},${cell.y}`));
    const dirs: [number, number, WallEdge][] = [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]];
    for (const cell of cells) {
      for (const [dx, dy, edge] of dirs) {
        if (keys.has(`${cell.x + dx},${cell.y + dy}`)) continue;
        if (!this.hasWall(cell.x, cell.y, edge, z) && !this.hasDoor(cell.x, cell.y, edge, z)) return false;
      }
    }
    return true;
  }

  /**
   * Rooms that earn a ceiling: individually enclosed, or part of a same-deck cluster
   * merged across shared open (no wall/door) borders whose combined footprint is sealed.
   * E.g. bar 1J + slots 1K with an open shared edge but a wall/door outer shell both roof.
   */
  enclosedCeilingRoomIds(
    rooms: readonly { id: string; z: number; cells: readonly { x: number; y: number }[] }[]
  ): Set<string> {
    const capped = new Set<string>();
    const byDeck = new Map<number, typeof rooms[number][]>();
    for (const room of rooms) {
      const list = byDeck.get(room.z);
      if (list) list.push(room);
      else byDeck.set(room.z, [room]);
    }

    const dirs: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (const [z, deckRooms] of byDeck) {
      const cellOwner = new Map<string, string>();
      for (const room of deckRooms) {
        for (const cell of room.cells) cellOwner.set(`${cell.x},${cell.y}`, room.id);
      }

      const parent = new Map<string, string>();
      for (const room of deckRooms) parent.set(room.id, room.id);
      const find = (id: string): string => {
        let cur = id;
        while (parent.get(cur) !== cur) cur = parent.get(cur)!;
        let walk = id;
        while (walk !== cur) {
          const next = parent.get(walk)!;
          parent.set(walk, cur);
          walk = next;
        }
        return cur;
      };
      const unite = (a: string, b: string): void => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(ra, rb);
      };

      for (const room of deckRooms) {
        for (const cell of room.cells) {
          for (const [dx, dy] of dirs) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            const neighborId = cellOwner.get(`${nx},${ny}`);
            if (!neighborId || neighborId === room.id) continue;
            if (this.hasWallBetween(cell.x, cell.y, nx, ny, z)) continue;
            unite(room.id, neighborId);
          }
        }
      }

      const clusters = new Map<string, typeof deckRooms>();
      for (const room of deckRooms) {
        const root = find(room.id);
        const list = clusters.get(root);
        if (list) list.push(room);
        else clusters.set(root, [room]);
      }

      for (const cluster of clusters.values()) {
        const cells = cluster.flatMap((room) => room.cells);
        if (!this.isRoomEnclosed(cells, z)) continue;
        for (const room of cluster) capped.add(room.id);
      }
    }
    return capped;
  }

  /**
   * True when an orthogonal neighboring cell pair is separated by a wall or door.
   * (dx,dy) must be a unit step: (±1,0) or (0,±1).
   */
  hasWallBetween(x: number, y: number, nx: number, ny: number, z = this.activeDeck): boolean {
    const dx = nx - x;
    const dy = ny - y;
    if (dx === 1 && dy === 0) return this.hasBarrier(x, y, 1, z);
    if (dx === -1 && dy === 0) return this.hasBarrier(x, y, 3, z);
    if (dx === 0 && dy === 1) return this.hasBarrier(x, y, 2, z);
    if (dx === 0 && dy === -1) return this.hasBarrier(x, y, 0, z);
    return false;
  }

  private clearEdgeKeys<T>(map: Map<string, T>, x: number, y: number, edge: WallEdge, z = this.activeDeck): void {
    for (const k of this.allWallKeys(x, y, edge, z)) map.delete(k);
  }

  getWallStyle(x: number, y: number, edge: WallEdge, z = this.activeDeck): WallStyle | null {
    for (const key of this.allWallKeys(x, y, edge, z)) {
      const panel = this.walls[z].get(key);
      if (panel) return panel.style;
    }
    return null;
  }

  toggleWall(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertWallInBounds(x, y, edge, z);
    this.layoutChanged();
    const map = this.walls[z];
    const existing = this.allWallKeys(x, y, edge, z).find((k) => map.has(k));
    if (existing) {
      map.delete(existing);
      return false;
    }
    // Solid wall replaces a door on the same edge.
    this.clearEdgeKeys(this.doors[z], x, y, edge, z);
    if (!this.isExteriorRailingEdge(x, y, edge, z)) this.clearEdgeKeys(this.railings[z], x, y, edge, z);
    map.set(this.wallKey(x, y, edge), { style: 'solid' });
    return true;
  }

  /** Add a panel, or replace an existing wall with the chosen style. */
  addWall(x: number, y: number, edge: WallEdge, z = this.activeDeck, style: WallStyle = 'solid', bowWindow?: boolean, shape?: 'curved'): boolean {
    this.assertWallInBounds(x, y, edge, z);
    if (this.isBowHalfWallCell(x, y, edge, z) && shape === 'curved')
      throw new Error('Curved walls cannot be placed in the bow half-tile');
    for (const side of shape === 'curved' ? [edge, ((edge + 3) % 4) as WallEdge] : [edge])
      if (!this.isExteriorRailingEdge(x, y, side, z)) this.removeRailing(x, y, side, z);
    if (shape === 'curved') {
      const previous = this.getCurvedWall(x, y, z);
      if (previous?.edge === edge && (previous.style ?? 'solid') === style) return false;
      this.removeCurvedWall(x, y, z);
      for (const side of [edge, ((edge + 3) % 4) as WallEdge]) this.clearEdgeKeys(this.doors[z], x, y, side, z);
      this.walls[z].set(`${x},${y},${edge},curved`, { style });
      this.layoutChanged();
      return true;
    }
    if (this.getWallStyle(x, y, edge, z) === style) return false;
    this.layoutChanged();
    const previous = this.allWallKeys(x, y, edge, z).map((key) => this.walls[z].get(key)).find((panel) => panel !== undefined);
    const followsBow = bowWindow ?? (Boolean(previous?.bowWindow) && isGlassWall(style));
    this.clearEdgeKeys(this.doors[z], x, y, edge, z);
    this.clearEdgeKeys(this.walls[z], x, y, edge, z);
    this.walls[z].set(this.wallKey(x, y, edge), { style, ...(followsBow ? { bowWindow: true } : {}) });
    return true;
  }

  getCurvedWall(x: number, y: number, z = this.activeDeck): WallSegment | null {
    for (const edge of [0, 1, 2, 3] as WallEdge[]) {
      const panel = this.walls[z]?.get(`${x},${y},${edge},curved`);
      if (panel) return { x, y, edge, shape: 'curved', ...(panel.style === 'solid' ? {} : { style: panel.style }) };
    }
    return null;
  }

  removeCurvedWall(x: number, y: number, z = this.activeDeck): boolean {
    const curve = this.getCurvedWall(x, y, z);
    if (!curve) return false;
    this.walls[z].delete(`${x},${y},${curve.edge},curved`);
    this.layoutChanged();
    return true;
  }

  /**
   * Single-click door: toggle on this edge. Replaces a solid wall if present.
   * Returns true when a door now exists on the edge.
   */
  toggleDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y, z);
    if (this.curveBlocksEdge(x, y, edge, z)) return false;
    const corner = deckCorner(this.getWidth(z), this.getHeight(), x, y);
    if (corner && isCornerExteriorEdge(corner, edge)) return false;
    this.layoutChanged();
    const map = this.doors[z];
    const existing = this.allWallKeys(x, y, edge, z).find((k) => map.has(k));
    if (existing) {
      map.delete(existing);
      return false;
    }
    this.clearEdgeKeys(this.walls[z], x, y, edge, z);
    map.set(this.wallKey(x, y, edge), true);
    this.removeRailing(x, y, edge, z);
    return true;
  }

  /** Remove door if present. Returns true when something was removed. */
  removeDoor(x: number, y: number, edge: WallEdge, z = this.activeDeck): boolean {
    this.assertInBounds(x, y, z);
    const map = this.doors[z];
    const existing = this.allWallKeys(x, y, edge, z).find((k) => map.has(k));
    if (!existing) return false;
    this.layoutChanged();
    map.delete(existing);
    return true;
  }

  /**
   * Orthogonal edge run locked to the start edge's axis/orientation.
   * Top/bottom (0/2) extend along X at start.y; left/right (3/1) along Y at start.x.
   * No L-bends or perpendicular stubs.
   */
  static orthogonalWallLine(
    start: { x: number; y: number; edge: WallEdge },
    endX: number,
    endY: number,
    width: number,
    height: number
  ): { x: number; y: number; edge: WallEdge }[] {
    const segs: { x: number; y: number; edge: WallEdge }[] = [];
    if (start.edge === 0 || start.edge === 2) {
      const y = start.y;
      if (y < 0 || y >= height) return segs;
      const x0 = Math.min(start.x, endX);
      const x1 = Math.max(start.x, endX);
      for (let x = x0; x <= x1; x++) {
        if (x >= 0 && x < width) segs.push({ x, y, edge: start.edge });
      }
    } else {
      const x = start.x;
      if (x < 0 || x >= width) return segs;
      const y0 = Math.min(start.y, endY);
      const y1 = Math.max(start.y, endY);
      for (let y = y0; y <= y1; y++) {
        if (y >= 0 && y < height) segs.push({ x, y, edge: start.edge });
      }
    }
    return segs;
  }

  /** Unique wall segments for the active (or given) deck, deduped by shared edges. */
  getWallSegments(z = this.activeDeck): WallSegment[] {
    const straight = this.collectEdgeSegments(this.walls[z], z).map((segment) => {
      const panel = this.walls[z].get(this.wallKey(segment.x, segment.y, segment.edge))!;
      return { ...segment, ...(panel.style === 'solid' ? {} : { style: panel.style }),
        ...(panel.bowWindow ? { bowWindow: true } : {}) };
    });
    const curved = [...this.walls[z]].filter(([key]) => key.endsWith(',curved')).map(([key, panel]): WallSegment => {
      const [x, y, edge] = key.split(',').map(Number);
      return { x, y, edge: edge as WallEdge, shape: 'curved', ...(panel.style === 'solid' ? {} : { style: panel.style }) };
    });
    return [...straight, ...curved];
  }

  /** Unique door segments for the active (or given) deck, deduped by shared edges. */
  getDoorSegments(z = this.activeDeck): { x: number; y: number; edge: WallEdge }[] {
    return this.collectEdgeSegments(this.doors[z], z);
  }

  private collectEdgeSegments<T>(
    map: Map<string, T>, z: number
  ): { x: number; y: number; edge: WallEdge }[] {
    const seen = new Set<string>();
    const result: { x: number; y: number; edge: WallEdge }[] = [];
    for (const key of map.keys()) {
      if (key.endsWith(',curved')) continue;
      const [xs, ys, es] = key.split(',');
      const x = Number(xs);
      const y = Number(ys);
      const edge = Number(es) as WallEdge;
      const canonical = this.allWallKeys(x, y, edge, z).sort()[0];
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push({ x, y, edge });
    }
    return result;
  }

  static normalizeRect(
    a: { x: number; y: number },
    b: { x: number; y: number }
  ): GridRect {
    return {
      x0: Math.min(a.x, b.x),
      y0: Math.min(a.y, b.y),
      x1: Math.max(a.x, b.x),
      y1: Math.max(a.y, b.y),
    };
  }

  getRoomType(x: number, y: number, z = this.activeDeck): RoomType | undefined {
    return this.getCell(x, y, z)?.roomType;
  }

  /**
   * Interior walls or doors (shared by two cells inside the rect) block placement.
   * Perimeter / bordering barriers are allowed.
   */
  hasInteriorWallInRect(rect: GridRect, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (y > y0 && this.hasBarrier(x, y, 0, z)) return true;
        if (x < x1 && this.hasBarrier(x, y, 1, z)) return true;
        if (y < y1 && this.hasBarrier(x, y, 2, z)) return true;
        if (x > x0 && this.hasBarrier(x, y, 3, z)) return true;
      }
    }
    return false;
  }

  hasRoomOverlapInRect(rect: GridRect, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (this.getRoomType(x, y, z)) return true;
      }
    }
    return false;
  }

  validateRoomRect(rect: GridRect, z = this.activeDeck, allowCornerCarpet = false): RoomValidation {
    for (let x = rect.x0; x <= rect.x1; x++) for (let y = rect.y0; y <= rect.y1; y++) {
      if (!(allowCornerCarpet ? this.isWalkableCell(x, y, z) : this.isBuildableCell(x, y, z)) || this.isStructureCell(x, y, z)) return { ok: false, reason: 'footprint' };
    }
    if (this.hasInteriorWallInRect(rect, z)) return { ok: false, reason: 'wall' };
    if (this.hasRoomOverlapInRect(rect, z)) return { ok: false, reason: 'overlap' };
    return { ok: true };
  }

  /**
   * Designate every cell in the rect as `type` when validation passes.
   * Returns false when blocked (no cells changed).
   */
  designateRoom(rect: GridRect, type: RoomType, z = this.activeDeck): boolean {
    const { x0, y0, x1, y1 } = rect;
    this.assertInBounds(x0, y0, z);
    this.assertInBounds(x1, y1, z);
    if (!this.validateRoomRect(rect, z, type === 'hallway').ok) return false;

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const prev = this.getCell(x, y, z) ?? {};
        this.setCell(
          x,
          y,
          {
            ...prev,
            roomType: type,
            color: roomFloorColor(type, x, y),
          },
          z
        );
      }
    }
    return true;
  }

  /** Boarding access follows the original core when stern rows are inserted. */
  getGangwayCell(z = 0): { x: number; y: number } {
    return { x: gangwayX(this.footprint.width, this.getDeckCount(), z, this.vesselClassId), y: 0 };
  }

  /** True when (x,y) is the boarding gangway on deck 0. */
  isBoardingGangway(x: number, y: number, z = this.activeDeck): boolean {
    if (z !== 0) return false;
    const gw = this.getGangwayCell();
    return x === gw.x && y === gw.y;
  }

  hasStair(x: number, y: number, z = this.activeDeck): boolean {
    return this.stairs[z]?.has(`${x},${y}`) ?? false;
  }

  getStairGraphic(x: number, y: number, z = this.activeDeck): StairGraphic | null {
    return this.stairs[z]?.get(`${x},${y}`)?.graphic ?? null;
  }

  getStairRotation(x: number, y: number, z = this.activeDeck): PlacementRotation {
    return this.stairs[z]?.get(`${x},${y}`)?.rotation ?? 0;
  }

  /** Stairs + boarding gangway — rooms cannot occupy these cells. */
  isReservedAccessCell(x: number, y: number, z = this.activeDeck): boolean {
    return this.isBoardingGangway(x, y, z) || this.hasStair(x, y, z);
  }

  getStairsOnDeck(z = this.activeDeck): Omit<StairCell, 'z'>[] {
    const map = this.stairs[z];
    if (!map) return [];
    const out: Omit<StairCell, 'z'>[] = [];
    for (const [key, stair] of map) {
      const [xs, ys] = key.split(',');
      out.push({ x: Number(xs), y: Number(ys), ...stair });
    }
    return out;
  }

  setStair(x: number, y: number, graphic: StairGraphic, z = this.activeDeck, rotation: PlacementRotation = 0): void {
    this.assertInBounds(x, y, z);
    if (![0, 1, 2, 3].includes(rotation)) rotation = 0;
    const current = this.stairs[z].get(`${x},${y}`);
    if (current?.graphic === graphic && (current.rotation ?? 0) === rotation) return;
    this.layoutChanged();
    this.stairs[z].set(`${x},${y}`, { graphic, ...(rotation ? { rotation } : {}) });
    for (const edge of [0, 1, 2, 3] as WallEdge[]) this.removeRailing(x, y, edge, z);
  }

  /** Rotate connected flights together; placement can supply a facing for a newly joined flight. */
  rotateStair(x: number, y: number, z = this.activeDeck, targetRotation?: PlacementRotation): PlacementRotation | null {
    if (!this.hasStair(x, y, z)) return null;
    const rotation = targetRotation ?? ((this.getStairRotation(x, y, z) + 1) % 4) as PlacementRotation;
    const linked = new Set<number>([z]);
    const pending = [z];
    const alignedX = (level: number) => x + deckColumnOffsetX(z, this.vesselClassId) - deckColumnOffsetX(level, this.vesselClassId);
    while (pending.length) {
      const level = pending.pop()!;
      const graphic = this.getStairGraphic(alignedX(level), y, level)!;
      for (const direction of [-1, 1]) {
        const next = level + direction;
        if (next < 0 || next >= this.decks.length || linked.has(next)) continue;
        const neighbor = this.getStairGraphic(alignedX(next), y, next);
        if (!neighbor) continue;
        const connected = direction > 0
          ? DeckManager.stairGoesUp(graphic) && DeckManager.stairGoesDown(neighbor)
          : DeckManager.stairGoesDown(graphic) && DeckManager.stairGoesUp(neighbor);
        if (connected) { linked.add(next); pending.push(next); }
      }
    }
    for (const level of linked) {
      const cellX = alignedX(level);
      this.setStair(cellX, y, this.getStairGraphic(cellX, y, level)!, level, rotation);
    }
    return rotation;
  }

  clearStair(x: number, y: number, z = this.activeDeck): boolean {
    const removed = this.stairs[z]?.delete(`${x},${y}`) ?? false;
    if (removed) this.layoutChanged();
    return removed;
  }

  /**
   * Cells a stair placement mode would write, relative to the targeted deck cell.
   * Single stairs connect upward, or downward from the top deck.
   * Returns null when the affected cells are unavailable or there is no neighboring deck.
   */
  planStairPlacement(
    mode: StairMode, x: number, y: number, z = this.activeDeck
  ): { x: number; y: number; z: number; graphic: StairGraphic }[] | null {
    if (!this.isBuildableCell(x, y, z)) return null;
    const plan = this.stairPlacementPlan(mode, x, y, z);
    if (!plan?.every(c => this.isBuildableCell(c.x, c.y, c.z) && !this.isStructureCell(c.x, c.y, c.z))) return null;
    // Adding an upward flight to a down landing must retain the existing lower link.
    return plan.map<StairCell>(cell => {
      const existing = this.getStairGraphic(cell.x, cell.y, cell.z);
      if (!existing || cell.graphic === 'column') return cell;
      if (existing === 'column') return { ...cell, graphic: existing };
      const up = DeckManager.stairGoesUp(existing) || DeckManager.stairGoesUp(cell.graphic);
      const down = DeckManager.stairGoesDown(existing) || DeckManager.stairGoesDown(cell.graphic);
      return { ...cell, graphic: up && down ? 'up_down' : cell.graphic };
    });
  }

  private stairPlacementPlan(
    mode: StairMode,
    x: number,
    y: number,
    z = this.activeDeck
  ): { x: number; y: number; z: number; graphic: StairGraphic }[] | null {
    this.assertInBounds(x, y, z);
    const deckCount = this.decks.length;
    const aligned = (cells: StairCell[]): StairCell[] => cells.map(cell => ({ ...cell,
      x: cell.x + deckColumnOffsetX(z, this.vesselClassId) - deckColumnOffsetX(cell.z, this.vesselClassId),
    }));
    if (mode === 'column') {
      const cells: { x: number; y: number; z: number; graphic: StairGraphic }[] = [];
      for (let dz = 0; dz < deckCount; dz++) {
        cells.push({ x, y, z: dz, graphic: 'column' });
      }
      return aligned(cells);
    }
    if (z + 1 < deckCount) {
      return aligned([
        { x, y, z, graphic: 'up' },
        { x, y, z: z + 1, graphic: 'down' },
      ]);
    }
    // On the top deck, the same tool connects to the deck below.
    if (z - 1 < 0) return null;
    return aligned([
      { x, y, z, graphic: 'down' },
      { x, y, z: z - 1, graphic: 'up' },
    ]);
  }

  /**
   * Ship-wide access graph: empty tiles, Hallway zones, and stair cells are walkable.
   * BFS starts at the boarding gangway on deck 0 and may climb/descend only through
   * player-placed stairs with complementary up/down graphics (never gangway-as-stairs).
   */
  computeShipAccessConnectivity(
    rooms: { id: string; typeId?: string; cells: { x: number; y: number }[]; z?: number }[]
  ): {
    gangway: { x: number; y: number };
    reachableByDeck: Map<number, Set<string>>;
    connectedRoomIds: string[];
    disconnectedRoomIds: string[];
    stairsConnectAllDecks: boolean;
    unreachableDeckZs: number[];
  } {
    const signature = rooms
      .map((r) => `${r.z ?? 0}:${r.id}:${r.typeId}:${r.cells.map((c) => `${c.x},${c.y}`).join('/')}`)
      .join(';');
    if (this.shipConnectivityCache?.signature === signature) {
      const cached = this.shipConnectivityCache.result;
      const reachableByDeck = new Map<number, Set<string>>();
      for (const [z, keys] of cached.reachableByDeck) reachableByDeck.set(z, new Set(keys));
      return {
        gangway: { ...cached.gangway },
        reachableByDeck,
        connectedRoomIds: [...cached.connectedRoomIds],
        disconnectedRoomIds: [...cached.disconnectedRoomIds],
        stairsConnectAllDecks: cached.stairsConnectAllDecks,
        unreachableDeckZs: [...cached.unreachableDeckZs],
      };
    }

    const gangway = this.getGangwayCell();
    const deckCount = this.decks.length;
    const occupiedByDeck: Set<string>[] = [];
    const hallwayByDeck: Set<string>[] = [];
    const stairKeysByDeck: Set<string>[] = [];
    for (let z = 0; z < deckCount; z++) {
      occupiedByDeck.push(new Set());
      hallwayByDeck.push(new Set());
      stairKeysByDeck.push(new Set(this.getStairsOnDeck(z).map((s) => `${s.x},${s.y}`)));
    }
    for (const r of rooms) {
      const z = r.z ?? 0;
      if (z < 0 || z >= deckCount) continue;
      for (const c of r.cells) {
        const key = `${c.x},${c.y}`;
        occupiedByDeck[z].add(key);
        if (r.typeId === 'hallway') hallwayByDeck[z].add(key);
      }
    }

    const isWalkable = (x: number, y: number, z: number) => {
      const key = `${x},${y}`;
      return stairKeysByDeck[z].has(key) || hallwayByDeck[z].has(key) || !occupiedByDeck[z].has(key);
    };

    const reachableByDeck = new Map<number, Set<string>>();
    for (let z = 0; z < deckCount; z++) reachableByDeck.set(z, new Set());
    const queue: { x: number; y: number; z: number }[] = [];
    const enqueue = (x: number, y: number, z: number) => {
      if (!this.isWalkableCell(x, y, z) || this.isStructureCell(x, y, z)) return;
      if (!isWalkable(x, y, z)) return;
      const keys = reachableByDeck.get(z)!;
      const key = `${x},${y}`;
      if (keys.has(key)) return;
      keys.add(key);
      queue.push({ x, y, z });
    };

    // Only the boarding gangway seeds the graph — upper decks need player stairs.
    enqueue(gangway.x, gangway.y, 0);

    const dirs: { dx: number; dy: number; edge: WallEdge }[] = [
      { dx: 0, dy: -1, edge: 0 },
      { dx: 1, dy: 0, edge: 1 },
      { dx: 0, dy: 1, edge: 2 },
      { dx: -1, dy: 0, edge: 3 },
    ];

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const { width, height } = this.getFootprint(cur.z);
      for (const d of dirs) {
        const nx = cur.x + d.dx;
        const ny = cur.y + d.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (this.hasMovementBarrier(cur.x, cur.y, d.edge, cur.z)) continue;
        enqueue(nx, ny, cur.z);
      }

      const graphic = this.getStairGraphic(cur.x, cur.y, cur.z);
      if (!graphic) continue;
      if (cur.z + 1 < deckCount && DeckManager.stairGoesUp(graphic)) {
        const x = cur.x + deckColumnOffsetX(cur.z, this.vesselClassId) - deckColumnOffsetX(cur.z + 1, this.vesselClassId);
        const above = this.getStairGraphic(x, cur.y, cur.z + 1);
        if (above && DeckManager.stairGoesDown(above)) enqueue(x, cur.y, cur.z + 1);
      }
      if (cur.z - 1 >= 0 && DeckManager.stairGoesDown(graphic)) {
        const x = cur.x + deckColumnOffsetX(cur.z, this.vesselClassId) - deckColumnOffsetX(cur.z - 1, this.vesselClassId);
        const below = this.getStairGraphic(x, cur.y, cur.z - 1);
        if (below && DeckManager.stairGoesUp(below)) enqueue(x, cur.y, cur.z - 1);
      }
    }

    const connectedRoomIds: string[] = [];
    const disconnectedRoomIds: string[] = [];
    for (const room of rooms) {
      if (room.typeId === 'hallway') continue;
      const z = room.z ?? 0;
      if (z < 0 || z >= deckCount) {
        disconnectedRoomIds.push(room.id);
        continue;
      }
      const reachable = reachableByDeck.get(z)!;
      const { width, height } = this.getFootprint(z);
      let connected = false;
      for (const c of room.cells) {
        for (const d of dirs) {
          const nx = c.x + d.dx;
          const ny = c.y + d.dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (this.hasMovementBarrier(c.x, c.y, d.edge, z)) continue;
          if (reachable.has(`${nx},${ny}`)) {
            connected = true;
            break;
          }
        }
        if (connected) break;
      }
      if (connected) connectedRoomIds.push(room.id);
      else disconnectedRoomIds.push(room.id);
    }

    const unreachableDeckZs: number[] = [];
    for (let z = 0; z < deckCount; z++) {
      if ((reachableByDeck.get(z)?.size ?? 0) === 0) unreachableDeckZs.push(z);
    }
    const stairsConnectAllDecks = unreachableDeckZs.length === 0;

    const result = {
      gangway,
      reachableByDeck,
      connectedRoomIds,
      disconnectedRoomIds,
      stairsConnectAllDecks,
      unreachableDeckZs,
    };
    const cachedReachable = new Map<number, Set<string>>();
    for (const [z, keys] of reachableByDeck) cachedReachable.set(z, new Set(keys));
    this.shipConnectivityCache = {
      signature,
      result: {
        gangway: { ...gangway },
        reachableByDeck: cachedReachable,
        connectedRoomIds: [...connectedRoomIds],
        disconnectedRoomIds: [...disconnectedRoomIds],
        stairsConnectAllDecks,
        unreachableDeckZs: [...unreachableDeckZs],
      },
    };
    return result;
  }

  /**
   * Per-deck slice of {@link computeShipAccessConnectivity}.
   * Rooms are assumed to live on `z` when they omit an explicit deck index.
   */
  computeHallwayConnectivity(
    roomsOnDeck: { id: string; typeId?: string; cells: { x: number; y: number }[]; z?: number }[],
    z = this.activeDeck
  ): {
    gangway: { x: number; y: number };
    reachableHallwayKeys: Set<string>;
    connectedRoomIds: string[];
    disconnectedRoomIds: string[];
    stairsConnectAllDecks: boolean;
    unreachableDeckZs: number[];
  } {
    const tagged = roomsOnDeck.map((r) => ({ ...r, z: r.z ?? z }));
    const ship = this.computeShipAccessConnectivity(tagged);
    const reachableHallwayKeys = new Set(ship.reachableByDeck.get(z) ?? []);
    const connectedRoomIds = ship.connectedRoomIds.filter((id) =>
      tagged.some((r) => r.id === id && (r.z ?? z) === z)
    );
    const disconnectedRoomIds = ship.disconnectedRoomIds.filter((id) =>
      tagged.some((r) => r.id === id && (r.z ?? z) === z)
    );
    return {
      gangway: ship.gangway,
      reachableHallwayKeys,
      connectedRoomIds,
      disconnectedRoomIds,
      stairsConnectAllDecks: ship.stairsConnectAllDecks,
      unreachableDeckZs: ship.unreachableDeckZs,
    };
  }

  /**
   * Fast wall-aware tile BFS so passengers and crew walk along hallways and through doorways
   * instead of clipping through solid bulkheads.
   */
  findTilePath(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    z = this.activeDeck,
    blockedCells?: ReadonlySet<string>
  ): { x: number; y: number }[] {
    const { width, height } = this.getFootprint(z);
    const startX = clamp(Math.round(sx), 0, width - 1);
    const startY = clamp(Math.round(sy), 0, height - 1);
    const goalX = clamp(Math.round(tx), 0, width - 1);
    const goalY = clamp(Math.round(ty), 0, height - 1);
    if (!this.isWalkableCell(startX, startY, z) || !this.isWalkableCell(goalX, goalY, z) ||
      this.isStructureCell(startX, startY, z) || this.isStructureCell(goalX, goalY, z)) return [];
    if (startX === goalX && startY === goalY) return [{ x: goalX, y: goalY }];

    const dirs: { dx: number; dy: number; edge: WallEdge }[] = [
      { dx: 0, dy: -1, edge: 0 },
      { dx: 1, dy: 0, edge: 1 },
      { dx: 0, dy: 1, edge: 2 },
      { dx: -1, dy: 0, edge: 3 },
    ];

    const visited = new Int16Array(width * height).fill(-1);
    const queueX: number[] = [startX];
    const queueY: number[] = [startY];
    const startIdx = startY * width + startX;
    visited[startIdx] = startIdx;

    let head = 0;
    let found = false;
    while (head < queueX.length) {
      const cx = queueX[head];
      const cy = queueY[head];
      head++;
      if (cx === goalX && cy === goalY) {
        found = true;
        break;
      }
      const cIdx = cy * width + cx;
      for (const d of dirs) {
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !this.isWalkableCell(nx, ny, z) || this.isStructureCell(nx, ny, z)) continue;
        if (this.hasMovementBarrier(cx, cy, d.edge, z)) continue;
        if (blockedCells?.has(`${nx},${ny}`)) continue;
        const nIdx = ny * width + nx;
        if (visited[nIdx] !== -1) continue;
        visited[nIdx] = cIdx;
        queueX.push(nx);
        queueY.push(ny);
      }
    }

    // Unreachable goals used to return a fake single-tile path that made NPCs
    // clip through walls / look like they teleported. Stay put instead.
    if (!found) return [];
    const path: { x: number; y: number }[] = [];
    let cur = goalY * width + goalX;
    while (cur !== startIdx) {
      path.push({ x: cur % width, y: Math.floor(cur / width) });
      cur = visited[cur];
    }
    path.reverse();
    return path;
  }

  exportAllWalls(): SavedWallSegment[] {
    const out: SavedWallSegment[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const seg of this.getWallSegments(z)) {
        out.push({ ...seg, z });
      }
    }
    return out;
  }

  exportAllDoors(): { x: number; y: number; edge: WallEdge; z: number }[] {
    const out: { x: number; y: number; edge: WallEdge; z: number }[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const seg of this.getDoorSegments(z)) {
        out.push({ ...seg, z });
      }
    }
    return out;
  }

  exportAllStairs(): StairCell[] {
    const out: StairCell[] = [];
    for (let z = 0; z < this.decks.length; z++) {
      for (const s of this.getStairsOnDeck(z)) {
        out.push({ ...s, z });
      }
    }
    return out;
  }

  /** Wipe every wall, door, and stair on every deck (fresh redesign after buying a new vessel). */
  clearAllWallsAndDoors(): void {
    this.lights.clear();
    this.layoutChanged();
    for (let z = 0; z < this.walls.length; z++) {
      this.walls[z].clear();
      this.doors[z].clear();
      this.railings[z].clear();
      this.stairs[z].clear();
      this.deckOpenings[z].clear();
    }
  }

  /** Clear roomType tags from every cell (sim rooms are the source of truth). */
  clearAllRoomCellTags(): void {
    for (let z = 0; z < this.decks.length; z++) {
      for (const [key, cell] of this.decks[z]) {
        if (cell.roomType !== undefined) {
          const { roomType: _rt, ...rest } = cell;
          void _rt;
          this.decks[z].set(key, rest);
        }
      }
    }
  }

  importAllWalls(
    width: number,
    height: number,
    deckCount: number,
    walls: SavedWallSegment[],
    doors: { x: number; y: number; edge: WallEdge; z: number }[] = [],
    stairs: StairCell[] = [],
    _initializeBowGlazing = false,
    _previousSternRows?: number,
    _previousTiamatSternVersion?: number,
    previousSternVersion = STERN_BALCONY_VERSION
  ): void {
    // Keep the legacy argument position for stern migrations; imports never generate glazing.
    void _initializeBowGlazing;
    void _previousSternRows;
    void _previousTiamatSternVersion;
    this.layoutChanged();
    this.footprint = { width, height };
    this.decks = [];
    this.walls = [];
    this.doors = [];
    this.railings = [];
    this.lights.clear();
    this.stairs = [];
    this.deckOpenings = [];
    for (let i = 0; i < deckCount; i++) {
      this.decks.push(new Map());
      this.walls.push(new Map());
      this.doors.push(new Map());
      this.railings.push(new Map());
      this.stairs.push(new Map());
      this.deckOpenings.push(new Set());
    }
    this.activeDeck = 0;
    const shift = (z: number) => savedDeckShift({ sternBalconyVersion: previousSternVersion }, this.vesselClassId, deckCount, z);
    for (const w of walls) {
      const x = w.bowWindow && w.edge === 1 ? this.getWidth(w.z) - 1 : w.x + shift(w.z);
      // Remove the old factory front from uppermost decks, preserving authored panels and lower glazing.
      if (deckCount > 1 && w.z === deckCount - 1 && w.bowWindow && w.style === 'tinted_glass' &&
        w.edge === 1 && x === this.getWidth(w.z) - 1) continue;
      const bowHalfWall = w.z >= 0 && w.z < deckCount && this.isBowHalfWallCell(x, w.y, w.edge, w.z);
      if (w.z >= 0 && w.z < deckCount && x >= 0 && (x < this.getWidth(w.z) || bowHalfWall) && w.y >= 0 && w.y < height &&
        (bowHalfWall || this.isWalkableCell(x, w.y, w.z))) {
        const style = isGlassWall(w.style) || w.style === 'slanted_solid' ? w.style : 'solid';
        this.addWall(x, w.y, w.edge, w.z, style, w.bowWindow, w.shape);
      }
    }
    for (const d of doors) {
      const x = d.x + shift(d.z);
      if (d.z >= 0 && d.z < deckCount && x >= 0 && x < this.getWidth(d.z) && d.y >= 0 && d.y < height &&
        this.isWalkableCell(x, d.y, d.z) &&
        !(this.isCornerCell(x, d.y, d.z) && isCornerExteriorEdge(deckCorner(this.getWidth(d.z), height, x, d.y)!, d.edge))) {
        this.toggleDoor(x, d.y, d.edge, d.z);
      }
    }
    const legacyStairs = previousSternVersion < 4 && this.vesselClassId !== 'tiamat';
    const stairColumns = new Map<string, number>();
    if (legacyStairs) for (const s of stairs) {
      const worldX = s.x + shift(s.z) + s.z * STERN_BALCONY_ROWS;
      const key = `${worldX},${s.y}`;
      // A former last-column shaft must move as one assembly if its upper
      // landing would otherwise fall into the new half-width bow strip.
      const limit = this.getWidth(s.z) - 1 + deckColumnOffsetX(s.z, this.vesselClassId);
      stairColumns.set(key, Math.min(stairColumns.get(key) ?? worldX, limit));
    }
    for (const s of stairs) {
      // Older stairs used an entire stern row per level to identify matching
      // landings. Reconnect those pairs on the shared grid without moving rooms.
      const oldWorldX = s.x + shift(s.z) + s.z * STERN_BALCONY_ROWS;
      const x = legacyStairs ? stairColumns.get(`${oldWorldX},${s.y}`)! - deckColumnOffsetX(s.z, this.vesselClassId)
        : s.x + shift(s.z);
      if (
        s.z >= 0 &&
        s.z < deckCount &&
        x >= 0 &&
        x < this.getWidth(s.z) &&
        s.y >= 0 &&
        s.y < height && this.isWalkableCell(x, s.y, s.z) &&
        (s.graphic === 'column' || s.graphic === 'up_down' || s.graphic === 'up' || s.graphic === 'down')
      ) {
        this.setStair(x, s.y, s.graphic, s.z, s.rotation);
      }
    }
  }

  private assertInBounds(x: number, y: number, z = this.activeDeck): void {
    if (!this.isWalkableCell(x, y, z)) {
      throw new Error(
        `Cell (${x},${y}) outside Deck ${z + 1} footprint ${this.getWidth(z)}×${this.getHeight()}`
      );
    }
  }

  private isBowHalfWallCell(x: number, y: number, edge: WallEdge, z: number): boolean {
    return Number.isInteger(z) && z >= 0 && z < this.getDeckCount()
      && deckEdgeRemainder(z, this.vesselClassId) > 0
      && x === this.getWidth(z) && y >= 0 && y < this.getHeight()
      && (edge === 0 || edge === 2);
  }

  private assertWallInBounds(x: number, y: number, edge: WallEdge, z = this.activeDeck): void {
    if (this.isBowHalfWallCell(x, y, edge, z)) return;
    this.assertInBounds(x, y, z);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
