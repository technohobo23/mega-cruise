import { expect, test, type Page } from '@playwright/test';
import * as THREE from 'three';
import { deckElevation } from '@/systems/ThreeAssets';
import { ROOM_CATALOG } from '@/sim/data/catalog';

const KEY = 'mega_cruise_save_v2';
type Saved = {
  sim: { funds: number; rooms: { id: string; cells: { x: number; y: number }[]; rotation?: number }[] };
  walls: unknown[]; doors: unknown[]; stairs: unknown[]; deckOpenings: unknown[];
};

// Independently project the starter deck's world coordinates into the viewport.
function point(page: Page, x: number, y: number) {
  const viewport = page.viewportSize()!;
  const span = 25.25, aspect = viewport.width / viewport.height;
  const camera = new THREE.OrthographicCamera(-span * aspect / 2, span * aspect / 2, span / 2, -span / 2, 0.1, 180);
  const target = new THREE.Vector3(7.775, 0, 2.5), polar = 68 * Math.PI / 180, azimuth = 3 * Math.PI / 4;
  camera.position.set(target.x + 40 * Math.sin(polar) * Math.sin(azimuth),
    target.y + 40 * Math.cos(polar), target.z + 40 * Math.sin(polar) * Math.cos(azimuth));
  camera.zoom = 1.35;
  camera.updateProjectionMatrix();
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const result = new THREE.Vector3(x, deckElevation(0), y).project(camera);
  return { x: (result.x + 1) * viewport.width / 2, y: (1 - result.y) * viewport.height / 2 };
}

async function saved(page: Page): Promise<Saved> {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY);
}

async function click(page: Page, x: number, y: number) {
  const p = point(page, x, y);
  await page.mouse.click(p.x, p.y);
}

async function drag(page: Page, x: number, y: number, nx: number, ny: number) {
  const from = point(page, x, y), to = point(page, nx, ny);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(key => {
    if (sessionStorage.getItem('undo-seeded')) return;
    localStorage.setItem(key, JSON.stringify({ sim: { v: 1, funds: 100_000, rooms: [], staff: [],
      hullWidth: 10, hullHeight: 6, deckCount: 1, vesselClassId: 'coastal_bucket' },
      walls: [], doors: [], stairs: [], deckOpenings: [], bowGlazingVersion: 1 }));
    sessionStorage.setItem('undo-seeded', 'yes');
  }, KEY);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect.poll(async () => (await saved(page)).sim.rooms).toEqual([]);
});

test('Ctrl+Z undoes exactly ten placed rooms and saves the restored result', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  for (let i = 0; i < 11; i++) {
    await click(page, i % 10, 1 + Math.floor(i / 10));
    await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(i + 1);
  }
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(10 - i);
  }
  const result = await saved(page);
  expect(result.sim.funds).toBe(100_000 - ROOM_CATALOG.bunk.cost);
  expect(result.sim.rooms[0].cells).toEqual([{ x: 0, y: 1 }]);
  await page.keyboard.press('Control+z');
  expect((await saved(page)).sim.rooms).toEqual(result.sim.rooms);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.keyboard.press('Control+z');
  expect((await saved(page)).sim.rooms).toEqual(result.sim.rooms);
  expect(errors).toEqual([]);
});

test('undo groups clear drags and blueprint pastes and restores rotations', async ({ page }) => {
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await drag(page, 0, 1, 1, 2);
  await click(page, 3, 1);
  await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(2);
  const original = await saved(page);
  await page.locator('#dock-tool-select').click();
  await click(page, 0, 1);
  await page.keyboard.press('Shift+r');
  await expect.poll(async () => (await saved(page)).sim.rooms[0].rotation).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).sim.rooms).toEqual(original.sim.rooms);

  await page.locator('#dock-tool-demolish').click();
  await drag(page, 0, 1, 3, 1);
  await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).sim.rooms).toEqual(original.sim.rooms);
  expect((await saved(page)).sim.funds).toBe(original.sim.funds);

  await page.keyboard.press('Control+c');
  await drag(page, 0, 1, 3, 2);
  const anchor = point(page, 5, 3);
  await page.mouse.move(anchor.x, anchor.y);
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(4);
  await page.keyboard.press('Meta+z');
  await expect.poll(async () => (await saved(page)).sim.rooms).toEqual(original.sim.rooms);
  expect((await saved(page)).sim.funds).toBe(original.sim.funds);
});

test('undo restores full wall lines, doors, stairs and balcony decking', async ({ page }) => {
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="glass"]').click();
  await click(page, 2, 1.53);
  await click(page, 4, 1.53);
  await expect.poll(async () => (await saved(page)).walls.length).toBe(3);
  const walls = (await saved(page)).walls;
  await page.locator('#dock-tool-door').click();
  await click(page, 3, 1.53);
  await expect.poll(async () => (await saved(page)).doors.length).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).doors).toEqual([]);
  expect((await saved(page)).walls).toEqual(walls);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).walls).toEqual([]);

  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="column"]').click();
  await click(page, 4, 3);
  await expect.poll(async () => (await saved(page)).stairs.length).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).stairs).toEqual([]);

  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-balcony]').click();
  await drag(page, 5, 3, 6, 4);
  await expect.poll(async () => (await saved(page)).deckOpenings.length).toBe(4);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).deckOpenings).toEqual([]);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page)).deckOpenings).toEqual([]);
});

test('undo leaves native text editing alone and ignores key repeat and Shift+Ctrl+Z', async ({ page }) => {
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await click(page, 0, 1);
  await expect.poll(async () => (await saved(page)).sim.rooms.length).toBe(1);
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'undo-text';
    input.style.cssText = 'position:fixed;left:10px;top:400px;z-index:99999;pointer-events:auto';
    document.body.append(input);
  });
  const input = page.locator('#undo-text');
  await input.focus();
  await input.pressSequentially('example');
  await input.press('Control+z');
  await expect(input).toHaveValue('');
  expect((await saved(page)).sim.rooms).toHaveLength(1);
  await input.evaluate(element => element.remove());
  await page.keyboard.press('Control+Shift+z');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, repeat: true })));
  expect((await saved(page)).sim.rooms).toHaveLength(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page)).sim.rooms).toEqual([]);
});
