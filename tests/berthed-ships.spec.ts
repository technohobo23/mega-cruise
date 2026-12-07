import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import type { RoomInstance } from '@/sim/types';

type FleetWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __exteriorScene?: THREE.Scene;
  __disposedExteriorBuffers?: number;
};

async function seed(page: Page) {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const cabin: RoomInstance = { id: 'room-1', code: '1A', typeId: 'bunk', x: 4, y: 2, z: 0,
    cells: [{ x: 4, y: 2 }, { x: 5, y: 2 }, { x: 4, y: 3 }, { x: 5, y: 3 }], cleanliness: 100, broken: false };
  sim.importSaveData({ ...sim.exportSaveData(), funds: 1_000_000, reputation: 100, voyageNumber: 10,
    rooms: [cabin], completedMilestones: sim.getSnapshot().milestones.map(m => m.id),
    unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id) });
  for (const vessel of ['party_ferry', 'resort_liner', 'mega_leviathan', 'tiamat'] as const) {
    expect(sim.purchaseVessel(vessel).ok).toBe(true);
    if (vessel === 'resort_liner') sim.importSaveData({ ...sim.exportSaveData(), rooms: [cabin,
      { ...cabin, id: 'pool', code: '3A', typeId: 'swimming_pool', z: 2, x: 10, y: 6, cells: [{ x: 10, y: 6 }] },
      { ...cabin, id: 'cabana', code: '3B', typeId: 'cabana', z: 2, x: 11, y: 6, cells: [{ x: 11, y: 6 }] }] });
  }
  const walls = [{ x: 15, y: 2, z: 0, edge: 1, style: 'glass' },
    { x: 13, y: 3, z: 0, edge: 1, style: 'window_wall' },
    { x: 15, y: 4, z: 0, edge: 1 }, { x: 8, y: 3, z: 0, edge: 1 }];
  await page.addInitScript(data => {
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify(data));
    const scope = window as FleetWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ocean-surface') && this.getRenderTarget() === null) scope.__exteriorScene = scene as THREE.Scene;
        return render.call(this, scene, camera);
      };
    });
  }, { sim: sim.exportSaveData(), walls: [], doors: [], stairs: [], bowGlazingVersion: 1,
    shipLayouts: { 'ship-3': { walls, doors: [], stairs: [], activeDeck: 2 } } });
  await page.goto('/');
  await page.waitForFunction(() => (window as FleetWindow).__exteriorScene?.getObjectByName('berthed-ship-3'));
}

async function hull(page: Page, rootName: string) {
  return page.evaluate(name => {
    const root = (window as FleetWindow).__exteriorScene!.getObjectByName(name)!;
    let vertices = 0, meshes = 0;
    root.getObjectByName('ship-hull')!.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes++; vertices += mesh.geometry.attributes.position.count;
    });
    const walls: { color: number; vertices: number; min: number[]; max: number[] }[] = [];
    root.getObjectByName('ship-walls')!.traverse(object => {
      const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      walls.push({ color: mesh.material.color.getHex(), vertices: mesh.geometry.attributes.position.count,
        min: mesh.geometry.boundingBox!.min.toArray(), max: mesh.geometry.boundingBox!.max.toArray() });
    });
    return { meshes, vertices, walls, bridge: root.getObjectByName('forward-bridge')!.position.toArray() };
  }, rootName);
}

test('berthed boats retain actual walls, inset windows and outdoor pools while omitting enclosed contents and deck grids', async ({ page }) => {
  await seed(page);
  const before = await hull(page, 'berthed-ship-3');
  const stripped = await page.evaluate(() => {
    const root = (window as FleetWindow).__exteriorScene!.getObjectByName('berthed-ship-3')!;
    let floorLines = 0;
    root.getObjectByName('ship-floors')!.traverse(object => { if ((object as THREE.Line).isLine) floorLines++; });
    const teak = (root.getObjectByName('ship-floors')!.children[0].children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    // Each ship has its own light-field uniforms while retaining the shared finish texture.
    const sharedTeak = (window as FleetWindow).__exteriorScene!.children.filter(object => object.userData.shipId).every(ship =>
      ((ship.getObjectByName('ship-floors')!.children[0].children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map === teak.map);
    return { exteriorOnly: root.userData.exteriorOnly, floorLines, sharedTeak,
      cabanas: root.getObjectsByProperty('name', 'cabana-tile').length,
      indoorDeck: Boolean(root.getObjectByName('deck-rooms-0')),
      outdoorDeck: Boolean(root.getObjectByName('deck-rooms-2')?.children.length) };
  });
  expect(stripped).toMatchObject({ exteriorOnly: true, floorLines: 0, indoorDeck: false, outdoorDeck: true, sharedTeak: true, cabanas: 1 });
  expect(before.walls.length).toBeGreaterThan(0);
  await page.locator('[data-select-ship="ship-3"]').click();
  await page.locator('[data-mm-deck="2"]').click();
  expect(await hull(page, 'ship-renderer')).toEqual(before);
  expect(await page.evaluate(() => (window as FleetWindow).__exteriorScene!.getObjectByName('ship-renderer')!
    .getObjectByName('ship-rooms')!.children.length)).toBeGreaterThan(0);
});

test('deck changes retain berthed geometry and selecting a boat releases its exterior buffers', async ({ page }) => {
  await seed(page);
  const original = await page.evaluate(() => (window as FleetWindow).__exteriorScene!.getObjectByName('berthed-ship-3')!
    .getObjectByName('ship-hull')!.uuid);
  await page.locator('[data-mm-deck="0"]').click();
  await page.locator('[data-mm-deck="11"]').click();
  expect(await page.evaluate(() => (window as FleetWindow).__exteriorScene!.getObjectByName('berthed-ship-3')!
    .getObjectByName('ship-hull')!.uuid)).toBe(original);
  const owned = await page.evaluate(() => {
    const scope = window as FleetWindow;
    scope.__disposedExteriorBuffers = 0;
    const geometries = new Set<THREE.BufferGeometry>();
    scope.__exteriorScene!.getObjectByName('berthed-ship-3')!.traverse(object => {
      if ((object as THREE.Mesh).isMesh && object.userData.ownedGeometry) geometries.add((object as THREE.Mesh).geometry);
    });
    geometries.forEach(geometry => geometry.addEventListener('dispose', () => scope.__disposedExteriorBuffers!++));
    return geometries.size;
  });
  expect(owned).toBeGreaterThan(0);
  await page.locator('[data-select-ship="ship-3"]').click();
  expect(await page.evaluate(() => (window as FleetWindow).__disposedExteriorBuffers)).toBe(owned);
  const tiamat = await page.evaluate(() => {
    const scene = (window as FleetWindow).__exteriorScene!, root = scene.getObjectByName('berthed-ship-5')!;
    return { exteriorOnly: root.userData.exteriorOnly, bridge: Boolean(root.getObjectByName('tiamat-bridge')),
      stacks: Boolean(root.getObjectByName('tiamat-stacks')), pool: Boolean(root.getObjectByName('tiamat-stern-beach-pool')),
      activeShips: scene.children.filter(object => object.userData.active).length };
  });
  expect(tiamat).toEqual({ exteriorOnly: true, bridge: true, stacks: true, pool: true, activeShips: 1 });
});
