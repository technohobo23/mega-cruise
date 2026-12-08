import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import type { ShipLight } from '@/sim/ShipLights';
import { UNDERWATER_LIGHT_PROFILE } from '@/systems/ShipHull';

type LightWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __lightProbe?: { scene: THREE.Scene; camera: THREE.Camera; renderer: THREE.WebGLRenderer } };
async function point(page: Page, x: number, y: number, z = 0, elevation = deckElevation(z)) {
  return page.evaluate(({ x, y, elevation, offset }) => {
    const { scene, camera } = (window as LightWindow).__lightProbe!;
    const root = scene.getObjectByName('ship-renderer')!;
    const p = root.position.clone().set(x + offset, elevation, y);
    root.localToWorld(p); p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, y, elevation, offset: deckOffsetX(z) });
}
async function clickCell(page: Page, x: number, y: number, z = 0, elevation = deckElevation(z)) {
  const p = await point(page, x, y, z, elevation); await page.mouse.click(p.x, p.y);
}
async function savedLights(page: Page): Promise<ShipLight[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).lights ?? []);
}
async function choose(page: Page, style: string, color?: string, intensity?: string, mount?: 'deck' | 'underwater') {
  await page.locator('#dock-tool-light').click();
  if (color) await page.locator(`[data-light-color="${color}"]`).click();
  if (intensity) await page.getByLabel('Light brightness').selectOption(intensity);
  if (mount) await page.getByLabel('Light mounting').selectOption(mount);
  await page.locator(`[data-build-light="${style}"]`).click();
}

async function start(page: Page, decks = 1, sailingReady = false) {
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
  }, { sim: { ...sim.exportSaveData(), funds: 100000, hullWidth: 10, hullHeight: 6, deckCount: decks, timeOfDay: 0,
    rooms: [{ id: 'cabin', code: '101', typeId: 'bunk', x: 3, y: 2, z: 0, cells: [{ x: 3, y: 2 }, { x: 4, y: 2 }], cleanliness: 100, broken: false }] },
    walls: [{ x: 3, y: 2, z: 0, edge: 0 }, { x: 4, y: 2, z: 0, edge: 0 },
      { x: 3, y: 2, z: 0, edge: 2 }, { x: 4, y: 2, z: 0, edge: 2 }, { x: 3, y: 2, z: 0, edge: 3 }, { x: 4, y: 2, z: 0, edge: 1 }]
      .filter(wall => !sailingReady || wall.x !== 3 || wall.edge !== 2),
    doors: sailingReady ? [{ x: 3, y: 2, z: 0, edge: 2 }] : [], stairs: [], lights: [], bowGlazingVersion: 1 });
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

test('bow, stern and underwater lights place through the HUD and survive undo, recolor, reload and removal', async ({ page }) => {
  const errors = await start(page, 2);
  await choose(page, 'deck_lamp', '#ff1493');
  await clickCell(page, -1, 3);
  await clickCell(page, 14, 3);
  await expect.poll(async () => (await savedLights(page)).length).toBe(2);
  await page.locator('#dock-deck-up').click();
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await clickCell(page, -1, 2, 1);
  await expect.poll(async () => (await savedLights(page)).length).toBe(3);

  await choose(page, 'wall_light', '#00e5ff', '2', 'underwater');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 1/2');
  const p = await point(page, 6, 0, 0, UNDERWATER_LIGHT_PROFILE.y);
  await page.mouse.move(p.x, p.y);
  await expect.poll(() => page.evaluate(() => {
    const { scene } = (window as LightWindow).__lightProbe!, root = scene.getObjectByName('ship-renderer')!;
    const preview = root.getObjectByName('ship-preview')!.children.find(object => object.userData.lightPreview);
    return preview ? root.worldToLocal(preview.getWorldPosition(root.position.clone())).y : null;
  })).toBeCloseTo(UNDERWATER_LIGHT_PROFILE.y);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(4);
  const submerged = (await savedLights(page)).find(light => light.mount === 'underwater')!;
  expect(submerged).toMatchObject({ x: 6, y: 0, z: 0, style: 'wall_light', color: '#00e5ff', intensity: 2 });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await savedLights(page)).length).toBe(3);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(4);
  await choose(page, 'wall_light', '#9400ff');
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await savedLights(page)).find(light => light.mount === 'underwater')?.color).toBe('#9400ff');
  await page.reload();
  await page.waitForFunction(() => !!(window as LightWindow).__lightProbe);
  await expect.poll(() => page.evaluate(() => (window as LightWindow).__lightProbe!.scene.getObjectByName('ship-lights')!.children.length)).toBe(3);
  const fixture = await page.evaluate(() => {
    const { scene, camera } = (window as LightWindow).__lightProbe!, root = scene.getObjectByName('ship-renderer')!;
    const group = root.getObjectByName('ship-lights')!.children.find(object => object.userData.light.mount === 'underwater')!;
    const world = group.getWorldPosition(root.position.clone()), local = root.worldToLocal(world.clone()); world.project(camera);
    return { x: (world.x + 1) * innerWidth / 2, y: (1 - world.y) * innerHeight / 2, height: local.y };
  });
  expect(fixture.height).toBeCloseTo(UNDERWATER_LIGHT_PROFILE.y);
  await page.screenshot({ path: '.tmp/lights-exterior-review.png' });
  await choose(page, 'wall_light', undefined, undefined, 'underwater');
  await page.keyboard.down('Shift'); await page.mouse.click(fixture.x, fixture.y); await page.keyboard.up('Shift');
  await expect.poll(async () => (await savedLights(page)).length).toBe(3);
  await clickCell(page, 6, 0, 0, UNDERWATER_LIGHT_PROFILE.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(4);
  await page.locator('#dock-tool-demolish').click();
  await page.mouse.click(fixture.x, fixture.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(3);
  expect((await savedLights(page)).every(light => light.mount !== 'underwater')).toBe(true);
  expect(errors).toEqual([]);
});

test('underwater lamps illuminate the submerged hull in the rendered scene', async ({ page }) => {
  const errors = await start(page);
  await choose(page, 'wall_light', '#ffe6b3', '2', 'underwater');
  await clickCell(page, 6, 0, 0, UNDERWATER_LIGHT_PROFILE.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(1);
  await page.keyboard.press('Escape');
  const pixels = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as LightWindow).__lightProbe!, root = scene.getObjectByName('ship-renderer')!;
    const closeCamera = camera.clone() as THREE.OrthographicCamera;
    const target = root.localToWorld(root.position.clone().set(6, -0.5, -0.5));
    closeCamera.position.copy(target).add(root.position.clone().set(0, 0.3, -10)); closeCamera.lookAt(target);
    closeCamera.zoom = 6; closeCamera.updateProjectionMatrix(); closeCamera.updateMatrixWorld(true);
    const dock = scene.getObjectByName('pier-9-drydock')!, fixtures = root.getObjectByName('ship-lights')!;
    const water = scene.getObjectByName('ocean-surface')!;
    const visibility = [dock.visible, fixtures.visible, water.visible]; dock.visible = fixtures.visible = water.visible = false;
    const hull = root.getObjectByName('ship-hull')!.children.find(object =>
      (object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material?.color?.getHex() === 0xa54332) as THREE.Mesh;
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    (hull.material as THREE.MeshStandardMaterial).onBeforeCompile(shader as never, renderer);
    const atlas = (shader.uniforms as { shipLightAtlas: { value: THREE.DataTexture } }).shipLightAtlas.value;
    const data = atlas.image.data as Float32Array, copy = data.slice();
    const gl = renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    const read = () => {
      renderer.resetState(); renderer.render(scene, closeCamera);
      return [5.6, 5.8, 6.2, 6.4].map(x => {
        const p = root.localToWorld(root.position.clone().set(x, -0.61, -0.43)).project(closeCamera);
        const pixel = new Uint8Array(4);
        gl.readPixels(Math.floor((p.x + 1) * width / 2), Math.floor((p.y + 1) * height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return [...pixel];
      });
    };
    const lit = read(); data.fill(0); atlas.needsUpdate = true;
    const dark = read(); data.set(copy); atlas.needsUpdate = true;
    [dock.visible, fixtures.visible, water.visible] = visibility;
    return { lit, dark };
  });
  expect(pixels.lit.some((pixel, i) => pixel[0] - pixels.dark[i][0] > 15), JSON.stringify(pixels)).toBe(true);
  await page.screenshot({ path: '.tmp/lights-underwater-review.png' });
  expect(errors).toEqual([]);
});

test('submerged lamps diffuse through water at night and leave no glow during daylight', async ({ page }) => {
  const errors = await start(page, 1, true);
  await choose(page, 'wall_light', '#00e5ff', '2', 'underwater');
  await clickCell(page, 6, 0, 0, UNDERWATER_LIGHT_PROFILE.y);
  await expect.poll(async () => (await savedLights(page)).length).toBe(1);
  await page.keyboard.press('Escape');
  await page.locator('#btn-sail').click();
  await page.waitForFunction(() => {
    const water = (window as LightWindow).__lightProbe!.scene.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    return water.material.uniforms.uDrydock.value === 0;
  });
  await page.keyboard.press('Space');
  const pixels = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as LightWindow).__lightProbe!;
    const root = scene.getObjectByName('ship-renderer')!, fixtures = root.getObjectByName('ship-lights')!;
    const lamp = fixtures.children[0], origin = lamp.getWorldPosition(root.position.clone());
    const water = scene.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const field = water.material.uniforms.uUnderwaterLightField.value as THREE.DataTexture;
    const daylight = water.material.uniforms.uDaylight;
    const originalDaylight = daylight.value;
    const data = field.image.data as Float32Array, copy = data.slice();
    const gl = renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    const distances = [0.6, 1.5, 2.8, 5];
    const read = () => {
      renderer.resetState(); renderer.render(scene, camera);
      return distances.map(distance => {
        const p = origin.clone().set(origin.x, water.position.y, origin.z - distance).project(camera);
        const pixels = new Uint8Array(3 * 3 * 4);
        gl.readPixels(Math.floor((p.x + 1) * width / 2) - 1, Math.floor((p.y + 1) * height / 2) - 1,
          3, 3, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return [0, 1, 2].map(channel => Array.from({ length: 9 }, (_, i) => pixels[i * 4 + channel]).reduce((a, b) => a + b) / 9);
      });
    };
    daylight.value = 1;
    const dayLit = read(); data.fill(0); field.needsUpdate = true;
    const dayDark = read(); data.set(copy); field.needsUpdate = true;
    daylight.value = 0;
    const lit = read(); data.fill(0); field.needsUpdate = true;
    const dark = read(); data.set(copy); field.needsUpdate = true;
    daylight.value = originalDaylight;
    return { dayLit, dayDark, lit, dark, error: gl.getError() };
  });
  const gain = pixels.lit.map((pixel, i) => pixel[1] - pixels.dark[i][1]);
  expect(pixels.error).toBe(0);
  expect(pixels.dayLit.every((pixel, i) => pixel.every((channel, c) => Math.abs(channel - pixels.dayDark[i][c]) < 2)),
    JSON.stringify(pixels)).toBe(true);
  expect(gain[0], JSON.stringify(pixels)).toBeGreaterThan(30);
  expect(gain[1], JSON.stringify(pixels)).toBeGreaterThan(20);
  expect(gain[2], JSON.stringify(pixels)).toBeGreaterThan(3);
  expect(gain[0]).toBeGreaterThan(gain[2]);
  expect(Math.abs(gain[3])).toBeLessThan(2);
  await page.screenshot({ path: '.tmp/lights-water-diffusion-review.png' });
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
