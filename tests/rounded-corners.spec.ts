import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { deckCorners, cornerArc } from '@/sim/DeckCorners';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';
import type { RoomInstance } from '@/sim/types';
import { buildCornerPiece, cornerPanelJoin, cornerStyles } from '@/systems/CornerPieces';
import { WallPanels } from '@/systems/WallPanels';
import { DECK_CLEAR_HEIGHT, deckOffsetX } from '@/systems/ThreeAssets';
import { deckColumnOffsetX, deckEdgeRemainder, deckShellOffsetX } from '@/sim/DeckLayout';
import { shipOutline } from '@/systems/ShipHull';

class GeometryAssets extends ThreeAssets {
  override label(): THREE.Sprite { return new THREE.Sprite(new THREE.SpriteMaterial()); }
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') || key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

function simulation(deck: DeckManager, vessel: keyof typeof VESSEL_CLASSES) {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    isBuildableCell: (x, y, z) => deck.isWalkableCell(x, y, z) });
  sim.importSaveData({ ...sim.exportSaveData(), vesselClassId: vessel, hullWidth: deck.getCoreWidth(),
    hullHeight: deck.getHeight(), deckCount: deck.getDeckCount(), funds: 100_000, rooms: [] });
  return sim;
}

for (const vessel of Object.values(VESSEL_CLASSES)) test(`${vessel.name}: all four corners on every deck reserve construction and allow carpet`, () => {
  const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, vessel.baseDecks, vessel.id);
  const sim = simulation(deck, vessel.id);
  for (let z = 0; z < deck.getDeckCount(); z++) {
    for (const c of deckCorners(deck.getWidth(z), deck.getHeight())) {
      expect(deck.isBuildableCell(c.x, c.y, z)).toBe(false);
      expect(deck.isWalkableCell(c.x, c.y, z)).toBe(true);
      const forwardBridge = vessel.id === 'resort_liner' || vessel.id === 'mega_leviathan';
      const beneathBridge = forwardBridge && z === deck.getDeckCount() - 1 && z % 2 === 0 && c.x === deck.getWidth(z) - 1;
      expect(deck.canRemoveDecking(c.x, c.y, z)).toBe(!beneathBridge && !deck.isStructureCell(c.x, c.y, z));
      expect(deck.planStairPlacement('column', c.x, c.y, z)).toBeNull();
      expect(deck.planStairPlacement('single', c.x, c.y, z)).toBeNull();
      for (const place of [() => sim.placeRoom('bunk', c.x, c.y, z),
        () => sim.placeRoomCells('bunk', [{ x: c.x, y: c.y }], z),
        () => sim.placeZoneRect('bunk', c.x, c.y, c.x + c.inwardX, c.y + c.inwardY, z)]) {
        const before = structuredClone(sim.exportSaveData());
        expect(place()).toMatchObject({ ok: false, message: expect.stringContaining('corner') });
        expect(sim.exportSaveData()).toEqual(before);
      }
      // The Tiamat bridge remains reserved even for carpet.
      if (deck.isStructureCell(c.x, c.y, z)) continue;
      expect(sim.placeRoom('hallway', c.x, c.y, z).ok).toBe(true);
      expect(sim.getRoomAt(c.x, c.y, z)?.typeId).toBe('hallway');
      expect(deck.findTilePath(c.x, c.y, c.x + c.inwardX, c.y + c.inwardY, z).length).toBeGreaterThan(0);
    }
  }
  const rooms = structuredClone(sim.getSnapshot().rooms);
  expect(sim.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
  expect(sim.getSnapshot().rooms).toEqual(rooms);
});

test('drag and paste carpet over corners, while a later room cannot replace it', () => {
  const deck = new DeckManager(10, 6, 1), sim = simulation(deck, 'coastal_bucket');
  expect(sim.placeZoneRect('hallway', 0, 0, 1, 1, 0).ok).toBe(true);
  expect(sim.placeRoomCells('hallway', [{ x: 8, y: 4 }, { x: 9, y: 4 }, { x: 8, y: 5 }, { x: 9, y: 5 }], 0).ok).toBe(true);
  const saved = structuredClone(sim.exportSaveData());
  expect(sim.placeRoom('bunk', 0, 0, 0).ok).toBe(false);
  expect(sim.placeZoneRect('bunk', 8, 4, 9, 5, 0).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(saved);
});

test('curved pieces require explicit placement and follow hull and deck expansion', () => {
  const deck = new DeckManager(10, 6, 1);
  const c = deckCorners(10, 6)[0];
  expect(cornerStyles(deck, c, 0)).toEqual([null, null]);
  deck.addWall(1, 0, 0, 0, 'window_wall');
  deck.addWall(0, 1, 3, 0, 'glass');
  expect(cornerStyles(deck, c, 0)).toEqual([null, null]);
  deck.addWall(0, 0, 0, 0, 'glass', undefined, 'curved');
  expect(cornerStyles(deck, c, 0)).toEqual(['glass', 'glass']);
  for (const c of deckCorners(10, 6)) {
    const arc = cornerArc(c);
    expect(arc[0]).toEqual({ x: c.x - c.inwardX * 0.5, y: c.y + c.inwardY * 0.5 });
    expect(arc.at(-1)!.x).toBeCloseTo(c.x + c.inwardX * 0.5);
    expect(arc.at(-1)!.y).toBeCloseTo(c.y - c.inwardY * 0.5);
  }
  deck.resizeFootprint(12, 8);
  expect(deck.isBuildableCell(9, 5, 0)).toBe(true);
  expect(deck.isBuildableCell(11, 7, 0)).toBe(false);
  deck.addDeck();
  expect(deck.isBuildableCell(12, 7, 0)).toBe(false);
  expect(deck.isBuildableCell(11, 7, 1)).toBe(false);
  expect(deck.isBuildableCell(11, 7, 0)).toBe(true);
});

test('saved corner rooms and money survive reload without trimming or refunding existing construction', () => {
  const deck = new DeckManager(10, 6, 1), sim = simulation(deck, 'coastal_bucket');
  const makeRoom = (id: string, typeId: RoomInstance['typeId'], cells: { x: number; y: number }[]): RoomInstance => ({
    id, code: id, typeId, x: cells[0].x, y: cells[0].y, z: 0, cells, cleanliness: 72, broken: false,
  });
  const cabin = makeRoom('cabin', 'bunk', [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
  const removed = makeRoom('removed', 'toilet', [{ x: 0, y: 5 }]);
  const hall = makeRoom('hall', 'hallway', [{ x: 9, y: 5 }]);
  const inside = makeRoom('inside', 'snack', [{ x: 3, y: 3 }]);
  sim.importSaveData({ ...sim.exportSaveData(), funds: 12345, rooms: [cabin, removed, hall, inside] });
  expect(sim.getSnapshot().rooms).toEqual([cabin, removed, hall, inside]);
  expect(sim.getSnapshot().funds).toBe(12345);
  const saved = structuredClone(sim.exportSaveData());
  sim.importSaveData(saved);
  expect(sim.exportSaveData()).toEqual(saved);
});

test('loading established corner landings keeps all upper rooms reachable from the Gangway', () => {
  const deck = new DeckManager(14, 9, 3, 'party_ferry');
  const stairs = [{ x: 1, y: 0, z: 0, graphic: 'up' as const }, { x: 0, y: 0, z: 1, graphic: 'down' as const },
    { x: 4, y: 3, z: 1, graphic: 'up' as const }, { x: 3, y: 3, z: 2, graphic: 'down' as const }];
  deck.importAllWalls(14, 9, 3, [], [], stairs, false, 1, 2, 3);
  expect(deck.exportAllStairs()).toEqual(stairs.map(s => ({ ...s, x: s.x + s.z - deckColumnOffsetX(s.z) })));
  const rooms: RoomInstance[] = [1, 2].map(z => ({ id: `cabin-${z}`, code: `${z + 1}A`, typeId: 'bunk',
    x: 7, y: 4, z, cells: [{ x: 7, y: 4 }], cleanliness: 100, broken: false }));
  const access = deck.computeShipAccessConnectivity(rooms);
  expect(access.disconnectedRoomIds).toEqual([]);
  expect(access.stairsConnectAllDecks).toBe(true);
  expect(deck.planStairPlacement('single', 0, 0, 1)).toBeNull();
});

test('default carpet and deck geometry follow all four round corners without facade panels', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 2);
  deck.clearAllWallsAndDoors();
  const rooms: RoomInstance[] = [0, 1].flatMap(z => deckCorners(deck.getWidth(z), 6).map((c, i) => ({
    id: `${z}-${i}`, code: `${z}-${i}`, typeId: 'hallway', x: c.x, y: c.y, z,
    cells: [{ x: c.x, y: c.y }], cleanliness: 100, broken: false,
  })));
  try {
    renderer.redrawRooms(deck, { rooms });
    for (let z = 0; z < 2; z++) {
      const parent = renderer.root.getObjectByName(`deck-rooms-${z}`)!;
      parent.updateWorldMatrix(true, true);
      const hit = (x: number, y: number) => {
        const origin = parent.localToWorld(new THREE.Vector3(x, 0.15, y));
        return new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0), 0, 0.2).intersectObjects(parent.children, true);
      };
      for (const c of deckCorners(deck.getWidth(z), 6)) {
        const x = c.x + deckEdgeRemainder(z);
        expect(hit(x, c.y).length).toBeGreaterThan(0);
        expect(hit(x - c.inwardX * 0.46, c.y - c.inwardY * 0.46)).toHaveLength(0);
        expect(hit(x + c.inwardX * 0.46, c.y + c.inwardY * 0.46).length).toBeGreaterThan(0);
        expect(parent.worldToLocal(hit(x, c.y)[0].point.clone()).y).toBeCloseTo(0.018);
      }
    }
  } finally { renderer.dispose(); assets.dispose(); }
});

test('solid and slanted solid curved sections remain continuous across every arc segment', () => {
  const assets = new GeometryAssets(), panels = new WallPanels(assets), parent = new THREE.Group();
  try {
    for (const c of deckCorners(10, 6)) {
      buildCornerPiece(parent, assets, panels, c, ['solid', 'slanted_solid']);
      const group = parent.children.at(-1)!;
      const facades = group.children.filter((o): o is THREE.Mesh<THREE.BufferGeometry> =>
        o instanceof THREE.Mesh && o.name === 'corner-band' && o.geometry.getAttribute('position').getY(0) >= 0);
      expect(facades).toHaveLength(24);
      for (let i = 1; i < facades.length; i++) {
        const end = new THREE.Vector3().fromBufferAttribute(facades[i - 1].geometry.getAttribute('position'), 2);
        const start = new THREE.Vector3().fromBufferAttribute(facades[i].geometry.getAttribute('position'), 3);
        expect(end.distanceTo(start)).toBeLessThan(0.000001);
      }
      for (const facade of facades) {
        const normals = facade.geometry.getAttribute('normal');
        for (let i = 0; i < normals.count; i++) expect(new THREE.Vector3().fromBufferAttribute(normals, i).length()).toBeCloseTo(1);
      }
    }
  } finally { assets.clear(parent); panels.dispose(); assets.dispose(); }
});

test('restoring corner panels retains doors to adjacent rooms and excludes exterior corner doors', () => {
  const deck = new DeckManager(10, 6, 1);
  deck.importAllWalls(10, 6, 1, [], [
    { x: 0, y: 0, z: 0, edge: 1 }, { x: 0, y: 0, z: 0, edge: 0 },
  ], [], false, 1, 2, 3);
  expect(deck.getDoorSegments(0)).toEqual([{ x: 0, y: 0, edge: 1 }]);
  expect(deck.hasDoor(1, 0, 3, 0)).toBe(true);
});

test('bare decks have one perimeter railing without detached inset corner assemblies', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 3); deck.clearAllWallsAndDoors(); deck.setActiveDeck(2);
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    const walls = renderer.root.getObjectByName('ship-walls')!;
    const extras: string[] = [];
    walls.traverse(object => { if (object.name.startsWith('rounded-corner-')) extras.push(object.name); });
    expect(extras).toEqual([]);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('curved window-wall corners have continuous glass without opaque white bands', () => {
  const assets = new GeometryAssets(), panels = new WallPanels(assets), parent = new THREE.Group();
  try {
    for (const corner of deckCorners(10, 6)) {
      buildCornerPiece(parent, assets, panels, corner, ['slanted_tinted_glass', 'window_wall']);
      const bands = parent.children.at(-1)!.children.filter((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.name === 'corner-band');
      expect(bands).toHaveLength(24);
      for (const band of bands) {
        expect(band.material).toBe(panels.tintedGlass);
        const positions = band.geometry.getAttribute('position');
        expect(positions.getY(0)).toBeCloseTo(0.04);
        expect(positions.getY(2)).toBeCloseTo(DECK_CLEAR_HEIGHT);
      }
    }
  } finally { assets.clear(parent); panels.dispose(); assets.dispose(); }
});

test('an established corner landing keeps its stair shaft open through the rounded floor', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(14, 9, 3, 'party_ferry');
  deck.importAllWalls(14, 9, 3, [], [], [{ x: 1, y: 0, z: 0, graphic: 'up', rotation: 3 },
    { x: 0, y: 0, z: 1, graphic: 'down', rotation: 3 }], false, 1, 2, 3);
  deck.setActiveDeck(1);
  try {
    renderer.redraw(deck, { vesselClassId: 'party_ferry', rooms: [], phase: 'drydock' });
    const floor = renderer.root.getObjectByName('deck-floor-1')!;
    floor.updateWorldMatrix(true, true);
    const hits = (x: number, y: number) => new THREE.Raycaster(floor.localToWorld(new THREE.Vector3(x, 0.03, y)),
      new THREE.Vector3(0, -1, 0), 0, 0.05).intersectObjects(floor.children.filter(child => child instanceof THREE.Mesh), false);
    expect(hits(1.3, 0)).toHaveLength(0);
    expect(hits(1.05, 0.45).length).toBeGreaterThan(0);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('slanted front glass has no triangular caps at curved joins and stays beneath the next deck', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(14, 9, 3); deck.clearAllWallsAndDoors(); deck.setActiveDeck(2);
  for (const z of [0, 1]) {
    const front = deck.getWidth(z) - 1;
    for (let y = 0; y < 9; y++) deck.addWall(front, y, 1, z, 'slanted_tinted_glass');
    for (let x = 0; x < front; x++) for (const [y, edge] of [[0, 0], [8, 2]] as const) deck.addWall(x, y, edge, z, 'window_wall');
    deck.addWall(front, 0, 1, z, 'slanted_tinted_glass', undefined, 'curved');
    deck.addWall(front, 8, 2, z, 'slanted_tinted_glass', undefined, 'curved');
    const upper = cornerPanelJoin(deck, { x: front, y: 1, edge: 1, style: 'slanted_tinted_glass' }, z, { left: false, right: true });
    expect(upper.ends).toEqual({ left: false, right: false });
  }
  try {
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    for (const z of [0, 1]) {
      const geometry = new THREE.ShapeGeometry(shipOutline(deck.getWidth(z + 1), 9, z + 1), 64);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), slab = new THREE.Mesh(geometry, material);
      let checked = 0;
      renderer.root.getObjectByName(`deck-walls-${z}`)!.traverse(object => {
        if (!(object instanceof THREE.Mesh) || Array.isArray(object.material) || object.material.opacity !== 0.72) return;
        const positions = object.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          if (Math.abs(positions.getY(i) - DECK_CLEAR_HEIGHT) > 0.00001) continue;
          const x = positions.getX(i) + deckOffsetX(z) - deckShellOffsetX(z + 1), y = -positions.getZ(i);
          const hits = new THREE.Raycaster(new THREE.Vector3(x - 0.0001, y, 1), new THREE.Vector3(0, 0, -1), 0, 2).intersectObject(slab);
          expect(hits.length, `glass roof at ${x},${-y}, deck ${z}`).toBeGreaterThan(0);
          checked++;
        }
      });
      expect(checked).toBeGreaterThan(20); geometry.dispose(); material.dispose();
    }
  } finally { renderer.dispose(); assets.dispose(); }
});
