import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';

test('exterior decking can be erased without opening exterior construction sites', () => {
  const deck = new DeckManager(12, 8, 3, 'party_ferry');
  const cells = [{ x: -1, y: 3, z: 1 }, { x: 0, y: 0, z: 1 },
    { x: 13, y: 3, z: 1 }, { x: 16, y: 3, z: 0 }];
  for (const cell of cells) {
    const { x, y, z } = cell;
    expect(deck.isBuildableCell(x, y, z)).toBe(false);
    expect(deck.removeDecking(x, y, z), JSON.stringify(cell)).toBe(true);
    expect(deck.removeDecking(x, y, z)).toBe(false);
    expect(deck.isWalkableCell(x, y, z)).toBe(false);
  }
  const saved = JSON.parse(JSON.stringify(deck.exportDeckOpenings()));
  const restored = new DeckManager(12, 8, 3, 'party_ferry');
  restored.importDeckOpenings(saved);
  expect(restored.exportDeckOpenings()).toEqual(saved);
  restored.resizeFootprint(12, 9);
  expect(restored.exportDeckOpenings()).toEqual(saved);
  for (const { x, y, z } of cells) expect(restored.restoreDecking(x, y, z)).toBe(true);
  expect(restored.exportDeckOpenings()).toEqual([]);
  for (const cell of [{ x: -30, y: 3 }, { x: 4, y: -20 }, { x: 1.5, y: 3 }]) {
    expect(deck.removeDecking(cell.x, cell.y, 1)).toBe(false);
  }
});

test('erasing an edge retracts its old apron and restoring it returns the original outside band', () => {
  const deck = new DeckManager(12, 8, 3, 'party_ferry');
  expect(deck.removeDecking(3, 0, 1)).toBe(true);
  expect(deck.hasDeckOpening(3, -1, 1)).toBe(true);
  expect(deck.hasDeckOpening(4, -1, 1)).toBe(false);
  expect(deck.removeDecking(0, 3, 1)).toBe(true);
  expect(deck.hasDeckOpening(-1, 3, 1)).toBe(true);
  const saved = deck.exportDeckOpenings();
  expect(saved).toEqual([{ x: 3, y: 0, z: 1 }, { x: 0, y: 3, z: 1 }]);
  deck.importDeckOpenings(saved);
  expect(deck.hasDeckOpening(-1, 3, 1)).toBe(true);
  expect(deck.restoreDecking(-1, 3, 1)).toBe(true);
  expect(deck.hasDeckOpening(-1, 3, 1)).toBe(false);
  expect(deck.restoreDecking(3, -1, 1)).toBe(true);
  expect(deck.exportDeckOpenings()).toEqual([]);
  const explicit = [{ x: 0, y: 3, z: 1 }, { x: -1, y: 3, z: 1 }];
  deck.importDeckOpenings(explicit);
  expect(deck.exportDeckOpenings()).toEqual(explicit);
});

for (const vessel of Object.values(VESSEL_CLASSES)) test(`${vessel.name}: bridge decking is protected only on its own deck`, () => {
  const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, vessel.baseDecks, vessel.id);
  const top = deck.getDeckCount() - 1, y = Math.floor(deck.getHeight() / 2);
  const forward = ['resort_liner', 'mega_leviathan', 'tiamat'].includes(vessel.id);
  const x = forward ? deck.getWidth(top) - (vessel.id !== 'tiamat' && top % 2 === 0 ? 1 : 0) : -1;
  expect(deck.isDeckingCell(x, y, top)).toBe(true);
  expect(deck.removeDecking(x, y, top)).toBe(false);
  if (top > 0) expect(deck.removeDecking(x, y, top - 1)).toBe(true);
  const opposite = forward ? -1 : deck.getWidth(top);
  if (deck.isDeckingCell(opposite, y, top)) expect(deck.removeDecking(opposite, y, top)).toBe(true);
});

class GeometryAssets extends ThreeAssets {
  override label(): THREE.Sprite { return new THREE.Sprite(); }
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

for (const vessel of ['party_ferry', 'tiamat'] as const) test(`${vessel}: exterior erasing removes finish and structural plates and restores them`, () => {
  const deck = new DeckManager(vessel === 'tiamat' ? 70 : 12, 8, 3, vessel);
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const cells = [{ x: -1, y: 2, z: 1 }, { x: 0, y: 0, z: 1 },
    { x: deck.getWidth(1), y: 3, z: 1 }, { x: deck.getWidth(0) + 2, y: 3, z: 0 }];
  const hit = (x: number, y: number, z: number) => {
    renderer.root.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster(new THREE.Vector3(x + deckOffsetX(z, vessel), deckElevation(z) + 0.025, y),
      new THREE.Vector3(0, -1, 0), 0, 0.24);
    const targets: THREE.Mesh[] = [];
    for (const parent of [renderer.root.getObjectByName(`deck-floor-${z}`)!, renderer.root.getObjectByName('ship-hull')!]) {
      parent.traverse(object => { if (object instanceof THREE.Mesh) targets.push(object); });
    }
    return ray.intersectObjects(targets, false);
  };
  const probe = (x: number, y: number, z: number) => hit(x + (x === deck.getWidth(z) ? -0.2 : 0.2), y + 0.2, z);
  const draw = () => renderer.redraw(deck, { vesselClassId: vessel, rooms: [], phase: 'drydock' });
  try {
    deck.clearAllWallsAndDoors(); deck.setActiveDeck(1); draw();
    for (const { x, y, z } of cells) expect(probe(x, y, z).length, `${x},${y},${z}`).toBeGreaterThan(0);
    for (const { x, y, z } of cells) expect(deck.removeDecking(x, y, z)).toBe(true);
    draw();
    for (const { x, y, z } of cells) expect(probe(x, y, z).every(hit => {
      const material = (hit.object as THREE.Mesh).material as THREE.Material;
      return material.name.startsWith('deck-outside-band/');
    }), `only the rounded outside band may pad ${x},${y},${z}`).toBe(true);
    expect(deck.removeDecking(3, -1, 1)).toBe(true);
    expect(deck.removeDecking(3, 0, 1)).toBe(true);
    draw();
    const rim = renderer.root.getObjectByName('ship-hull')!.children.find(object => object instanceof THREE.Mesh
      && !Array.isArray(object.material) && object.material.name === `deck-outside-band/${vessel === 'tiamat' ? 0xf0f4f5 : 0xd6c39d}`) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    expect(rim.material.color.getHex()).toBe(vessel === 'tiamat' ? 0xf0f4f5 : 0xd6c39d);
    expect(hit(3, -0.70, 1).length).toBe(0);
    expect(hit(3, 0.30, 1).some(intersection => intersection.object === rim)).toBe(true);
    expect(hit(3, 0, 1).every(intersection => intersection.object === rim)).toBe(true);
    expect(hit(3, 0.6, 1).some(intersection => intersection.object === rim)).toBe(false);
    expect(hit(5, 3, 1).length).toBeGreaterThan(0);
    for (const { x, y, z } of cells) expect(deck.restoreDecking(x, y, z)).toBe(true);
    expect(deck.restoreDecking(3, -1, 1)).toBe(true);
    expect(deck.hasDeckOpening(3, 0, 1)).toBe(false);
    draw();
    expect(renderer.root.getObjectByName('ship-hull')!.children.some(object => object instanceof THREE.Mesh
      && !Array.isArray(object.material) && object.material.name.startsWith('deck-outside-band/'))).toBe(false);
    for (const { x, y, z } of cells) expect(probe(x, y, z).length).toBeGreaterThan(0);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('a sweeping stern setback carries continuous railing on the apron beside the stair landing', () => {
  const deck = new DeckManager(12, 8, 3, 'party_ferry');
  deck.clearAllWallsAndDoors(); deck.setActiveDeck(1); deck.setStair(1, 6, 'down', 1);
  for (let x = 2; x < deck.getWidth(1); x++) for (const y of [6, 7]) expect(deck.removeDecking(x, y, 1)).toBe(true);
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  try {
    renderer.redraw(deck, { vesselClassId: 'party_ferry', rooms: [], phase: 'drydock' });
    renderer.root.updateWorldMatrix(true, true);
    const rail = renderer.root.getObjectByName('balcony-rails-1')!;
    const paths = rail.userData.contours as { x: number; y: number }[][];
    writeFileSync('.tmp/deck-eraser-sweep-contours.json', JSON.stringify(paths));
    const sweep = paths.flat().filter(p => p.x > 1.5 && p.x < 5.5 && p.y > 5.75 && p.y < 7.7);
    expect(sweep.length).toBeGreaterThan(20);
    expect(Math.max(...sweep.map(p => p.x)) - Math.min(...sweep.map(p => p.x))).toBeGreaterThan(2);
    const hull: THREE.Mesh[] = [];
    renderer.root.getObjectByName('ship-hull')!.traverse(object => { if (object instanceof THREE.Mesh) hull.push(object); });
    for (const path of paths) for (let i = 0; i < path.length - 1; i++) {
      const from = path[i], next = path[i + 1], p = { x: (from.x + next.x) / 2, y: (from.y + next.y) / 2 };
      const upper = new THREE.Raycaster(new THREE.Vector3(p.x, deckElevation(1) + 0.5, p.y), new THREE.Vector3(0, -1, 0), 0, 0.2);
      expect(upper.intersectObject(rail).length > 0, `railing ${p.x},${p.y}`).toBe(true);
      const dx = next.x - from.x, dy = next.y - from.y, length = Math.hypot(dx, dy);
      if (length < 1e-6) continue;
      const support = new THREE.Raycaster(new THREE.Vector3(p.x + dy / length * 0.035,
        deckElevation(1) + 0.02, p.y - dx / length * 0.035), new THREE.Vector3(0, -1, 0), 0, 0.18);
      expect(support.intersectObjects(hull).length > 0, `deck under railing ${p.x},${p.y}`).toBe(true);
    }
    const gap = new THREE.Raycaster(new THREE.Vector3(8, deckElevation(1) + 0.02, 7), new THREE.Vector3(0, -1, 0), 0, 0.18);
    expect(gap.intersectObjects(hull).length).toBe(0);
  } finally { renderer.dispose(); assets.dispose(); }
});
