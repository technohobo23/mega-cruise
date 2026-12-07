import * as THREE from 'three';
import { type DeckManager, isSlantedWall, isTintedWall, type WallSegment, type WallStyle } from '@/core/DeckManager';
import { cornerArc, deckCorners, type DeckCorner } from '@/sim/DeckCorners';
import { DECK_CLEAR_HEIGHT, SLANTED_WINDOW_RAKE, type ThreeAssets } from '@/systems/ThreeAssets';
import { type PanelEnds, type WallPanels, WINDOW_BASE_Y, WINDOW_TOP_Y } from '@/systems/WallPanels';

/** Inherit the two adjoining facade finishes; a bare deck receives a curved safety rail. */
export function cornerStyles(deck: DeckManager, corner: DeckCorner, z: number): (WallStyle | null)[] {
  const { x, y, inwardX: dx, inwardY: dy } = corner;
  const sideEdge = dx > 0 ? 3 : 1, endEdge = dy > 0 ? 0 : 2;
  const side = deck.getWallStyle(x, y + dy, sideEdge, z);
  const end = deck.getWallStyle(x + dx, y, endEdge, z);
  const own = deck.getWallStyle(x, y, sideEdge, z) ?? deck.getWallStyle(x, y, endEdge, z);
  return [side ?? own ?? end, end ?? own ?? side];
}

/** Keep the radius constant: a leaning front translates towards the next deck, rather than shrinking. */
export function cornerTopShift(corner: DeckCorner, styles: (WallStyle | null)[]): THREE.Vector2 {
  return new THREE.Vector2(isSlantedWall(styles[0] ?? undefined) ? corner.inwardX * SLANTED_WINDOW_RAKE : 0,
    isSlantedWall(styles[1] ?? undefined) ? corner.inwardY * SLANTED_WINDOW_RAKE : 0);
}

/** Trim the neighboring straight panel to the moving tangent and omit its obsolete triangular end cap. */
export function cornerPanelJoin(deck: DeckManager, wall: WallSegment, z: number, ends: PanelEnds): {
  ends: PanelEnds; cuts: THREE.Plane[];
} {
  const result = { ends: { ...ends }, cuts: [] as THREE.Plane[] };
  for (const corner of deckCorners(deck.getWidth(z), deck.getHeight())) {
    const styles = cornerStyles(deck, corner, z);
    if (!styles.some(Boolean)) continue;
    const { x, y, inwardX: dx, inwardY: dy } = corner;
    const side = wall.x === x && wall.y === y + dy && wall.edge === (dx > 0 ? 3 : 1);
    const end = wall.x === x + dx && wall.y === y && wall.edge === (dy > 0 ? 0 : 2);
    if (!side && !end) continue;
    const [alongX, alongY] = [[-1, 0], [0, -1], [1, 0], [0, 1]][wall.edge];
    if (wall.x - alongX === x && wall.y - alongY === y) result.ends.left = false;
    if (wall.x + alongX === x && wall.y + alongY === y) result.ends.right = false;
    const shift = cornerTopShift(corner, styles);
    const rise = WINDOW_TOP_Y - WINDOW_BASE_Y;
    if (end && shift.x) {
      const slope = dx * shift.x / rise;
      result.cuts.push(new THREE.Plane(new THREE.Vector3(-dx, slope, 0),
        dx * (x + dx * 0.5) - slope * WINDOW_BASE_Y).normalize());
    }
    if (side && shift.y) {
      const slope = dy * shift.y / rise;
      result.cuts.push(new THREE.Plane(new THREE.Vector3(0, slope, -dy),
        dy * (y + dy * 0.5) - slope * WINDOW_BASE_Y).normalize());
    }
  }
  return result;
}

/** Reusable curved facade, sill and handrail pieces, fitted from the deck dimensions. */
export function buildCornerPiece(parent: THREE.Group, assets: ThreeAssets, panels: WallPanels,
  corner: DeckCorner, styles: (WallStyle | null)[]): void {
  // The hull's continuous perimeter already supplies the open-deck railing.
  if (!styles.some(Boolean)) return;
  const group = new THREE.Group();
  group.name = `rounded-corner-${corner.x}-${corner.y}`;
  group.userData.corner = { ...corner, styles };
  parent.add(group);
  const paint = assets.surface('corners/paint', () => new THREE.MeshStandardMaterial({
    color: 0xe7e4d7, roughness: 0.8, side: THREE.DoubleSide,
  }));
  const arc = cornerArc(corner);
  const shift = cornerTopShift(corner, styles);
  group.userData.corner.topShift = shift.toArray();
  const point = (p: { x: number; y: number }, height: number) => {
    const t = THREE.MathUtils.clamp((height - WINDOW_BASE_Y) / (WINDOW_TOP_Y - WINDOW_BASE_Y), 0, 1);
    return new THREE.Vector3(p.x + shift.x * t, height, p.y + shift.y * t);
  };
  const rod = (from: THREE.Vector3, to: THREE.Vector3, thickness: number, color: number) => {
    const delta = to.clone().sub(from), middle = from.clone().add(to).multiplyScalar(0.5);
    const mesh = assets.box(group, middle.x, middle.y, middle.z, thickness, delta.length(), thickness, color, 0.35);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  };
  for (let i = 1; i < arc.length; i++) {
    const style = styles[i <= (arc.length - 1) / 2 ? 0 : 1];
    const from = arc[i - 1], to = arc[i];
    if (!style) continue;
    const band = (bottom: number, top: number, material: THREE.Material) => {
      const a = point(from, bottom), b = point(to, bottom);
      const c = point(to, top), d = point(from, top);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d], 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, bottom, 1, bottom, 1, top, 0, top], 2));
      geometry.setIndex(corner.inwardX * corner.inwardY > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'corner-band';
      mesh.userData.ownedGeometry = true;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    };
    const glass = isTintedWall(style) ? panels.tintedGlass : panels.glass;
    if (style === 'solid') band(0.02, DECK_CLEAR_HEIGHT, paint);
    else band(0.04, DECK_CLEAR_HEIGHT, glass);
    for (const height of [0.04, DECK_CLEAR_HEIGHT]) {
      rod(point(from, height), point(to, height), 0.025, 0xd0b47c);
    }
  }
}
