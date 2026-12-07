import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { PARK_SCALE, ParkPoolConnection, parkPoint } from '@/systems/WaterslideLayout';
import { beachSandMaterial, beachWaterMaterial } from '@/systems/TiamatBeachMaterials';
import { PoolShape, poolComponents, poolOutline, poolTilePolygon } from '@/systems/PoolLayout';
import { poolWaterGeometry } from '@/systems/PoolWaterGeometry';

export const POOL_WATER_Y = 0.16;
const EDGES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
type Cell = { x: number; y: number };

/** Square or round marine basins, clipped to painted tiles, with exposed-edge coping. */
export class PoolModels {
  constructor(private readonly a: ThreeAssets) {}

  buildZone(parent: THREE.Group, cells: readonly Cell[], connections: readonly ParkPoolConnection[] = [], shape: PoolShape = 'round'): void {
    if (!cells.length) return;
    const group = new THREE.Group();
    group.name = 'pool-basin';
    group.userData.tileCount = cells.length;
    group.userData.poolShape = shape;
    parent.add(group);
    const occupied = new Set(cells.map(c => `${c.x},${c.y}`));
    group.updateWorldMatrix(true, false);
    const waterline = group.getWorldPosition(new THREE.Vector3()).y + POOL_WATER_Y;
    const liner = beachSandMaterial(this.a, waterline), water = poolWaterMaterial(this.a, waterline);
    for (const component of poolComponents(cells)) {
      const oval = poolOutline(component, shape);
      let ladder: { x: number; z: number; dx: number; dz: number; length: number } | undefined;
      const connected = connections.filter(connection => connection.cells.some(cell =>
        component.some(owned => owned.x === cell.x && owned.y === cell.y)));
      const ladderTarget = connected.length ? parkPoint(connected[0].park, [3 / PARK_SCALE, 0, 1.43]) : null;
      for (const cell of component) {
        const polygon = poolTilePolygon(oval, cell);
        if (polygon.length < 3) continue;
        const shape = new THREE.Shape(polygon.map(point => new THREE.Vector2(point.x, -point.z)));
        const floor = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
        // UVs follow deck coordinates, so the shared beach waves have no tile seams.
        const positions = floor.getAttribute('position');
        const uv: number[] = [];
        for (let i = 0; i < positions.count; i++) uv.push(positions.getX(i), positions.getZ(i));
        floor.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        const bottom = new THREE.Mesh(floor, liner);
        bottom.name = 'pool-basin-floor';
        bottom.position.y = 0.04;
        bottom.userData.ownedGeometry = true;
        bottom.receiveShadow = true;
        group.add(bottom);
        const waterGeometry = poolWaterGeometry(polygon, POOL_WATER_Y - 0.04);
        const surface = new THREE.Mesh(waterGeometry, water);
        surface.name = 'pool-water';
        surface.position.y = POOL_WATER_Y;
        surface.userData.ownedGeometry = true;
        surface.userData.oceanCapture = false;
        surface.receiveShadow = true;
        surface.renderOrder = 2;
        group.add(surface);
        for (let i = 0; i < polygon.length; i++) {
          const a = polygon[i], b = polygon[(i + 1) % polygon.length];
          const length = Math.hypot(b.x - a.x, b.z - a.z);
          if (length < 1e-6) continue;
          const dx = (b.z - a.z) / length, dz = -(b.x - a.x) / length;
          const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
          // Tile clipping adds internal edges; omit their walls and coping entirely.
          if (Math.abs(dx) < 1e-7 && Math.abs(cz - cell.y) > 0.499
            && occupied.has(`${cell.x},${cell.y + Math.sign(dz)}`)) continue;
          if (Math.abs(dz) < 1e-7 && Math.abs(cx - cell.x) > 0.499
            && occupied.has(`${cell.x + Math.sign(dx)},${cell.y}`)) continue;
          let spans = [[0, 1]];
          for (const connection of connected) {
            const [ex, ez] = EDGES[connection.edge];
            if (dx * ex + dz * ez < 0.4) continue;
            for (const mouth of connection.mouths) {
              const horizontal = ez !== 0, half = 0.155 * PARK_SCALE;
              const start = horizontal ? a.x : a.z, delta = horizontal ? b.x - a.x : b.z - a.z;
              if (Math.abs(delta) < 1e-8 || Math.abs((cx - mouth.x) * ex + (cz - mouth.z) * ez) > 0.35) continue;
              const t0 = ((horizontal ? mouth.x : mouth.z) - half - start) / delta;
              const t1 = ((horizontal ? mouth.x : mouth.z) + half - start) / delta;
              const low = Math.min(t0, t1), high = Math.max(t0, t1);
              spans = spans.flatMap(([from, to]) => [
                [from, Math.min(to, low)], [Math.max(from, high), to],
              ].filter(([from, to]) => to - from > 0.001));
            }
          }
          for (const [from, to] of spans) {
            const middle = (from + to) / 2, span = length * (to - from);
            const x = a.x + (b.x - a.x) * middle, z = a.z + (b.z - a.z) * middle;
            const wall = this.a.box(group, x, 0.105, z, span + 0.002, 0.13, 0.075, 0x9ddadd);
            wall.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
            wall.material = this.a.surface('pool/shell', () => new THREE.MeshPhysicalMaterial({
              color: 0xb3dce3, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.14,
            }));
            const coping = this.a.box(group, x, 0.193, z, span + 0.002, 0.045, 0.09, 0xf1ecda);
            coping.rotation.y = wall.rotation.y;
            coping.material = this.a.surface('pool/coping', () => new THREE.MeshPhysicalMaterial({
              color: 0xf1ecda, roughness: 0.48, clearcoat: 0.25,
            }));
            coping.name = 'pool-coping';
          }
          const distance = ladderTarget ? Math.hypot(cx - ladderTarget.x, cz - ladderTarget.z) : -length;
          if (spans.length && (!ladder || distance < ladder.length)) ladder = { x: cx, z: cz, dx, dz, length: distance };
        }
      }
      if (ladder) this.ladder(group, ladder.x, ladder.z, ladder.dx, ladder.dz);
    }
  }

  private ladder(parent: THREE.Group, x: number, z: number, dx: number, dz: number): void {
    const group = new THREE.Group();
    group.name = 'pool-ladder';
    group.position.set(x, 0, z);
    group.rotation.y = Math.atan2(dx, dz);
    parent.add(group);
    const chrome = this.a.surface('pool/ladder', () => new THREE.MeshStandardMaterial({
      color: 0xcadce1, metalness: 0.85, roughness: 0.23,
    }));
    const tube = (points: THREE.Vector3[], radius: number, key: string) => {
      const geometry = this.a.geometry(`pool/ladder/${key}`, () =>
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 20, radius, 8, false));
      const mesh = new THREE.Mesh(geometry, chrome);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    };
    for (const side of [-1, 1]) tube([
      new THREE.Vector3(side * 0.13, 0.065, -0.18), new THREE.Vector3(side * 0.13, 0.33, -0.16),
      new THREE.Vector3(side * 0.13, 0.39, -0.06), new THREE.Vector3(side * 0.13, 0.215, 0),
    ], 0.012, `rail/${side}`);
    for (let step = 0; step < 3; step++) {
      const tread = this.a.box(group, 0, 0.075 + step * 0.06, -0.17, 0.25, 0.016, 0.07, 0xdde7e5, 0.6);
      tread.name = 'pool-ladder-tread';
    }
  }

}

/** Reuse the beach pool's spectrum, refraction, reflections and turquoise absorption. */
export function poolWaterMaterial(assets: ThreeAssets, waterline = POOL_WATER_Y): THREE.ShaderMaterial {
  return beachWaterMaterial(assets, waterline);
}
