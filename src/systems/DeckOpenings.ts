import * as THREE from 'three';
import { clipDeckSurfaceRail, isInsideDeckSurface } from '@/systems/DeckSurface';

type Point = { x: number; y: number };

export interface DeckOutsideBandLayout { paths: Point[][]; exteriorCells: Point[] }

/** Trace each exposed run once, then spread a deck setback over a broad, tangent curve. */
function outsideBandPaths(edges: [Point, Point][], width: number, surviving: (p: Point) => boolean,
  outline: Point[]): { raw: Point[]; outer: Point[]; closed: boolean }[] {
  const key = (p: Point) => `${p.x.toFixed(7)},${p.y.toFixed(7)}`;
  const starts = new Map<string, number[]>(), ends = new Set(edges.map(edge => key(edge[1])));
  edges.forEach((edge, i) => { const list = starts.get(key(edge[0])) ?? []; list.push(i); starts.set(key(edge[0]), list); });
  const unused = new Set(edges.map((_, i) => i)), result: { raw: Point[]; outer: Point[]; closed: boolean }[] = [];
  const vector = (a: Point, b: Point) => new THREE.Vector2(b.x - a.x, b.y - a.y);
  const tangent = (p: Point) => {
    let distance = Infinity, direction = new THREE.Vector2(1, 0);
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length], edge = vector(a, b);
      const t = Math.max(0, Math.min(1, vector(a, p).dot(edge) / (edge.lengthSq() || 1)));
      const d = new THREE.Vector2(a.x, a.y).addScaledVector(edge, t).distanceToSquared(new THREE.Vector2(p.x, p.y));
      if (d < distance) { distance = d; direction = edge.normalize(); }
    }
    return direction;
  };
  while (unused.size) {
    let index = [...unused].find(i => !ends.has(key(edges[i][0]))) ?? unused.values().next().value!;
    const run = [edges[index][0]];
    while (unused.delete(index)) {
      run.push(edges[index][1]);
      const next = starts.get(key(run[run.length - 1]))?.find(i => unused.has(i));
      if (next === undefined) break;
      index = next;
    }
    const raw = run.filter((p, i) => i === 0 || i === run.length - 1
      || Math.abs(vector(run[i - 1], p).normalize().cross(vector(p, run[i + 1]).normalize())) > 1e-7);
    if (raw.length < 2) continue;
    const closed = key(raw[0]) === key(raw[raw.length - 1]);
    const count = closed ? raw.length - 1 : raw.length;
    let outer = raw.map((p, i) => {
      if (!closed && (i === 0 || i === raw.length - 1)) {
        const direction = i === 0 ? vector(p, raw[1]).normalize() : vector(raw[i - 1], p).normalize();
        return new THREE.Vector2(p.x + direction.y * width, p.y - direction.x * width);
      }
      const before = vector(raw[(i + count - 1) % count], p).normalize();
      const after = vector(p, raw[(i + 1) % count]).normalize();
      const a = new THREE.Vector2(before.y, -before.x), b = new THREE.Vector2(after.y, -after.x);
      return new THREE.Vector2(p.x, p.y).add(a.add(b).multiplyScalar(width / Math.max(0.25, 1 + before.dot(after))));
    });
    if (!closed) {
      const start = new THREE.Vector2(raw[0].x, raw[0].y), end = new THREE.Vector2(raw[raw.length - 1].x, raw[raw.length - 1].y);
      outer.unshift(start.clone().addScaledVector(tangent(raw[0]), -2.8), start);
      outer.push(end, end.clone().addScaledVector(tangent(raw[raw.length - 1]), 2.8));
    }
    // A pair of opposite turns becomes one long S-curve on the erased side of the deck.
    for (let i = 1; i < outer.length - 2; i++) {
      const a = outer[i - 1], b = outer[i], c = outer[i + 1], d = outer[i + 2];
      const incoming = b.clone().sub(a).normalize(), step = c.clone().sub(b).normalize(), outgoing = d.clone().sub(c).normalize();
      if (incoming.dot(outgoing) < 0.999 || Math.abs(incoming.dot(step)) > 0.001) continue;
      const rises = incoming.cross(step) > 0;
      if (!closed && (i === 1 && !rises || i === outer.length - 3 && rises)) continue;
      const reach = Math.min(2.8, (rises ? c.distanceTo(d) : a.distanceTo(b)) * 0.8);
      if (reach < 0.35) continue;
      const from = rises ? b.clone() : b.clone().addScaledVector(incoming, -reach);
      const to = rises ? c.clone().addScaledVector(incoming, reach) : c.clone();
      const curve = new THREE.CubicBezierCurve(from, from.clone().addScaledVector(incoming, reach * 0.5),
        to.clone().addScaledVector(incoming, -reach * 0.5), to).getPoints(28);
      if (curve.slice(1, -1).some(surviving)) continue;
      outer.splice(i, 2, ...curve); i += curve.length - 1;
    }
    if (!closed) { outer.shift(); outer.pop(); }
    const rounded: THREE.Vector2[] = [outer[0]];
    for (let i = 1; i < outer.length - 1; i++) {
      const a = outer[i - 1], p = outer[i], b = outer[i + 1];
      const incoming = p.clone().sub(a).normalize(), outgoing = b.clone().sub(p).normalize();
      if (incoming.dot(outgoing) > 0.98) { rounded.push(p); continue; }
      let reach = Math.min(1.4, a.distanceTo(p) * 0.4, p.distanceTo(b) * 0.4);
      let curve: THREE.Vector2[] = [];
      for (let attempt = 0; attempt < 5; attempt++, reach *= 0.5) {
        curve = new THREE.QuadraticBezierCurve(p.clone().addScaledVector(incoming, -reach), p,
          p.clone().addScaledVector(outgoing, reach)).getPoints(16);
        if (!curve.some(surviving)) break;
      }
      rounded.push(...curve);
    }
    rounded.push(outer[outer.length - 1]); outer = rounded;
    result.push({ raw, outer: outer.map(p => ({ x: p.x, y: p.y })), closed });
  }
  return result;
}

/** Refit the original outside apron to exposed decking, with rounded padding into exterior cuts. */
export function deckOutsideBand(shape: THREE.Shape, depth: number, cells: readonly Point[], width = 0.22): THREE.BufferGeometry {
  const points = shape.getPoints(32).filter((point, i, all) => i === 0 || point.distanceToSquared(all[i - 1]) > 1e-12);
  if (points[0].distanceToSquared(points[points.length - 1]) < 1e-12) points.pop();
  if (THREE.ShapeUtils.isClockWise(points)) points.reverse();
  const removed = new Set(cells.map(cell => `${cell.x},${cell.y}`));
  const exterior = new Set<string>();
  // Only cuts connected to the ship's exterior receive the outside apron.
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    for (const cell of cells) {
      let low = 0, high = 1;
      for (const [start, end, min, max] of [[a.x, b.x, cell.x - 0.5, cell.x + 0.5],
        [a.y, b.y, -cell.y - 0.5, -cell.y + 0.5]]) {
        const delta = end - start;
        if (Math.abs(delta) < 1e-10) {
          if (start < min || start > max) { high = -1; break; }
        } else {
          const t0 = (min - start) / delta, t1 = (max - start) / delta;
          low = Math.max(low, Math.min(t0, t1)); high = Math.min(high, Math.max(t0, t1));
        }
      }
      if (high > low) exterior.add(`${cell.x},${cell.y}`);
    }
  }
  const queue = cells.filter(cell => exterior.has(`${cell.x},${cell.y}`));
  for (let head = 0; head < queue.length; head++) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const next = { x: queue[head].x + dx, y: queue[head].y + dy }, key = `${next.x},${next.y}`;
    if (removed.has(key) && !exterior.has(key)) { exterior.add(key); queue.push(next); }
  }
  const edges: [Point, Point][] = [];
  for (const { x, y } of queue) {
    const corners = [{ x: x - 0.5, y: -y - 0.5 }, { x: x - 0.5, y: -y + 0.5 },
      { x: x + 0.5, y: -y + 0.5 }, { x: x + 0.5, y: -y - 0.5 }];
    for (const [i, dx, dy] of [[0, -1, 0], [1, 0, -1], [2, 1, 0], [3, 0, 1]]) {
      if (removed.has(`${x + dx},${y + dy}`)) continue;
      edges.push(...clipDeckSurfaceRail(corners[i], corners[(i + 1) % 4], points));
    }
  }
  const surviving = (p: Point) => isInsideDeckSurface(p, points)
    && !cells.some(cell => Math.abs(p.x - cell.x) < 0.5 && Math.abs(p.y + cell.y) < 0.5);
  const boundary = edges.filter(([a, b]) => {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    return length > 1e-8 && surviving({ x: (a.x + b.x) / 2 - dy / length * 1e-5,
      y: (a.y + b.y) / 2 + dx / length * 1e-5 });
  });
  const contours = outsideBandPaths(boundary, width, surviving, points), bands: Point[][] = [];
  for (const contour of contours) {
    const outer = contour.outer.map(p => new THREE.Vector2(p.x, p.y));
    const raw = contour.raw.map(p => new THREE.Vector2(p.x, p.y));
    const strip = contour.closed ? new THREE.Shape(outer) : new THREE.Shape([...raw, ...outer.reverse()]
      .filter((p, i, all) => i === 0 || p.distanceToSquared(all[i - 1]) > 1e-12));
    if (contour.closed) strip.holes.push(new THREE.Path(raw.reverse()));
    const surface = new THREE.ShapeGeometry(strip), p = surface.getAttribute('position'), indices = surface.index!;
    for (let i = 0; i < indices.count; i += 3) bands.push([0, 1, 2].map(j => {
      const n = indices.getX(i + j); return { x: p.getX(n), y: p.getY(n) };
    }));
    surface.dispose();
  }
  const source = new THREE.ShapeGeometry(shape), vertices = source.getAttribute('position'), index = source.index!;
  const triangles = Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map(j => {
    const n = index.getX(i * 3 + j); return { x: vertices.getX(n), y: vertices.getY(n) };
  }));
  source.dispose();
  const intersect = (polygon: Point[], a: Point, b: Point): Point[] => {
    const side = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const result: Point[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i], q = polygon[(i + 1) % polygon.length], sp = side(p), sq = side(q);
      if (sp >= -1e-9) result.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq); result.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
    return result;
  };
  const positions: number[] = [], uvs: number[] = [];
  const triangle = (a: Point, az: number, b: Point, bz: number, c: Point, cz: number) => {
    positions.push(a.x, a.y, az, b.x, b.y, bz, c.x, c.y, cz);
    uvs.push(a.x, a.y, b.x, b.y, c.x, c.y);
  };
  // Restrict padding to erased exterior floor: it never paints over teak or grows the hull.
  for (const band of bands) for (const original of triangles) {
    if ((original[1].x - original[0].x) * (original[2].y - original[0].y)
      - (original[1].y - original[0].y) * (original[2].x - original[0].x) < 0) original.reverse();
    let piece = band;
    for (let i = 0; i < 3 && piece.length; i++) piece = intersect(piece, original[i], original[(i + 1) % 3]);
    if (piece.length < 3) continue;
    for (const cell of queue) {
      let polygon = piece;
      for (const [axis, edge, less] of [['x', cell.x - 0.5, false], ['x', cell.x + 0.5, true],
        ['y', -cell.y - 0.5, false], ['y', -cell.y + 0.5, true]] as const) polygon = clip(polygon, axis, edge, less);
      const area = polygon.reduce((sum, p, i) => {
        const q = polygon[(i + 1) % polygon.length]; return sum + p.x * q.y - q.x * p.y;
      }, 0);
      if (Math.abs(area) < 1e-9) continue;
      if (area < 0) polygon.reverse();
      for (let i = 1; i < polygon.length - 1; i++) {
        triangle(polygon[0], depth, polygon[i], depth, polygon[i + 1], depth);
        triangle(polygon[0], 0, polygon[i + 1], 0, polygon[i], 0);
      }
      for (let i = 0; i < polygon.length; i++) {
        const p = polygon[i], q = polygon[(i + 1) % polygon.length];
        triangle(p, 0, q, 0, q, depth); triangle(p, 0, q, depth, p, depth);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.userData.outsideBand = { paths: contours.map(contour => contour.outer), exteriorCells: queue } satisfies DeckOutsideBandLayout;
  return geometry;
}

/** Clip a convex polygon against one side of an axis-aligned line. */
function clip(polygon: Point[], axis: 'x' | 'y', edge: number, less: boolean): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const insideA = less ? a[axis] <= edge : a[axis] >= edge;
    const insideB = less ? b[axis] <= edge : b[axis] >= edge;
    if (insideA) result.push(a);
    if (insideA !== insideB) {
      const t = (edge - a[axis]) / (b[axis] - a[axis]);
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return result;
}

/**
 * Subtract whole tiles before extruding the surviving plate. Clipping triangles
 * also handles touching openings and cuts meeting a curved outer edge, which
 * cannot be represented as independent Shape holes.
 */
export function openDeckPlate(shape: THREE.Shape, depth: number, cells: readonly Point[]): THREE.BufferGeometry {
  const surface = new THREE.ShapeGeometry(shape);
  const points = surface.getAttribute('position'), index = surface.index!;
  const positions: number[] = [], uvs: number[] = [];
  const triangle = (a: Point, az: number, b: Point, bz: number, c: Point, cz: number) => {
    positions.push(a.x, a.y, az, b.x, b.y, bz, c.x, c.y, cz);
    uvs.push(a.x, a.y, b.x, b.y, c.x, c.y);
  };
  for (let i = 0; i < index.count; i += 3) {
    let pieces = [[0, 1, 2].map(j => ({ x: points.getX(index.getX(i + j)), y: points.getY(index.getX(i + j)) }))];
    for (const cell of cells) {
      const bounds = [['x', cell.x - 0.5, true], ['x', cell.x + 0.5, false],
        ['y', -cell.y - 0.5, true], ['y', -cell.y + 0.5, false]] as const;
      pieces = pieces.flatMap(piece => {
        if (piece.every(p => p.x <= cell.x - 0.5) || piece.every(p => p.x >= cell.x + 0.5)
          || piece.every(p => p.y <= -cell.y - 0.5) || piece.every(p => p.y >= -cell.y + 0.5)) return [piece];
        const outside: Point[][] = [];
        let remaining = piece;
        for (const [axis, edge, less] of bounds) {
          const part = clip(remaining, axis, edge, less);
          if (part.length >= 3) outside.push(part);
          remaining = clip(remaining, axis, edge, !less);
          if (remaining.length < 3) break;
        }
        return outside;
      });
    }
    for (const polygon of pieces) {
      let area = 0;
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length];
        area += a.x * b.y - b.x * a.y;
      }
      if (Math.abs(area) < 1e-10) continue;
      if (area < 0) polygon.reverse();
      for (let j = 1; j < polygon.length - 1; j++) {
        triangle(polygon[0], depth, polygon[j], depth, polygon[j + 1], depth);
        triangle(polygon[0], 0, polygon[j + 1], 0, polygon[j], 0);
      }
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length];
        triangle(a, 0, b, 0, b, depth);
        triangle(a, 0, b, depth, a, depth);
      }
    }
  }
  surface.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}
