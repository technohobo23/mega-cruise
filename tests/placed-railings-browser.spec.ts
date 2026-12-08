import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import type { SavedRailingSegment, SavedWallSegment } from '@/core/DeckManager';
import { deckEdgeRemainder } from '@/sim/DeckLayout';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';

type ProbeWindow = Window & { __railingProbe?: { scene: THREE.Scene; camera: THREE.OrthographicCamera }; __THREE_DEVTOOLS__?: EventTarget };
const saved = (page: Page): Promise<{ railings: SavedRailingSegment[]; walls: unknown[]; sim: { rooms: unknown[] } }> =>
  page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));

async function point(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(({ x, y, elevation, offset }) => {
    const { scene, camera } = (window as ProbeWindow).__railingProbe!;
    const p = scene.position.clone().set(x + offset, elevation, y);
    scene.getObjectByName('ship-renderer')!.localToWorld(p); p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, y, elevation: deckElevation(z), offset: deckOffsetX(z) });
}
async function clickEdge(page: Page, x: number, y: number, z = 0) { const p = await point(page, x, y, z); await page.mouse.click(p.x, p.y); }
async function choose(page: Page, style: string, termination: string) {
  await page.locator('#dock-tool-railing').click();
  await page.locator(`[data-railing-termination="${termination}"]`).click();
  await page.locator(`[data-build-railing="${style}"]`).click();
  await expect(page.locator('#dock-tool-railing')).toHaveClass(/active/);
}

test.beforeEach(async ({ page }) => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  await page.addInitScript(seed => {
    if (!sessionStorage.getItem('railings-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(seed));
      sessionStorage.setItem('railings-seeded', 'yes');
    }
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__railingProbe = { scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera };
        render.call(this, scene, camera);
      };
    });
  }, { sim: { ...sim.exportSaveData(), funds: 100_000, rooms: [], hullWidth: 10, hullHeight: 6, deckCount: 2 },
    walls: [], doors: [], stairs: [], railings: [], bowGlazingVersion: 1 });
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__railingProbe));
});

test('dedicated railing tool places all four style/end combinations, previews, saves, clears and undoes', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  let count = 0;
  for (const [style, termination, y] of [['metal', 'regular', 1.52], ['metal', 'sloped', 2.52],
    ['glass', 'regular', 3.52], ['glass', 'sloped', 5.68]]) {
    await choose(page, style as string, termination as string);
    await clickEdge(page, 2, Number(y));
    const end = await point(page, 4, Number(y)); await page.mouse.move(end.x, end.y);
    expect(await page.evaluate(() => (window as ProbeWindow).__railingProbe!.scene.getObjectByName('ship-preview')!.children.length)).toBeGreaterThan(0);
    await page.mouse.click(end.x, end.y); count += 3;
    await expect.poll(async () => (await saved(page)).railings.length).toBe(count);
    expect((await saved(page)).railings.filter(r => r.style === style && r.termination === termination)).toHaveLength(3);
  }
  const original = (await saved(page)).railings;
  expect((await saved(page)).walls).toEqual([]);
  expect((await saved(page)).sim.rooms).toEqual([]);
  await page.mouse.move(1400, 150);
  await page.screenshot({ path: '.tmp/placeable-railings-overview.png' });
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__railingProbe));
  await expect.poll(async () => (await saved(page)).railings).toEqual(original);
  await choose(page, 'glass', 'sloped');
  await page.keyboard.down('Shift'); await clickEdge(page, 3, 5.68); await page.keyboard.up('Shift');
  await expect.poll(async () => (await saved(page)).railings.length).toBe(11);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).railings).toEqual(original);
  await page.locator('#dock-tool-demolish').click();
  await clickEdge(page, 3, 1.52);
  await expect.poll(async () => (await saved(page)).railings.length).toBe(11);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).railings).toEqual(original);
  expect(errors).toEqual([]);
});

test('upper-deck railings retain sloped ends after deck switches and reject an occupied wall', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await choose(page, 'glass', 'sloped');
  await clickEdge(page, 2.5, -0.68, 1); await clickEdge(page, 5.5, -0.68, 1);
  await expect.poll(async () => (await saved(page)).railings.length).toBe(4);
  expect((await saved(page)).railings.every(r => r.z === 1 && r.edge === 0 && r.style === 'glass' && r.termination === 'sloped')).toBe(true);
  await page.keyboard.press('q'); await page.keyboard.press('e');
  expect(await page.evaluate(() => (window as ProbeWindow).__railingProbe!.scene.getObjectByName('placed-railings-1')!.children.length)).toBeGreaterThan(0);
  await page.locator('#dock-tool-wall').click(); await page.locator('[data-build-wall="solid"]').click();
  await clickEdge(page, 4, 2.52, 1); await clickEdge(page, 4, 2.52, 1);
  await expect.poll(async () => (await saved(page)).walls.length).toBe(1);
  await choose(page, 'metal', 'regular');
  await clickEdge(page, 4, 2.52, 1); await clickEdge(page, 4, 2.52, 1);
  await expect(page.locator('#hud-toast')).toContainText('clear deck edges');
  expect((await saved(page)).railings).toHaveLength(4);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbeWindow).__railingProbe!;
    const target = scene.position.clone().set(4, 1.3, 1.5);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(-5, 6, -9));
    camera.lookAt(target); camera.zoom = 4; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.mouse.move(1400, 150);
  await page.screenshot({ path: '.tmp/placeable-glass-sloped-review.png' });
  expect(errors).toEqual([]);
});

test('an exterior rail can be placed beside curved glass and windows, saved, removed and undone', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const walls: SavedWallSegment[] = [
    { x: 1, y: 5, edge: 2, z: 0, style: 'window_wall' },
    { x: 2, y: 5, edge: 2, z: 0, style: 'window_wall' },
    { x: 0, y: 5, edge: 3, z: 0, shape: 'curved', style: 'slanted_tinted_glass' },
  ];
  await page.addInitScript(walls => {
    if (sessionStorage.getItem('railing-wall-override-seeded')) return;
    const save = JSON.parse(localStorage.getItem('mega_cruise_save_v2')!);
    save.walls = walls;
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
    sessionStorage.setItem('railing-wall-override-seeded', 'yes');
  }, walls);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__railingProbe));
  await choose(page, 'metal', 'regular');
  await clickEdge(page, 1, 5.68);
  const end = await point(page, 2, 5.68); await page.mouse.move(end.x, end.y);
  const colors = await page.evaluate(() => {
    const colors: number[] = [];
    (window as ProbeWindow).__railingProbe!.scene.getObjectByName('ship-preview')!.traverse(object => {
      const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      if (mesh.isMesh && mesh.material.color) colors.push(mesh.material.color.getHex());
    });
    return colors;
  });
  expect(colors).toContain(0x70d5c5);
  expect(colors).not.toContain(0xf27765);
  await page.mouse.click(end.x, end.y);
  await expect.poll(async () => (await saved(page)).railings.length).toBe(2);
  expect((await saved(page)).walls).toEqual(walls);
  const placed = (await saved(page)).railings;
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__railingProbe));
  await expect.poll(async () => (await saved(page)).railings).toEqual(placed);
  expect(await page.evaluate(() => (window as ProbeWindow).__railingProbe!.scene
    .getObjectByName('placed-railings-0')!.children.length)).toBeGreaterThan(0);
  await page.evaluate(elevation => {
    const { scene, camera } = (window as ProbeWindow).__railingProbe!;
    const target = scene.position.clone().set(1.2, elevation + 0.15, 5.4);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(-5, 4, 7));
    camera.lookAt(target); camera.zoom = 6; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  }, deckElevation(0));
  await page.mouse.move(1400, 150);
  await page.screenshot({ path: '.tmp/rail-exterior-wall-override.png' });
  await choose(page, 'metal', 'regular');
  await page.keyboard.down('Shift'); await clickEdge(page, 1, 5.68); await page.keyboard.up('Shift');
  await expect.poll(async () => (await saved(page)).railings.length).toBe(1);
  expect((await saved(page)).walls).toEqual(walls);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).railings).toEqual(placed);
  expect((await saved(page)).walls).toEqual(walls);
  expect(errors).toEqual([]);
});

test('player-selected perimeter rails replace automatic rails and control the adjoining end heights', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/__railing-three/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name !== 'three.module.js' && name !== 'three.core.js') return route.abort();
    await route.fulfill({ contentType: 'text/javascript', body: await readFile(`node_modules/three/build/${name}`, 'utf8') });
  });
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  for (const style of ['metal', 'glass']) for (const termination of ['regular', 'sloped']) {
    await choose(page, style, termination);
    await clickEdge(page, 2.5, 5.68, 1); await clickEdge(page, 4.5, 5.68, 1);
    await expect.poll(async () => (await saved(page)).railings.length).toBe(3);
    await expect.poll(async () => (await saved(page)).railings.map(rail => [rail.style, rail.termination]))
      .toEqual(Array.from({ length: 3 }, () => [style, termination]));
    const railings = (await saved(page)).railings;
    const heights = await page.evaluate(async ({ elevation, offset, minX, maxX }) => {
      const modulePath = '/__railing-three/three.module.js';
      const three = await import(modulePath) as typeof import('three');
      const scene = (window as ProbeWindow).__railingProbe!.scene;
      const ship = scene.getObjectByName('ship-renderer')!;
      scene.updateMatrixWorld(true);
      const sample = (parent: THREE.Object3D, x: number) => {
        const origin = ship.localToWorld(new three.Vector3(x + offset, elevation + 0.5, 5.72));
        const meshes: THREE.Object3D[] = [];
        parent.traverse(object => { if ((object as THREE.Mesh).isMesh) meshes.push(object); });
        const hits = new three.Raycaster(origin, new three.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes);
        return hits.length ? 0.5 - hits[0].distance : null;
      };
      const placed = ship.getObjectByName('placed-railings-1')!, hull = ship.getObjectByName('ship-hull')!;
      return { automaticMiddle: sample(hull, (minX + maxX) / 2), placedMiddle: sample(placed, (minX + maxX) / 2),
        placedStart: sample(placed, minX), placedEnd: sample(placed, maxX),
        automaticStart: sample(hull, minX - 0.05), automaticEnd: sample(hull, maxX + 0.05) };
    }, { elevation: deckElevation(1), offset: deckOffsetX(1) + deckEdgeRemainder(1),
      minX: Math.min(...railings.map(rail => rail.x)) - 0.5, maxX: Math.max(...railings.map(rail => rail.x)) + 0.5 });
    expect(heights.automaticMiddle ?? 0).toBeLessThan(RAIL_HEIGHT / 2);
    expect(heights.placedMiddle).toBeCloseTo(RAIL_HEIGHT + 0.01, 2);
    for (const height of [heights.placedStart, heights.placedEnd])
      expect(height).toBeCloseTo(termination === 'regular' ? RAIL_HEIGHT + 0.01 : 0.01, 2);
    if (termination === 'regular') for (const height of [heights.automaticStart, heights.automaticEnd])
      expect(height).toBeCloseTo(RAIL_HEIGHT + 0.01, 2);
  }
  await page.evaluate(({ elevation, offset }) => {
    const { scene, camera } = (window as ProbeWindow).__railingProbe!;
    const target = scene.position.clone().set(3 + offset, elevation + 0.15, 5.72);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(-4, 4, 7));
    camera.lookAt(target); camera.zoom = 6; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  }, { elevation: deckElevation(1), offset: deckOffsetX(1) + deckEdgeRemainder(1) });
  await page.mouse.move(1400, 150);
  await page.screenshot({ path: '.tmp/rail-priority-glass-sloped.png' });
  expect(errors).toEqual([]);
});
