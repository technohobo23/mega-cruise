import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';

type ProbeWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __stairsProbe?: { scene: THREE.Scene; camera: THREE.Camera };
};
const KEY = 'mega_cruise_save_v2';

async function point(page: Page, x: number, y: number, z = 1) {
  return page.evaluate(({ x, y, z }) => {
    const { scene, camera } = (window as ProbeWindow).__stairsProbe!;
    scene.updateMatrixWorld(true);
    const floor = scene.getObjectByName(`deck-floor-${z}`)!;
    const p = floor.localToWorld(floor.position.clone().set(x, 0, y)).project(camera);
    const rect = document.querySelector('canvas[data-renderer="three"]')!.getBoundingClientRect();
    return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
  }, { x, y, z });
}

test('two stair tools place single links in both directions and full columns without disturbing rooms', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(key => {
    if (!sessionStorage.getItem('stair-placement-seeded')) {
      const stairs = [{ x: 9, y: 4, z: 0, graphic: 'up', rotation: 3 }, { x: 8, y: 4, z: 1, graphic: 'down', rotation: 3 }];
      localStorage.setItem(key, JSON.stringify({ sim: { v: 1, funds: 100_000, hullWidth: 14, hullHeight: 9,
        deckCount: 3, vesselClassId: 'party_ferry', sternBalconyRows: 1, sternBalconyVersion: 3, tiamatSternVersion: 2,
        rooms: [{ id: 'cabin', code: '1A', typeId: 'bunk', x: 4, y: 2, z: 0,
          cells: [{ x: 4, y: 2 }], cleanliness: 100, broken: false }], staff: [] },
        walls: [], doors: [], stairs, bowGlazingVersion: 1 }));
      sessionStorage.setItem('stair-placement-seeded', 'yes');
    }
    const scope = window as ProbeWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__stairsProbe = { scene: scene as THREE.Scene, camera };
        return render.call(this, scene, camera);
      };
    });
  }, KEY);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__stairsProbe));
  await expect(page.locator('#left-rail-body')).toContainText('Deck 3');
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  const p = await point(page, 3, 2);
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY);
  const before = await saved();
  const ghostColor = () => page.evaluate(() => {
    const preview = (window as ProbeWindow).__stairsProbe!.scene.getObjectByName('ship-preview')!;
    const stair = preview.getObjectByName('stair-3-2');
    let color: number | undefined;
    stair?.traverse(object => { if ((object as THREE.Mesh).isMesh) color = ((object as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex(); });
    return color;
  });
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-stair]')).toHaveCount(2);
  await expect(page.locator('[data-build-stair] strong')).toHaveText(['Single Stair', 'Stair Column']);
  await page.locator('[data-build-stair="column"]').click();
  await page.mouse.move(p.x, p.y);
  await expect(page.locator('#active-tool-text')).toContainText('(1A) on Deck 1');
  await expect.poll(ghostColor).toBe(0xe57373);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#hud-toast')).toContainText('Choose Single Stair to connect only Decks 2 and 3');
  expect((await saved()).stairs).toEqual(before.stairs);
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-stair="single"]')).toContainText('Deck 2 ↔ Deck 3 only');
  await page.locator('[data-build-stair="single"]').click();
  await page.mouse.move(p.x, p.y);
  await expect(page.locator('#active-tool-text')).toContainText('Deck 2 ↔ Deck 3 only');
  await expect.poll(ghostColor).toBe(0xd3ac58);
  await page.keyboard.press('r');
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await saved()).stairs.length).toBe(4);
  expect((await saved()).stairs).toEqual(expect.arrayContaining([
    { x: 3, y: 2, z: 1, graphic: 'up', rotation: 1 },
    { x: 2, y: 2, z: 2, graphic: 'down', rotation: 1 },
  ]));
  // Extend the rotated existing landing without losing the downward flight or leaving mismatched holes.
  const landing = await point(page, 8, 4);
  await page.mouse.click(landing.x, landing.y);
  await expect.poll(async () => (await saved()).stairs.length).toBe(5);
  const after = await saved();
  expect(after.stairs).toEqual(expect.arrayContaining([
    { x: 9, y: 4, z: 0, graphic: 'up', rotation: 1 },
    { x: 8, y: 4, z: 1, graphic: 'up_down', rotation: 1 },
    { x: 7, y: 4, z: 2, graphic: 'down', rotation: 1 },
  ]));
  expect(after.sim.rooms).toEqual(before.sim.rooms);
  expect(after.sim.funds).toBe(before.sim.funds);
  await expect(page.locator('.ready-chip[data-open-bottom="stairs"]')).toHaveClass(/ok/);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__stairsProbe));
  expect((await saved()).stairs).toEqual(after.stairs);
  await page.keyboard.press('e');
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-stair]')).toHaveCount(2);
  await expect(page.locator('[data-build-stair="single"]')).toBeEnabled();
  await expect(page.locator('[data-build-stair="single"]')).toContainText('Deck 2 ↔ Deck 3 only');
  await page.locator('[data-build-stair="single"]').click();
  const top = await point(page, 5, 2, 2);
  await page.mouse.click(top.x, top.y);
  await expect.poll(async () => (await saved()).stairs.length).toBe(7);
  expect((await saved()).stairs).toEqual(expect.arrayContaining([
    { x: 5, y: 2, z: 2, graphic: 'down' },
    { x: 6, y: 2, z: 1, graphic: 'up' },
  ]));
  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="column"]').click();
  const column = await point(page, 4, 6, 2);
  await page.mouse.click(column.x, column.y);
  await expect.poll(async () => (await saved()).stairs.length).toBe(10);
  const final = await saved();
  expect(final.stairs).toEqual(expect.arrayContaining([
    { x: 6, y: 6, z: 0, graphic: 'column' },
    { x: 5, y: 6, z: 1, graphic: 'column' },
    { x: 4, y: 6, z: 2, graphic: 'column' },
  ]));
  expect(final.sim.rooms).toEqual(before.sim.rooms);
  expect(final.sim.funds).toBe(before.sim.funds);
  await page.keyboard.press('Escape');
  await page.locator('#dock-tool-stairs').click();
  await page.screenshot({ path: 'test-results/simplified-stairs-menu.png' });
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__stairsProbe));
  expect((await saved()).stairs).toEqual(final.stairs);
  expect(errors).toEqual([]);
});

test('single-deck ships show the same two tools and explain why a single stair needs another deck', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-stair]')).toHaveCount(2);
  await expect(page.locator('[data-build-stair="single"]')).toBeDisabled();
  await expect(page.locator('[data-build-stair="single"]')).toContainText('Add another deck to connect');
  await expect(page.locator('[data-build-stair="column"]')).toBeEnabled();
  await expect(page.locator('[data-build-balcony]')).toBeVisible();
});
