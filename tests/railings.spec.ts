import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { connectedRailRuns, railRunLayout } from '@/systems/ShipRails';
import { RAIL_HEIGHT, RAIL_MID_HEIGHT, RAIL_POST_SPACING } from '@/systems/RailingDimensions';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets, deckElevation } from '@/systems/ThreeAssets';
import { deckShellOffsetX } from '@/sim/DeckLayout';

const openRun = (length: number) => connectedRailRuns([new THREE.Vector2(0, 0), new THREE.Vector2(length, 0)], [])[0];

test('five connected railing sections have two sloping sections at each end and one level center', () => {
  for (const count of [5, 6, 12]) {
    const layout = railRunLayout(openRun(count * RAIL_POST_SPACING), () => false);
    expect(layout.posts).toHaveLength(count + 1);
    for (let i = 0; i <= count; i++) {
      const expected = i === 0 || i === count ? 0
        : i === 1 || i === count - 1 ? RAIL_HEIGHT / 2 : RAIL_HEIGHT;
      expect(layout.posts[i].y).toBeCloseTo(expected, 8);
    }
    for (const [i, x] of [0, 2 * RAIL_POST_SPACING, (count - 2) * RAIL_POST_SPACING, count * RAIL_POST_SPACING].entries()) {
      expect(layout.topRail[i].x).toBeCloseTo(x, 8);
    }
  }
});

test('short railings and closed perimeter loops keep their full height', () => {
  for (let count = 1; count < 5; count++) {
    const layout = railRunLayout(openRun(count * RAIL_POST_SPACING), () => false);
    expect(layout.posts.every(p => p.y === RAIL_HEIGHT)).toBe(true);
    expect(layout.topRail.every(p => p.y === RAIL_HEIGHT)).toBe(true);
  }
  const loop = [new THREE.Vector2(0, 0), new THREE.Vector2(10, 0), new THREE.Vector2(10, 4),
    new THREE.Vector2(0, 4), new THREE.Vector2(0, 0)];
  const runs = connectedRailRuns(loop, []);
  expect(runs).toHaveLength(1);
  expect(railRunLayout(runs[0], () => false).posts.every(p => p.y === RAIL_HEIGHT)).toBe(true);
});

test('railing continues across the outline seam and keeps real gate and wall openings', () => {
  const outline = [new THREE.Vector2(0, 0), new THREE.Vector2(10, 0), new THREE.Vector2(10, 4),
    new THREE.Vector2(0, 4), new THREE.Vector2(0, 0)];
  const runs = connectedRailRuns(outline, [{ minX: 4, maxX: 5, minZ: -0.1, maxZ: 0.1 },
    { minX: 6, maxX: 7, minZ: 3.9, maxZ: 4.1 }]);
  expect(runs).toHaveLength(2);
  expect(runs.map(run => run.getLength()).reduce((a, b) => a + b)).toBeCloseTo(26);
  const ends = runs.flatMap(run => [run.getPoint(0).toArray(), run.getPoint(1).toArray()]);
  expect(ends).toEqual(expect.arrayContaining([[4, 0], [5, 0], [6, 4], [7, 4]]));
  for (const run of runs) {
    const layout = railRunLayout(run, () => false);
    for (const point of layout.topRail.filter(p => p.x === 0 && p.z === 0)) expect(point.y).toBe(RAIL_HEIGHT);
  }
});

test('stern protection keeps both its handrail and posts level without suppressing the other end', () => {
  const run = openRun(7);
  const layout = railRunLayout(run, p => p.x <= 2);
  expect(layout.posts.slice(0, -2).every(p => p.y === RAIL_HEIGHT)).toBe(true);
  expect(layout.posts.at(-1)!.y).toBe(0);
  const protectedEnd = railRunLayout(run, () => true);
  expect(protectedEnd.posts.every(p => p.y === RAIL_HEIGHT)).toBe(true);
});

/** Replace canvas textures and labels only; exercise the production hull, batching and mesh transforms. */
class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
  override label(): THREE.Sprite { return new THREE.Sprite(); }
}

test('removing front glass restores the railing while the neighboring panel stays in place', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 3);
  deck.clearAllWallsAndDoors();
  deck.setActiveDeck(2);
  for (const y of [2, 3]) deck.addWall(9, y, 1, 2, 'glass');
  const hasRail = (z: number) => {
    renderer.root.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    renderer.root.getObjectByName('ship-hull')!.traverse(object => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material)
        && (object.material as THREE.MeshStandardMaterial).color.getHex() === 0xd0b682) meshes.push(object);
    });
    return new THREE.Raycaster(new THREE.Vector3(9.5 + deckShellOffsetX(2), deckElevation(2) + 0.5, z),
      new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes).length > 0;
  };
  try {
    renderer.redraw(deck, { vesselClassId: 'party_ferry', rooms: [], phase: 'drydock' });
    expect(hasRail(2)).toBe(false);
    expect(hasRail(3)).toBe(false);
    deck.toggleWall(9, 2, 1, 2);
    renderer.redrawWalls(deck);
    expect(hasRail(2)).toBe(true);
    expect(hasRail(3)).toBe(false);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('rendered and batched five-section rails slope on both sides and decks while the stern stays level', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(20, 6, 3);
  deck.clearAllWallsAndDoors();
  // Two walls isolate five bays on each long side, away from the gangway and stern terrace.
  for (const z of [0, 1, 2]) for (const [y, edge] of [[0, 0], [5, 2]] as const) {
    for (const x of [0, 5, 9]) deck.addWall(x, y, edge, z, 'solid');
  }
  deck.setActiveDeck(2);
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    renderer.root.updateMatrixWorld(true);
    const hull = renderer.root.getObjectByName('ship-hull')!, top: THREE.Mesh[] = [], posts: THREE.Mesh[] = [];
    hull.traverse(object => {
      if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
      const color = (object.material as THREE.MeshStandardMaterial).color.getHex();
      if (color === 0xd0b682) top.push(object);
      if (color === 0xe2e4d7) posts.push(object);
    });
    const sample = (meshes: THREE.Mesh[], x: number, z: number, level: number) => {
      const hits = new THREE.Raycaster(new THREE.Vector3(x + deckShellOffsetX(level), deckElevation(level) + 0.5, z),
        new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes);
      expect(hits.length, `rail at ${x},${z} on deck ${level}`).toBeGreaterThan(0);
      return hits[0].point.y - deckElevation(level);
    };
    for (const level of [0, 1, 2]) for (const z of [-0.72, 5.72]) {
      // [5.5, 8.5] is five .6-unit bays, with a single level bay in the middle.
      for (const [x, expected] of [[5.5, 0], [6.1, RAIL_MID_HEIGHT], [6.7, RAIL_HEIGHT],
        [7.3, RAIL_HEIGHT], [7.9, RAIL_MID_HEIGHT], [8.5, 0]]) {
        expect(sample(top, x, z, level)).toBeCloseTo(expected + 0.01, 2);
        for (const [height, present] of [[expected - 0.03, expected > 0], [expected + 0.03, false]] as const) {
          const hits = new THREE.Raycaster(new THREE.Vector3(x + deckShellOffsetX(level), deckElevation(level) + height, z - 0.05),
            new THREE.Vector3(0, 0, 1), 0, 0.1).intersectObjects(posts);
          expect(hits.length > 0, `post at ${x},${z}, height ${height} on deck ${level}`).toBe(present);
        }
      }
      // Between uprights the middle rail follows the same slope and also finishes at the deck.
      for (const x of [5.8, 8.2]) expect(sample(posts, x, z, level)).toBeCloseTo(RAIL_HEIGHT / 8 + 0.01, 2);
      expect(sample(top, -0.55, z, level)).toBeCloseTo(RAIL_HEIGHT + 0.01, 5);
      const sternPost = new THREE.Raycaster(new THREE.Vector3(-0.5 + deckShellOffsetX(level), deckElevation(level) + 0.28, z - 0.05),
        new THREE.Vector3(0, 0, 1), 0, 0.1).intersectObjects(posts);
      expect(sternPost.length, `stern end post on deck ${level}`).toBeGreaterThan(0);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});
