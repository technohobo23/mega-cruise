import * as THREE from 'three';
import { type DeckManager, isSlantedWall, WallSegment } from '@/core/DeckManager';
import { slantedPanelEnds } from '@/systems/WallPanels';
import { RAIL_HEIGHT, RAIL_POST_SPACING } from '@/systems/RailingDimensions';

export interface RailGap { minX: number; maxX: number; minZ: number; maxZ: number }

/** Walls replace the adjacent outer rail, including the deck's small side overhang. */
export function wallRailGaps(walls: readonly WallSegment[]): RailGap[] {
  const keys = new Set(walls.filter((wall) => isSlantedWall(wall.style)).map((wall) => `${wall.x},${wall.y},${wall.edge}`));
  return walls.flatMap((wall) => {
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

/** Guard solid decking beside balcony openings; omit shared cutout edges and existing walls. */
export function balconyRailSegments(deck: DeckManager, z: number): [THREE.Vector2, THREE.Vector2][] {
  const gaps = wallRailGaps(deck.getWallSegments(z));
  const segments: [THREE.Vector2, THREE.Vector2][] = [];
  for (const { x, y } of deck.getDeckOpenings(z)) {
    const edges = [
      { dx: 0, dy: -1, from: [x - 0.5, y - 0.5], to: [x + 0.5, y - 0.5] },
      { dx: 1, dy: 0, from: [x + 0.5, y - 0.5], to: [x + 0.5, y + 0.5] },
      { dx: 0, dy: 1, from: [x + 0.5, y + 0.5], to: [x - 0.5, y + 0.5] },
      { dx: -1, dy: 0, from: [x - 0.5, y + 0.5], to: [x - 0.5, y - 0.5] },
    ];
    for (const edge of edges) {
      if (!deck.isBuildableCell(x + edge.dx, y + edge.dy, z)) continue;
      segments.push(...visibleRailSegments(new THREE.Vector2(...edge.from), new THREE.Vector2(...edge.to), gaps));
    }
  }
  return segments;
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

/** Taper the handrail to deck level over two bays at each open end of a five-or-more-bay run. */
export function railRunLayout(run: THREE.CurvePath<THREE.Vector2>, keepLevel: (point: THREE.Vector2) => boolean): {
  topRail: THREE.Vector3[]; posts: THREE.Vector3[];
} {
  const length = run.getLength();
  const sections = Math.max(1, Math.ceil(length / RAIL_POST_SPACING));
  const spacing = length / sections;
  const corners = [0, ...run.getCurveLengths()];
  const closed = run.getPoint(0).distanceToSquared(run.getPoint(1)) < 1e-12;
  const canTaper = (start: boolean): boolean => {
    if (closed || sections < 5) return false;
    const distances = [0, spacing, spacing * 2, ...corners.filter(d => start ? d < spacing * 2 : d > length - spacing * 2)
      .map(d => start ? d : length - d)];
    return distances.every(d => !keepLevel(run.getPoint((start ? d : length - d) / length)));
  };
  const taperStart = canTaper(true), taperEnd = canTaper(false);
  const pointAt = (distance: number): THREE.Vector3 => {
    distance = THREE.MathUtils.clamp(distance, 0, length);
    const point = run.getPoint(distance / length);
    const rise = Math.min(1, taperStart ? distance / (spacing * 2) : 1,
      taperEnd ? (length - distance) / (spacing * 2) : 1);
    return new THREE.Vector3(point.x, RAIL_HEIGHT * rise, point.y);
  };
  const distances = [...corners];
  if (taperStart) distances.push(spacing * 2);
  if (taperEnd) distances.push(length - spacing * 2);
  distances.sort((a, b) => a - b);
  return {
    topRail: distances.filter((d, i) => i === 0 || d - distances[i - 1] > 1e-8).map(pointAt),
    posts: Array.from({ length: sections + 1 }, (_, i) => pointAt(i * spacing)),
  };
}
