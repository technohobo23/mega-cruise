import type { WallEdge } from '@/core/DeckManager';
import { deckWidth } from '@/sim/DeckLayout';
import { isVesselDeckCell, isVesselStructureCell } from '@/sim/VesselDecks';
import type { SimSnapshot } from '@/sim/types';
import { isPassengerAccessibleRoom } from '@/sim/staffing';
import { bridgePlacement } from '@/systems/BridgeLayout';
import { bowLength, shipOutline } from '@/systems/ShipHull';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { deckOffsetX } from '@/systems/ThreeAssets';
import { parkPathBlockers } from '@/systems/WaterslideLayout';
import type { TilePathFinder } from '@/systems/ShipAgents';

export type DeckWallQuery = (x: number, y: number, edge: WallEdge, z: number) => boolean;
interface Point { x: number; y: number }
export interface DeckLeisureSpot extends Point { facing: number }
const DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const key = (x: number, y: number) => `${x},${y}`;

/** Passenger access to the actual deck plates, including the non-buildable stern apron and bow. */
export class DeckLeisure {
  private signature = '';
  private decks = new Map<number, { cells: Map<string, Point>; spots: DeckLeisureSpot[] }>();
  private hasWall?: DeckWallQuery;
  private isWalkable?: (x: number, y: number, z: number) => boolean;

  setWallQuery(query: DeckWallQuery): void { this.hasWall = query; }
  setWalkableQuery(query: (x: number, y: number, z: number) => boolean): void { this.isWalkable = query; }

  spots(snap: SimSnapshot, z: number): DeckLeisureSpot[] {
    const blocked = this.blocked(snap, z, false);
    const occupied = new Set(snap.rooms.filter(r => r.z === z && r.typeId !== 'hallway')
      .flatMap(r => r.cells.map(c => key(c.x, c.y))));
    const stairs = new Set(snap.hallwayReport.stairCells.filter(c => c.z === z).map(c => key(c.x, c.y)));
    const width = deckWidth(snap.hullWidth, snap.deckCount, z, snap.vesselClassId);
    return this.layout(snap, z).spots.filter(p => {
      if (blocked.has(key(p.x, p.y)) || occupied.has(key(p.x, p.y)) || stairs.has(key(p.x, p.y))) return false;
      if (!this.hasWall && (p.x < 0 || p.x >= width)) return false;
      const edge = directionEdge(Math.sin(p.facing), Math.cos(p.facing));
      return !this.hasWall?.(p.x, p.y, edge, z);
    });
  }

  path(snap: SimSnapshot, sx: number, sy: number, tx: number, ty: number, z: number,
    swimwear: boolean, interior: TilePathFinder): Point[] {
    const width = deckWidth(snap.hullWidth, snap.deckCount, z, snap.vesselClassId);
    const inside = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < snap.hullHeight;
    if (inside(Math.round(sx), Math.round(sy)) && inside(tx, ty)) {
      const route = interior(sx, sy, tx, ty, z, swimwear);
      if (route.length || !this.hasWall) return route;
    }
    if (!this.hasWall) return [];
    const { cells } = this.layout(snap, z), blocked = this.blocked(snap, z, swimwear);
    const start = key(Math.round(sx), Math.round(sy)), goal = key(tx, ty);
    if (!cells.has(start) || !cells.has(goal) || blocked.has(goal)) return [];
    const queue = [cells.get(start)!], previous = new Map<string, string | null>([[start, null]]);
    for (let head = 0; head < queue.length && !previous.has(goal); head++) {
      const p = queue[head];
      for (let edge = 0; edge < DIRECTIONS.length; edge++) {
        const [dx, dy] = DIRECTIONS[edge], next = key(p.x + dx, p.y + dy);
        if (!cells.has(next) || previous.has(next) || blocked.has(next)) continue;
        // Query both sides: perimeter walls are stored on the construction-grid side.
        if (this.hasWall(p.x, p.y, edge as WallEdge, z) ||
          this.hasWall(p.x + dx, p.y + dy, ((edge + 2) % 4) as WallEdge, z)) continue;
        previous.set(next, key(p.x, p.y)); queue.push(cells.get(next)!);
      }
    }
    if (!previous.has(goal)) return [];
    const path: Point[] = [];
    for (let at = goal; at !== start; at = previous.get(at)!) path.push(cells.get(at)!);
    return path.length ? path.reverse() : [cells.get(start)!];
  }

  private blocked(snap: SimSnapshot, z: number, swimwear: boolean): Set<string> {
    const blocked = new Set(parkPathBlockers(snap.rooms, !swimwear).get(z));
    if (this.isWalkable) {
      const width = deckWidth(snap.hullWidth, snap.deckCount, z, snap.vesselClassId);
      for (let x = 0; x < width; x++) for (let y = 0; y < snap.hullHeight; y++) {
        if (!this.isWalkable(x, y, z)) blocked.add(key(x, y));
      }
    }
    for (const room of snap.rooms) if (room.z === z && !isPassengerAccessibleRoom(room.typeId)) {
      for (const cell of room.cells) blocked.add(key(cell.x, cell.y));
    }
    return blocked;
  }

  private layout(snap: SimSnapshot, z: number) {
    const signature = `${snap.vesselClassId}:${snap.hullWidth}:${snap.hullHeight}:${snap.deckCount}`;
    if (signature !== this.signature) { this.signature = signature; this.decks.clear(); }
    const cached = this.decks.get(z);
    if (cached) return cached;
    const width = deckWidth(snap.hullWidth, snap.deckCount, z, snap.vesselClassId), height = snap.hullHeight;
    const shape = snap.vesselClassId === 'tiamat' ? tiamatDeckOutline(width, height, z) : shipOutline(width, height, z);
    const contour = shape.getPoints(48).map(p => ({ x: p.x, y: -p.y }));
    const cells = new Map<string, Point>(), spots: DeckLeisureSpot[] = [];
    const minX = Math.ceil(Math.min(...contour.map(p => p.x))), maxX = Math.floor(Math.max(...contour.map(p => p.x)));
    for (let x = minX; x <= maxX; x++) for (let y = 0; y < height; y++) {
      if (!contains(contour, x, y) || DIRECTIONS.some(([dx, dy]) => !contains(contour, x + dx * 0.2, y + dy * 0.2))) continue;
      if (x >= 0 && x < width && !isVesselDeckCell(snap.vesselClassId, width, height, snap.deckCount, x, y, z)) continue;
      if (isVesselStructureCell(snap.vesselClassId, snap.deckCount, x, y, z, width)) continue;
      // Keep guests clear of the stern wheelhouse support and the fixed mooring fittings.
      const bridge = bridgePlacement(snap.vesselClassId, width, height, snap.deckCount);
      if (z === snap.deckCount - 1 && bridge.name === 'stern-bridge' &&
        Math.abs(x + deckOffsetX(z, snap.vesselClassId) - bridge.x) < 0.62 &&
        Math.abs(y - bridge.z) < Math.max(1.7, height * 0.45) * 0.44 + 0.2) continue;
      if (z === 0 && Math.hypot(x - width - bowLength(height) * 0.8, y - (height - 1) / 2) < 0.6) continue;
      cells.set(key(x, y), { x, y });
      const edge = nearestEdge(contour, x, y);
      if (edge.distance < 1.2) spots.push({ x, y, facing: Math.atan2(edge.x - x, edge.y - y) });
    }
    const result = { cells, spots };
    this.decks.set(z, result);
    return result;
  }
}

function directionEdge(x: number, y: number): WallEdge {
  return Math.abs(x) > Math.abs(y) ? x > 0 ? 1 : 3 : y > 0 ? 2 : 0;
}

function contains(contour: Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const a = contour[i], b = contour[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function nearestEdge(contour: Point[], x: number, y: number) {
  let nearest = { x, y, distance: Infinity };
  for (let i = 1; i < contour.length; i++) {
    const a = contour[i - 1], b = contour[i], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const px = a.x + dx * t, py = a.y + dy * t, distance = Math.hypot(x - px, y - py);
    if (distance < nearest.distance) nearest = { x: px, y: py, distance };
  }
  return nearest;
}
