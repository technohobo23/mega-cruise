import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type RailingSegment, type RailingStyle, type RailingTermination, type WallEdge } from '@/core/DeckManager';
import { railRunLayout, railSegmentRuns } from '@/systems/ShipRails';
import { buildPlacedRailings, railingSegments } from '@/systems/PlacedRailings';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';
import { ThreeAssets, deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import { deckEdgeRemainder } from '@/sim/DeckLayout';
import { conformDeckOutline } from '@/systems/DeckFacade';
import { shipOutline } from '@/systems/ShipHull';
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

test('explicit exterior rails override wall and glazing suppression without removing the facade', () => {
  const deck = blankDeck();
  const edges: RailingSegment[] = [{ ...section(6), y: 0 }, { ...section(6), y: 5, edge: 2 },
    { ...section(9), edge: 1 }, { ...section(0), edge: 3 }];
  for (const { x, y, edge } of edges) deck.addWall(x, y, edge, 0, 'window_wall');
  const walls = deck.exportAllWalls();
  for (const railing of edges) {
    expect(deck.canPlaceRailing(railing.x, railing.y, railing.edge)).toBe(true);
    expect(deck.addRailing(railing)).toBe(true);
  }
  expect(deck.exportAllWalls()).toEqual(walls);
  const saved = deck.exportAllRailings();
  for (const { x, y, edge } of edges) {
    deck.addWall(x, y, edge, 0, 'slanted_tinted_glass');
    expect(deck.getRailing(x, y, edge)).not.toBeNull();
    deck.toggleWall(x, y, edge);
    deck.toggleWall(x, y, edge);
    expect(deck.getRailing(x, y, edge)).not.toBeNull();
  }
  const restored = blankDeck();
  restored.importAllWalls(10, 6, 1, deck.exportAllWalls());
  restored.importRailings(saved);
  expect(restored.exportAllRailings()).toEqual(saved);
  expect(restored.exportAllWalls()).toEqual(deck.exportAllWalls());
});

test('curved exterior glass and its neighboring window do not reject an explicit rail', () => {
  const deck = blankDeck();
  deck.addWall(0, 5, 3, 0, 'slanted_tinted_glass', undefined, 'curved');
  deck.addWall(1, 5, 2, 0, 'window_wall');
  const walls = deck.exportAllWalls();
  for (const x of [0, 1]) expect(deck.addRailing({ ...section(x), y: 5, edge: 2 })).toBe(true);
  deck.addWall(0, 5, 3, 0, 'tinted_glass', undefined, 'curved');
  expect(deck.getRailings()).toHaveLength(2);
  expect(deck.getCurvedWall(0, 5)).toMatchObject({ style: 'tinted_glass' });
  expect(deck.exportAllWalls().map(wall => ({ ...wall, style: undefined })))
    .toEqual(walls.map(wall => ({ ...wall, style: undefined })));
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

test('automatic railings meet player-placed regular ends at full height on every deck', () => {
  const deck = new DeckManager(20, 6, 3), assets = new GeometryAssets();
  const renderer = new ShipRenderer(new THREE.Scene(), assets);
  deck.clearAllWallsAndDoors();
  deck.setActiveDeck(2);
  try {
    for (const z of [0, 1, 2]) for (const [y, edge] of [[0, 0], [5, 2]] as const)
      for (const x of [6, 7, 8]) expect(deck.addRailing({ ...section(x), y, edge }, z)).toBe(true);
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    renderer.root.updateMatrixWorld(true);
    const top: THREE.Mesh[] = [];
    renderer.root.getObjectByName('ship-hull')!.traverse(object => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material)
        && (object.material as THREE.MeshStandardMaterial).color.getHex() === 0xd0b682) top.push(object);
    });
    for (const z of [0, 1, 2]) for (const y of [-0.72, 5.72]) for (const x of [5.45, 8.55]) {
      const hits = new THREE.Raycaster(new THREE.Vector3(x + deckOffsetX(z) + deckEdgeRemainder(z),
        deckElevation(z) + 0.5, y), new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(top);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0].point.y - deckElevation(z), `join at ${x},${y} on deck ${z}`).toBeCloseTo(RAIL_HEIGHT + 0.01, 2);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});

test('player rails replace automatic rails on the straight sides, rounded bow and stern', () => {
  const deck = new DeckManager(20, 6, 1), assets = new GeometryAssets();
  const renderer = new ShipRenderer(new THREE.Scene(), assets);
  deck.clearAllWallsAndDoors();
  const railings = [{ ...section(6), y: 0 }, { ...section(6), y: 5, edge: 2 as const },
    { ...section(19), edge: 1 as const }, { ...section(0), edge: 3 as const }];
  try {
    for (const railing of railings) expect(deck.addRailing(railing)).toBe(true);
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    renderer.root.updateMatrixWorld(true);
    const meshes = (parent: THREE.Object3D) => {
      const result: THREE.Mesh[] = [];
      parent.traverse(object => { if (object instanceof THREE.Mesh) result.push(object); });
      return result;
    };
    const automatic = meshes(renderer.root.getObjectByName('ship-hull')!);
    const placed = meshes(renderer.root.getObjectByName('placed-railings-0')!);
    for (const railing of railings) {
      const point = railSegmentRuns(railingSegments(deck, 0, railing))[0].getPoint(0.5);
      if (railing.edge === 1) expect(point.x).toBeGreaterThan(deck.getWidth(0));
      if (railing.edge === 3) expect(point.x).toBeLessThan(-0.75);
      const ray = new THREE.Raycaster(new THREE.Vector3(point.x, deckElevation(0) + 0.5, point.y),
        new THREE.Vector3(0, -1, 0), 0, 0.45);
      expect(ray.intersectObjects(automatic).length, `automatic rail on edge ${railing.edge}`).toBe(0);
      expect(ray.intersectObjects(placed).length, `placed rail on edge ${railing.edge}`).toBeGreaterThan(0);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});

for (const level of [1, 2]) test(`deck ${level + 1}: placed rails override the fitted perimeter above slanted facades and restore it when removed`, () => {
  const deck = new DeckManager(20, 6, level + 1), assets = new GeometryAssets();
  const renderer = new ShipRenderer(new THREE.Scene(), assets);
  deck.clearAllWallsAndDoors();
  for (const z of [level - 1]) for (const [y, edge] of [[0, 0], [5, 2]] as const)
    for (let x = 2; x < 18; x++) deck.addWall(x, y, edge, z, 'slanted_tinted_glass');
  deck.setActiveDeck(level);
  try {
    for (const z of [level]) for (const [y, edge] of [[0, 0], [5, 2]] as const)
      for (const x of [6, 7, 8]) expect(deck.addRailing({ ...section(x, 'glass'), y, edge }, z)).toBe(true);
    const samples = [level].flatMap(z => {
      const points = conformDeckOutline(deck, 'coastal_bucket', z, shipOutline(deck.getWidth(z), 6, z)).getPoints(32);
      return points.slice(1).flatMap((to, i) => {
        const from = points[i];
        if ((from.x - 7) * (to.x - 7) >= 0) return [];
        return [{ z, y: -THREE.MathUtils.lerp(from.y, to.y, (7 - from.x) / (to.x - from.x)) }];
      });
    });
    expect(samples).toHaveLength(2);
    const hitsAt = (parent: THREE.Object3D, z: number, y: number) => {
      renderer.root.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      parent.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object); });
      return new THREE.Raycaster(new THREE.Vector3(7 + deckOffsetX(z) + deckEdgeRemainder(z),
        deckElevation(z) + 0.5, y), new THREE.Vector3(0, -1, 0), 0, 0.45).intersectObjects(meshes);
    };
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    for (const { z, y } of samples) {
      expect(hitsAt(renderer.root.getObjectByName('ship-hull')!, z, y).length, `automatic rail at ${z},${y}`).toBe(0);
      expect(hitsAt(renderer.root.getObjectByName(`placed-railings-${z}`)!, z, y).length,
        `placed rail at ${z},${y}`).toBeGreaterThan(0);
    }
    for (const z of [level]) for (const y of [0, 5]) deck.removeRailing(7, y, y === 0 ? 0 : 2, z);
    renderer.redrawWalls(deck);
    for (const { z, y } of samples) expect(hitsAt(renderer.root.getObjectByName('ship-hull')!, z, y).length).toBeGreaterThan(0);
  } finally { renderer.dispose(); assets.dispose(); }
});
