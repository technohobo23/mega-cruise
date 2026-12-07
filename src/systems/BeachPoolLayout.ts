import * as THREE from 'three';
import type { RoomInstance } from '@/sim/types';

export const BEACH_WIDTH = 5, BEACH_DEPTH = 4;
export const BEACH_DECK_Y = 0.257, BEACH_WATER_Y = 0.22, BEACH_OFFSET_X = 3.69;
type BeachRoom = Pick<RoomInstance, 'cells' | 'rotation'>;
const shoreCurve = new THREE.CubicBezierCurve(new THREE.Vector2(-3.9, -1.8), new THREE.Vector2(-3.18, -1.8),
  new THREE.Vector2(-2.6, -1.8 * 0.55), new THREE.Vector2(-2.6, 0));
const shorePoint = new THREE.Vector2();

export function beachTransform(room: BeachRoom) {
  const xs = room.cells.map(cell => cell.x), zs = room.cells.map(cell => cell.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2,
    angle: -(room.rotation ?? 0) * Math.PI / 2 };
}

export function beachLocalPoint(room: BeachRoom, x: number, z: number): THREE.Vector3 {
  const t = beachTransform(room);
  return new THREE.Vector3(x - t.x, 0, z - t.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), -t.angle);
}

/** Same shore and sand slope as the authored mesh; used to keep guests on its surface. */
export function beachGroundHeight(room: BeachRoom, x: number, z: number): number {
  const p = beachLocalPoint(room, x, z);
  if (p.x > 1.67) return 0.02 + Math.max(0, Math.min(3, Math.ceil((2.45 - p.x) / 0.26))) * (BEACH_DECK_Y - 0.02) / 3;
  const radius = 1.8;
  if (Math.abs(p.z) > radius || p.x < -2.35) return BEACH_DECK_Y;
  let lo = 0, hi = 1;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (shoreCurve.getPoint(mid, shorePoint).y < -Math.abs(p.z)) lo = mid; else hi = mid;
  }
  const shoreX = shoreCurve.getPoint((lo + hi) / 2, shorePoint).x;
  const localX = p.x - BEACH_OFFSET_X;
  if (localX > shoreX) return BEACH_DECK_Y;
  const slope = THREE.MathUtils.smoothstep(shoreX - localX, 0, 1.6);
  return BEACH_DECK_Y + 0.014 - slope * 0.24
    + Math.sin(localX * 44 + Math.sin(p.z * 11)) * 0.0015 * Math.sin(slope * Math.PI);
}
