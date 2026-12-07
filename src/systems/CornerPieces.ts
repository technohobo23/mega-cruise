import * as THREE from 'three';
import { curvedWallStyles, type DeckManager, isGlassWall, isSlantedWall, isTintedWall, isWindowWall, type WallEdge, type WallSegment, type WallStyle } from '@/core/DeckManager';
import { cornerArc, curvedWallCorner, deckCorners, type DeckCorner } from '@/sim/DeckCorners';
import { DECK_CLEAR_HEIGHT, SLANTED_WINDOW_RAKE, type ThreeAssets } from '@/systems/ThreeAssets';
import { type PanelEnds, type WallPanels, WALL_BODY_TOP, WALL_CAP_HEIGHT, WALL_CAP_THICKNESS, WALL_CAP_Y, WALL_THICKNESS, WINDOW_BASE_Y, WINDOW_TOP_Y } from '@/systems/WallPanels';

/** Standalone curves are placed by the player; adjoining slanted glass retains its fitted hull join. */
export function resolvedWallCurves(deck: DeckManager, z: number, extra: WallSegment[] = []): WallSegment[] {
  const curves = new Map<string, WallSegment>();
  for (const wall of [...deck.getWallSegments(z), ...extra]) if (wall.shape === 'curved') curves.set(`${wall.x},${wall.y}`, wall);
  for (const corner of deckCorners(deck.getWidth(z), deck.getHeight())) {
    const { x, y, inwardX: dx, inwardY: dy } = corner;
    if (!deck.isWalkableCell(x, y, z)) continue;
    const sideEdge = dx > 0 ? 3 : 1, endEdge = dy > 0 ? 0 : 2;
    const side = deck.getWallStyle(x, y + dy, sideEdge, z) ?? deck.getWallStyle(x, y, sideEdge, z);
    const end = deck.getWallStyle(x + dx, y, endEdge, z) ?? deck.getWallStyle(x, y, endEdge, z);
    if (!isGlassWall(side) || !isGlassWall(end) || !isSlantedWall(side) && !isSlantedWall(end)) continue;
    const existing = curves.get(`${x},${y}`);
    if (existing && !isGlassWall(existing.style)) continue;
    const edge: WallEdge = dy > 0 ? dx > 0 ? 0 : 1 : dx > 0 ? 3 : 2;
    curves.set(`${x},${y}`, { x, y, edge, shape: 'curved', style: existing?.style ?? side, curveStyles: [side, end] });
  }
  return [...curves.values()];
}

export function cornerStyles(deck: DeckManager, corner: DeckCorner, z: number): (WallStyle | null)[] {
  const curve = resolvedWallCurves(deck, z).find(wall => wall.x === corner.x && wall.y === corner.y);
  if (!curve) return [null, null];
  const direction = curvedWallCorner(curve);
  return direction.inwardX === corner.inwardX && direction.inwardY === corner.inwardY
    ? curvedWallStyles(curve) : [null, null];
}

/** Keep the radius constant: a leaning front translates towards the next deck, rather than shrinking. */
export function cornerTopShift(corner: DeckCorner, styles: (WallStyle | null)[]): THREE.Vector2 {
  return new THREE.Vector2(isSlantedWall(styles[0] ?? undefined) ? corner.inwardX * SLANTED_WINDOW_RAKE : 0,
    isSlantedWall(styles[1] ?? undefined) ? corner.inwardY * SLANTED_WINDOW_RAKE : 0);
}

/** Trim the neighboring straight panel to the moving tangent and omit its obsolete triangular end cap. */
export function cornerPanelJoin(deck: DeckManager, wall: WallSegment, z: number, ends: PanelEnds,
  curves = resolvedWallCurves(deck, z)): {
  ends: PanelEnds; cuts: THREE.Plane[];
} {
  const result = { ends: { ...ends }, cuts: [] as THREE.Plane[] };
  for (const curve of curves) {
    const corner = curvedWallCorner(curve);
    const styles = curvedWallStyles(curve);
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
  const paint = assets.material(0xe7e4d7);
  const arc = cornerArc(corner);
  const shift = cornerTopShift(corner, styles);
  group.userData.corner.topShift = shift.toArray();
  const point = (p: { x: number; y: number }, height: number) => {
    const t = THREE.MathUtils.clamp((height - WINDOW_BASE_Y) / (WINDOW_TOP_Y - WINDOW_BASE_Y), 0, 1);
    return new THREE.Vector3(p.x + shift.x * t, height, p.y + shift.y * t);
  };
  const cx = corner.x + corner.inwardX * 0.5, cy = corner.y + corner.inwardY * 0.5;
  for (let i = 1; i < arc.length; i++) {
    const style = styles[i <= (arc.length - 1) / 2 ? 0 : 1];
    const from = arc[i - 1], to = arc[i];
    if (!style) continue;
    const middle = (arc.length - 1) / 2;
    const startsRun = i === 1 || i === middle + 1 && styles[0] !== styles[1];
    const endsRun = i === arc.length - 1 || i === middle && styles[0] !== styles[1];
    const band = (bottom: number, top: number, material: THREE.Material, thickness = 0, radius = 1, name = 'corner-band') => {
      const at = (p: { x: number; y: number }, height: number, r: number) =>
        point({ x: cx + (p.x - cx) * r, y: cy + (p.y - cy) * r }, height);
      const outer = radius + thickness / 2, inner = radius - thickness / 2;
      const a = at(from, bottom, outer), b = at(to, bottom, outer);
      const c = at(to, top, outer), d = at(from, top, outer);
      const geometry = new THREE.BufferGeometry();
      const points = [...a, ...b, ...c, ...d];
      const uvs = [0, bottom, 1, bottom, 1, top, 0, top];
      const indices = [0, 2, 1, 0, 3, 2];
      if (thickness) {
        const ai = at(from, bottom, inner), bi = at(to, bottom, inner), ci = at(to, top, inner), di = at(from, top, inner);
        points.push(...ai, ...bi, ...ci, ...di);
        uvs.push(...uvs);
        indices.push(4, 5, 6, 4, 6, 7);
        // Each closing face owns its vertices so top and end normals cannot
        // crease the smoothly shaded inner and outer cylindrical surfaces.
        const faces = [[a, b, bi, ai], [d, di, ci, c]];
        // Cap only the ends of the complete curve. Transverse faces between
        // arc segments can cast repeating shadows through the smooth surface.
        if (startsRun) faces.push([a, ai, di, d]);
        if (endsRun) faces.push([b, c, ci, bi]);
        for (const face of faces) {
          const first = points.length / 3;
          points.push(...face.flatMap(p => p.toArray()));
          uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
          indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
        }
      }
      if (corner.inwardX * corner.inwardY < 0) for (let j = 0; j < indices.length; j += 3)
        [indices[j + 1], indices[j + 2]] = [indices[j + 2], indices[j + 1]];
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const normals = geometry.getAttribute('normal');
      for (let j = 0; j < (thickness ? 8 : 4); j++) {
        const p = j % 4 === 0 || j % 4 === 3 ? from : to;
        const height = j % 4 < 2 ? bottom : top;
        const nx = p.x - cx, nz = p.y - cy;
        const slope = height > WINDOW_BASE_Y && height < WINDOW_TOP_Y ? 1 / (WINDOW_TOP_Y - WINDOW_BASE_Y) : 0;
        const normal = new THREE.Vector3(nx, -(nx * shift.x + nz * shift.y) * slope, nz).normalize();
        if (j >= 4) normal.negate();
        normals.setXYZ(j, normal.x, normal.y, normal.z);
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.userData.ownedGeometry = true;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    };
    const glass = isTintedWall(style) ? panels.tintedGlass : panels.glass;
    if (style === 'solid' || style === 'slanted_solid') {
      band(0, WALL_BODY_TOP, paint, WALL_THICKNESS);
      band(WALL_CAP_Y - WALL_CAP_HEIGHT / 2, WALL_CAP_Y + WALL_CAP_HEIGHT / 2,
        assets.material(0xd0b47c), WALL_CAP_THICKNESS, 1, 'corner-cap');
      for (const side of [-1, 1]) band(0.025, 0.125, assets.material(0x567875), 0.018, 1 + side * 0.049, 'corner-skirting');
    } else {
      band(0.04, DECK_CLEAR_HEIGHT, glass, isWindowWall(style) ? WALL_THICKNESS : 0);
      for (const height of [0.04, DECK_CLEAR_HEIGHT]) band(height - 0.0125, height + 0.0125,
        assets.material(0xd0b47c, 0.45), isWindowWall(style) ? WALL_CAP_THICKNESS : 0.04, 1, 'corner-cap');
    }
  }
}
