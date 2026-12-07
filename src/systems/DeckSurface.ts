import { deckEdgeRemainder } from '@/sim/DeckLayout';
import type { VesselClassId } from '@/sim/types';
import { shipOutline } from '@/systems/ShipHull';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';

type Point = { x: number; y: number };

export function deckSurfacePolygon(vessel: VesselClassId, width: number, height: number, z: number): Point[] {
  const shape = vessel === 'tiamat' ? tiamatDeckOutline(width, height, z) : shipOutline(width, height, z);
  const offset = deckEdgeRemainder(z, vessel);
  return shape.getPoints(32).map(p => ({ x: p.x + offset, y: -p.y }));
}

/** Include curved aprons and half tiles without making them construction sites. */
export function deckSurfaceCells(vessel: VesselClassId, width: number, height: number, z: number): Set<string> {
  const polygon = deckSurfacePolygon(vessel, width, height, z);
  const cells = new Set<string>();
  const minX = Math.floor(Math.min(...polygon.map(p => p.x)) + 0.5);
  const maxX = Math.floor(Math.max(...polygon.map(p => p.x)) + 0.5);
  const minY = Math.floor(Math.min(...polygon.map(p => p.y)) + 0.5);
  const maxY = Math.floor(Math.max(...polygon.map(p => p.y)) + 0.5);
  for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
    let clipped = polygon;
    for (const [axis, boundary, sign] of [['x', x - 0.5, 1], ['x', x + 0.5, -1],
      ['y', y - 0.5, 1], ['y', y + 0.5, -1]] as const) {
      const next: Point[] = [];
      for (let i = 0; i < clipped.length; i++) {
        const a = clipped[i], b = clipped[(i + 1) % clipped.length];
        const insideA = (a[axis] - boundary) * sign >= 0, insideB = (b[axis] - boundary) * sign >= 0;
        if (insideA) next.push(a);
        if (insideA !== insideB) {
          const t = (boundary - a[axis]) / (b[axis] - a[axis]);
          next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
      clipped = next;
    }
    const area = clipped.reduce((sum, a, i) => {
      const b = clipped[(i + 1) % clipped.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0);
    if (Math.abs(area) > 1e-8) cells.add(`${x},${y}`);
  }
  return cells;
}

/** Trim new guardrails where a cut reaches a rounded exterior edge. */
export function clipDeckSurfaceRail(from: Point, to: Point, polygon: Point[]): [Point, Point][] {
  const dx = to.x - from.x, dy = to.y - from.y;
  const at = (t: number): Point => ({ x: from.x + dx * t, y: from.y + dy * t });
  const cuts = [0, 1];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const ex = b.x - a.x, ey = b.y - a.y, cross = dx * ey - dy * ex;
    if (Math.abs(cross) < 1e-10) continue;
    const ax = a.x - from.x, ay = a.y - from.y;
    const t = (ax * ey - ay * ex) / cross, u = (ax * dy - ay * dx) / cross;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
  }
  cuts.sort((a, b) => a - b);
  const result: [Point, Point][] = [];
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] < 1e-8) continue;
    const p = at((cuts[i] + cuts[i - 1]) / 2);
    const onEdge = polygon.some((a, j) => {
      const b = polygon[(j + 1) % polygon.length], dx = b.x - a.x, dy = b.y - a.y;
      return Math.hypot(dx, dy) > 1e-10 && Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) < 1e-8
        && (p.x - a.x) * (p.x - b.x) + (p.y - a.y) * (p.y - b.y) <= 1e-8;
    });
    if (isInsideDeckSurface(p, polygon) || onEdge) result.push([at(cuts[i - 1]), at(cuts[i])]);
  }
  return result;
}

export function isInsideDeckSurface(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let j = 0, k = polygon.length - 1; j < polygon.length; k = j++) {
    const a = polygon[j], b = polygon[k];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
