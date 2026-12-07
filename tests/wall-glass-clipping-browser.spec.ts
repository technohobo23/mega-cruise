import { expect, test, type Page } from '@playwright/test';
import type * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import type { SavedWallSegment } from '@/core/DeckManager';
import { deckEdgeRemainder } from '@/sim/DeckLayout';
import { WINDOW_BASE_Y, WINDOW_RAKE, WINDOW_TOP_Y } from '@/systems/WallPanels';

type ProbeWindow = Window & { __wallProbe?: { scene: THREE.Object3D; camera: THREE.OrthographicCamera };
  __THREE_DEVTOOLS__?: EventTarget };

async function checkWalls(page: Page, z: number, walls: SavedWallSegment[]) {
  const distances = await page.evaluate(({ z, walls, offset, slope, base }) => {
    const { scene } = (window as ProbeWindow).__wallProbe!;
    const level = scene.getObjectByName(`deck-walls-${z}`)!;
    level.updateWorldMatrix(true, true);
    const glass = walls.filter(wall => wall.z === z && wall.style?.startsWith('slanted_'));
    const results = glass.map(() => ({ count: 0, max: -Infinity }));
    level.traverse(node => {
      const mesh = node as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      if (!mesh.isMesh || ![0xe7e4d7, 0xe7e3cf, 0x567875, 0xd3b87b].includes(mesh.material.color?.getHex())) return;
      const position = mesh.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const point = level.worldToLocal(mesh.localToWorld(mesh.position.clone().fromBufferAttribute(position, i)));
        // Each partition has a separate location around the perimeter.
        const index = glass.findIndex(panel => Math.abs(point.x - panel.x) < 0.6 && Math.abs(point.z - panel.y) < 0.6);
        if (index < 0) throw new Error(`Unexpected partition vertex: ${point.toArray()}`);
        const panel = glass[index], nx = [0, 1, 0, -1][panel.edge], nz = [-1, 0, 1, 0][panel.edge];
        const distance = (nx * (point.x - panel.x - offset - nx * 0.5)
          + nz * (point.z - panel.y - nz * 0.5) + slope * (point.y - base)) / Math.hypot(1, slope);
        results[index].count++;
        results[index].max = Math.max(results[index].max, distance);
      }
    });
    return results;
  }, { z, walls, offset: deckEdgeRemainder(z), slope: WINDOW_RAKE / (WINDOW_TOP_Y - WINDOW_BASE_Y), base: WINDOW_BASE_Y });
  expect(distances).toHaveLength(4);
  for (const result of distances) {
    expect(result.count).toBeGreaterThan(0);
    expect(result.max).toBeLessThanOrEqual(-0.0075);
  }
}

test('browser: saved partitions and door frames stay behind glass across decks and reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /mergeGeometries|WebGL|Shader Error/.test(message.text())) errors.push(message.text());
  });
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const walls: SavedWallSegment[] = [], doors: SavedWallSegment[] = [];
  for (const z of [0, 1, 2]) {
    const width = 14 - z;
    const panels: SavedWallSegment[] = [
      { x: 4, y: 0, edge: 0, z, style: 'slanted_glass' },
      { x: width - 1, y: 3, edge: 1, z, style: 'slanted_tinted_glass' },
      { x: 5, y: 7, edge: 2, z, style: 'slanted_tinted_glass' },
      { x: 0, y: 4, edge: 3, z, style: 'slanted_glass' },
    ];
    walls.push(...panels);
    for (const panel of panels) {
      const partition = { ...panel, edge: (panel.edge % 2 === 0 ? 1 : 2) as 1 | 2, style: 'solid' as const };
      if (panel.edge === 1) doors.push(partition);
      else walls.push(partition);
    }
  }
  await page.addInitScript(save => {
    if (!sessionStorage.getItem('wall-test-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
      sessionStorage.setItem('wall-test-seeded', 'yes');
    }
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__wallProbe = { scene, camera: camera as THREE.OrthographicCamera };
        render.call(this, scene, camera);
      };
    });
  }, { sim: { ...sim.exportSaveData(), funds: 100_000, rooms: [], hullWidth: 12, hullHeight: 8,
    deckCount: 3, vesselClassId: 'party_ferry' }, walls, doors, stairs: [], bowGlazingVersion: 1, deckGrowthVersion: 1 });
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__wallProbe));
  for (const z of [0, 1, 2]) {
    if (z) await page.keyboard.press('e');
    await expect(page.locator('#dock-deck-num')).toHaveText(`Deck ${z + 1}/3`);
    await checkWalls(page, z, walls);
  }
  await page.keyboard.press('q');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  await checkWalls(page, 1, walls);
  await page.mouse.move(1400, 180);
  await page.screenshot({ path: 'test-results/wall-glass-fixed.png' });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__wallProbe));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  await checkWalls(page, 1, walls);
  const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  expect(restored.walls).toEqual(saved.walls);
  expect(restored.doors).toEqual(saved.doors);
  expect(errors).toEqual([]);
});
