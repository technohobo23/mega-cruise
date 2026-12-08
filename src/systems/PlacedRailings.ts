import * as THREE from 'three';
import type { DeckManager, RailingSegment } from '@/core/DeckManager';
import { deckEdgeRemainder } from '@/sim/DeckLayout';
import { shipOutline } from '@/systems/ShipHull';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { railRunLayout, railSegmentRuns, railingRailGaps } from '@/systems/ShipRails';
import { conformDeckOutline } from '@/systems/DeckFacade';
import { RAIL_HEIGHT, RAIL_POST_THICKNESS, RAIL_THICKNESS } from '@/systems/RailingDimensions';
import { ThreeAssets } from '@/systems/ThreeAssets';

function railingOutline(deck: DeckManager, z: number): THREE.Shape {
  const original = deck.getVesselClass() === 'tiamat' ? tiamatDeckOutline(deck.getCoreWidth(), deck.getHeight(), z)
    : shipOutline(deck.getWidth(z), deck.getHeight(), z);
  return conformDeckOutline(deck, deck.getVesselClass(), z, original);
}

/** Match the existing hull rail on exterior edges; partitions follow the square grid. */
export function railingSegments(deck: DeckManager, z: number, segment: RailingSegment, outline?: THREE.Shape): [THREE.Vector2, THREE.Vector2][] {
  const { x, y, edge } = segment;
  const exterior = edge === 0 && y === 0 || edge === 2 && y === deck.getHeight() - 1
    || edge === 1 && x === deck.getWidth(z) - 1 || edge === 3 && x === 0;
  if (exterior) {
    const shape = outline ?? railingOutline(deck, z);
    const path = shape.getPoints(32).map(p => new THREE.Vector2(p.x, -p.y));
    const gap = railingRailGaps(deck, z, [segment])[0], pieces: [THREE.Vector2, THREE.Vector2][] = [];
    for (let i = 1; i < path.length; i++) {
      const from = path[i - 1], delta = path[i].clone().sub(from);
      let low = 0, high = 1;
      for (const [start, direction, min, max] of [[from.x, delta.x, gap.minX, gap.maxX], [from.y, delta.y, gap.minZ, gap.maxZ]]) {
        if (Math.abs(direction) < 1e-10) { if (start < min || start > max) high = -1; }
        else { const a = (min - start) / direction, b = (max - start) / direction;
          low = Math.max(low, Math.min(a, b)); high = Math.min(high, Math.max(a, b)); }
      }
      if (high - low > 1e-8) {
        const shift = new THREE.Vector2(deckEdgeRemainder(z, deck.getVesselClass()), 0);
        pieces.push([from.clone().addScaledVector(delta, low).add(shift), from.clone().addScaledVector(delta, high).add(shift)]);
      }
    }
    if (pieces.length) return pieces;
  }
  const horizontal = edge === 0 || edge === 2;
  const center = new THREE.Vector2(x + (edge === 1 ? 0.5 : edge === 3 ? -0.5 : 0),
    y + (edge === 2 ? 0.5 : edge === 0 ? -0.5 : 0));
  const half = new THREE.Vector2(horizontal ? 0.5 : 0, horizontal ? 0 : 0.5);
  return [[center.clone().sub(half), center.clone().add(half)]];
}

/** Both preview and placed meshes use the same connected runs and end profiles. */
export function buildPlacedRailings(parent: THREE.Group, assets: ThreeAssets, deck: DeckManager, z: number,
  railings: RailingSegment[], ghost?: number): void {
  const glass = assets.surface(`railing/glass/${ghost ?? 'clear'}`, () => new THREE.MeshStandardMaterial({
    color: ghost ?? 0x8ccbd6, metalness: 0.18, roughness: 0.12, transparent: true,
    opacity: ghost === undefined ? 0.32 : 0.5, depthWrite: false, side: THREE.DoubleSide,
  }));
  const rod = (from: THREE.Vector3, to: THREE.Vector3, color: number) => {
    const direction = to.clone().sub(from), mid = from.clone().add(to).multiplyScalar(0.5);
    if (direction.lengthSq() < 1e-12) return;
    const mesh = assets.box(parent, mid.x, mid.y, mid.z, direction.length() + RAIL_POST_THICKNESS,
      RAIL_THICKNESS, RAIL_THICKNESS, ghost ?? color, 0.35);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), direction.normalize());
  };
  const outline = railings.length ? railingOutline(deck, z) : undefined;
  const pieces = railings.map(segment => ({ segment, edges: railingSegments(deck, z, segment, outline) }));
  const key = (p: THREE.Vector2) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`;
  const degrees = new Map<string, number>();
  for (const piece of pieces) for (const edge of piece.edges) for (const p of edge)
    degrees.set(key(p), (degrees.get(key(p)) ?? 0) + 1);
  const posts = new Set<string>();
  for (const style of ['metal', 'glass'] as const) for (const termination of ['regular', 'sloped'] as const) {
    const edges = pieces.filter(p => p.segment.style === style && p.segment.termination === termination).flatMap(p => p.edges);
    for (const run of railSegmentRuns(edges)) {
      const layout = railRunLayout(run, p => (degrees.get(key(p)) ?? 0) > 1, termination);
      for (let i = 1; i < layout.topRail.length; i++) {
        const a = layout.topRail[i - 1], b = layout.topRail[i];
        rod(a, b, 0xd0b682);
        if (style === 'metal') rod(new THREE.Vector3(a.x, a.y / 2, a.z), new THREE.Vector3(b.x, b.y / 2, b.z), 0xe2e4d7);
        else {
          const baseA = new THREE.Vector3(a.x, Math.min(0.035, a.y), a.z);
          const baseB = new THREE.Vector3(b.x, Math.min(0.035, b.y), b.z);
          const geometry = new THREE.BufferGeometry().setFromPoints([baseA, baseB, b, baseA, b, a]);
          geometry.computeVertexNormals();
          const pane = new THREE.Mesh(geometry, glass);
          pane.name = 'railing-glass-panel'; pane.userData.ownedGeometry = true;
          parent.add(pane);
          rod(baseA, baseB, 0xe2e4d7);
        }
      }
      for (const p of [...layout.posts, ...layout.topRail]) {
        const postKey = `${p.x.toFixed(6)},${p.z.toFixed(6)},${p.y.toFixed(6)}`;
        if (p.y < 1e-8 || posts.has(postKey)) continue;
        posts.add(postKey);
        assets.box(parent, p.x, (p.y - 0.02) / 2, p.z, RAIL_POST_THICKNESS, p.y + 0.02,
          RAIL_POST_THICKNESS, ghost ?? 0xe2e4d7, 0.35);
      }
    }
  }
  parent.userData.railingHeight = RAIL_HEIGHT;
  if (ghost !== undefined) parent.traverse(object => { object.castShadow = false; object.renderOrder = 6; });
  assets.batch(parent);
}
