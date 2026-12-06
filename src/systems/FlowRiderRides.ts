import * as THREE from 'three';
import { RoomInstance } from '@/sim/types';
import { FLOW_DECK, FLOW_ENTRY, flowHeight, flowPoint, flowSlope, flowTransform } from '@/systems/FlowRiderLayout';

export type FlowMode = 'surf' | 'bodyboard';
export type FlowPhase = 'queue' | 'enter' | 'ride' | 'recover' | 'exit' | 'done';
export interface FlowVisit {
  id: number; roomId: string; mode: FlowMode; lane: number; phase: FlowPhase;
  position: THREE.Vector3; entry: THREE.Vector3; direction: THREE.Vector3; elapsed: number; ticket: number;
  walking: boolean; stepDistance: number; board: boolean; pitch: number; roll: number;
  recoveryStart: { x: number; z: number; turn: number; roll: number };
  route: THREE.Vector3[]; next: number;
}

/** Two independently dispatched lanes; queue, mount, carve, drift uphill, walk back dry. */
export class FlowRiderRides {
  private visits = new Map<number, FlowVisit>();
  private ticket = 0;
  readonly cancelled: { id: number; exit: THREE.Vector3 }[] = [];
  readonly completed = { surf: 0, bodyboard: 0 };
  get(id: number) { return this.visits.get(id); }
  remove(id: number) { this.visits.delete(id); }
  reset() { this.visits.clear(); this.cancelled.length = 0; this.ticket = 0; this.completed.surf = this.completed.bodyboard = 0; }

  join(id: number, room: RoomInstance, inSwimwear: boolean): boolean {
    if (!inSwimwear || room.typeId !== 'flowrider' || room.broken || room.cells.length !== 35 || this.visits.has(id) ||
      [...this.visits.values()].filter(v => v.roomId === room.id && v.phase !== 'done').length >= 8) return false;
    this.visits.set(id, { id, roomId: room.id, mode: this.ticket % 2 ? 'bodyboard' : 'surf', lane: -1, phase: 'queue',
      position: flowPoint(room, ...FLOW_ENTRY), entry: flowPoint(room, ...FLOW_ENTRY), direction: new THREE.Vector3(0, 0, -1), elapsed: 0,
      ticket: this.ticket++, walking: false, stepDistance: 0, board: false, pitch: 0, roll: 0,
      recoveryStart: { x: 0, z: 0, turn: 0, roll: 0 }, route: [], next: 0 });
    return true;
  }

  update(dt: number, rooms: readonly RoomInstance[]) {
    const facilities = new Map(rooms.filter(r => r.typeId === 'flowrider' && !r.broken).map(r => [r.id, r]));
    this.cancelled.length = 0;
    for (const [id, v] of this.visits) if (!facilities.has(v.roomId)) {
      this.cancelled.push({ id, exit: v.entry.clone() }); this.visits.delete(id);
    }
    if (dt <= 0) return;
    for (const room of facilities.values()) {
      const guests = [...this.visits.values()].filter(v => v.roomId === room.id);
      // Keep the lane reserved until its rider has cleared the rear exit.
      const occupied = new Set(guests.filter(v => !['queue', 'done'].includes(v.phase)).map(v => v.lane));
      guests.filter(v => v.phase === 'queue').sort((a, b) => a.ticket - b.ticket).forEach((v, slot) => {
        const before = v.position.clone();
        this.move(v, flowPoint(room, 1 + Math.min(slot, 5) * 0.20, FLOW_DECK, -3.12), dt * 1.1);
        v.stepDistance = before.distanceTo(v.position); v.walking = v.stepDistance > 1e-6;
        const lane = [0, 1].find(i => !occupied.has(i));
        if (lane === undefined || slot > 1) return;
        occupied.add(lane); v.lane = lane; v.phase = 'enter'; v.elapsed = 0;
        this.route(v, room, [[1.10, FLOW_DECK, -2.74], [0.76 * (lane ? 1 : -1), FLOW_DECK, -2.74],
          [0.76 * (lane ? 1 : -1), flowHeight(-2.1) + 0.035, -2.1]]);
      });
    }
    for (const v of this.visits.values()) {
      if (v.phase === 'queue' || v.phase === 'done') continue;
      const room = facilities.get(v.roomId)!, before = v.position.clone();
      v.elapsed += dt; v.walking = false; v.board = false;
      if (v.phase === 'enter' || v.phase === 'exit') {
        v.walking = true;
        if (this.follow(v, dt * 1.1)) {
          if (v.phase === 'enter') { v.phase = 'ride'; v.elapsed = 0; }
          else { v.phase = 'done'; v.walking = false; this.completed[v.mode]++; }
        }
      } else if (v.phase === 'ride' || v.phase === 'recover') {
        const recovering = v.phase === 'recover';
        const t = recovering ? Math.min(1, v.elapsed / 2.6) : Math.min(1, v.elapsed / 1.4);
        const x = recovering ? THREE.MathUtils.lerp(v.recoveryStart.x, v.lane ? 0.76 : -0.76, t)
          : (v.lane ? 0.76 : -0.76) + Math.sin(v.elapsed * 1.8 + v.ticket) * 0.22 * t;
        const z = recovering ? THREE.MathUtils.lerp(v.recoveryStart.z, 2.44, t)
          : THREE.MathUtils.lerp(-2.1, 0.3, t) + Math.sin(v.elapsed * 1.1) * 0.16 * t;
        const turn = recovering ? v.recoveryStart.turn * (1 - t) : Math.sin(v.elapsed * 1.8) * 0.30;
        v.position.copy(flowPoint(room, x, flowHeight(z) + 0.038, z));
        v.direction.set(turn, 0, -1).normalize()
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), flowTransform(room).angle);
        v.board = true; v.pitch = flowSlope(z); v.roll = recovering ? v.recoveryStart.roll * (1 - t) : Math.sin(v.elapsed * 1.8 + v.ticket) * 0.12;
        if (!recovering && v.elapsed >= 11 + v.ticket % 4) {
          v.recoveryStart = { x, z, turn, roll: v.roll }; v.phase = 'recover'; v.elapsed = 0;
        }
        else if (recovering && t === 1) {
          v.phase = 'exit'; v.elapsed = 0; v.board = false; v.pitch = v.roll = 0;
          const path: [number, number, number][] = [[1.96, flowHeight(2.44) + 0.035, 2.44]];
          for (let i = 5; i >= 0; i--) path.push([1.96, FLOW_DECK + (i + 1) * 0.14, 1.3 + i * 0.2]);
          path.push([1.96, FLOW_DECK, 1.05], [1.96, FLOW_DECK, -2.74], [1, FLOW_DECK, -2.74], FLOW_ENTRY);
          this.route(v, room, path);
        }
      }
      v.stepDistance = before.distanceTo(v.position);
    }
  }

  diagnostics() { return [...this.visits.values()].map(v => ({ id: v.id, roomId: v.roomId, mode: v.mode, lane: v.lane,
    phase: v.phase, board: v.board, position: v.position.toArray(), pitch: v.pitch })); }
  private route(v: FlowVisit, room: RoomInstance, points: [number, number, number][]) {
    v.route = points.map(p => flowPoint(room, ...p)); v.next = 0;
  }
  private follow(v: FlowVisit, budget: number) {
    while (v.next < v.route.length && budget > 0) {
      const target = v.route[v.next], d = v.position.distanceTo(target);
      this.move(v, target, budget); budget -= d;
      if (v.position.distanceTo(target) > 1e-6) return false;
      v.next++;
    }
    return v.next === v.route.length;
  }
  private move(v: FlowVisit, target: THREE.Vector3, budget: number) {
    const delta = target.clone().sub(v.position), d = delta.length();
    if (d > 1e-6) { v.direction.copy(delta).normalize(); v.position.addScaledVector(delta, Math.min(1, budget / d)); }
  }
}
