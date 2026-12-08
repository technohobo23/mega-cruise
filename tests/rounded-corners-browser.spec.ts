import { expect, test, type Page } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { deckCorners } from '@/sim/DeckCorners';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';

type ProbeWindow = Window & { __cornerProbe?: { scene: THREE.Object3D; camera: THREE.OrthographicCamera };
  __THREE_DEVTOOLS__?: EventTarget };

async function openShip(page: Page, decks: number, glazed: boolean | 'mixed' | 'slanted' = false, timeOfDay = 9) {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const walls = glazed ? Array.from({ length: glazed === 'mixed' ? decks - 1 : decks }, (_, z) => [
    ...Array.from({ length: 10 + decks - 1 - z }, (_, x) => [
      { x, y: 0, z, edge: 0, style: glazed === 'mixed' ? 'window_wall' : glazed === 'slanted' ? 'tinted_glass' : 'glass' },
      { x, y: 5, z, edge: 2, style: glazed === 'mixed' ? 'window_wall' : glazed === 'slanted' ? 'tinted_glass' : 'glass' },
    ]).flat(), ...Array.from({ length: 6 }, (_, y) => [
      ...(glazed === 'mixed' ? [] : [{ x: 0, y, z, edge: 3, style: 'glass' }]),
      { x: 9 + decks - 1 - z, y, z, edge: 1, style: glazed === 'mixed' || glazed === 'slanted' ? 'slanted_tinted_glass' : 'glass' },
    ]).flat(),
  ]).flat() : [];
  await page.addInitScript(save => {
    if (!sessionStorage.getItem('corners-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
      sessionStorage.setItem('corners-seeded', 'yes');
    }
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__cornerProbe = { scene, camera: camera as THREE.OrthographicCamera };
        render.call(this, scene, camera);
      };
    });
  }, { sim: { ...sim.exportSaveData(), funds: 100_000, rooms: [], hullWidth: 10, hullHeight: 6, deckCount: decks, timeOfDay },
    walls, doors: [], stairs: [], bowGlazingVersion: 1, deckGrowthVersion: 1, activeDeck: decks - 1 });
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__cornerProbe));
}

async function point(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(({ x, y, elevation, offset }) => {
    const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
    const p = scene.position.clone().set(x + offset, elevation, y);
    scene.getObjectByName('ship-renderer')!.localToWorld(p);
    p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, y, elevation: deckElevation(z), offset: deckOffsetX(z) });
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));

test('browser: slanted corner glass automatically meets full glass on every deck and after reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openShip(page, 3, 'slanted', 0);
  await page.keyboard.press('e'); await page.keyboard.press('e'); await page.keyboard.press('Space');
  const joined = () => page.evaluate(() => [0, 1, 2].map(z => {
    const level = (window as ProbeWindow).__cornerProbe!.scene.getObjectByName(`deck-walls-${z}`)!;
    return [0, 5].map(y => level.getObjectByName(`rounded-corner-${11 - z}-${y}`)?.userData.corner);
  }));
  await expect.poll(async () => (await joined()).flat().filter(Boolean).length).toBe(6);
  for (const corner of (await joined()).flat()) {
    expect(corner.styles).toEqual(['slanted_tinted_glass', 'tinted_glass']);
    expect(corner.topShift[0]).toBeLessThan(0);
    expect(corner.topShift[1]).toBe(0);
  }
  expect((await saved(page)).walls.filter((wall: { shape?: string }) => wall.shape === 'curved')).toHaveLength(0);
  await page.evaluate(offset => {
    const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
    const target = scene.position.clone().set(10 + offset, 1.9, 4.4);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(8, 5, 10));
    camera.lookAt(target); camera.zoom = 4.2; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  }, deckOffsetX(1));
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: '.tmp/restored-glass-joins-night.png' });
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.keyboard.press('e'); await page.keyboard.press('e');
  await expect.poll(async () => (await joined()).flat().filter(Boolean).length).toBe(6);
  expect(errors).toEqual([]);
});

for (const [name, hour] of [['day', 12], ['night', 0]] as const) {
  test(`browser: smooth curved wall and brass trim at ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await openShip(page, 1, false, hour);
    await page.keyboard.press('Space');
    await page.locator('#dock-tool-wall').click();
    await page.locator('[data-wall-shape="curved"]').click();
    await page.locator('[data-build-wall="solid"]').click();
    const p = await point(page, 4, 3);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await saved(page)).walls.filter((wall: { shape?: string }) => wall.shape === 'curved').length).toBe(1);
    await page.evaluate(() => {
      const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
      const target = scene.position.clone().set(4.3, 1.2, 2.8);
      scene.getObjectByName('ship-renderer')!.localToWorld(target);
      camera.position.copy(target).add(scene.position.clone().set(-7, 6, -9));
      camera.lookAt(target); camera.zoom = 7; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    });
    await page.mouse.move(1400, 180);
    await page.screenshot({ path: `.tmp/smooth-curves-${name}.png` });
    expect(errors).toEqual([]);
  });
}

test('browser: walls remain editable on both half-square ends and on interior grid edges', async ({ page }) => {
  await openShip(page, 2);
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  for (const target of [{ x: 10, y: 2, cellX: 9, edge: 1 }, { x: 0, y: 2, cellX: 0, edge: 3 },
    { x: 3.48, y: 2, cellX: 3, edge: 1 }]) {
    await page.locator('#dock-tool-wall').click();
    await page.locator('[data-build-wall="solid"]').click();
    const p = await point(page, target.x, target.y, 1);
    await page.mouse.click(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await saved(page)).walls.some((wall: { x: number; y: number; z: number; edge: number }) =>
      wall.z === 1 && wall.x === target.cellX && wall.y === 2 && wall.edge === target.edge)).toBe(true);
  }

  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="solid"]').click();
  const bowHalf = await point(page, 9.75, 1.55, 1);
  await page.mouse.click(bowHalf.x, bowHalf.y);
  await page.mouse.click(bowHalf.x, bowHalf.y);
  await expect.poll(async () => (await saved(page)).walls.some((wall: { x: number; y: number; z: number; edge: number }) =>
    wall.z === 1 && wall.x === 10 && wall.y === 2 && wall.edge === 0)).toBe(true);
  const bowRow = await point(page, 9, 1.55, 1);
  await page.mouse.click(bowRow.x, bowRow.y);
  await page.mouse.click(bowRow.x, bowRow.y);
  await expect.poll(async () => (await saved(page)).walls.some((wall: { x: number; y: number; z: number; edge: number }) =>
    wall.z === 1 && wall.x === 9 && wall.y === 2 && wall.edge === 0)).toBe(true);
});

test('browser: corner previews block cabins, accept fitted carpet on all four corners and persist on reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openShip(page, 1);
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const c = await point(page, 0, 0);
  await page.mouse.click(c.x, c.y);
  await expect(page.locator('#hud-toast')).toContainText('corner');
  expect((await saved(page)).sim.rooms).toHaveLength(0);
  await page.locator('#dock-tool-hallway').click();
  for (const corner of deckCorners(10, 6)) {
    const p = await point(page, corner.x, corner.y);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await saved(page)).sim.rooms.some((room: { cells: { x: number; y: number }[] }) =>
      room.cells.some(cell => cell.x === corner.x && cell.y === corner.y))).toBe(true);
  }
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: 'test-results/rounded-corners-carpet.png' });
  const rooms = (await saved(page)).sim.rooms;
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page)).sim.rooms).toEqual(rooms);
  expect(errors).toEqual([]);
});

test('browser: mixed slanted bow glass and open upper decks have fitted joins and continuous stern railing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /mergeGeometries|WebGL|Shader Error/.test(message.text())) errors.push(message.text()); });
  await openShip(page, 3, 'mixed');
  await page.keyboard.press('e'); await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  const openCornerCount = await page.evaluate(() => (window as ProbeWindow).__cornerProbe!.scene
    .getObjectByName('deck-walls-2')!.children.filter(c => c.name.startsWith('rounded-corner-')).length);
  expect(openCornerCount).toBe(0);
  for (const view of ['bow', 'stern']) {
    await page.evaluate(({ view, offset }) => {
      const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
      const target = scene.position.clone().set((view === 'bow' ? 10 : 0) + offset, 2, 4.6);
      scene.getObjectByName('ship-renderer')!.localToWorld(target);
      camera.position.copy(target).add(scene.position.clone().set(view === 'bow' ? 8 : -8, 7, 10));
      camera.lookAt(target); camera.zoom = 4.2; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    }, { view, offset: deckOffsetX(1) });
    await page.mouse.move(1400, 180);
    await page.screenshot({ path: `test-results/rounded-corners-fixed-${view}.png` });
  }
  expect(errors).toEqual([]);
});

test('browser: curved glass is placed explicitly at each corner and survives deck switches', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /mergeGeometries|WebGL|Shader Error/.test(message.text())) errors.push(message.text()); });
  await openShip(page, 3, true);
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  const corners = () => page.evaluate(() => {
    const scene = (window as ProbeWindow).__cornerProbe!.scene;
    return [0, 1, 2].map(z => {
      const level = scene.getObjectByName(`deck-walls-${z}`)!;
      const fitted: THREE.Object3D[] = [];
      level.traverse(c => { if (c.name.startsWith('rounded-corner-')) fitted.push(c); });
      return fitted.map(c => ({
        name: c.name, styles: c.userData.corner.styles, meshes: level.children.filter(child => child.type === 'Mesh').length,
      }));
    });
  });
  await expect.poll(async () => (await corners()).map(list => list.length)).toEqual([0, 0, 0]);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-wall-shape="curved"]').click();
  await page.locator('[data-build-wall="glass"]').click();
  for (const z of [2, 1, 0]) {
    if (z < 2) await page.keyboard.press('q');
    for (const corner of deckCorners(10 + 2 - z, 6)) {
      const p = await point(page, corner.x + (z % 2 ? 0.25 : 0), corner.y, z);
      await page.mouse.click(p.x, p.y);
    }
  }
  await page.keyboard.press('e'); await page.keyboard.press('e');
  await expect.poll(async () => (await corners()).map(list => list.length)).toEqual([4, 4, 4]);
  for (const list of await corners()) for (const corner of list) {
    expect(corner.styles).toEqual(['glass', 'glass']);
    expect(corner.meshes).toBeGreaterThan(0);
  }
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
    const target = scene.position.clone().set(5, 2.6, 2.5);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(10, 14, 14));
    camera.lookAt(target); camera.zoom = 2.2; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: 'test-results/rounded-corners-glass.png' });
  await page.keyboard.press('q');
  await page.keyboard.press('e');
  await expect.poll(async () => (await corners()).map(list => list.length)).toEqual([4, 4, 4]);
  expect(errors).toEqual([]);
});

test('browser: slanted solid walls and manual curved sections support rotation, undo, clear and reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /mergeGeometries|WebGL|Shader Error/.test(message.text())) errors.push(message.text()); });
  await openShip(page, 2);
  await page.keyboard.press('e');
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="slanted_solid"]').click();
  const p = await point(page, 4.48, 3, 1);
  await page.mouse.click(p.x, p.y); await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await saved(page)).walls.filter((w: { style?: string }) => w.style === 'slanted_solid').length).toBe(1);
  expect(await page.evaluate(() => Boolean((window as ProbeWindow).__cornerProbe!.scene.getObjectByName('rounded-corner-4-3')))).toBe(false);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-wall-shape="curved"]').click();
  await page.locator('[data-build-wall="solid"]').click();
  await expect(page.locator('#active-tool-text')).toContainText('Curved');
  const c = await point(page, 4, 3, 1);
  await page.mouse.click(c.x, c.y);
  const curves = async () => (await saved(page)).walls.filter((w: { shape?: string }) => w.shape === 'curved');
  await expect.poll(curves).toEqual([{ x: 4, y: 3, z: 1, edge: 0, shape: 'curved' }]);
  await page.keyboard.press('r');
  await page.mouse.click(c.x, c.y);
  await expect.poll(async () => (await curves())[0]?.edge).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await curves())[0]?.edge).toBe(0);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect.poll(async () => (await curves())[0]?.edge).toBe(0);
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await page.locator('#dock-tool-demolish').click();
  const clear = await point(page, 4, 3, 1);
  await page.mouse.click(clear.x, clear.y);
  await expect.poll(curves).toHaveLength(0);
  await page.keyboard.press('Control+z');
  await expect.poll(curves).toHaveLength(1);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-wall-shape="curved"]').click();
  await page.locator('[data-build-wall="solid"]').click();
  await page.keyboard.down('Shift'); await page.mouse.click(clear.x, clear.y); await page.keyboard.up('Shift');
  await expect.poll(curves).toHaveLength(0);
  await page.keyboard.press('Control+z'); await expect.poll(curves).toHaveLength(1);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbeWindow).__cornerProbe!;
    const target = scene.position.clone().set(4.5, 1.7, 3);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(-7, 6, -9));
    camera.lookAt(target); camera.zoom = 7; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: '.tmp/manual-curves-solid-review.png' });
  expect(errors).toEqual([]);
});
