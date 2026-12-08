import { expect, test } from '@playwright/test';
import type * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { DECK_PLATE_THICKNESS, deckShellOffsetX, SLANTED_WINDOW_RAKE } from '@/sim/DeckLayout';
import { deckElevation } from '@/systems/ThreeAssets';

type Probe = Window & { __THREE_DEVTOOLS__?: EventTarget; __deckFacade?: { scene: THREE.Scene; camera: THREE.OrthographicCamera } };

test('rear bulkheads keep rounded stern plates evenly stepped after saving and reloading', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const walls = [0, 1, 2].flatMap(z => Array.from({ length: 9 }, (_, y) =>
    ({ x: 0, y: y + 1, z, edge: 3, style: z === 0 ? 'slanted_tinted_glass' : 'window_wall' })));
  await page.addInitScript(save => {
    if (!sessionStorage.getItem('stern-facade-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save)); sessionStorage.setItem('stern-facade-seeded', 'yes');
    }
    const scope = window as Probe; scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer') && this.getRenderTarget() === null)
          scope.__deckFacade = { scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera };
        return render.call(this, scene, camera);
      };
    });
  }, { sim: { ...sim.exportSaveData(), vesselClassId: 'resort_liner', funds: 100000, rooms: [],
    hullWidth: 18, hullHeight: 11, deckCount: 4 }, walls, doors: [], stairs: [], bowGlazingVersion: 1 });
  const review = async () => {
    await page.waitForFunction(() => Boolean((window as Probe).__deckFacade));
    await page.locator('[data-mm-deck="3"]').click();
    await expect(page.locator('#dock-deck-num')).toHaveText('Deck 4/4');
    const sterns = await page.evaluate(levels => {
      const root = (window as Probe).__deckFacade!.scene.getObjectByName('ship-renderer')!;
      root.updateWorldMatrix(true, true);
      const inverse = root.matrixWorld.clone().invert(), minima = [Infinity, Infinity, Infinity];
      root.getObjectByName('ship-hull')!.traverse(object => {
        const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
        if (!mesh.isMesh || mesh.material?.color?.getHex() !== 0xd6c39d) return;
        const positions = mesh.geometry.getAttribute('position'), matrix = inverse.clone().multiply(mesh.matrixWorld);
        for (let i = 0; i < positions.count; i++) {
          const p = root.position.clone().fromBufferAttribute(positions, i).applyMatrix4(matrix);
          levels.forEach((level, z) => { if (p.y >= level.low - 0.00001 && p.y <= level.high + 0.00001)
            minima[z] = Math.min(minima[z], p.x); });
        }
      });
      return minima;
    }, [1, 2, 3].map(z => ({ low: deckElevation(z) - DECK_PLATE_THICKNESS, high: deckElevation(z) - 0.01 })));
    sterns.forEach((x, i) => expect(x).toBeCloseTo(-1.85 + deckShellOffsetX(i + 1), 5));
    expect(sterns[1] - sterns[0]).toBeCloseTo(0.5, 5);
    expect(sterns[2] - sterns[1]).toBeCloseTo(0.5, 5);
  };
  await page.goto('/'); await review();
  await page.reload(); await review();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  expect(saved.walls).toEqual(walls); expect(saved.sim.funds).toBe(100000);
  expect(errors).toEqual([]);
});

for (const finish of ['round', 'glass', 'solid', 'straight_glass'] as const) test(`browser: ${finish} deck edges fit their facade and persist on reload`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const walls = finish === 'round' ? [] : [0, 1].flatMap(z => {
    const width = 12 - z;
    return [...Array.from({ length: 6 }, (_, y) => ({ x: width - 1, y, z, edge: 1,
      style: finish === 'straight_glass' ? 'slanted_tinted_glass' : finish === 'glass' ? 'slanted_glass' : 'slanted_solid' })),
    ...(finish === 'straight_glass' ? [] : Array.from({ length: width }, (_, x) => [0, 5].map(y => ({ x, y, z, edge: y ? 2 : 0,
      style: finish === 'glass' ? 'glass' : 'solid' }))).flat())];
  });
  await page.addInitScript(save => {
    if (!sessionStorage.getItem('deck-facade-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save)); sessionStorage.setItem('deck-facade-seeded', 'yes');
    }
    const scope = window as Probe, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__deckFacade = { scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera };
        render.call(this, scene, camera);
      };
    });
  }, { sim: { ...sim.exportSaveData(), funds: 100000, rooms: [], timeOfDay: finish === 'straight_glass' ? 0 : 12, hullWidth: 10, hullHeight: 6, deckCount: 3 },
    walls, doors: [], stairs: [], bowGlazingVersion: 1 });
  const review = async () => {
    await page.waitForFunction(() => Boolean((window as Probe).__deckFacade));
    await page.keyboard.press('e'); await page.keyboard.press('e'); await page.keyboard.press('Space');
    await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
    return page.evaluate(({ levels }) => {
      const { scene } = (window as Probe).__deckFacade!, root = scene.getObjectByName('ship-renderer')!;
      root.updateWorldMatrix(true, true);
      const inverse = root.matrixWorld.clone().invert(), maxima = [-Infinity, -Infinity], tips = [[false, false], [false, false]];
      root.getObjectByName('ship-hull')!.traverse(object => {
        const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
        if (!mesh.isMesh || Array.isArray(mesh.material) || mesh.material.color?.getHex() !== 0xd6c39d) return;
        const positions = mesh.geometry.getAttribute('position'), matrix = inverse.clone().multiply(mesh.matrixWorld);
        for (let i = 0; i < positions.count; i++) {
          const p = root.position.clone().fromBufferAttribute(positions, i).applyMatrix4(matrix);
          for (let z = 0; z < 2; z++) if (p.y >= levels[z].low - 0.00001 && p.y <= levels[z].high + 0.00001) {
            maxima[z] = Math.max(maxima[z], p.x);
            if (p.x > levels[z].front - 0.06) {
              if (p.z < -0.49) tips[z][0] = true;
              if (p.z > 5.49) tips[z][1] = true;
            }
          }
        }
      });
      return { maxima, tips };
    }, { levels: [1, 2].map(z => ({ low: deckElevation(z) - DECK_PLATE_THICKNESS, high: deckElevation(z) - 0.01,
      front: 12 - (z - 1) - 0.5 + deckShellOffsetX(z - 1) - SLANTED_WINDOW_RAKE })) });
  };
  await page.goto('/');
  const result = await review(), { maxima } = result;
  for (const z of [1, 2]) {
    expect(Number.isFinite(maxima[z - 1])).toBe(true);
    if (finish === 'round') expect(maxima[z - 1]).toBeCloseTo(12 - z - 0.5 + deckShellOffsetX(z), 5);
    else expect(maxima[z - 1]).toBeLessThanOrEqual(12 - (z - 1) - 0.5 + deckShellOffsetX(z - 1) - SLANTED_WINDOW_RAKE + (finish === 'solid' ? 0.06 : 0.025) + 0.00001);
  }
  if (finish === 'straight_glass') expect(result.tips).toEqual([[true, true], [true, true]]);
  await page.evaluate(() => {
    const { scene, camera } = (window as Probe).__deckFacade!;
    const target = scene.position.clone().set(10.5, 1.9, 4.4); scene.getObjectByName('ship-renderer')!.localToWorld(target);
    camera.position.copy(target).add(scene.position.clone().set(8, 5, 10)); camera.lookAt(target);
    camera.zoom = 4.2; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: `.tmp/fitted-deck-${finish}.png` });
  await page.reload(); expect(await review()).toEqual(result);
  expect(errors).toEqual([]);
});
