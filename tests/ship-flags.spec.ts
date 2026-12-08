import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { FLAG_ORDER } from '@/sim/data/flags';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { GameSim } from '@/sim/GameSim';
import { buildForwardBridge } from '@/systems/ForwardBridge';
import { buildSternBridge } from '@/systems/SternBridge';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { updateBridgeFlag } from '@/systems/BridgeFlag';
import { ThreeAssets } from '@/systems/ThreeAssets';

test('all five ship classes carry a roof-mounted flag that stays pinned while waving and survives batching', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    for (const vessel of Object.values(VESSEL_CLASSES)) {
      const bridge = vessel.id === 'tiamat'
        ? buildTiamatBridge(parent, assets, vessel.baseWidth, vessel.baseHeight, vessel.baseDecks)
        : vessel.tier >= 3
          ? buildForwardBridge(parent, assets, vessel.baseWidth, vessel.baseHeight, vessel.baseDecks)
          : buildSternBridge(parent, assets, vessel.baseHeight, vessel.baseDecks);
      const flag = bridge.getObjectByName('bridge-registry-flag') as THREE.Mesh;
      const pole = bridge.getObjectByName('bridge-flagpole')!;
      parent.updateMatrixWorld(true);
      const roofName = vessel.id === 'tiamat' ? 'tiamat-bridge-roof' : vessel.tier >= 3 ? 'bridge-roof' : 'stern-bridge-roof-inset';
      const roof = new THREE.Box3().setFromObject(bridge.getObjectByName(roofName)!);
      expect(bridge.position.y + pole.position.y).toBeCloseTo(roof.max.y, 2);
      const poleBounds = new THREE.Box3().setFromObject(pole);
      expect(poleBounds.max.y - poleBounds.min.y).toBeLessThan(0.85);
      const positions = flag.geometry.attributes.position;
      const initial = Float32Array.from(positions.array);
      assets.batch(parent);
      assets.batch(parent);
      expect(parent.getObjectByName('bridge-registry-flag')).toBe(flag);
      assets.animate(0.35);
      let moving = 0, pinned = 0;
      for (let i = 0; i < positions.count; i++) {
        const change = Math.abs(positions.getZ(i) - initial[i * 3 + 2]);
        if (Math.abs(positions.getX(i) + 0.035) < 0.0001) {
          expect(change).toBeLessThan(0.00001);
          expect(positions.getY(i)).toBeCloseTo(initial[i * 3 + 1], 5);
          pinned++;
        } else if (change > 0.001) moving++;
      }
      expect(pinned).toBe(11);
      expect(moving).toBeGreaterThan(200);
      const materials = new Set<THREE.Material | THREE.Material[]>();
      for (const id of FLAG_ORDER) {
        updateBridgeFlag(parent, assets, id);
        expect(flag.userData.flagId).toBe(id);
        materials.add(flag.material);
      }
      expect(materials.size).toBe(4);
      const disposed: string[] = [];
      flag.geometry.addEventListener('dispose', () => disposed.push('cloth'));
      assets.clear(parent);
      const cleared = Float32Array.from(positions.array);
      assets.animate(0.5);
      expect(Float32Array.from(positions.array)).toEqual(cleared);
      expect(disposed).toEqual(['cloth']);
    }
  } finally { assets.clear(parent); assets.dispose(); }
});

type ProbedWindow = Window & typeof globalThis & {
  __THREE_DEVTOOLS__: EventTarget;
  __flagScene?: THREE.Scene;
  __flagRenderer?: THREE.WebGLRenderer;
  __flagCamera?: THREE.OrthographicCamera;
};

test('registry artwork and real fleet flags follow purchases, hoisting, switching ships and reloads', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()); });
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 2_000_000, reputation: 150, voyageNumber: 8,
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id),
    unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id),
  });
  expect(sim.buyFlag('tax_haven').ok).toBe(true);
  for (const id of ['party_ferry', 'resort_liner', 'mega_leviathan', 'tiamat'] as const) {
    expect(sim.purchaseVessel(id).ok).toBe(true);
    if (id === 'party_ferry') expect(sim.buyFlag('sealand_offshore').ok).toBe(true);
    if (id === 'resort_liner') expect(sim.buyFlag('false_cargo').ok).toBe(true);
  }
  await page.addInitScript(data => {
    if (!sessionStorage.getItem('flag-review-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: data, walls: [], doors: [], stairs: [], bowGlazingVersion: 1 }));
      sessionStorage.setItem('flag-review-seeded', 'yes');
    }
    const scope = window as ProbedWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) {
          scope.__flagScene = scene as THREE.Scene; scope.__flagRenderer = renderer;
          scope.__flagCamera = camera as THREE.OrthographicCamera;
        }
        render.call(this, scene, camera);
      };
    });
  }, sim.exportSaveData());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible({ timeout: 30_000 });
  const fleetFlags = () => page.evaluate(() => (window as ProbedWindow).__flagScene?.children.filter(o => o.userData.shipId).map(ship => ({
    id: ship.userData.shipId as string, flag: ship.getObjectByName('bridge-registry-flag')?.userData.flagId as string | undefined,
    poles: ship.getObjectsByProperty('name', 'bridge-flagpole').length,
  })).sort((a, b) => a.id.localeCompare(b.id)));
  await expect.poll(fleetFlags).toEqual([
    { id: 'ship-1', flag: 'tax_haven', poles: 1 }, { id: 'ship-2', flag: 'sealand_offshore', poles: 1 },
    { id: 'ship-3', flag: 'false_cargo', poles: 1 }, { id: 'ship-4', flag: 'domestic', poles: 1 },
    { id: 'ship-5', flag: 'domestic', poles: 1 },
  ]);
  await page.locator('#top-btn-flags').click();
  const drawer = page.locator('#top-drawer');
  await expect(drawer.locator('[data-flag-art]')).toHaveCount(4);
  await page.locator('[data-hoist-flag="false_cargo"]').click();
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-5')?.flag).toBe('false_cargo');
  await expect(page.locator('#top-flag-art [data-flag-art="false_cargo"]')).toBeVisible();
  await page.screenshot({ path: 'test-results/ship-flag-registry.png' });
  await page.keyboard.press('Escape');
  await page.locator('[data-select-ship="ship-1"]').click();
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-1')?.flag).toBe('tax_haven');
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-5')?.flag).toBe('false_cargo');
  await page.locator('#top-btn-flags').click();
  await page.locator('[data-hoist-flag="domestic"]').click();
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-1')?.flag).toBe('domestic');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('mega_cruise_save_v2') ?? '{}');
    return data.sim?.activeShipId;
  })).toBe('ship-1');
  await page.reload();
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-5')?.flag).toBe('false_cargo');
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-1')?.flag).toBe('domestic');
  await page.locator('[data-select-ship="ship-2"]').click();
  await page.locator('[data-mm-deck="1"]').click();
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-2')?.flag).toBe('sealand_offshore');
  await page.keyboard.press('q');
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-2')?.poles).toBe(0);
  await page.locator('#top-btn-flags').click();
  await page.locator('[data-hoist-flag="tax_haven"]').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-2')?.flag).toBe('tax_haven');
  await page.locator('#top-btn-shipyard').click();
  await page.locator('[data-stamp-deck]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  await expect.poll(async () => (await fleetFlags())?.find(s => s.id === 'ship-2')?.flag).toBe('tax_haven');
  // Capture each bridge family with the live WebGL renderer for visual review.
  await page.addStyleTag({ content: 'body *{visibility:hidden!important} #game-container,#game-container canvas{visibility:visible!important}' });
  for (const id of ['ship-1', 'ship-3', 'ship-5']) {
    await page.evaluate(id => {
      const scope = window as ProbedWindow, renderer = scope.__flagRenderer!, camera = scope.__flagCamera!;
      const ship = scope.__flagScene!.children.find(o => o.userData.shipId === id)!;
      const pole = ship.getObjectByName('bridge-flagpole')!;
      const center = pole.localToWorld(pole.position.clone().set(0, 0.8, 0));
      camera.position.set(center.x + 5, center.y + 2.5, center.z - 7);
      camera.lookAt(center);
      camera.left = -3.5; camera.right = 3.5; camera.top = 2.1875; camera.bottom = -2.1875; camera.zoom = 1;
      camera.updateProjectionMatrix(); renderer.render(scope.__flagScene!, camera);
    }, id);
    await page.screenshot({ path: `test-results/bridge-flag-${id}.png` });
  }
  expect(errors).toEqual([]);
});
