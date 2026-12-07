import * as THREE from 'three';
import { PoolPoint, poolTilePolygon } from '@/systems/PoolLayout';

/** Match the beach pool's small wave sampling intervals instead of stretching waves over whole tiles. */
export function poolWaterGeometry(polygon: readonly PoolPoint[], depth: number): THREE.BufferGeometry {
  const spacing = 1 / 12, positions: number[] = [], normals: number[] = [], uv: number[] = [], depths: number[] = [];
  const minX = Math.floor(Math.min(...polygon.map(p => p.x)) / spacing), maxX = Math.ceil(Math.max(...polygon.map(p => p.x)) / spacing);
  const minZ = Math.floor(Math.min(...polygon.map(p => p.z)) / spacing), maxZ = Math.ceil(Math.max(...polygon.map(p => p.z)) / spacing);
  for (let x = minX; x < maxX; x++) for (let z = minZ; z < maxZ; z++) {
    const points = poolTilePolygon(polygon, { x: (x + 0.5) * spacing, y: (z + 0.5) * spacing }, spacing);
    for (let i = 1; i < points.length - 1; i++) for (const point of [points[0], points[i + 1], points[i]]) {
      positions.push(point.x, 0, point.z); normals.push(0, 1, 0); uv.push(point.x, point.z); depths.push(depth);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('beachDepth', new THREE.Float32BufferAttribute(depths, 1));
  geometry.userData.batchAttributes = ['beachDepth'];
  return geometry;
}
