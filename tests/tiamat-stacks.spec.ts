import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { TIAMAT_STERN } from '@/sim/DeckLayout';
import { GameSim } from '@/sim/GameSim';
import { buildTiamatStacks } from '@/systems/TiamatStacks';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';

test('twin swept stacks sit ahead of the aft split on a shared canopy and survive hull batching', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    const assembly = buildTiamatStacks(parent, assets, 12, 12);
    const port = assembly.getObjectByName('tiamat-stack-port')!;
    const starboard = assembly.getObjectByName('tiamat-stack-starboard')!;
    parent.updateMatrixWorld(true);
    const a = new THREE.Box3().setFromObject(port), b = new THREE.Box3().setFromObject(starboard);
    expect(a.max.z).toBeLessThan(b.min.z);
    expect(port.userData.exhaustCount).toBe(6);
    expect(starboard.userData.exhaustCount).toBe(6);
    const before = new THREE.Box3().setFromObject(assembly);
    expect(before.min.x).toBeGreaterThan(TIAMAT_STERN.canyonLength - 0.5 + deckOffsetX(11, 'tiamat'));
    expect(before.min.y).toBeGreaterThanOrEqual(deckElevation(11));
    expect(before.max.y).toBeGreaterThan(deckElevation(11) + 4.5);
    expect(before.min.z).toBeGreaterThan(0.5);
    expect(before.max.z).toBeLessThan(10.5);
    expect(assembly.getObjectByName('tiamat-funnel-canopy')).toBeDefined();
    assets.batch(parent);
    parent.updateMatrixWorld(true);
    expect(parent.getObjectByName('tiamat-stacks')).toBe(assembly);
    expect(new THREE.Box3().setFromObject(assembly).equals(before)).toBe(true);
    let draws = 0;
    assembly.traverse(object => { if (object instanceof THREE.Mesh) draws++; });
    expect(draws).toBeLessThanOrEqual(16);
  } finally { assets.clear(parent); assets.dispose(); }
});

test('the funnel island blocks construction and routes around its top-deck footprint', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12,
    deckCount: 12, funds: 1_000_000, reputation: 100 });
  const before = sim.exportSaveData();
  expect(sim.placeRoom('bunk', 18, 5, 11)).toMatchObject({ ok: false, message: expect.stringContaining('funnel platform') });
  expect(sim.placeZoneRect('hallway', 14, 4, 22, 7, 11).ok).toBe(false);
  expect(sim.placeRoomCells('bunk', [{ x: 18, y: 5 }], 11).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(before);
  expect(sim.placeRoom('hallway', 18, 5, 10).ok).toBe(true);
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  expect(deck.isBuildableCell(18, 5, 11)).toBe(true); // Retain the physical deck beneath the platform.
  expect(deck.planStairPlacement('single', 18, 5, 10)).toBeNull();
  const path = deck.findTilePath(14, 0, 23, 11, 11);
  expect(path.length).toBeGreaterThan(0);
  expect(path.every(cell => !deck.isStructureCell(cell.x, cell.y, 11))).toBe(true);
  expect(deck.findTilePath(18, 5, 18, 5, 11)).toEqual([]);
  expect(deck.computeHallwayConnectivity([], 11).reachableHallwayKeys.has('18,5')).toBe(false);
  expect(new DeckManager(70, 12, 12).isStructureCell(18, 5, 11)).toBe(false);
});
