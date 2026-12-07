import { expect, test, type Page } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import type { SavedRailingSegment } from '@/core/DeckManager';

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
