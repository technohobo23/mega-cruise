import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import type { ShipLight } from '@/sim/ShipLights';

type LightWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __lightProbe?: { scene: THREE.Scene; camera: THREE.Camera; renderer: THREE.WebGLRenderer } };
async function point(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(({ x, y, elevation, offset }) => {
    const { scene, camera } = (window as LightWindow).__lightProbe!;
    const root = scene.getObjectByName('ship-renderer')!;
    const p = root.position.clone().set(x + offset, elevation, y);
    root.localToWorld(p); p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, y, elevation: deckElevation(z), offset: deckOffsetX(z) });
}
async function clickCell(page: Page, x: number, y: number) { const p = await point(page, x, y); await page.mouse.click(p.x, p.y); }
async function savedLights(page: Page): Promise<ShipLight[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).lights ?? []);
}
async function choose(page: Page, style: string, color?: string, intensity?: string) {
  await page.locator('#dock-tool-light').click();
  if (color) await page.locator(`[data-light-color="${color}"]`).click();
  if (intensity) await page.getByLabel('Light brightness').selectOption(intensity);
  await page.locator(`[data-build-light="${style}"]`).click();
}

async function start(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  await page.addInitScript(seed => {
    const scope = window as LightWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ocean-surface') && this.getRenderTarget() === null)
          scope.__lightProbe = { scene: scene as THREE.Scene, camera, renderer };
        return render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('lights-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(seed));
      sessionStorage.setItem('lights-seeded', 'yes');
    }
  }, { sim: { ...sim.exportSaveData(), funds: 100000, hullWidth: 10, hullHeight: 6, deckCount: 1, timeOfDay: 0,
    rooms: [{ id: 'cabin', code: '101', typeId: 'bunk', x: 3, y: 2, z: 0, cells: [{ x: 3, y: 2 }, { x: 4, y: 2 }], cleanliness: 100, broken: false }] },
    walls: [{ x: 3, y: 2, z: 0, edge: 0 }, { x: 4, y: 2, z: 0, edge: 0 },
      { x: 3, y: 2, z: 0, edge: 2 }, { x: 4, y: 2, z: 0, edge: 2 }, { x: 3, y: 2, z: 0, edge: 3 }, { x: 4, y: 2, z: 0, edge: 1 }],
    doors: [], stairs: [], lights: [], bowGlazingVersion: 1 });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as LightWindow).__lightProbe);
  await page.keyboard.press('Space');
  return errors;
}

test('Lights panel places, rotates, recolors, saves, undoes and removes indoor and outdoor fixtures', async ({ page }) => {
  const errors = await start(page);
  await choose(page, 'neon_strip', '#2448ff', '2');
  await clickCell(page, 6, 3);
  await expect.poll(() => savedLights(page)).toEqual([expect.objectContaining({ x: 6, y: 3, style: 'neon_strip', color: '#2448ff', intensity: 2, rotation: 0 })]);
  await page.keyboard.press('r');
  await clickCell(page, 6, 3);
  await expect.poll(async () => (await savedLights(page)).length).toBe(2);
  await choose(page, 'deck_lamp', '#ff1493', '1');
  await clickCell(page, 3, 2);
  await expect.poll(async () => (await savedLights(page)).length).toBe(3);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await savedLights(page)).length).toBe(2);
  await choose(page, 'neon_strip', '#00e5ff');
  await clickCell(page, 6, 3);
  await expect.poll(async () => (await savedLights(page)).find(light => light.rotation === 1)?.color).toBe('#00e5ff');
  await page.reload();
  await page.waitForFunction(() => !!(window as LightWindow).__lightProbe);
  await expect.poll(async () => page.evaluate(() => (window as LightWindow).__lightProbe!.scene.getObjectByName('ship-lights')!.children.length)).toBe(2);
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  expect(save.shipLayouts[save.sim.activeShipId].lights).toEqual(save.lights);
  expect(save.sim.rooms).toHaveLength(1);
  expect(save.walls).toHaveLength(6);
  await choose(page, 'neon_strip');
  await page.keyboard.down('Shift'); await clickCell(page, 6, 3); await page.keyboard.up('Shift');
  await expect.poll(async () => (await savedLights(page)).length).toBe(1);
  await page.locator('#dock-tool-demolish').click();
  await clickCell(page, 6, 3);
  await expect.poll(async () => (await savedLights(page)).length).toBe(0);
  expect(errors).toEqual([]);
});

test('neon fixtures illuminate the night scene and bulkhead lamps preview their actual mount', async ({ page }) => {
  const errors = await start(page);
  for (const [x, color] of [[5, '#2448ff'], [6, '#00e5ff'], [7, '#ff1493'], [8, '#9400ff']] as const) {
    await choose(page, 'neon_strip', color, '2');
    await clickCell(page, x, 4);
  }
  await choose(page, 'wall_light', '#ffe6b3', '1');
  const p = await point(page, 3, 2); await page.mouse.move(p.x, p.y);
  await expect.poll(async () => page.evaluate(() => (window as LightWindow).__lightProbe!.scene.getObjectByName('ship-preview')!.children.length)).toBeGreaterThan(1);
  await clickCell(page, 3, 2);
  await expect.poll(async () => (await savedLights(page)).length).toBe(5);
  await page.keyboard.press('Escape');
  await expect.poll(async () => page.evaluate(() => (window as LightWindow).__lightProbe!.scene.getObjectByName('ship-lights')!.userData.automaticInteriorRooms)).toEqual(['cabin']);
  const pixels = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as LightWindow).__lightProbe!;
    const root = scene.getObjectByName('ship-renderer')!;
    const floor = root.getObjectByName('ship-floors')!.children[0].children[0] as THREE.Mesh;
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    (floor.material as THREE.MeshStandardMaterial).onBeforeCompile(shader as never, renderer);
    const lightUniforms = shader.uniforms as { shipLightAtlas: { value: THREE.DataTexture }; shipLightNight: { value: number } };
    const atlas = lightUniforms.shipLightAtlas.value;
    const data = atlas.image.data as Float32Array, copy = data.slice();
    const gl = renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    const samples = [[5, 4.1], [6, 4.1], [7, 4.1], [8, 4.1]];
    const fixtures = root.getObjectByName('ship-lights')!;
    fixtures.visible = false;
    const read = () => {
      renderer.resetState(); renderer.render(scene, camera);
      return samples.map(([x, y]) => {
        const p = root.position.clone().set(x, 0.905, y); root.localToWorld(p); p.project(camera);
        const pixel = new Uint8Array(4);
        gl.readPixels(Math.floor((p.x + 1) / 2 * width), Math.floor((p.y + 1) / 2 * height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return [...pixel];
      });
    };
    const lit = read(); data.fill(0); atlas.needsUpdate = true;
    const strength = lightUniforms.shipLightNight.value; lightUniforms.shipLightNight.value = 0;
    const dark = read(); data.set(copy); atlas.needsUpdate = true; lightUniforms.shipLightNight.value = strength;
    fixtures.visible = true;
    return { lit, dark };
  });
  expect(pixels.lit.some((pixel, i) => pixel.slice(0, 3).some((channel, c) => channel - pixels.dark[i][c] > 15)), JSON.stringify(pixels)).toBe(true);
  await page.screenshot({ path: '.tmp/lights-night-review.png' });
  await page.locator('#dock-tool-light').click();
  await page.screenshot({ path: '.tmp/lights-panel-review.png' });
  expect(errors).toEqual([]);
});
