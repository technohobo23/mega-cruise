import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isSlantedWall, WallSegment } from '@/core/DeckManager';
import type { DeckCorner } from '@/sim/DeckCorners';
import { WALL_THICKNESS, WINDOW_BASE_Y, WINDOW_RAKE, WINDOW_TOP_Y } from '@/systems/WallPanels';

const GLASS_CLEARANCE = 0.008;

/** Deck-local cut planes for partitions meeting a finite slanted glass panel. */
export function slantedWallCuts(wall: WallSegment, glazing: readonly WallSegment[]): THREE.Plane[] {
  if (isSlantedWall(wall.style)) return [];
  const center = edgeCenter(wall);
  const cuts = new Map<string, THREE.Plane>();
  for (const panel of glazing) {
    // Parallel neighbors only share an end; they must retain their full length.
    if (panel.shape === 'curved' || !isSlantedWall(panel.style) || wall.edge % 2 === panel.edge % 2) continue;
    const origin = edgeCenter(panel);
    const normal = [new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)][panel.edge];
    const offset = center.clone().sub(origin);
    const depth = normal.dot(offset);
    const across = normal.z * offset.x - normal.x * offset.z;
    // Include the rake as well as half a partition's length: an offset facade
    // can meet the top of a wall whose center is a full tile behind its sill.
    if (depth < -0.53 - WINDOW_RAKE || depth > 0.01 || Math.abs(across) > 0.51) continue;
    const slope = WINDOW_RAKE / (WINDOW_TOP_Y - WINDOW_BASE_Y);
    const plane = new THREE.Plane(new THREE.Vector3(normal.x, slope, normal.z),
      -normal.dot(origin) - slope * WINDOW_BASE_Y).normalize();
    plane.constant += GLASS_CLEARANCE;
    cuts.set(`${panel.edge}:${normal.dot(origin)}`, plane);
  }
  return [...cuts.values()];
}

/** Trim only the outward quadrant of a curve, retaining partitions on either side of its tangents. */
export function trimWallAtCurve(group: THREE.Group, corner: DeckCorner, shift: THREE.Vector2, solid: boolean): void {
  group.updateWorldMatrix(true, true);
  const deckToWorld = group.parent?.matrixWorld ?? new THREE.Matrix4();
  const cx = corner.x + corner.inwardX * 0.5, cz = corner.y + corner.inwardY * 0.5;
  const radius = 1 - (solid ? WALL_THICKNESS / 2 : GLASS_CLEARANCE);
  const meshes: THREE.Mesh[] = [];
  group.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
  for (const mesh of meshes) {
    const meshToDeck = deckToWorld.clone().invert().multiply(mesh.matrixWorld);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(meshToDeck);
    if (bounds.max.x < corner.x - 0.6 + Math.min(0, shift.x) || bounds.min.x > corner.x + 0.6 + Math.max(0, shift.x)
      || bounds.max.z < corner.y - 0.6 + Math.min(0, shift.y) || bounds.min.z > corner.y + 0.6 + Math.max(0, shift.y)) continue;
    const deckToMesh = meshToDeck.clone().invert();
    const temporary: THREE.BufferGeometry[] = [];
    const cut = (geometry: THREE.BufferGeometry, plane: THREE.Plane) => {
      const clipped = clipConvexGeometry(geometry, plane.applyMatrix4(deckToMesh));
      if (clipped) temporary.push(clipped);
      return clipped ?? geometry;
    };
    const retained: THREE.BufferGeometry[] = [];
    // The rake stops at the sill and the level top; match those exact three height ranges.
    for (const band of [0, 1, 2]) {
      let work = mesh.geometry;
      if (band > 0) work = cut(work, new THREE.Plane(new THREE.Vector3(0, -1, 0), band === 1 ? WINDOW_BASE_Y : WINDOW_TOP_Y));
      if (band < 2) work = cut(work, new THREE.Plane(new THREE.Vector3(0, 1, 0), -(band === 0 ? WINDOW_BASE_Y : WINDOW_TOP_Y)));
      if (!work.getAttribute('position').count) continue;
      const slope = band === 1 ? 1 / (WINDOW_TOP_Y - WINDOW_BASE_Y) : 0;
      const offset = band === 2 ? 1 : band === 1 ? -WINDOW_BASE_Y * slope : 0;
      const plane = (nx: number, nz: number, limit: number) => new THREE.Plane(
        new THREE.Vector3(nx, -(nx * shift.x + nz * shift.y) * slope, nz),
        -nx * cx - nz * cz - (nx * shift.x + nz * shift.y) * offset - limit).normalize();
      for (const boundary of [plane(corner.inwardX, 0, 0), plane(0, corner.inwardY, 0)]) {
        const outside = cut(work, boundary.clone().negate());
        if (outside.getAttribute('position').count) retained.push(outside);
        work = cut(work, boundary);
      }
      const radial: THREE.Plane[] = [];
      for (let i = 0; i < 24; i++) {
        const angle = (i + 0.5) / 24 * Math.PI / 2;
        radial.push(plane(-corner.inwardX * Math.cos(angle), -corner.inwardY * Math.sin(angle),
          radius * Math.cos(Math.PI / 96)).applyMatrix4(deckToMesh));
      }
      const clipped = clipConvexGeometry(work, radial);
      if (clipped) { temporary.push(clipped); work = clipped; }
      if (work.getAttribute('position').count) retained.push(work);
    }
    const parts = retained.map(part => {
      if (!part.index) return part;
      const expanded = part.toNonIndexed(); temporary.push(expanded); return expanded;
    });
    const result = parts.length ? mergeGeometries(parts) : new THREE.BufferGeometry();
    if (result) {
      if (!parts.length) for (const [key, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const)
        result.setAttribute(key, new THREE.Float32BufferAttribute([], size));
      if (mesh.userData.ownedGeometry) mesh.geometry.dispose();
      mesh.geometry = result;
      mesh.userData.ownedGeometry = true;
    }
    for (const geometry of temporary) geometry.dispose();
  }
}

function edgeCenter(segment: WallSegment): THREE.Vector3 {
  return new THREE.Vector3(
    segment.x + (segment.edge === 1 ? 0.5 : segment.edge === 3 ? -0.5 : 0), 0,
    segment.y + (segment.edge === 2 ? 0.5 : segment.edge === 0 ? -0.5 : 0),
  );
}

/** Cut actual geometry before batching; shared source geometry stays untouched. */
export function trimWallMeshes(group: THREE.Group, cuts: readonly THREE.Plane[]): void {
  if (!cuts.length) return;
  group.updateWorldMatrix(true, true);
  const deckToWorld = group.parent?.matrixWorld ?? new THREE.Matrix4();
  const meshes: THREE.Mesh[] = [];
  group.traverse((node) => { if (node instanceof THREE.Mesh) meshes.push(node); });
  for (const mesh of meshes) {
    const deckToMesh = mesh.matrixWorld.clone().invert().multiply(deckToWorld);
    for (const cut of cuts) {
      const geometry = clipConvexGeometry(mesh.geometry, cut.clone().applyMatrix4(deckToMesh));
      if (!geometry) continue;
      if (mesh.userData.ownedGeometry) mesh.geometry.dispose();
      mesh.geometry = geometry;
      mesh.userData.ownedGeometry = true;
    }
  }
}

interface Vertex { position: THREE.Vector3; normal: THREE.Vector3; uv: THREE.Vector2 }

/** Wall components are convex boxes or panes, so each new cut has one convex cap. */
function clipConvexGeometry(source: THREE.BufferGeometry, cut: THREE.Plane | THREE.Plane[]): THREE.BufferGeometry | null {
  const planes = Array.isArray(cut) ? cut : [cut];
  const positions = source.getAttribute('position');
  const normals = source.getAttribute('normal');
  const uvs = source.getAttribute('uv');
  let outside = false;
  for (let i = 0; i < positions.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(positions, i);
    if (planes.some(plane => plane.distanceToPoint(point) > 1e-7)) { outside = true; break; }
  }
  if (!outside) return null;
  const output: Vertex[] = [];
  const read = (index: number): Vertex => ({
    position: new THREE.Vector3().fromBufferAttribute(positions, index),
    normal: new THREE.Vector3().fromBufferAttribute(normals, index),
    uv: new THREE.Vector2(uvs.getX(index), uvs.getY(index)),
  });
  const count = source.index?.count ?? positions.count;
  let faces: Vertex[][] = [];
  for (let i = 0; i < count; i += 3) faces.push([0, 1, 2].map(j => read(source.index ? source.index.getX(i + j) : i + j)));
  // Keep polygon faces between cuts and triangulate once. Repeatedly triangulating
  // a cap creates exponentially many collinear edges around a curved boundary.
  for (const plane of planes) {
    const clipped: Vertex[][] = [], rim: THREE.Vector3[] = [];
    for (const face of faces) {
      const polygon: Vertex[] = [];
      for (let j = 0; j < face.length; j++) {
        const from = face[j], to = face[(j + 1) % face.length];
        const fromDistance = plane.distanceToPoint(from.position), toDistance = plane.distanceToPoint(to.position);
        if (fromDistance <= 0) polygon.push(from);
        if ((fromDistance < 0 && toDistance > 0) || (fromDistance > 0 && toDistance < 0)) {
          const t = fromDistance / (fromDistance - toDistance);
          const point = from.position.clone().lerp(to.position, t);
          polygon.push({ position: point, normal: from.normal.clone().lerp(to.normal, t).normalize(), uv: from.uv.clone().lerp(to.uv, t) });
          if (!rim.some((other) => other.distanceToSquared(point) < 1e-12)) rim.push(point);
        }
      }
      if (polygon.length >= 3) clipped.push(polygon);
    }
    if (rim.length >= 3) {
      const center = rim.reduce((sum, point) => sum.add(point), new THREE.Vector3()).divideScalar(rim.length);
      const u = new THREE.Vector3(Math.abs(plane.normal.y) < 0.9 ? 0 : 1, Math.abs(plane.normal.y) < 0.9 ? 1 : 0, 0).cross(plane.normal).normalize();
      const v = plane.normal.clone().cross(u);
      rim.sort((a, b) => {
        const da = a.clone().sub(center), db = b.clone().sub(center);
        return Math.atan2(da.dot(v), da.dot(u)) - Math.atan2(db.dot(v), db.dot(u));
      });
      // Triangle edges introduce collinear rim points. Remove them before capping.
      let simplified = true;
      while (simplified && rim.length > 3) {
        simplified = false;
        for (let i = rim.length - 1; i >= 0 && rim.length > 3; i--) {
          const before = rim[i].clone().sub(rim[(i + rim.length - 1) % rim.length]);
          const after = rim[(i + 1) % rim.length].clone().sub(rim[i]);
          if (before.clone().cross(after).lengthSq() <= 1e-12 * before.lengthSq() * after.lengthSq() && before.dot(after) >= 0) {
            rim.splice(i, 1); simplified = true;
          }
        }
      }
      const cap = (point: THREE.Vector3): Vertex => ({ position: point, normal: plane.normal, uv: new THREE.Vector2(point.dot(u), point.dot(v)) });
      clipped.push(rim.map(cap));
    }
    faces = clipped;
    if (!faces.length) break;
  }
  for (const polygon of faces) for (let j = 1; j < polygon.length - 1; j++) output.push(polygon[0], polygon[j], polygon[j + 1]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(output.flatMap((vertex) => vertex.position.toArray()), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(output.flatMap((vertex) => vertex.normal.toArray()), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(output.flatMap((vertex) => vertex.uv.toArray()), 2));
  return geometry;
}
