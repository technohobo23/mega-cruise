export type PoolCell = { x: number; y: number };
export type PoolPoint = { x: number; z: number };
export type PoolShape = 'round' | 'square';

export const isSwimmingPool = (type: string): boolean => type === 'swimming_pool' || type === 'square_pool';
export const isPoolType = (type: string): boolean => isSwimmingPool(type) || type === 'beach_pool';
export const poolShapeForType = (type: string): PoolShape => type === 'square_pool' ? 'square' : 'round';

/** Separate painted pools must never share a bounding oval across dry deck. */
export function poolComponents(cells: readonly PoolCell[]): PoolCell[][] {
  const remaining = new Map(cells.map(cell => [`${cell.x},${cell.y}`, cell]));
  const components: PoolCell[][] = [];
  for (const start of cells) {
    if (!remaining.delete(`${start.x},${start.y}`)) continue;
    const component = [start];
    for (let i = 0; i < component.length; i++) {
      const cell = component[i];
      for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const key = `${cell.x + dx},${cell.y + dz}`, next = remaining.get(key);
        if (next) { remaining.delete(key); component.push(next); }
      }
    }
    components.push(component);
  }
  return components;
}

/** Fit one smooth ellipse inside the painted footprint; one tile becomes circular. */
export function poolOval(cells: readonly PoolCell[]): PoolPoint[] {
  const xs = cells.map(cell => cell.x), zs = cells.map(cell => cell.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const rx = (maxX - minX + 1) / 2 - 0.045, rz = (maxZ - minZ + 1) / 2 - 0.045;
  return Array.from({ length: 128 }, (_, i) => {
    const angle = i * Math.PI / 64;
    return { x: cx + Math.cos(angle) * rx, z: cz + Math.sin(angle) * rz };
  });
}

export function poolOutline(cells: readonly PoolCell[], shape: PoolShape): PoolPoint[] {
  if (shape === 'round') return poolOval(cells);
  const minX = Math.min(...cells.map(cell => cell.x)) - 0.455, maxX = Math.max(...cells.map(cell => cell.x)) + 0.455;
  const minZ = Math.min(...cells.map(cell => cell.y)) - 0.455, maxZ = Math.max(...cells.map(cell => cell.y)) + 0.455;
  return [{ x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ }];
}

/** Clip the oval to owned tiles, retaining notches and holes in painted footprints. */
export function poolTilePolygon(oval: readonly PoolPoint[], cell: PoolCell, size = 1): PoolPoint[] {
  let polygon = [...oval];
  for (const [axis, edge, sign] of [['x', cell.x - size / 2, 1], ['x', cell.x + size / 2, -1],
    ['z', cell.y - size / 2, 1], ['z', cell.y + size / 2, -1]] as const) {
    const clipped: PoolPoint[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const insideA = (a[axis] - edge) * sign >= -1e-9, insideB = (b[axis] - edge) * sign >= -1e-9;
      if (insideA) clipped.push(a);
      if (insideA !== insideB) {
        const t = (edge - a[axis]) / (b[axis] - a[axis]);
        clipped.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
    }
    polygon = clipped;
  }
  return polygon;
}

const layoutCache = new WeakMap<readonly PoolCell[], { count: number; shape: PoolShape; parts: { cells: PoolCell[]; oval: PoolPoint[] }[] }>();

export function poolContainsPoint(cells: readonly PoolCell[], x: number, z: number, shape: PoolShape = 'round'): boolean {
  let layout = layoutCache.get(cells);
  if (!layout || layout.count !== cells.length || layout.shape !== shape) {
    layout = { count: cells.length, shape, parts: poolComponents(cells).map(component => ({ cells: component, oval: poolOutline(component, shape) })) };
    layoutCache.set(cells, layout);
  }
  const component = layout.parts.find(part => part.cells.some(cell => cell.x === Math.round(x) && cell.y === Math.round(z)));
  if (!component) return false;
  const { oval } = component;
  return oval.every((a, i) => {
    const b = oval[(i + 1) % oval.length];
    return (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x) >= -1e-7;
  });
}
