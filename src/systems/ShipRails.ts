import * as THREE from 'three';
import { type DeckManager, isSlantedWall, type RailingSegment, WallSegment } from '@/core/DeckManager';
import { slantedPanelEnds } from '@/systems/WallPanels';
import { RAIL_HEIGHT, RAIL_POST_SPACING } from '@/systems/RailingDimensions';
import { clipDeckSurfaceRail, deckSurfacePolygon } from '@/systems/DeckSurface';
import type { DeckOutsideBandLayout } from '@/systems/DeckOpenings';

export interface RailGap { minX: number; maxX: number; minZ: number; maxZ: number }

/** Walls replace the adjacent outer rail, including the deck's small side overhang. */
export function wallRailGaps(walls: readonly WallSegment[]): RailGap[] {
  const keys = new Set(walls.filter((wall) => wall.shape !== 'curved' && isSlantedWall(wall.style)).map((wall) => `${wall.x},${wall.y},${wall.edge}`));
  return walls.flatMap((wall) => {
    if (wall.shape === 'curved') return [{ minX: wall.x - 0.5, maxX: wall.x + 0.5,
      minZ: wall.y - 0.75, maxZ: wall.y + 0.75 }];
    const x = wall.x + (wall.edge === 1 ? 0.5 : wall.edge === 3 ? -0.5 : 0);
    const z = wall.y + (wall.edge === 2 ? 0.5 : wall.edge === 0 ? -0.5 : 0);
    const horizontal = wall.edge === 0 || wall.edge === 2;
    const gaps = [{ minX: x - (horizontal ? 0.5 : 0.25), maxX: x + (horizontal ? 0.5 : 0.25),
      minZ: z - (horizontal ? 0.25 : 0.5), maxZ: z + (horizontal ? 0.25 : 0.5) }];
    if (isSlantedWall(wall.style)) {
      const ends = slantedPanelEnds(wall, keys);
      const [nx, nz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][wall.edge];
      for (const side of [-1, 1]) {
        if (!(side < 0 ? ends.left : ends.right)) continue;
        const cx = x + nz * side * 0.5, cz = z - nx * side * 0.5;
        // The glass end returns one full cell inward; remove the rail beside that return too.
        const fromX = cx - nx, fromZ = cz - nz, toX = cx + nx * 0.25, toZ = cz + nz * 0.25;
        gaps.push({ minX: Math.min(fromX, toX) - Math.abs(nz) * 0.25, maxX: Math.max(fromX, toX) + Math.abs(nz) * 0.25,
          minZ: Math.min(fromZ, toZ) - Math.abs(nx) * 0.25, maxZ: Math.max(fromZ, toZ) + Math.abs(nx) * 0.25 });
      }
    }
    return gaps;
  });
}

/** Player rails own their whole exterior bay, even when a facade has moved the deck rim inward. */
export function railingRailGaps(deck: DeckManager, z: number, railings: readonly RailingSegment[] = deck.getRailings(z)): RailGap[] {
  return railings.map(({ x, y, edge }) => {
    const gap = wallRailGaps([{ x, y, edge }])[0];
    if (edge === 0 && y === 0) { gap.minZ = -Infinity; gap.maxZ = y + 0.5; }
    if (edge === 2 && y === deck.getHeight() - 1) { gap.minZ = y - 0.5; gap.maxZ = Infinity; }
    if (edge === 1 && x === deck.getWidth(z) - 1) { gap.minX = x - 0.5; gap.maxX = Infinity; }
    if (edge === 3 && x === 0) { gap.minX = -Infinity; gap.maxX = x + 0.5; }
    return gap;
  });
}

/** Guard solid decking beside balcony openings; omit shared cutout edges and existing walls. */
export function balconyRailSegments(deck: DeckManager, z: number, band?: DeckOutsideBandLayout): [THREE.Vector2, THREE.Vector2][] {
  const openings = deck.getDeckCutouts(z);
  if (!openings.length) return [];
  const gaps = wallRailGaps([...deck.getWallSegments(z), ...deck.getRailings(z).map(({ x, y, edge }) => ({ x, y, edge }))]);
  const surface = deckSurfacePolygon(deck.getVesselClass(), deck.getWidth(z), deck.getHeight(), z);
  const segments: [THREE.Vector2, THREE.Vector2][] = [];
  const exterior = new Set(band?.exteriorCells.map(cell => `${cell.x},${cell.y}`));
  for (const { x, y } of openings) {
    if (exterior.has(`${x},${y}`)) continue;
    const edges = [
      { dx: 0, dy: -1, from: [x - 0.5, y - 0.5], to: [x + 0.5, y - 0.5] },
      { dx: 1, dy: 0, from: [x + 0.5, y - 0.5], to: [x + 0.5, y + 0.5] },
      { dx: 0, dy: 1, from: [x + 0.5, y + 0.5], to: [x - 0.5, y + 0.5] },
      { dx: -1, dy: 0, from: [x - 0.5, y + 0.5], to: [x - 0.5, y - 0.5] },
    ];
    for (const edge of edges) {
      if (!deck.isDeckingCell(x + edge.dx, y + edge.dy, z) || deck.hasDeckOpening(x + edge.dx, y + edge.dy, z)) continue;
      for (const [from, to] of clipDeckSurfaceRail({ x: edge.from[0], y: edge.from[1] }, { x: edge.to[0], y: edge.to[1] }, surface)) {
        segments.push(...visibleRailSegments(new THREE.Vector2(from.x, from.y), new THREE.Vector2(to.x, to.y), gaps));
      }
    }
  }
  for (const path of band?.paths ?? []) for (let i = 1; i < path.length; i++) {
    for (const [from, to] of clipDeckSurfaceRail(path[i - 1], path[i], surface)) {
      segments.push(...visibleRailSegments(new THREE.Vector2(from.x, from.y), new THREE.Vector2(to.x, to.y), gaps));
    }
  }
  return segments;
}

/** Order cutout edges into runs so curves use regular post spacing and continuous handrails. */
export function railSegmentRuns(segments: readonly [THREE.Vector2, THREE.Vector2][]): THREE.CurvePath<THREE.Vector2>[] {
  const key = (p: THREE.Vector2) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`;
  const adjacent = new Map<string, number[]>();
  segments.forEach((edge, i) => edge.forEach(p => {
    const list = adjacent.get(key(p)) ?? []; list.push(i); adjacent.set(key(p), list);
  }));
  const unused = new Set(segments.map((_, i) => i)), runs: THREE.CurvePath<THREE.Vector2>[] = [];
  while (unused.size) {
    const first = [...unused].find(i => segments[i].some(p => adjacent.get(key(p))!.length === 1)) ?? unused.values().next().value!;
    const edge = segments[first];
    let p = adjacent.get(key(edge[1]))!.length === 1 ? edge[1] : edge[0];
    const path = new THREE.CurvePath<THREE.Vector2>();
    for (;;) {
      const next = adjacent.get(key(p))?.find(i => unused.has(i));
      if (next === undefined) break;
      unused.delete(next);
      const [a, b] = segments[next], to = key(a) === key(p) ? b : a;
      if (p.distanceToSquared(to) > 1e-12) path.add(new THREE.LineCurve(p, to));
      p = to;
    }
    if (path.curves.length) runs.push(path);
  }
  return runs;
}

/** Subtract exact gate/wall spans rather than dropping whole railing sections. */
export function visibleRailSegments(from: THREE.Vector2, to: THREE.Vector2, gaps: readonly RailGap[]): [THREE.Vector2, THREE.Vector2][] {
  let intervals = [[0, 1]];
  for (const gap of gaps) {
    let low = 0, high = 1;
    for (const [start, end, min, max] of [[from.x, to.x, gap.minX, gap.maxX], [from.y, to.y, gap.minZ, gap.maxZ]]) {
      const delta = end - start;
      if (Math.abs(delta) < 1e-8) {
        if (start < min || start > max) { high = -1; break; }
      } else {
        const a = (min - start) / delta, b = (max - start) / delta;
        low = Math.max(low, Math.min(a, b)); high = Math.min(high, Math.max(a, b));
      }
    }
    if (high <= low) continue;
    intervals = intervals.flatMap(([a, b]) => {
      if (high <= a || low >= b) return [[a, b]];
      const remaining: number[][] = [];
      if (a < low) remaining.push([a, low]);
      if (high < b) remaining.push([high, b]);
      return remaining;
    });
  }
  return intervals.map(([a, b]) => [from.clone().lerp(to, a), from.clone().lerp(to, b)]);
}

/** Keep the outline seam inside a connected run, rather than treating it as two open ends. */
export function connectedRailRuns(path: readonly THREE.Vector2[], gaps: readonly RailGap[]): THREE.CurvePath<THREE.Vector2>[] {
  const runs: THREE.CurvePath<THREE.Vector2>[] = [];
  let previousEnd: THREE.Vector2 | undefined;
  for (let i = 1; i < path.length; i++) {
    for (const [from, to] of visibleRailSegments(path[i - 1], path[i], gaps)) {
      if (from.distanceToSquared(to) < 1e-12) continue;
      if (!previousEnd || previousEnd.distanceToSquared(from) > 1e-12) runs.push(new THREE.CurvePath<THREE.Vector2>());
      runs[runs.length - 1].add(new THREE.LineCurve(from, to));
      previousEnd = to;
    }
  }
  if (runs.length > 1 && runs[0].getPoint(0).distanceToSquared(runs[runs.length - 1].getPoint(1)) < 1e-12) {
    const last = runs.pop()!;
    for (const curve of runs[0].curves) last.add(curve);
    runs[0] = last;
  }
  return runs;
}

/** Runs keep full-height ends by default; tapering is opt-in for hulls or placed sloped terminations. */
export function railRunLayout(run: THREE.CurvePath<THREE.Vector2>, keepLevel: (point: THREE.Vector2) => boolean,
  termination: 'auto' | 'regular' | 'sloped' = 'regular'): {
  topRail: THREE.Vector3[]; posts: THREE.Vector3[];
} {
  const length = run.getLength();
  const sections = Math.max(1, Math.ceil(length / RAIL_POST_SPACING));
  const spacing = length / sections;
  const taperLength = termination === 'sloped' ? Math.min(spacing * 2, length / 3) : spacing * 2;
  const corners = [0, ...run.getCurveLengths()];
  const closed = run.getPoint(0).distanceToSquared(run.getPoint(1)) < 1e-12;
  const canTaper = (start: boolean): boolean => {
    if (closed || termination === 'regular' || termination === 'auto' && sections < 5) return false;
    if (termination === 'sloped') return !keepLevel(run.getPoint(start ? 0 : 1));
    const distances = [0, spacing, spacing * 2, ...corners.filter(d => start ? d < spacing * 2 : d > length - spacing * 2)
      .map(d => start ? d : length - d)];
    return distances.every(d => !keepLevel(run.getPoint((start ? d : length - d) / length)));
  };
  const taperStart = canTaper(true), taperEnd = canTaper(false);
  const pointAt = (distance: number): THREE.Vector3 => {
    distance = THREE.MathUtils.clamp(distance, 0, length);
    const point = run.getPoint(distance / length);
    const rise = Math.min(1, taperStart ? distance / taperLength : 1,
      taperEnd ? (length - distance) / taperLength : 1);
    return new THREE.Vector3(point.x, RAIL_HEIGHT * rise, point.y);
  };
  const distances = [...corners];
  if (taperStart) distances.push(taperLength);
  if (taperEnd) distances.push(length - taperLength);
  distances.sort((a, b) => a - b);
  return {
    topRail: distances.filter((d, i) => i === 0 || d - distances[i - 1] > 1e-8).map(pointAt),
    posts: Array.from({ length: sections + 1 }, (_, i) => pointAt(i * spacing)),
  };
}
