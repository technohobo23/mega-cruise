import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type RailingSegment, type RailingStyle, type RailingTermination, type WallEdge } from '@/core/DeckManager';
import { railRunLayout, railSegmentRuns } from '@/systems/ShipRails';
import { buildPlacedRailings, railingSegments } from '@/systems/PlacedRailings';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';
import { ThreeAssets, deckElevation } from '@/systems/ThreeAssets';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { BerthedShipRenderer } from '@/systems/BerthedShipRenderer';
import { GameSim } from '@/sim/GameSim';

function blankDeck(decks = 1) {
  const deck = new DeckManager(10, 6, decks);
  deck.clearAllWallsAndDoors();
  return deck;
}
const section = (x: number, style: RailingStyle = 'metal', termination: RailingTermination = 'regular'): RailingSegment =>
  ({ x, y: 2, edge: 0, style, termination });

test('railing styles replace shared edges, persist independently of walls, and follow deck growth', () => {
  const deck = blankDeck();
  expect(deck.addRailing(section(3))).toBe(true);
  expect(deck.addRailing({ x: 3, y: 1, edge: 2, style: 'glass', termination: 'sloped' })).toBe(true);
  expect(deck.getRailings()).toHaveLength(1);
  expect(deck.getRailing(3, 2, 0)).toMatchObject({ style: 'glass', termination: 'sloped' });
  expect(deck.exportAllWalls()).toEqual([]);
  const saved = deck.exportAllRailings();
  const restored = blankDeck();
  restored.importRailings(JSON.parse(JSON.stringify(saved)));
  expect(restored.exportAllRailings()).toEqual(saved);
  restored.addDeck();
  expect(restored.getRailing(4, 2, 0, 0)).toMatchObject({ style: 'glass' });
  expect(restored.getRailings(1)).toEqual([]);
  restored.clearAllWallsAndDoors();
  expect(restored.exportAllRailings()).toEqual([]);
});

test('guardrails block real routes and zoning without turning open air into an enclosed room', () => {
  const deck = blankDeck();
  for (const edge of [0, 1, 2, 3] as WallEdge[]) expect(deck.addRailing({ ...section(3), edge })).toBe(true);
  expect(deck.findTilePath(3, 2, 4, 2)).toEqual([]);
  expect(deck.computeShipAccessConnectivity([]).reachableByDeck.get(0)!.has('3,2')).toBe(false);
  expect(deck.isRoomEnclosed([{ x: 3, y: 2 }])).toBe(false);
  expect(deck.hasWall(3, 2, 0)).toBe(false);
  expect(deck.hasInteriorWallInRect({ x0: 3, y0: 2, x1: 4, y1: 2 })).toBe(true);
  deck.removeRailing(3, 2, 1);
  expect(deck.findTilePath(3, 2, 4, 2)).toEqual([{ x: 4, y: 2 }]);
});

test('railings protect the boarding route, stairs, doors, walls and removed decking', () => {
  const deck = blankDeck();
  const gangway = deck.getGangwayCell();
  expect(deck.addRailing({ ...section(gangway.x), y: gangway.y })).toBe(false);
  deck.addWall(2, 2, 0);
  expect(deck.addRailing(section(2))).toBe(false);
  deck.toggleDoor(4, 2, 0);
  expect(deck.addRailing(section(4))).toBe(false);
  deck.setStair(6, 2, 'up');
  expect(deck.addRailing(section(6))).toBe(false);
  deck.removeDecking(7, 2);
  expect(deck.addRailing(section(7))).toBe(false);
  deck.addRailing(section(3));
  deck.toggleDoor(3, 2, 0);
  expect(deck.getRailing(3, 2, 0)).toBeNull();
  deck.addRailing(section(5));
  expect(deck.removeDecking(5, 2)).toBe(true);
  expect(deck.getRailing(5, 2, 0)).toBeNull();
});

test('regular ends remain upright and sloped ends reach deck level on both short and long connected runs', () => {
  const deck = blankDeck();
  for (const count of [1, 2, 5]) for (const termination of ['regular', 'sloped'] as const) {
    const segments = Array.from({ length: count }, (_, i) => section(i + 1, 'metal', termination));
    const runs = railSegmentRuns(segments.flatMap(s => railingSegments(deck, 0, s)));
    expect(runs).toHaveLength(1);
    const layout = railRunLayout(runs[0], () => false, termination);
    expect(layout.topRail[0].y).toBe(termination === 'regular' ? RAIL_HEIGHT : 0);
    expect(layout.topRail.at(-1)!.y).toBeCloseTo(termination === 'regular' ? RAIL_HEIGHT : 0);
    expect(Math.max(...layout.topRail.map(p => p.y))).toBeCloseTo(RAIL_HEIGHT);
    if (termination === 'sloped') expect(layout.topRail.filter(p => p.y < 1e-8)).toHaveLength(2);
  }
});

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
  override label(): THREE.Sprite { return new THREE.Sprite(); }
}

for (const termination of ['regular', 'sloped'] as const) test(`glass ${termination} meshes have real panes and the same handrail profile as classic railing`, () => {
  const deck = blankDeck(), assets = new GeometryAssets();
  try {
    const groups = ['metal', 'glass'].map(style => {
      const group = new THREE.Group();
      buildPlacedRailings(group, assets, deck, 0, [section(3, style as RailingStyle, termination)]);
      return group;
    });
    for (const group of groups) {
      group.updateMatrixWorld(true);
      const top: THREE.Mesh[] = [];
      group.traverse(o => { if (o instanceof THREE.Mesh && !Array.isArray(o.material)
        && o.material instanceof THREE.MeshStandardMaterial && o.material.color.getHex() === 0xd0b682) top.push(o); });
      for (const [x, expected] of [[2.5, termination === 'regular' ? RAIL_HEIGHT : 0], [3, RAIL_HEIGHT],
        [3.5, termination === 'regular' ? RAIL_HEIGHT : 0]]) {
        const hits = new THREE.Raycaster(new THREE.Vector3(x, 0.5, 1.5), new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(top);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits[0].point.y).toBeCloseTo(expected + 0.01, 2);
      }
    }
    const panes: THREE.Mesh[] = [];
    groups[1].traverse(o => { if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.name === 'railing/glass/clear') panes.push(o); });
    expect(panes.length).toBeGreaterThan(0);
    expect(new THREE.Raycaster(new THREE.Vector3(3, 0.2, 1.3), new THREE.Vector3(0, 0, 1), 0, 0.4).intersectObjects(panes).length).toBeGreaterThan(0);
    groups.forEach(group => assets.clear(group));
  } finally { assets.dispose(); }
});

test('placed perimeter glass replaces generated rails and appears on berthed ships', () => {
  const deck = blankDeck(), assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const berthed = new BerthedShipRenderer(new THREE.Scene(), assets);
  try {
    for (const x of [2, 3, 4]) deck.addRailing({ ...section(x, 'glass'), y: 0 });
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    renderer.root.updateMatrixWorld(true);
    const hull = renderer.root.getObjectByName('ship-hull')!;
    const meshes = (object: THREE.Object3D) => { const out: THREE.Mesh[] = [];
      object.traverse(child => { if (child instanceof THREE.Mesh) out.push(child); }); return out; };
    const hits = new THREE.Raycaster(new THREE.Vector3(3, deckElevation(0) + 0.5, -0.72),
      new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes(hull));
    expect(hits.some(hit => hit.point.y > deckElevation(0) + 0.05)).toBe(false);
    const ship = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} }).getOwnedShips()[0];
    berthed.redraw({ ...ship, hullWidth: 10, hullHeight: 6, deckCount: 1, rooms: [] },
      { walls: [], doors: [], railings: deck.exportAllRailings() });
    expect(berthed.root.getObjectByName('placed-railings-0')?.children.length).toBeGreaterThan(0);
    deck.removeRailing(3, 0, 0);
    renderer.redrawWalls(deck);
    renderer.root.updateMatrixWorld(true);
    const restored = new THREE.Raycaster(new THREE.Vector3(3, deckElevation(0) + 0.5, -0.72),
      new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes(renderer.root.getObjectByName('ship-hull')!));
    expect(restored.some(hit => hit.point.y > deckElevation(0) + 0.05)).toBe(true);
  } finally { renderer.dispose(); berthed.dispose(); assets.dispose(); }
});
