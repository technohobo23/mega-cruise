import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type WallEdge, type WallStyle } from '@/core/DeckManager';
import { curvedWallCorner, deckCorners } from '@/sim/DeckCorners';
import { buildCornerPiece, cornerPanelJoin, cornerStyles, cornerTopShift, resolvedWallCurves } from '@/systems/CornerPieces';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { WALL_CAP_THICKNESS, WALL_THICKNESS, WallPanels, WINDOW_RAKE, WINDOW_TOP_Y } from '@/systems/WallPanels';

class GeometryAssets extends ThreeAssets {
  override label(): THREE.Sprite { return new THREE.Sprite(); }
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T : super.surface(key, create);
  }
  override batch(): void {}
}

test('slanted hull glass automatically joins full glass at every deck corner without changing the saved layout', () => {
  const deck = new DeckManager(14, 9, 3); deck.clearAllWallsAndDoors(); deck.setActiveDeck(2);
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  for (const z of [0, 1, 2]) for (const corner of deckCorners(deck.getWidth(z), 9)) {
    const { x, y, inwardX: dx, inwardY: dy } = corner;
    const sideEdge = dx > 0 ? 3 : 1, endEdge = dy > 0 ? 0 : 2;
    deck.addWall(x, y, sideEdge, z, 'slanted_tinted_glass');
    deck.addWall(x, y + dy, sideEdge, z, 'slanted_tinted_glass');
    deck.addWall(x, y, endEdge, z, 'tinted_glass');
    deck.addWall(x + dx, y, endEdge, z, 'tinted_glass');
    expect(cornerStyles(deck, corner, z)).toEqual(['slanted_tinted_glass', 'tinted_glass']);
    expect(cornerTopShift(corner, cornerStyles(deck, corner, z)).toArray()).toEqual([dx * WINDOW_RAKE, 0]);
    const join = cornerPanelJoin(deck, { x, y: y + dy, edge: sideEdge, style: 'slanted_tinted_glass' }, z, { left: true, right: true });
    expect([join.ends.left, join.ends.right].filter(Boolean)).toHaveLength(1);
  }
  const before = deck.exportAllWalls();
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    for (const z of [0, 1, 2]) {
      expect(resolvedWallCurves(deck, z)).toHaveLength(4);
      const level = renderer.root.getObjectByName(`deck-walls-${z}`)!;
      for (const corner of deckCorners(deck.getWidth(z), 9)) expect(level.getObjectByName(`rounded-corner-${corner.x}-${corner.y}`)).toBeDefined();
    }
    expect(deck.exportAllWalls()).toEqual(before);
    // Explicitly placed glass corners keep the same automatic fit to their neighbors.
    deck.addWall(0, 0, 0, 0, 'slanted_tinted_glass', undefined, 'curved');
    expect(cornerTopShift(deckCorners(deck.getWidth(0), 9)[0], cornerStyles(deck, deckCorners(deck.getWidth(0), 9)[0], 0)).toArray()).toEqual([WINDOW_RAKE, 0]);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('slanted solid walls match the glass rake with a level, full-thickness top and persist on every deck', () => {
  const assets = new GeometryAssets(), panels = new WallPanels(assets), group = new THREE.Group();
  panels.build(group, 'slanted_solid');
  try {
    const cap = group.children[1] as THREE.Mesh;
    cap.geometry.computeBoundingBox();
    const bounds = cap.geometry.boundingBox!;
    expect(Math.abs(bounds.getCenter(new THREE.Vector3()).z + WINDOW_RAKE)).toBeLessThan(0.02);
    expect(bounds.getSize(new THREE.Vector3()).z).toBeGreaterThanOrEqual(WALL_CAP_THICKNESS);
    expect(bounds.getSize(new THREE.Vector3()).z).toBeLessThan(WALL_CAP_THICKNESS + 0.025);
    const body = group.children[0] as THREE.Mesh;
    const positions = body.geometry.getAttribute('position');
    const top: number[] = [], bottom: number[] = [];
    for (let i = 0; i < positions.count; i++) {
      if (Math.abs(positions.getY(i) - 0.68) < 0.00001) top.push(positions.getZ(i));
      if (Math.abs(positions.getY(i)) < 0.00001) bottom.push(positions.getZ(i));
    }
    expect((Math.min(...bottom) + Math.max(...bottom)) / 2).toBeCloseTo(0);
    expect((Math.min(...top) + Math.max(...top)) / 2).toBeCloseTo(-WINDOW_RAKE * (0.68 - 0.04) / (WINDOW_TOP_Y - 0.04));
    const deck = new DeckManager(10, 6, 3); deck.clearAllWallsAndDoors();
    for (const z of [0, 1, 2]) for (const edge of [0, 1, 2, 3] as WallEdge[]) deck.addWall(4, 3, edge, z, 'slanted_solid');
    const save = deck.exportAllWalls();
    deck.importAllWalls(10, 6, 3, JSON.parse(JSON.stringify(save)));
    expect(deck.exportAllWalls()).toEqual(save);
  } finally { assets.clear(group); panels.dispose(); assets.dispose(); }
});

test('straight facades never create curved sections; explicitly placed curves save, rotate and block their outward edges', () => {
  const deck = new DeckManager(10, 6, 2); deck.clearAllWallsAndDoors();
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  deck.addWall(0, 1, 3, 0, 'solid'); deck.addWall(1, 0, 0, 0, 'solid');
  expect(cornerStyles(deck, deckCorners(deck.getWidth(0), 6)[0], 0)).toEqual([null, null]);
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    expect(renderer.root.getObjectByName('rounded-corner-0-0')).toBeUndefined();
    for (const edge of [0, 1, 2, 3] as WallEdge[]) {
      deck.addWall(4, 3, edge, 0, 'slanted_solid', undefined, 'curved');
      for (const side of [0, 1, 2, 3] as WallEdge[]) expect(deck.hasWall(4, 3, side, 0)).toBe(side === edge || side === (edge + 3) % 4);
      expect(deck.toggleDoor(4, 3, edge, 0)).toBe(false);
      expect(deck.hasDoor(4, 3, edge, 0)).toBe(false);
      expect(deck.getWallSegments(0).filter(wall => wall.shape === 'curved')).toHaveLength(1);
    }
    const save = deck.exportAllWalls();
    deck.importAllWalls(10, 6, 2, JSON.parse(JSON.stringify(save)));
    expect(deck.exportAllWalls()).toEqual(save);
    renderer.redrawWalls(deck);
    expect(renderer.root.getObjectByName('rounded-corner-4-3')).toBeDefined();
    deck.removeCurvedWall(4, 3, 0); renderer.redrawWalls(deck);
    expect(renderer.root.getObjectByName('rounded-corner-4-3')).toBeUndefined();
    expect(deck.hasWall(0, 1, 3, 0)).toBe(true);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('all four solid and slanted curved sections have matching body, cap and skirting thickness with closed ends', () => {
  const assets = new GeometryAssets(), panels = new WallPanels(assets), parent = new THREE.Group();
  try {
    for (const style of ['solid', 'slanted_solid'] as WallStyle[]) for (const edge of [0, 1, 2, 3]) {
      const corner = curvedWallCorner({ x: 4, y: 3, edge });
      buildCornerPiece(parent, assets, panels, corner, [style, style]);
      const group = parent.children.at(-1)!;
      const bands = group.children.filter((node): node is THREE.Mesh => node instanceof THREE.Mesh && node.name === 'corner-band');
      expect(bands).toHaveLength(24);
      const shift = cornerTopShift(corner, [style, style]);
      for (const [index, band] of bands.entries()) {
        const positions = band.geometry.getAttribute('position');
        const end = index === 0 || index === bands.length - 1;
        expect(positions.count).toBe(end ? 20 : 16);
        expect(band.geometry.index!.count).toBe(end ? 30 : 24);
        for (let i = 0; i < 4; i++) {
          const outer = new THREE.Vector3().fromBufferAttribute(positions, i);
          const inner = new THREE.Vector3().fromBufferAttribute(positions, i + 4);
          expect(outer.distanceTo(inner)).toBeCloseTo(WALL_THICKNESS, 5);
          const t = THREE.MathUtils.clamp((outer.y - 0.04) / (WINDOW_TOP_Y - 0.04), 0, 1);
          expect(Math.hypot(outer.x - corner.x - corner.inwardX * 0.5 - shift.x * t,
            outer.z - corner.y - corner.inwardY * 0.5 - shift.y * t)).toBeCloseTo(1 + WALL_THICKNESS / 2, 5);
        }
      }
      expect(group.children.filter(node => node.name === 'corner-cap')).toHaveLength(24);
      expect(group.children.filter(node => node.name === 'corner-skirting')).toHaveLength(48);
      for (const name of ['corner-band', 'corner-cap', 'corner-skirting']) {
        const strips = group.children.filter((node): node is THREE.Mesh => node instanceof THREE.Mesh && node.name === name);
        const runs = name === 'corner-skirting' ? [strips.filter((_, i) => i % 2 === 0), strips.filter((_, i) => i % 2 === 1)] : [strips];
        for (const run of runs) for (let i = 1; i < run.length; i++) {
          const previous = run[i - 1].geometry.getAttribute('normal'), next = run[i].geometry.getAttribute('normal');
          for (const [a, b] of [[1, 0], [2, 3], [5, 4], [6, 7]]) {
            expect(new THREE.Vector3().fromBufferAttribute(previous, a).distanceTo(new THREE.Vector3().fromBufferAttribute(next, b))).toBeLessThan(0.000001);
          }
        }
      }
    }
  } finally { assets.clear(parent); panels.dispose(); assets.dispose(); }
});

test('crossing walls, doors and ghosts are physically trimmed to upright and slanted curves and recover after removal', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 8, 1); deck.clearAllWallsAndDoors();
  const wall = { x: 4, y: 3, edge: 1 as const };
  deck.addWall(wall.x, wall.y, wall.edge);
  const points = (group: THREE.Object3D) => {
    group.updateWorldMatrix(true, true);
    const inverse = group.matrixWorld.clone().invert(), result: THREE.Vector3[] = [];
    group.traverse(node => {
      if (!(node instanceof THREE.Mesh) || node.parent?.name.startsWith('rounded-corner-')) return;
      const positions = node.geometry.getAttribute('position'), transform = inverse.clone().multiply(node.matrixWorld);
      for (let i = 0; i < positions.count; i++) result.push(new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(transform));
    });
    return result;
  };
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    const original = points(renderer.root.getObjectByName('deck-walls-0')!);
    for (const style of ['solid', 'slanted_solid'] as const) {
      deck.addWall(4, 3, 0, 0, style, undefined, 'curved');
      const corner = curvedWallCorner({ x: 4, y: 3, edge: 0 }), shift = cornerTopShift(corner, [style, style]);
      const check = (vertices: THREE.Vector3[]) => {
        expect(vertices.length).toBeGreaterThan(0);
        let inside = 0, maxRadius = 0;
        for (const p of vertices) {
          const t = THREE.MathUtils.clamp((p.y - 0.04) / (WINDOW_TOP_Y - 0.04), 0, 1);
          const dx = p.x - 4.5 - shift.x * t, dz = p.z - 3.5 - shift.y * t;
          if (dx < -0.00001 && dz < -0.00001) {
            maxRadius = Math.max(maxRadius, Math.hypot(dx, dz));
            inside++;
          }
        }
        expect(inside).toBeGreaterThan(0);
        expect(maxRadius).toBeLessThanOrEqual(1 - WALL_THICKNESS / 2 + 0.00001);
      };
      for (const door of [false, true]) {
        if (door) deck.toggleDoor(wall.x, wall.y, wall.edge);
        else deck.addWall(wall.x, wall.y, wall.edge);
        renderer.redrawWalls(deck);
        check(points(renderer.root.getObjectByName('deck-walls-0')!));
        renderer.highlight([], [wall], door);
        check(points(renderer.root.getObjectByName('ship-preview')!));
      }
      deck.removeDoor(wall.x, wall.y, wall.edge); deck.addWall(wall.x, wall.y, wall.edge);
      deck.removeCurvedWall(4, 3); renderer.redrawWalls(deck);
      expect(points(renderer.root.getObjectByName('deck-walls-0')!)).toEqual(original);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});
