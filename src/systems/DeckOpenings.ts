import * as THREE from 'three';

type Point = { x: number; y: number };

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
