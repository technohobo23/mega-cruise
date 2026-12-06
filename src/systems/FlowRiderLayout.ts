import * as THREE from 'three';
import { RoomInstance } from '@/sim/types';

/** Guest height is about .56 units / 1.75 m. The wave bed is 9.75 x 16.25 m. */
export const FLOW_METRES = 0.32;
export const FLOW_WIDTH = 5;
export const FLOW_DEPTH = 7;
export const FLOW_DECK = 0.10;
export const FLOW_ENTRY: [number, number, number] = [1, FLOW_DECK, -3.12];
export const FLOW_BOOTHS = [-1.48, -0.72] as const;
export type FlowRoom = Pick<RoomInstance, 'cells' | 'rotation'>;

export function flowTransform(room: FlowRoom) {
  const xs = room.cells.map(c => c.x), zs = room.cells.map(c => c.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2,
    angle: -(room.rotation ?? 0) * Math.PI / 2 };
}

export function flowPoint(room: FlowRoom, x: number, y: number, z: number): THREE.Vector3 {
  const t = flowTransform(room);
  return new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), t.angle).add(new THREE.Vector3(t.x, 0, t.z));
}

export function flowEntryCell(room: FlowRoom) {
  const p = flowPoint(room, ...FLOW_ENTRY);
  return { x: Math.round(p.x), y: Math.round(p.z) };
}

/** Lower jet apron, smoothly rising sheet wave, then a padded rear recovery area. */
export function flowHeight(z: number): number {
  const t = THREE.MathUtils.clamp((z + 1.35) / 3.15, 0, 1);
  return 0.17 + 0.72 * t * t * (3 - 2 * t);
}

export function flowSlope(z: number): number {
  return Math.atan2(flowHeight(z + 0.005) - flowHeight(z - 0.005), 0.01);
}
