import * as THREE from 'three';
import { curvedWallStyles, type DeckManager, isGlassWall, isSlantedWall, isWindowWall, type WallEdge, type WallStyle } from '@/core/DeckManager';
import { deckCorners } from '@/sim/DeckCorners';
import { deckShellOffsetX, DECK_CLEAR_HEIGHT, SLANTED_WINDOW_RAKE } from '@/sim/DeckLayout';
import type { VesselClassId } from '@/sim/types';
import { cornerPanelJoin, cornerTopShift, resolvedWallCurves } from '@/systems/CornerPieces';
import { slantedPanelEnds, WALL_CAP_THICKNESS, WINDOW_BASE_Y } from '@/systems/WallPanels';

type Point = { x: number; y: number };
type Cut = { nx: number; ny: number; limit: number; from: number; to: number };
const EPSILON = 1e-8;

function clean(points: Point[]): Point[] {
  const result = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > EPSILON);
  if (result.length > 1 && Math.hypot(result[0].x - result.at(-1)!.x, result[0].y - result.at(-1)!.y) < EPSILON) result.pop();
  return result;
}

function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (input: Point[]) => {
    const output: Point[] = [];
    for (const point of input) {
      while (output.length > 1 && cross(output.at(-2)!, output.at(-1)!, point) <= EPSILON) output.pop();
      output.push(point);
    }
    output.pop(); return output;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** A finite facade changes only the part of the exterior beside its actual panel span. */
function fitStraight(points: Point[], cut: Cut): Point[] {
  const output: Point[] = [];
  const along = (p: Point) => cut.nx ? p.y : p.x;
  const distance = (p: Point) => p.x * cut.nx + p.y * cut.ny - cut.limit;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const cuts = [0, 1], delta = along(b) - along(a), d = distance(b) - distance(a);
    if (Math.abs(delta) > EPSILON) for (const bound of [cut.from, cut.to]) {
      const t = (bound - along(a)) / delta;
      if (t > EPSILON && t < 1 - EPSILON) cuts.push(t);
    }
    if (Math.abs(d) > EPSILON) {
      const t = -distance(a) / d;
      if (t > EPSILON && t < 1 - EPSILON) cuts.push(t);
    }
    cuts.sort((a, b) => a - b);
    for (let j = 1; j < cuts.length; j++) {
      const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      const middle = along(at((cuts[j - 1] + cuts[j]) / 2));
      const fit = middle >= cut.from - EPSILON && middle <= cut.to + EPSILON;
      for (const t of [cuts[j - 1], cuts[j]]) {
        const point = at(t), outside = fit ? Math.max(0, distance(point)) : 0;
        output.push({ x: point.x - cut.nx * outside, y: point.y - cut.ny * outside });
      }
    }
  }
  return clean(output);
}

function clip(points: Point[], nx: number, ny: number, limit: number): Point[] {
  const output: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const da = a.x * nx + a.y * ny - limit, db = b.x * nx + b.y * ny - limit;
    if (da <= EPSILON) output.push(a);
    if ((da < -EPSILON && db > EPSILON) || (db < -EPSILON && da > EPSILON)) {
      const t = da / (da - db);
      output.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return clean(output);
}

/** Fit decking to its own facade sill and to the wall tops immediately beneath it. */
export function conformDeckBoundary(deck: DeckManager, vessel: VesselClassId, z: number, original: Point[],
  frameOffsetX: number, height = 0, preserveStern = false): Point[] {
  const straight: Cut[] = [], curved: { nx: number; ny: number; limit: number }[] = [], extra: Point[] = [];
  const margin = (style?: WallStyle) =>
    isGlassWall(style) && !isWindowWall(style) ? 0.025 : WALL_CAP_THICKNESS / 2 + 0.005;
  const bounds = { minX: Math.min(...original.map(p => p.x)), maxX: Math.max(...original.map(p => p.x)),
    minY: Math.min(...original.map(p => p.y)), maxY: Math.max(...original.map(p => p.y)) };
  for (const source of z > 0 ? [z - 1, z] : [z]) {
    const t = source < z ? 1 : THREE.MathUtils.clamp((height - WINDOW_BASE_Y) / (DECK_CLEAR_HEIGHT - WINDOW_BASE_Y), 0, 1);
    const dx = deckShellOffsetX(source, vessel) - frameOffsetX;
    const width = deck.getWidth(source), length = deck.getHeight();
    const curves = resolvedWallCurves(deck, source);
    const walls = deck.getWallSegments(source).filter(wall => {
      if (wall.shape === 'curved') return false;
      const curve = curves.find(curve => curve.x === wall.x && curve.y === wall.y);
      return !curve || wall.edge !== curve.edge && wall.edge !== (curve.edge + 3) % 4;
    });
    const slantedKeys = new Set(walls.filter(wall => isSlantedWall(wall.style)).map(wall => `${wall.x},${wall.y},${wall.edge}`));
    for (const wall of walls) {
      // Rear bulkheads stand inside the authored stern promenade. They constrain
      // room floors, but must not cut the exterior plate or move its guardrails.
      if (preserveStern && wall.edge === 3) continue;
      if (wall.shape === 'curved' || !(wall.edge === 0 && wall.y === 0 || wall.edge === 1 && wall.x === width - 1
        || wall.edge === 2 && wall.y === length - 1 || wall.edge === 3 && wall.x === 0)) continue;
      const [nx, ny] = [[0, -1], [1, 0], [0, 1], [-1, 0]][wall.edge];
      const rake = isSlantedWall(wall.style) ? SLANTED_WINDOW_RAKE * t : 0;
      const x = wall.x + dx + nx * (0.5 - rake), y = wall.y + ny * (0.5 - rake);
      const center = nx ? wall.y : wall.x + dx;
      const trim = margin(wall.style);
      straight.push({ nx, ny, limit: nx * x + ny * y + trim, from: center - 0.5 - trim, to: center + 0.5 + trim });
      if (isSlantedWall(wall.style) && isGlassWall(wall.style)) {
        const ends = cornerPanelJoin(deck, wall, source, slantedPanelEnds(wall, slantedKeys), curves).ends;
        const [tx, ty] = [[-1, 0], [0, -1], [1, 0], [0, 1]][wall.edge];
        for (const side of [-1, 1]) {
          if (!(side < 0 ? ends.left : ends.right)) continue;
          const ex = tx * side, ey = ty * side;
          if (preserveStern && ex < 0) continue;
          // Interior run ends do not define the ship's outside boundary.
          if (!(ex < 0 && wall.x === 0 || ex > 0 && wall.x === width - 1
            || ey < 0 && wall.y === 0 || ey > 0 && wall.y === length - 1)) continue;
          const rim = margin(wall.style);
          const tip = { x: x + ex * 0.5, y: y + ey * 0.5 };
          const back = { x: wall.x + dx - nx * 0.5 + ex * 0.5, y: wall.y - ny * 0.5 + ey * 0.5 };
          const a = ex ? tip.y : tip.x, b = ex ? back.y : back.x;
          straight.push({ nx: ex, ny: ey, limit: ex * tip.x + ey * tip.y + rim,
            from: Math.min(a, b) - rim, to: Math.max(a, b) + rim });
          extra.push({ x: tip.x + (nx + ex) * rim, y: tip.y + (ny + ey) * rim });
        }
      }
    }
    for (const corner of deckCorners(width, length)) {
      const { x, y, inwardX: ix, inwardY: iy } = corner;
      if (preserveStern && ix > 0) continue;
      const curve = curves.find(wall => wall.x === x && wall.y === y);
      if (curve) {
        const styles = curvedWallStyles(curve), shift = cornerTopShift(corner, styles).multiplyScalar(t);
        const radius = 1 + Math.max(...styles.map(margin));
        const cx = x + ix * 0.5 + dx + shift.x, cy = y + iy * 0.5 + shift.y;
        for (let i = 0; i <= 24; i++) {
          const angle = i / 24 * Math.PI / 2;
          extra.push({ x: cx - ix * Math.cos(angle) * radius, y: cy - iy * Math.sin(angle) * radius });
        }
        for (let i = 0; i < 24; i++) {
          const angle = (i + 0.5) / 24 * Math.PI / 2, nx = -ix * Math.cos(angle), ny = -iy * Math.sin(angle);
          curved.push({ nx, ny, limit: nx * cx + ny * cy + radius * Math.cos(Math.PI / 96) });
        }
      } else {
        const side: WallEdge = ix > 0 ? 3 : 1, end: WallEdge = iy > 0 ? 0 : 2;
        if (deck.getWallStyle(x, y, side, source) && deck.getWallStyle(x, y, end, source))
          extra.push({ x: ix > 0 ? bounds.minX : bounds.maxX, y: iy > 0 ? bounds.minY : bounds.maxY });
      }
    }
  }
  if (!straight.length && !curved.length) return original;
  // The authored Tiamat canyon is concave and must retain its existing perimeter.
  let points = extra.length && vessel !== 'tiamat' ? hull([...clean(original), ...extra]) : clean(original);
  // A return can move a corner into the adjoining facade's finite span.
  // Reapply the faces so that corner satisfies both planes at their meeting point.
  for (let pass = 0; pass < 2; pass++) for (const cut of straight) points = fitStraight(points, cut);
  for (const cut of curved) points = clip(points, cut.nx, cut.ny, cut.limit);
  return points.length >= 3 ? points : original;
}

/** Structural rims and railings use the same fitted boundary as their floor finish. */
export function conformDeckOutline(deck: DeckManager, vessel: VesselClassId, z: number, original: THREE.Shape): THREE.Shape {
  if (z === 0) return original;
  const points = original.getPoints(32).map(p => ({ x: p.x, y: -p.y }));
  const fitted = conformDeckBoundary(deck, vessel, z, points, deckShellOffsetX(z, vessel), 0, true);
  return fitted === points ? original : new THREE.Shape(fitted.map(p => new THREE.Vector2(p.x, -p.y)));
}
