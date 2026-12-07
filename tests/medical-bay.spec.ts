import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import type { RoomInstance } from '@/sim/types';
import { planRoomProps, type WallEdge } from '@/systems/FurnitureOrientation';
import { RoomModels } from '@/systems/RoomModels';
import { DECK_CLEAR_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';

function simulation(): GameSim {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, reputation: 55,
    unlockedTech: ['unlock_medbay'], completedMilestones: sim.getSnapshot().milestones.map(m => m.id) });
  return sim;
}

const rectangle = (w: number, h: number) => Array.from({ length: w * h }, (_, i) => ({ x: 2 + i % w, y: 1 + Math.floor(i / w) }));

test('medical bays reject one-space construction and paste, and accept two spaces in either direction', () => {
  const sim = simulation(), before = sim.getSnapshot();
  expect(sim.isRoomUnlocked('medbay')).toBe(true);
  expect(sim.placeRoom('medbay', 2, 1, 0)).toEqual({ ok: false, message: 'Medical Bay requires at least 2 cells.' });
  expect(sim.placeRoomCells('medbay', [{ x: 2, y: 1 }], 0).ok).toBe(false);
  expect(sim.getSnapshot().rooms).toEqual(before.rooms);
  expect(sim.getSnapshot().funds).toBe(before.funds);
  for (const [w, h] of [[2, 1], [1, 2]]) {
    const next = simulation();
    expect(next.placeZoneRect('medbay', 2, 1, 2 + w - 1, h, 0)).toEqual({ ok: true });
    expect(next.getRoomAt(2, 1, 0)!.cells).toHaveLength(2);
    expect(next.getSnapshot().funds).toBe(before.funds - ROOM_CATALOG.medbay.cost - ROOM_CATALOG.medbay.costPerCell);
  }
});

test('every bay reserves exactly one nursing desk and separate beds, including two-space doorways', () => {
  for (const [w, h] of [[2, 1], [1, 2], [2, 2], [3, 3]]) {
    const cells = rectangle(w, h);
    for (const doors of [() => [], (_: unknown, i: number) => i === 0 ? [0] : [], () => [2]] as const) {
      const plan = planRoomProps('medbay', cells, (c, i) => doors(c, i) as WallEdge[], 'clinic');
      expect(plan.filter(slot => slot.variant === 'nurse_station')).toHaveLength(1);
      expect(plan.filter(slot => slot.variant === 'medical_bed').length).toBeGreaterThanOrEqual(1);
      expect(new Set(plan.map(slot => `${slot.cell.x},${slot.cell.y}`)).size).toBe(plan.length);
      expect(planRoomProps('medbay', [...cells].reverse(), c => {
        const i = cells.findIndex(other => other.x === c.x && other.y === c.y);
        return doors(c, i) as WallEdge[];
      }, 'clinic').map(slot => [slot.cell, slot.variant, slot.rotation]))
        .toEqual(plan.map(slot => [slot.cell, slot.variant, slot.rotation]));
    }
  }
  const cells = rectangle(3, 2);
  const plan = planRoomProps('medbay', cells, (_, i) => i === 0 ? [0] : [], 'door-clear-clinic');
  expect(plan.some(slot => slot.cellIndex === 0)).toBe(false);
  expect(plan[0].cell).toEqual({ x: 3, y: 1 });
});

test('nursing desks and beds remain separate and fit inside one square at every rotation', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const variant of ['nurse_station', 'medical_bed'] as const) for (const rotation of [0, 1, 2, 3] as const) {
      const group = new THREE.Group();
      models.build('medbay', group, 2, 3, rotation, variant);
      const bounds = new THREE.Box3().setFromObject(group, true);
      expect(bounds.min.x).toBeGreaterThan(1.51); expect(bounds.max.x).toBeLessThan(2.49);
      expect(bounds.min.z).toBeGreaterThan(2.51); expect(bounds.max.z).toBeLessThan(3.49);
      expect(bounds.max.y).toBeLessThan(DECK_CLEAR_HEIGHT - 0.02);
      expect(Boolean(group.getObjectByName('medical-treatment-bed'))).toBe(variant === 'medical_bed');
      expect(Boolean(group.getObjectByName('medical-nursing-desk'))).toBe(variant === 'nurse_station');
      assets.clear(group);
    }
  } finally { assets.dispose(); }
});

test('expansion, independent rotation, copy and reload retain one nurse station and add beds', () => {
  const sim = simulation();
  expect(sim.placeZoneRect('medbay', 2, 1, 3, 1, 0).ok).toBe(true);
  expect(sim.placeRoom('medbay', 4, 1, 0).ok).toBe(true);
  const room = sim.getRoomAt(2, 1, 0)!;
  const plan = () => planRoomProps('medbay', room.cells, () => [], 'medbay');
  expect(plan().map(slot => slot.variant)).toEqual(['nurse_station', 'medical_bed', 'medical_bed']);
  expect(sim.rotateFurniture(room.id, 2, 1).ok).toBe(true);
  expect(plan().map(slot => slot.variant)).toEqual(['nurse_station', 'medical_bed', 'medical_bed']);
  const saved = sim.exportSaveData(), restored = simulation();
  expect(restored.importSaveData(JSON.parse(JSON.stringify(saved)))).toBe(true);
  expect(restored.getRoomAt(2, 1, 0)).toEqual(room);
  expect(restored.placeRoomCells('medbay', room.cells.map(cell => ({ ...cell, y: cell.y + 2 })), 0).ok).toBe(true);
  expect(restored.getSnapshot().rooms).toHaveLength(2);
  for (const bay of restored.getSnapshot().rooms) {
    expect(planRoomProps('medbay', bay.cells, () => [], 'medbay').filter(slot => slot.variant === 'nurse_station')).toHaveLength(1);
  }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __medicalProbe?: { scene: THREE.Scene; camera: THREE.Camera } };

test('live medical bay rejects a single space, builds a nursing desk and bed, and keeps both after reload', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()); });
  const sim = simulation();
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-agents')) scope.__medicalProbe = { scene: scene as THREE.Scene, camera };
        render.call(this, scene, camera);
      };
    });
    if (sessionStorage.getItem('medical-seeded')) return;
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [],
      bowGlazingVersion: 1, deckGrowthVersion: 1, sternBalconyVersion: 4, sternBalconyRows: 1 }));
    sessionStorage.setItem('medical-seeded', 'yes');
  }, sim.exportSaveData());
  const rooms = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms as RoomInstance[]);
  const counts = () => page.evaluate(() => {
    const deck = (window as ProbeWindow).__medicalProbe!.scene.getObjectByName('deck-rooms-0')!;
    return { nurses: deck.getObjectsByProperty('name', 'medical-nurse-station').length,
      beds: deck.getObjectsByProperty('name', 'medical-treatment-station').length };
  });
  const project = (x: number, z: number) => page.evaluate(({ x, z }) => {
    const { scene, camera } = (window as ProbeWindow).__medicalProbe!;
    const point = scene.getObjectByName('ship-renderer')!.localToWorld(camera.position.clone().set(x, 0.918, z)).project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
  }, { x, z });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__medicalProbe));
  await page.locator('[data-bottom-menu="ops"]').click();
  const card = page.locator('[data-build-room="medbay"]');
  await expect(card).toContainText('2 spaces minimum'); await expect(card).toContainText('1 nurse\'s station + 1 bed');
  await expect(card.locator('.price')).toHaveText('$3000');
  await card.click();
  const a = await project(2, 1), b = await project(3, 1);
  await page.mouse.click(a.x, a.y);
  expect(await rooms()).toHaveLength(0);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await rooms())[0]?.cells.length).toBe(2);
  await expect.poll(counts).toEqual({ nurses: 1, beds: 1 });
  await page.locator('#dock-tool-select').click();
  await page.mouse.click(a.x, a.y); await page.keyboard.press('r');
  await expect.poll(async () => (await rooms())[0]?.cells.find(c => c.x === 2)?.rotation).toBe(1);
  const before = await rooms();
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__medicalProbe?.scene.getObjectByName('deck-rooms-0')));
  expect(await rooms()).toEqual(before);
  expect(await counts()).toEqual({ nurses: 1, beds: 1 });
  await page.screenshot({ path: testInfo.outputPath('medical-bay-two-spaces.png') });
  expect(errors).toEqual([]);
});
