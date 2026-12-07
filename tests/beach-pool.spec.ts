import { expect, test, type Page } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { ROOM_CATALOG, ROOM_ORDER } from '@/sim/data/catalog';
import { RoomInstance, PlacementRotation } from '@/sim/types';
import { BeachPoolModels } from '@/systems/BeachPoolModels';
import { beachSurfaces } from '@/systems/BeachPoolGeometry';
import { BEACH_DECK_Y, BEACH_OFFSET_X, BEACH_WATER_Y, beachGroundHeight, beachTransform } from '@/systems/BeachPoolLayout';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';
import { beachWaterMaterial } from '@/systems/TiamatBeachMaterials';
import { parkPathBlockers } from '@/systems/WaterslideLayout';
import { DeckManager } from '@/core/DeckManager';
import { ShipAgents } from '@/systems/ShipAgents';

const rectangle = (x: number, y: number, w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
const beachRoom = (rotation: PlacementRotation): RoomInstance => ({ id: 'beach', code: '1A', typeId: 'beach_pool',
  x: 2, y: 2, z: 0, rotation, cells: rectangle(2, 2, rotation % 2 ? 4 : 5, rotation % 2 ? 5 : 4), cleanliness: 100, broken: false });
function simulation(): GameSim {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), hullWidth: 14, hullHeight: 9, deckCount: 1, vesselClassId: 'party_ferry',
    funds: 100000, reputation: 100, rooms: [], unlockedTech: ['unlock_pool'],
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id), unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id) });
  return sim;
}

test('Beach Pool is a licensed fixed attraction supporting all rotations, copy, reload and demolition', () => {
  expect(ROOM_ORDER).toContain('beach_pool');
  expect(ROOM_CATALOG.beach_pool.fixedFootprint).toEqual({ width: 5, height: 4 });
  const locked = simulation(); locked.importSaveData({ ...locked.exportSaveData(), unlockedTech: [] });
  expect(locked.placeRoom('beach_pool', 2, 2, 0).ok).toBe(false);
  for (const rotation of [0, 1, 2, 3] as const) {
    const sim = simulation();
    expect(sim.placeRoom('beach_pool', 2, 2, 0, false, rotation)).toEqual({ ok: true });
    const beach = sim.getRoomAt(2, 2, 0)!;
    expect(beach.cells).toHaveLength(20);
    expect(sim.placeRoomCells('beach_pool', [{ x: 9, y: 1 }], 0, rotation).ok).toBe(false);
    expect(sim.placeRoomCells('beach_pool', beach.cells.map(c => ({ x: c.x + 6, y: c.y })), 0, rotation).ok).toBe(true);
    const restored = simulation(); restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())));
    const normalize = (rooms: RoomInstance[]) => rooms.map(r => ({ ...r, cells: r.cells.map(c => `${c.x},${c.y}`).sort() }));
    expect(normalize(restored.getSnapshot().rooms)).toEqual(normalize(sim.getSnapshot().rooms));
    expect(restored.removeRoom(2, 2, 0).ok).toBe(true);
    expect(restored.getSnapshot().rooms).toHaveLength(1);
  }
  const multi = simulation(); multi.importSaveData({ ...multi.exportSaveData(), deckCount: 2 });
  expect(multi.placeRoom('beach_pool', 2, 2, 0).ok).toBe(false);
});

test('placed beach pools reuse Tiamat sand, depths, UVs and water, and keep guests on the sand in every rotation', () => {
  const assets = new ThreeAssets();
  try {
    for (const rotation of [0, 1, 2, 3] as const) {
      const parent = new THREE.Group(), room = beachRoom(rotation);
      parent.position.y = deckElevation(0);
      new BeachPoolModels(assets).buildZone(parent, room.cells, rotation); parent.updateMatrixWorld(true);
      const water = parent.getObjectByName('beach-pool-water') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
      const sand = parent.getObjectByName('beach-pool-sand') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      const native = beachSurfaces(0, 2, BEACH_DECK_Y, BEACH_WATER_Y);
      native.water.translate(BEACH_OFFSET_X, 0, 0);
      expect(Array.from(water.geometry.getAttribute('position').array)).toEqual(Array.from(native.water.getAttribute('position').array));
      expect(Array.from(water.geometry.getAttribute('beachDepth').array)).toEqual(Array.from(native.water.getAttribute('beachDepth').array));
      expect(Array.from(water.geometry.getAttribute('uv').array)).toEqual(Array.from(native.water.getAttribute('uv').array));
      expect(water.material.fragmentShader).toBe(beachWaterMaterial(assets).fragmentShader);
      expect(water.material.userData.ocean.waterline).toBeCloseTo(deckElevation(0) + BEACH_WATER_Y);
      expect(sand.material.map).toBeInstanceOf(THREE.DataTexture);
      expect(sand.material.userData.waterline).toBeCloseTo(deckElevation(0) + BEACH_WATER_Y);
      const bounds = new THREE.Box3().setFromObject(parent), xs = room.cells.map(c => c.x), zs = room.cells.map(c => c.y);
      expect(bounds.min.x).toBeGreaterThanOrEqual(Math.min(...xs) - 0.5);
      expect(bounds.max.x).toBeLessThanOrEqual(Math.max(...xs) + 0.5);
      expect(bounds.min.z).toBeGreaterThanOrEqual(Math.min(...zs) - 0.5);
      expect(bounds.max.z).toBeLessThanOrEqual(Math.max(...zs) + 0.5);
      const transform = beachTransform(room);
      for (const [x, z] of [[-1.2, 0], [0.2, 0], [-0.8, 1]]) {
        const p = new THREE.Vector3(x, 2, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), transform.angle)
          .add(new THREE.Vector3(transform.x, deckElevation(0), transform.z));
        const hit = new THREE.Raycaster(p, new THREE.Vector3(0, -1, 0)).intersectObject(sand)[0];
        expect(hit).toBeDefined();
        expect(hit.point.y - deckElevation(0)).toBeCloseTo(beachGroundHeight(room, p.x, p.z), 2);
      }
      assets.batch(parent);
      expect(parent.getObjectByName('beach-pool-water')).toBe(water);
      native.sand.dispose(); native.water.dispose(); assets.clear(parent);
    }
  } finally { assets.dispose(); }
});

test('Beach Pool guests change before visiting and dry workers avoid its footprint', () => {
  const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets), sim = simulation();
  const beach = beachRoom(0), changing: RoomInstance = { ...beach, id: 'change', typeId: 'changing_room', x: 0, y: 6, cells: rectangle(0, 6, 2, 1) };
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [beach, changing], staff: [{ id: 'cleaner', name: 'Cleaner', role: 'janitor',
    assignedRoomId: beach.id, assignedRoomIds: [beach.id], activeRoomId: beach.id, wagePerLeg: 100, tipsEarned: 0 }] });
  const snap = { ...sim.getSnapshot(), phase: 'sailing' as const, passengers: 12, speed: 1 as const, activeEvent: null };
  const deck = new DeckManager(14, 9, 1), wet = parkPathBlockers(snap.rooms), dry = parkPathBlockers(snap.rooms, true);
  let visited = false, wrongOutfit = false, wetWorker = false;
  const random = Math.random; let seed = 173;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  try {
    for (let i = 0; i < 2200; i++) {
      agents.update(0.05, snap, 0, 14, 9, (sx, sy, tx, ty, z, swimwear) => deck.findTilePath(sx, sy, tx, ty, z, (swimwear ? wet : dry).get(z)));
      const inside = (p: number[]) => beach.cells.some(c => c.x === Math.round(p[0]) && c.y === Math.round(p[1]));
      for (const p of agents.root.userData.passengerOutfits as { position: number[]; swimwear: boolean }[]) if (inside(p.position)) {
        visited = true; wrongOutfit ||= !p.swimwear;
      }
      for (const worker of agents.root.userData.workerPositions as { position: number[] }[]) wetWorker ||= inside(worker.position);
    }
    expect(visited).toBe(true); expect(wrongOutfit).toBe(false); expect(wetWorker).toBe(false);
    expect(agents.root.userData.changingCompleted).toBeGreaterThan(0);
  } finally { Math.random = random; agents.dispose(); assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __beachProbe?: { scene: THREE.Scene; camera: THREE.OrthographicCamera; renderer: THREE.WebGLRenderer } };
async function point(page: Page, x: number, y: number) {
  return page.evaluate(({ x, y, elevation }) => {
    const { scene, camera } = (window as ProbeWindow).__beachProbe!;
    const p = scene.position.clone().set(x, elevation, y); scene.getObjectByName('ship-renderer')!.localToWorld(p); p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, y, elevation: deckElevation(0) });
}

test('players place Beach Pool from Fun, preview and rotate it, reload it and demolish it with live beach water', async ({ page }) => {
  const errors: string[] = [], sim = simulation();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__beachProbe = { scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera, renderer };
        render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('beach-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [], bowGlazingVersion: 1, deckGrowthVersion: 1 }));
      sessionStorage.setItem('beach-seeded', 'yes');
    }
  }, sim.exportSaveData());
  await page.goto('/'); await page.waitForFunction(() => Boolean((window as ProbeWindow).__beachProbe));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms as RoomInstance[]);
  await page.locator('[data-bottom-menu="fun"]').click();
  await expect(page.locator('[data-build-room="beach_pool"]')).toContainText('Beach Pool');
  await page.locator('[data-build-room="beach_pool"]').click();
  const start = await point(page, 2, 2); await page.mouse.move(start.x, start.y);
  await expect.poll(() => page.evaluate(() => Boolean((window as ProbeWindow).__beachProbe!.scene.getObjectByName('ship-preview')!.getObjectByName('beach-pool')))).toBe(true);
  await page.mouse.click(start.x, start.y);
  await expect.poll(async () => (await saved()).filter(r => r.typeId === 'beach_pool').length).toBe(1);
  await page.locator('#dock-tool-select').click(); await page.mouse.click(start.x, start.y); await page.keyboard.press('r');
  await expect.poll(async () => (await saved())[0].rotation).toBe(1);
  await page.reload(); await page.waitForFunction(() => Boolean((window as ProbeWindow).__beachProbe));
  expect((await saved())[0].rotation).toBe(1);
  await expect.poll(() => page.evaluate(() => {
    const { scene } = (window as ProbeWindow).__beachProbe!;
    const pool = scene.getObjectByName('ship-rooms')!.getObjectByName('beach-pool-water') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const ocean = scene.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    return Boolean(pool?.material.uniforms.uSceneDepth.value && pool.material.uniforms.uDisplacement2.value === ocean.material.uniforms.uDisplacement2.value);
  })).toBe(true);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbeWindow).__beachProbe!;
    const target = scene.position.clone().set(3.5, 1.1, 4);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(camera.position.clone().set(3, 6, 5)); camera.lookAt(target); camera.zoom = 4;
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.screenshot({ path: 'test-results/placeable-beach-pool.png' });
  const remove = await point(page, 3, 3);
  await page.locator('#dock-tool-demolish').click(); await page.mouse.click(remove.x, remove.y);
  await expect.poll(async () => (await saved()).filter(r => r.typeId === 'beach_pool').length).toBe(0);
  expect(errors).toEqual([]);
});
