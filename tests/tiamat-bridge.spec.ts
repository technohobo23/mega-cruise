import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

test('the curved Tiamat wheelhouse projects both wings and retains its animated mast through hull batching', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    const bridge = buildTiamatBridge(parent, assets, 70, 12, 12);
    parent.updateMatrixWorld(true);
    const cabin = new THREE.Box3().setFromObject(bridge.getObjectByName('tiamat-bridge-wheelhouse')!);
    const roof = new THREE.Box3().setFromObject(bridge.getObjectByName('tiamat-bridge-roof')!);
    const port = new THREE.Box3().setFromObject(bridge.getObjectByName('tiamat-bridge-port-wing')!);
    const starboard = new THREE.Box3().setFromObject(bridge.getObjectByName('tiamat-bridge-starboard-wing')!);
    expect(port.min.z).toBeLessThan(cabin.min.z - 1);
    expect(starboard.max.z).toBeGreaterThan(cabin.max.z + 1);
    expect(roof.min.z).toBeLessThan(cabin.min.z);
    expect(roof.max.z).toBeGreaterThan(cabin.max.z);
    expect(roof.max.x).toBeGreaterThan(cabin.max.x);
    expect(new THREE.Box3().setFromObject(bridge).min.y).toBeGreaterThanOrEqual(deckElevation(11) - 0.01);
    const ray = new THREE.Raycaster(new THREE.Vector3(cabin.max.x + 2, deckElevation(12) + 0.55, 5.8), new THREE.Vector3(-1, 0, 0));
    const hit = ray.intersectObject(bridge.getObjectByName('tiamat-bridge-wheelhouse')!, true)[0];
    expect(((hit.object as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x142a39);
    const radar = bridge.getObjectByName('bridge-radar-rotor')!;
    const before = radar.rotation.y;
    assets.batch(parent);
    assets.animate(0.5);
    expect(parent.getObjectByName('tiamat-bridge')).toBe(bridge);
    expect(radar.rotation.y).not.toBe(before);
    expect(radar.children.length).toBeGreaterThan(0);
    assets.clear(parent);
    const cleared = radar.rotation.y;
    assets.animate(0.5);
    expect(radar.rotation.y).toBe(cleared);
  } finally { assets.clear(parent); assets.dispose(); }
});

test('the Tiamat bridge reserves the forward top deck while keeping lower decks and other classes usable', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12,
    deckCount: 12, funds: 1_000_000, reputation: 100 });
  const before = sim.exportSaveData();
  expect(sim.placeRoom('bunk', 68, 5, 11)).toMatchObject({ ok: false, message: expect.stringContaining('forward bridge') });
  expect(sim.placeZoneRect('hallway', 65, 3, 68, 6, 11).ok).toBe(false);
  expect(sim.placeRoomCells('bunk', [{ x: 69, y: 5 }], 11).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(before);
  expect(sim.placeRoom('hallway', 68, 5, 10).ok).toBe(true);
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  expect(deck.isStructureCell(68, 5, 11)).toBe(true);
  expect(deck.isStructureCell(65, 5, 11)).toBe(false);
  expect(deck.isStructureCell(68, 5, 10)).toBe(false);
  expect(deck.planStairPlacement('single', 68, 5, 10)).toBeNull();
  expect(deck.findTilePath(65, 5, 68, 5, 11)).toEqual([]);
  expect(new DeckManager(70, 12, 12).isStructureCell(68, 5, 11)).toBe(false);
});
