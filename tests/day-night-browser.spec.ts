import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';
import type { DayNightState } from '@/sim/DayNightCycle';

type SolarWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __solarProbe?: { scene: THREE.Scene; renderer: THREE.WebGLRenderer; camera: THREE.Camera };
  __solarSky?: THREE.WebGLCubeRenderTarget;
};

async function start(page: Page, length = 'day_trip'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(length => {
    const scope = window as SolarWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const setTarget = renderer.setRenderTarget;
      renderer.setRenderTarget = function (target, ...args) {
        const sky = target as THREE.WebGLCubeRenderTarget | null;
        if (sky?.isWebGLCubeRenderTarget && sky.texture.name === 'ocean-sky') scope.__solarSky = sky;
        return setTarget.call(this, target, ...args);
      };
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ocean-surface') && this.getRenderTarget() === null)
          scope.__solarProbe = { scene: scene as THREE.Scene, renderer, camera };
        return render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('solar-seeded')) {
      const room = (id: number, typeId: string, x: number, y: number) => ({ id: `room-${id}`, code: `1${id}`, typeId, x, y, z: 0,
        cells: [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 }], cleanliness: 100, broken: false });
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: { v: 1, funds: 100000, timeOfDay: 12,
        hullWidth: 10, hullHeight: 6, deckCount: 1, vesselClassId: 'coastal_bucket', reputation: 150,
        selectedCruiseLength: length, unlockedTech: ['unlock_pool'], rooms: [room(1, 'bunk', 0, 1), room(2, 'swimming_pool', 5, 2)] },
        walls: [], doors: [], stairs: [], bowGlazingVersion: 1 }));
      sessionStorage.setItem('solar-seeded', 'yes');
    }
    // Apply after the previous page's unload autosave has finished.
    const requestedHour = sessionStorage.getItem('solar-hour');
    if (requestedHour !== null) {
      const save = JSON.parse(localStorage.getItem('mega_cruise_save_v2')!);
      save.sim.timeOfDay = Number(requestedHour);
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
      sessionStorage.removeItem('solar-hour');
    }
  }, length);
  await page.goto('/');
  await page.waitForFunction(() => (window as SolarWindow).__solarProbe?.scene.userData.dayNight);
  return errors;
}

async function state(page: Page) {
  return page.evaluate(() => {
    const { scene, camera, renderer } = (window as SolarWindow).__solarProbe!;
    const solar = scene.userData.dayNight as DayNightState;
    const water = scene.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const pools: { daylight: number; direction: number[] }[] = [];
    scene.traverseVisible(object => {
      const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
      if (mesh.material?.userData.ocean?.sharedSpectrum) pools.push({ daylight: mesh.material.uniforms.uDaylight.value,
        direction: mesh.material.uniforms.uSunDirection.value.toArray() });
    });
    renderer.render(scene, camera);
    const gl = renderer.getContext(), pixels = new Uint8Array(200 * 80 * 4);
    gl.readPixels(900, 100, 200, 80, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let brightness = 0;
    for (let i = 0; i < pixels.length; i += 4) brightness += pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
    // Read the rendered HDR sky, including the overhead disc and the opposite, below-horizon face.
    const half = (value: number) => {
      const sign = value & 0x8000 ? -1 : 1, exponent = value >> 10 & 31, mantissa = value & 1023;
      return sign * (exponent ? 2 ** (exponent - 15) * (1 + mantissa / 1024) : 2 ** -14 * mantissa / 1024);
    };
    const sky = (window as SolarWindow).__solarSky!;
    const skyHighlights = [2, 3].map(face => {
      const size = 16, data = new Uint16Array(size * size * 4);
      renderer.readRenderTargetPixels(sky, sky.width / 2 - size / 2, sky.height / 2 - size / 2, size, size, data, face);
      let disc = 0, background = 0, discPixels = 0, backgroundPixels = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const light = half(data[i]) * 0.2126 + half(data[i + 1]) * 0.7152 + half(data[i + 2]) * 0.0722;
        if (x >= 7 && x <= 8 && y >= 7 && y <= 8) { disc += light; discPixels++; }
        else if (x < 4 || x > 11 || y < 4 || y > 11) { background += light; backgroundPixels++; }
      }
      return { disc: disc / discPixels, background: background / backgroundPixels };
    });
    return { ...solar, waterDaylight: water.material.uniforms.uDaylight.value as number,
      waterDirection: water.material.uniforms.uSunDirection.value.toArray() as number[], pools,
      background: (scene.background as THREE.CubeTexture).name,
      sun: (scene.getObjectByName('environment-sun') as THREE.DirectionalLight).intensity,
      brightness: brightness / 16000, skyHighlights, glError: gl.getError() };
  });
}

test('dock sky, shadows, ocean, and pools change together from daylight through sunset to night', async ({ page }, testInfo) => {
  const errors = await start(page), samples = [];
  for (const [name, hour] of [['day', 12], ['sunset', 18], ['night', 0], ['dawn', 6]] as const) {
    if (name !== 'day') {
      await page.evaluate(hour => sessionStorage.setItem('solar-hour', String(hour)), hour);
      await page.reload();
      await page.waitForFunction(() => (window as SolarWindow).__solarProbe?.scene.userData.dayNight);
    }
    await page.keyboard.press('Space');
    const sample = await state(page);
    expect(sample.background).toBe('ocean-sky');
    expect(sample.waterDaylight).toBe(sample.daylight);
    expect(sample.waterDirection).toEqual(sample.sunDirection);
    expect(sample.pools.length).toBeGreaterThan(0);
    for (const pool of sample.pools) {
      expect(pool.daylight).toBe(sample.daylight);
      expect(pool.direction).toEqual(sample.sunDirection);
    }
    expect(sample.glError).toBe(0);
    samples.push(sample);
    await page.screenshot({ path: testInfo.outputPath(`dock-${name}.png`) });
  }
  await testInfo.attach('solar-samples', { body: JSON.stringify(samples, null, 2), contentType: 'application/json' });
  expect(samples[0].sun).toBeGreaterThan(3);
  expect(samples[0].skyHighlights[0].disc).toBeGreaterThan(samples[0].skyHighlights[0].background + 0.25);
  expect(samples[1].twilight).toBeGreaterThan(0.9);
  expect(samples[2].sun).toBe(0);
  expect(samples[2].night).toBe(1);
  expect(samples[2].skyHighlights[0].disc).toBeGreaterThan(samples[2].skyHighlights[0].background + 0.25);
  expect(samples[2].skyHighlights[1].disc).toBeLessThan(samples[2].skyHighlights[1].background + 0.01);
  expect(samples[2].brightness).toBeLessThan(samples[0].brightness * 0.7);
  expect(errors).toEqual([]);
});

test('sailing uses the voyage clock and pause holds lighting still', async ({ page }) => {
  const errors = await start(page);
  await page.locator('#btn-sail').click();
  await expect.poll(async () => (await state(page)).hour).toBeLessThan(10);
  await page.locator('#btn-speed-0').click();
  const paused = await state(page);
  await page.waitForTimeout(500);
  expect((await state(page)).hour).toBe(paused.hour);
  await page.locator('#btn-speed-2').click();
  await expect.poll(async () => (await state(page)).hour).toBeGreaterThan(paused.hour + 0.3);
  expect(errors).toEqual([]);
});

test('a complete two-day cruise renders a night at sea and returns to a sunset harbor', async ({ page }, testInfo) => {
  test.setTimeout(100000);
  const errors = await start(page, 'weekend');
  await page.locator('#btn-sail').click();
  await page.locator('#btn-speed-2').click();
  let sawNight = false;
  await expect(async () => {
    const choice = page.locator('#modal-overlay [data-choice-id]:enabled').first();
    if (await choice.isVisible()) await choice.click();
    const solar = await state(page);
    if (!sawNight && solar.night === 1) {
      sawNight = true;
      expect(solar.sun).toBe(0);
      expect(solar.waterDaylight).toBe(0);
      await page.screenshot({ path: testInfo.outputPath('cruise-night.png') });
    }
    await expect(page.locator('#btn-return-drydock')).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 75000, intervals: [250] });
  expect(sawNight).toBe(true);
  await page.keyboard.press('Space');
  const arrival = await state(page);
  expect(arrival.hour).toBeGreaterThanOrEqual(18);
  expect(arrival.hour).toBeLessThan(18.5);
  expect(arrival.twilight).toBeGreaterThan(0.8);
  await page.screenshot({ path: testInfo.outputPath('harbor-sunset.png') });
  expect(errors).toEqual([]);
});
