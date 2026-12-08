import { test, expect, Page } from '@playwright/test';
import * as THREE from 'three';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { createDrydockLayout } from '@/systems/DrydockLayout';
import { bowLength } from '@/systems/ShipHull';
import { DECK_CLEAR_HEIGHT, DECK_HEIGHT, DECK_PLATE_THICKNESS, deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import type { WallStyle } from '@/core/DeckManager';
import type { PlacementRotation } from '@/sim/types';

const STORAGE_KEY = 'mega_cruise_save_v2';
type Cell = { x: number; y: number; rotation?: number };
type SavedRoom = { id: string; code: string; typeId: string; rotation?: number; x: number; y: number; z: number; cells: Cell[]; cleanliness: number; broken: boolean };
type SavedStair = { x: number; y: number; z: number; graphic: 'column' | 'up_down' | 'up' | 'down'; rotation?: PlacementRotation };
type SavedGame = { sim: { v: number; funds: number; rooms: SavedRoom[]; staff?: unknown[]; hullWidth: number; hullHeight: number; deckCount: number; [key: string]: unknown }; walls: { x: number; y: number; z: number; edge: number; style?: WallStyle; bowWindow?: boolean }[]; doors: { x: number; y: number; z: number; edge: number }[]; stairs?: SavedStair[]; bowGlazingVersion?: number };
type ProbedWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __shipProbe?: { scene: THREE.Object3D; camera: THREE.Camera };
};

/** World-space fixtures are projected independently of the input implementation. */
function project(page: Page, x: number, y: number, w = 10, h = 6, deck = 0, azimuth = Math.PI * 3 / 4, zoom = 1.35): Cell {
  const viewport = page.viewportSize()!;
  const bowTip = w + Math.max(7.4, h * 0.65);
  const span = Math.max(22, bowTip + 1.85 + h);
  const aspect = viewport.width / viewport.height;
  const camera = new THREE.OrthographicCamera(-span * aspect / 2, span * aspect / 2, span / 2, -span / 2, 0.1, 180);
  const target = new THREE.Vector3((bowTip - 1.85) / 2, deck * DECK_HEIGHT * 0.75, (h - 1) / 2);
  const polar = 68 * Math.PI / 180;
  camera.position.set(target.x + 40 * Math.sin(polar) * Math.sin(azimuth), target.y + 40 * Math.cos(polar), target.z + 40 * Math.sin(polar) * Math.cos(azimuth));
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const point = new THREE.Vector3(x + deckOffsetX(deck), deckElevation(deck), y).project(camera);
  return { x: (point.x + 1) * viewport.width / 2, y: (1 - point.y) * viewport.height / 2 };
}

async function drag(page: Page, from: Cell, to: Cell): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

async function saved(page: Page): Promise<SavedGame | null> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), STORAGE_KEY);
}

async function zone(page: Page, category: string, type: string, x: number, y: number, nx = x, ny = y): Promise<void> {
  await page.locator(`[data-bottom-menu="${category}"]`).click();
  await page.locator(`[data-build-room="${type}"]`).click();
  await drag(page, project(page, x, y), project(page, nx, ny));
}

async function seed(page: Page, save: SavedGame): Promise<void> {
  await page.addInitScript(({ key, data }) => {
    if (sessionStorage.getItem('test-seeded')) return;
    localStorage.setItem(key, JSON.stringify(data));
    sessionStorage.setItem('test-seeded', 'yes');
  }, { key: STORAGE_KEY, data: save });
}

function room(id: number, typeId: string, x: number, y: number, z = 0, width = 2, height = 2): SavedRoom {
  const cells: Cell[] = [];
  for (let dx = 0; dx < width; dx++) for (let dy = 0; dy < height; dy++) cells.push({ x: x + dx, y: y + dy });
  return { id: `room-${id}`, code: `${z + 1}${String.fromCharCode(64 + id)}`, typeId, x, y, z, cells, cleanliness: 100, broken: false };
}

function starterSave(): SavedGame {
  return {
    sim: { v: 1, funds: 100_000, hullWidth: 10, hullHeight: 6, deckCount: 1, vesselClassId: 'coastal_bucket', nextRoomSeq: 10,
      rooms: [room(1, 'bunk', 0, 1), room(2, 'staff_cabin', 3, 4), room(3, 'snack', 4, 1), room(4, 'toilet', 8, 1, 0, 1, 2)] },
    walls: [], doors: [], stairs: [], bowGlazingVersion: 1,
  };
}



test('renders Three.js, zones rooms, inspects and saves the playable layout across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()); });
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(1);
  // A new game starts with a blank deck and no automatic bow glazing.
  await expect.poll(async () => (await saved(page))?.walls).toEqual([]);
  await zone(page, 'cabins', 'bunk', 0, 1, 1, 2);
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(1);
  await zone(page, 'cabins', 'staff_cabin', 3, 4, 4, 5);
  await zone(page, 'food', 'snack', 4, 1, 5, 2);
  await zone(page, 'ops', 'toilet', 8, 1, 8, 2);
  await zone(page, 'fun', 'slots', 7, 4, 8, 5);
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(5);
  const layout = await saved(page);
  await page.locator('#dock-tool-select').click();
  const p = project(page, 0, 1);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))?.sim.rooms).toEqual(layout?.sim.rooms);
  await expect(page.locator('#top-funds')).toHaveText(`$${layout!.sim.funds.toLocaleString('en-US')}`);
  await expect(page.locator('#btn-sail')).toBeEnabled();
  await page.locator('#dock-tool-demolish').click();
  await drag(page, project(page, 0, 1), project(page, 1, 2));
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(4);
  expect((await saved(page))?.sim.rooms.some((room) => room.id === 'room-1')).toBe(false);
  expect(errors).toEqual([]);
});

test('wall and door tools preserve edges; demolish and pointer cancellation work in 3D', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="solid"]').click();
  const a = project(page, 2, 1.53);
  const b = project(page, 4, 1.53);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((w) => w.y === 1 && w.edge === 2 || w.y === 2 && w.edge === 0).length).toBe(3);
  await page.locator('#dock-tool-door').click();
  const middle = project(page, 3, 1.53);
  await page.mouse.click(middle.x, middle.y);
  await expect.poll(async () => (await saved(page))?.doors.length).toBe(1);
  await page.locator('#dock-tool-demolish').click();
  await page.mouse.click(middle.x, middle.y);
  await expect.poll(async () => (await saved(page))?.doors.length).toBe(0);
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const start = project(page, 6, 3);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.locator('canvas').dispatchEvent('pointercancel');
  await page.mouse.up();
  expect((await saved(page))?.sim.rooms).toHaveLength(0);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))?.walls.length).toBeGreaterThan(0);
});

test('Walls submenu builds, replaces, saves, and clears full glass, slanted panels, and window walls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-wall').click();
  await expect(page.locator('[data-build-wall]')).toHaveCount(7);
  await expect(page.locator('[data-build-wall="glass"] strong')).toHaveText('Full Glass');
  await expect(page.locator('[data-build-wall="window_wall"] strong')).toHaveText('Tinted Glass Wall');
  await expect(page.locator('[data-build-wall="untinted_window_wall"] strong')).toHaveText('Untinted Glass Wall');
  await expect(page.locator('[data-build-wall="tinted_glass"] strong')).toHaveText('Tinted Full Glass');
  await page.screenshot({ path: 'test-results/wall-panel-menu.png' });
  await page.locator('[data-build-wall="glass"]').click();
  await expect(page.locator('#bottom-drawer')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#active-tool-text')).toContainText('Full Glass');
  const start = project(page, 2, 1.53), end = project(page, 4, 1.53);
  await page.mouse.click(start.x, start.y);
  await page.mouse.click(end.x, end.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => wall.style === 'glass').length).toBe(3);
  // Paint a different panel over an existing run without creating duplicate barriers.
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="slanted_glass"]').click();
  await page.mouse.click(start.x, start.y);
  await page.mouse.click(end.x, end.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => wall.style === 'slanted_glass').length).toBe(3);
  expect((await saved(page))!.walls.filter((wall) => !wall.bowWindow)).toHaveLength(3);
  await page.screenshot({ path: 'test-results/slanted-glass-panels.png' });
  for (const style of ['tinted_glass', 'slanted_tinted_glass']) {
    await page.locator('#dock-tool-wall').click();
    await page.locator(`[data-build-wall="${style}"]`).click();
    await page.mouse.click(start.x, start.y);
    await page.mouse.click(end.x, end.y);
    await expect.poll(async () => (await saved(page))?.walls.filter((wall) => !wall.bowWindow && wall.style === style).length).toBe(3);
  }
  await page.screenshot({ path: 'test-results/tinted-slanted-glass-panels.png' });
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="window_wall"]').click();
  await expect(page.locator('#active-tool-text')).toContainText('Glass Wall');
  await page.mouse.click(start.x, start.y);
  await page.mouse.click(end.x, end.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => !wall.bowWindow && wall.style === 'window_wall').length).toBe(3);
  await page.screenshot({ path: 'test-results/window-wall-panels.png' });
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))!.walls.filter((wall) => !wall.bowWindow).every((wall) => wall.style === 'window_wall')).toBe(true);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="untinted_window_wall"]').click();
  await expect(page.locator('#active-tool-text')).toContainText('Untinted Glass Wall');
  await page.mouse.click(start.x, start.y);
  await page.mouse.click(end.x, end.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => !wall.bowWindow && wall.style === 'untinted_window_wall').length).toBe(3);
  await page.screenshot({ path: 'test-results/untinted-window-wall-panels.png' });
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))!.walls.filter((wall) => !wall.bowWindow).every((wall) => wall.style === 'untinted_window_wall')).toBe(true);
  await page.locator('#dock-tool-demolish').click();
  const middle = project(page, 3, 1.53);
  await page.mouse.click(middle.x, middle.y);
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => !wall.bowWindow).length).toBe(2);
  expect(errors).toEqual([]);
});

test('existing framed glass saves become tinted and the new untinted finish survives replacement and reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const initial = starterSave();
  initial.sim.rooms = [];
  initial.walls = [{ x: 2, y: 2, edge: 0, z: 0, style: 'window_wall' }];
  await seed(page, initial);
  await page.addInitScript(() => {
    const scope = window as ProbedWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  const finishes = () => page.evaluate(() => {
    const result: { color: number; opacity: number }[] = [];
    (window as ProbedWindow).__shipProbe!.scene.getObjectByName('ship-walls')!.traverse(object => {
      const material = (object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (material?.transparent) result.push({ color: material.color.getHex(), opacity: material.opacity });
    });
    return result;
  });
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  await expect.poll(finishes).toEqual([{ color: 0x294d60, opacity: 0.72 }]);
  expect((await saved(page))!.walls).toEqual(initial.walls);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="untinted_window_wall"]').click();
  const point = project(page, 2, 1.53);
  await page.mouse.click(point.x, point.y);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))!.walls[0].style).toBe('untinted_window_wall');
  await expect.poll(finishes).toEqual([{ color: 0x8ccbd6, opacity: 0.24 }]);
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  await expect.poll(finishes).toEqual([{ color: 0x8ccbd6, opacity: 0.24 }]);
  expect((await saved(page))!.walls).toEqual([{ ...initial.walls[0], style: 'untinted_window_wall' }]);
  expect(errors).toEqual([]);
});

test('placed walls trim behind slanted glass and restore their shape when the glazing is removed', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    const hook = new EventTarget();
    hook.addEventListener('observe', (event) => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
  });
  const save = starterSave();
  save.sim.rooms = [];
  save.walls = [
    { x: 9, y: 1, z: 0, edge: 1, style: 'slanted_tinted_glass' },
    { x: 9, y: 2, z: 0, edge: 1, style: 'slanted_tinted_glass' },
    { x: 9, y: 4, z: 0, edge: 0 }, // Outside this glass run: keep the original shape.
  ];
  await seed(page, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  const inspect = () => page.evaluate(() => {
    const level = (window as ProbedWindow).__shipProbe!.scene.getObjectByName('deck-walls-0')!;
    let count = 0, excess = -Infinity, distantMaxX = -Infinity;
    level.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh || (mesh.material as THREE.MeshStandardMaterial).color.getHex() !== 0xe7e4d7) return;
      const positions = mesh.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
        if (z > 1.4 && z < 1.6) { count++; excess = Math.max(excess, x - 9.5 + (y - 0.04) / 1.27); }
        if (z > 3.4 && z < 3.6) distantMaxX = Math.max(distantMaxX, x);
      }
    });
    return { count, excess, distantMaxX };
  });
  for (const style of ['solid', 'window_wall']) {
    await page.locator('#dock-tool-wall').click();
    await page.locator(`[data-build-wall="${style}"]`).click();
    const point = project(page, 9, 1.53);
    await page.mouse.click(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    await expect.poll(async () => (await saved(page))?.walls.filter((wall) => wall.x === 9 &&
      (wall.edge === 2 && wall.y === 1 || wall.edge === 0 && wall.y === 2) && (wall.style ?? 'solid') === style).length).toBe(1);
    await expect.poll(async () => (await inspect()).count).toBeGreaterThan(0);
    expect((await inspect()).excess).toBeLessThan(-0.009);
    expect((await inspect()).distantMaxX).toBeCloseTo(9.5125);
  }
  await page.screenshot({ path: 'test-results/trimmed-wall-glass-junction.png' });
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  expect((await inspect()).excess).toBeLessThan(-0.009);
  await page.locator('#dock-tool-demolish').click();
  for (const y of [1, 2]) {
    const point = project(page, 9.47, y);
    await page.mouse.click(point.x, point.y);
  }
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => wall.style === 'slanted_tinted_glass').length).toBe(0);
  await expect.poll(async () => (await inspect()).excess).toBeGreaterThan(0.4);
  expect(errors).toEqual([]);
});

test('new upper decks remain unglazed while lower stern balconies preserve existing bow panels and interiors', async ({ page }) => {
  const save = starterSave();
  save.sim.vesselClassId = 'party_ferry';
  save.walls = [{ x: 9, y: 2, edge: 1, z: 0, style: 'tinted_glass', bowWindow: true }];
  const originalRooms = save.sim.rooms;
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.screenshot({ path: 'test-results/pointed-bow.png' });
  await page.locator('#top-btn-shipyard').click();
  await page.locator('[data-stamp-deck]').click();
  await expect(page.locator('#dock-deck-size')).toHaveText('10×6');
  await expect.poll(async () => (await saved(page))?.walls.filter((wall) => wall.z === 1).length).toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('q');
  await expect(page.locator('#dock-deck-size')).toHaveText('11×6');
  // The new stern row is usable without restoring deleted factory panes.
  await page.locator('#dock-tool-hallway').click();
  await page.waitForTimeout(300);
  await drag(page, project(page, 0, 3, 11), project(page, 0, 4, 11));
  await expect.poll(async () => (await saved(page))?.sim.rooms.some((r) => r.typeId === 'hallway' && r.cells.some((c) => c.x === 0))).toBe(true);
  await page.locator('#top-btn-shipyard').click();
  await page.locator('[data-stamp-deck]').click();
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  await expect(page.locator('#dock-deck-size')).toHaveText('10×6');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await saved(page))?.walls.length).toBe(1);
  const result = (await saved(page))!;
  expect(result.walls).toEqual([{ x: 11, y: 2, edge: 1, z: 0, style: 'tinted_glass', bowWindow: true }]);
  expect(result.sim.rooms.filter((room) => room.typeId !== 'hallway')).toEqual(originalRooms.map(room => ({
    ...room, x: room.x + 2, cells: room.cells.map(cell => ({ ...cell, x: cell.x + 2 })),
  })));
  await page.keyboard.press('v');
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/three-deck-sloping-bow.png' });
  await page.keyboard.down('Alt');
  await drag(page, { x: 800, y: 500 }, { x: 890, y: 520 });
  await page.keyboard.up('Alt');
  await page.screenshot({ path: 'test-results/three-deck-bow-profile.png' });
  await page.reload();
  await expect(page.locator('#dock-deck-size')).toHaveText('12×6');
  expect((await saved(page))!.walls).toEqual(result.walls);
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-size')).toHaveText('11×6');
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-size')).toHaveText('10×6');
});

test('deck additions extend stern balconies while retaining the lower layout, cell scale, and optional glazing', async ({ page }) => {
  // Three's existing devtools hook observes the actual renderer without adding game UI or debug APIs.
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    const hook = new EventTarget();
    hook.addEventListener('observe', (event) => {
      const observed = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof observed.render !== 'function') return;
      const render = observed.render;
      observed.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
  });
  const save = starterSave();
  save.sim.vesselClassId = 'party_ferry';
  save.walls = [{ x: 2, y: 2, edge: 1, z: 0 }];
  save.doors = [{ x: 3, y: 4, edge: 0, z: 0 }];
  await seed(page, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  await page.locator('#top-btn-crew').click();
  await page.locator('[data-hire-role="housekeeping"]').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => {
    const heads = (window as ProbedWindow).__shipProbe?.scene.getObjectByName('ship-agent-heads') as THREE.InstancedMesh | undefined;
    return Boolean(heads && heads.count > 0);
  });
  const inspect = () => page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const ship = scene.getObjectByName('ship-renderer')!;
    const geometryInfo = (mesh: THREE.Mesh) => {
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(
        ship.matrixWorld.clone().invert().multiply(mesh.matrixWorld));
      return { color: (mesh.material as THREE.MeshStandardMaterial).color.getHex(),
        vertices: mesh.geometry.getAttribute('position').count,
        min: bounds.min.toArray(), max: bounds.max.toArray() };
    };
    const floors = scene.getObjectByName('ship-floors')!.children.map((floor) => {
      const tiles = floor.children.find((node) => (node as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh;
      const matrix = floor.matrixWorld.elements;
      tiles.geometry.computeBoundingBox();
      return { name: floor.name, x: matrix[12], y: matrix[13], tiles: tiles.count,
        scale: [Math.hypot(matrix[0], matrix[1], matrix[2]), Math.hypot(matrix[4], matrix[5], matrix[6]), Math.hypot(matrix[8], matrix[9], matrix[10])],
        tileSize: tiles.geometry.boundingBox!.max.toArray().map((max, i) => max - tiles.geometry.boundingBox!.min.toArray()[i]) };
    });
    const rooms: ReturnType<typeof geometryInfo>[] = [];
    ship.getObjectByName('ship-rooms')!.traverseVisible(node => {
      if ((node as THREE.Mesh).isMesh && !(node as THREE.InstancedMesh).isInstancedMesh) rooms.push(geometryInfo(node as THREE.Mesh));
    });
    const lowerWalls: ReturnType<typeof geometryInfo>[] = [];
    ship.getObjectByName('deck-walls-0')!.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && (mesh.material as THREE.MeshStandardMaterial).color.getHex() === 0xe7e4d7) lowerWalls.push(geometryInfo(mesh));
    });
    const hullColors: number[] = [];
    const hullHeights: Record<string, number[]> = {};
    ship.getObjectByName('ship-hull')!.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const color = (mesh.material as THREE.MeshStandardMaterial).color.getHex();
      hullColors.push(color);
      if (color === 0xe4e4d5 || color === 0xd6c39d) {
        const positions = mesh.geometry.getAttribute('position'), heights = new Set<number>(hullHeights[color] ?? []);
        for (let i = 0; i < positions.count; i++) heights.add(Math.round(positions.getY(i) * 10000) / 10000);
        hullHeights[color] = [...heights];
      }
    });
    const heads = scene.getObjectByName('ship-agent-heads') as THREE.InstancedMesh;
    const matrix = heads.instanceMatrix.array;
    const people = { count: heads.count, y: matrix[13], scale: [Math.hypot(matrix[0], matrix[1], matrix[2]), Math.hypot(matrix[4], matrix[5], matrix[6]), Math.hypot(matrix[8], matrix[9], matrix[10])] };
    const bridge = ship.getObjectByName('stern-bridge');
    return { projection: [camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]], floors, rooms, lowerWalls, hullColors, hullHeights, people,
      bridge: bridge ? { x: bridge.matrixWorld.elements[12] - ship.matrixWorld.elements[12], y: bridge.matrixWorld.elements[13] } : null };
  });
  const before = await inspect();
  expect(before.rooms.length).toBeGreaterThan(0);
  expect(before.lowerWalls).toHaveLength(1);
  expect(before.bridge?.y).toBeCloseTo(deckElevation(1));
  for (const count of [2, 3]) {
    await page.locator('#top-btn-shipyard').click();
    await page.locator('[data-stamp-deck]').click();
    await expect(page.locator('#dock-deck-num')).toHaveText(`Deck ${count}/${count}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(({ z, elevation }) => {
      const level = (window as ProbedWindow).__shipProbe?.scene.getObjectByName(`deck-floor-${z}`);
      return Boolean(level && Math.abs(level.matrixWorld.elements[13] - elevation) < 1e-6);
    }, { z: count - 1, elevation: deckElevation(count - 1) });
    const after = await inspect();
    expect(after.bridge?.x).toBeCloseTo(deckOffsetX(count - 1) - 1.05);
    expect(after.bridge?.y).toBeCloseTo(deckElevation(count));
    expect(after.projection[0]).toBeLessThan(before.projection[0]);
    const checkShift = (current: typeof before.rooms, original: typeof before.rooms) => {
      expect(current).toHaveLength(original.length);
      current.forEach((mesh, i) => {
        expect([mesh.color, mesh.vertices]).toEqual([original[i].color, original[i].vertices]);
        for (const bound of ['min', 'max'] as const) mesh[bound].forEach((value, axis) =>
          expect(value).toBeCloseTo(original[i][bound][axis] + (axis === 0 ? count - 1 : 0), 5));
      });
    };
    checkShift(after.rooms, before.rooms);
    checkShift(after.lowerWalls, before.lowerWalls);
    expect(after.people.count).toBe(before.people.count);
    expect(after.people.y).toBeCloseTo(before.people.y);
    after.people.scale.forEach((size, i) => expect(size).toBeCloseTo(before.people.scale[i]));
    expect(after.floors).toHaveLength(count);
    for (const [z, floor] of after.floors.entries()) {
      expect(floor.y).toBeCloseTo(deckElevation(z));
      expect(floor.x - after.floors[0].x).toBeCloseTo(deckOffsetX(z));
      expect(floor.scale).toEqual([1, 1, 1]);
      expect(floor.tileSize[0]).toBeCloseTo(1);
      expect(floor.tileSize[2]).toBeCloseTo(1);
      expect(floor.tiles).toBe((10 + count - 1 - z) * 6);
      if (z > 0) {
        const underside = Math.round((floor.y - DECK_PLATE_THICKNESS) * 10000) / 10000;
        expect(underside - after.floors[z - 1].y).toBeCloseTo(DECK_CLEAR_HEIGHT);
        expect(after.hullHeights[0xd6c39d]).toContain(underside);
        expect(after.hullHeights[0xd6c39d]).toContain(Math.round((floor.y - 0.01) * 10000) / 10000);
      }
    }
    expect(after.hullColors).not.toContain(0xe9e8da); // No solid replacement for built lower decks.
    expect(after.hullColors).not.toContain(0x9dc2bc); // No generated window strips.
    expect((await saved(page))!.walls).toEqual(save.walls.map(wall => ({ ...wall, x: wall.x + count - 1 })));
  }
  await page.screenshot({ path: 'test-results/full-layout-stacked-decks.png' });
  await page.keyboard.press('q');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  const lowerCutaway = await inspect();
  expect(lowerCutaway.bridge).toBeNull();
  expect(lowerCutaway.hullColors).not.toContain(0xecebdd);
  await page.screenshot({ path: 'test-results/lower-deck-without-bridge.png' });
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  expect((await inspect()).bridge?.y).toBeCloseTo(deckElevation(3));
  const frontRailAt = async (z: number, side = false) => {
    const data = await page.evaluate(() => {
      const ship = (window as ProbedWindow).__shipProbe!.scene.getObjectByName('ship-renderer')!;
      const rails: { positions: number[]; matrix: number[] }[] = [];
      ship.getObjectByName('ship-hull')!.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh && !Array.isArray(mesh.material) && (mesh.material as THREE.MeshStandardMaterial).color.getHex() === 0xd0b682) {
          rails.push({ positions: Array.from(mesh.geometry.getAttribute('position').array), matrix: mesh.matrixWorld.toArray() });
        }
      });
      return { offset: ship.position.x, rails };
    });
    const ray = new THREE.Raycaster(new THREE.Vector3(data.offset + deckOffsetX(2) + (side ? 8.9 : 9.5),
      deckElevation(2) + 0.5, side ? -0.72 : z), new THREE.Vector3(0, -1, 0), 0, 0.6);
    return data.rails.some(({ positions, matrix }) => {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.applyMatrix4(new THREE.Matrix4().fromArray(matrix));
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      try { return ray.intersectObject(new THREE.Mesh(geometry, material)).length > 0; }
      finally { geometry.dispose(); material.dispose(); }
    });
  };
  expect(await frontRailAt(2)).toBe(true);
  await page.keyboard.press('v');
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="glass"]').click();
  const frontStart = project(page, 9.47, 2, 12, 6, 2), frontEnd = project(page, 9.47, 3, 12, 6, 2);
  await page.mouse.click(frontStart.x, frontStart.y);
  await page.mouse.click(frontEnd.x, frontEnd.y);
  await expect.poll(async () => (await saved(page))!.walls.filter((wall) => wall.z === 2 && wall.style === 'glass').length).toBe(2);
  expect((await saved(page))!.walls.filter((wall) => wall.z === 2)).toEqual([
    { x: 9, y: 2, edge: 1, z: 2, style: 'glass' }, { x: 9, y: 3, edge: 1, z: 2, style: 'glass' },
  ]);
  await expect.poll(() => frontRailAt(2)).toBe(false);
  expect(await frontRailAt(3)).toBe(false);
  await page.screenshot({ path: 'test-results/glass-without-rails.png' });
  await page.keyboard.down('Shift');
  await page.mouse.click(frontStart.x, frontStart.y);
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await saved(page))!.walls.some(wall => wall.x === 9 && wall.y === 2 && wall.z === 2)).toBe(false);
  await expect.poll(() => frontRailAt(2)).toBe(true);
  expect(await frontRailAt(3)).toBe(false);
  expect(await frontRailAt(0, true)).toBe(true);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="slanted_glass"]').click();
  const slantedStart = project(page, 9.47, 0, 12, 6, 2), slantedEnd = project(page, 9.47, 5, 12, 6, 2);
  await page.mouse.click(slantedStart.x, slantedStart.y);
  await page.mouse.click(slantedEnd.x, slantedEnd.y);
  await expect.poll(async () => (await saved(page))!.walls.filter((wall) => wall.z === 2 && wall.style === 'slanted_glass').length).toBe(6);
  await expect.poll(() => frontRailAt(0, true)).toBe(false);
  await page.keyboard.press('q');
  const lowerStart = project(page, 10.47, 0, 12, 6, 1), lowerEnd = project(page, 10.47, 5, 12, 6, 1);
  await page.mouse.click(lowerStart.x, lowerStart.y);
  await page.mouse.click(lowerEnd.x, lowerEnd.y);
  await expect.poll(async () => (await saved(page))!.walls.filter((wall) => wall.z === 1 && wall.style === 'slanted_glass').length).toBe(6);
  await page.keyboard.press('e');
  await page.screenshot({ path: 'test-results/stacked-slanted-windows.png' });
});

test('boarding ramps align with the reserved cell and leave one rail opening in drydock and harbor', async ({ page }) => {
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', (event) => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  const save = starterSave();
  save.sim.deckCount = 3; // Two new stern rows move the original boarding cell and its rail opening together.
  save.sim.vesselClassId = 'party_ferry';
  // This legacy fixture gains its per-deck stern offsets when loaded.
  save.stairs = [0, 1, 2].map(z => ({ x: 5, y: 3, z, graphic: 'column' }));
  await seed(page, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  expect((await saved(page))!.sim.deckCount).toBe(3);
  const inspect = () => page.evaluate(() => {
    const scene = (window as ProbedWindow).__shipProbe!.scene;
    const ship = scene.getObjectByName('ship-renderer')!;
    const drydock = scene.getObjectByName('pier-9-drydock')!;
    const ramps = scene.getObjectsByProperty('name', 'boarding-ramp');
    const ramp = ramps.find((node) => {
      for (let p: THREE.Object3D | null = node; p; p = p.parent) if (!p.visible) return false;
      return true;
    })!;
    const meshes = (root: THREE.Object3D, color: number) => {
      const result: { positions: number[]; matrix: number[] }[] = [];
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh && !Array.isArray(mesh.material) && (mesh.material as THREE.MeshStandardMaterial).color.getHex() === color) {
          result.push({ positions: Array.from(mesh.geometry.getAttribute('position').array), matrix: mesh.matrixWorld.toArray() });
        }
      });
      return result;
    };
    return { offset: ship.position.x, drydock: drydock.visible, rails: meshes(ship.getObjectByName('ship-hull')!, 0xd0b682),
      ramp: meshes(ramp, 0xc1c8be) };
  });
  for (const phase of ['drydock', 'docked']) {
    if (phase === 'docked') {
      await page.locator('#btn-sail').click();
      await expect(page.locator('#top-phase-pill')).toHaveClass(/sailing/);
      await page.locator('#btn-return-now').click();
      await expect(page.locator('#btn-return-drydock')).toBeVisible();
    }
    const data = await inspect(), x = 7 + data.offset;
    expect(data.drydock).toBe(phase === 'drydock');
    const rebuild = (items: typeof data.rails) => items.map(({ positions, matrix }) => {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.applyMatrix4(new THREE.Matrix4().fromArray(matrix));
      return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    });
    const rails = rebuild(data.rails), ramp = rebuild(data.ramp);
    try {
      for (const dx of [-0.55, -0.45, 0, 0.45, 0.55]) {
        const hits = new THREE.Raycaster(new THREE.Vector3(x + dx, deckElevation(0) + 0.5, -0.72), new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(rails);
        expect(hits.length > 0).toBe(Math.abs(dx) > 0.5);
      }
      const shoreZ = phase === 'drydock' ? -5.9 : -2.8, shoreY = phase === 'drydock' ? 2.435 : 0.683;
      for (const [z, y] of [[shoreZ + 0.01, shoreY], [-0.51, 0.9]]) {
        const hit = new THREE.Raycaster(new THREE.Vector3(x, 4, z), new THREE.Vector3(0, -1, 0)).intersectObjects(ramp)[0];
        expect(hit).toBeTruthy();
        expect(hit.point.y).toBeCloseTo(y, 2);
      }
    } finally {
      for (const mesh of [...rails, ...ramp]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    }
    await page.screenshot({ path: `test-results/boarding-ramp-${phase}.png` });
  }
});

test('perimeter walls replace rails on every visible deck and demolition restores only the opened span', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const scope = window as ProbedWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  const save = starterSave();
  save.sim.vesselClassId = 'party_ferry';
  save.sim.deckCount = 2;
  save.sim.sternBalconyVersion = 3;
  save.sim.rooms = [];
  save.doors = [];
  save.walls = [0, 1].flatMap(z => [
    { x: 2, y: 0, z, edge: 0 },
    { x: 3, y: 0, z, edge: 0, style: 'window_wall' as const },
    { x: 4, y: 2, z, edge: 0 }, // Interior walls must leave the perimeter rail in place.
  ]);
  await seed(page, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  const railCoverage = async () => {
    const data = await page.evaluate(() => {
      const ship = (window as ProbedWindow).__shipProbe!.scene.getObjectByName('ship-renderer')!;
      const meshes: { positions: number[]; matrix: number[] }[] = [];
      ship.getObjectByName('ship-hull')!.traverse(object => {
        const mesh = object as THREE.Mesh, material = mesh.material as THREE.MeshStandardMaterial;
        if (mesh.isMesh && material.color.getHex() === 0xd0b682) {
          meshes.push({ positions: Array.from(mesh.geometry.getAttribute('position').array), matrix: mesh.matrixWorld.toArray() });
        }
      });
      return { meshes, x: ship.position.x, z: ship.position.z };
    });
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const meshes = data.meshes.map(({ positions, matrix }) => new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
        .applyMatrix4(new THREE.Matrix4().fromArray(matrix)), material));
    try {
      return [0, 1].map(z => [1, 2, 3, 4].map(x => new THREE.Raycaster(
        new THREE.Vector3(data.x + x + deckOffsetX(z), deckElevation(z) + 0.5, data.z - 0.72),
        new THREE.Vector3(0, -1, 0), 0, 0.6).intersectObjects(meshes).length > 0));
    } finally {
      meshes.forEach(mesh => mesh.geometry.dispose());
      material.dispose();
    }
  };
  await expect.poll(railCoverage).toEqual([[true, false, false, true], [false, false, false, false]]);
  await page.locator('[data-mm-deck="1"]').click();
  await expect.poll(railCoverage).toEqual([[true, false, false, true], [true, false, false, true]]);
  await page.locator('[data-mm-deck="0"]').click();
  await page.keyboard.press('v');
  await page.locator('#dock-tool-demolish').click();
  const point = await page.evaluate(elevation => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const ship = scene.getObjectByName('ship-renderer')!;
    const point = camera.position.clone().set(ship.position.x + 2, elevation, ship.position.z - 0.3).project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
  }, deckElevation(0));
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point)).toBe('CANVAS');
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))!.walls.some(wall => wall.x === 2 && wall.z === 0)).toBe(false);
  await expect.poll(railCoverage).toEqual([[true, true, false, true], [false, false, false, false]]);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  await expect.poll(railCoverage).toEqual([[true, true, false, true], [false, false, false, false]]);
  await page.locator('#dock-tool-wall').click();
  await page.locator('[data-build-wall="solid"]').click();
  await page.mouse.click(point.x, point.y);
  await page.mouse.click(point.x, point.y);
  await expect.poll(railCoverage).toEqual([[true, false, false, true], [false, false, false, false]]);
  await page.locator('#dock-tool-select').click();
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const ship = scene.getObjectByName('ship-renderer')!;
    camera.position.set(ship.position.x + 7, 4, -7);
    camera.lookAt(ship.position.x + 2.5, 1.2, 0);
    (camera as THREE.OrthographicCamera).zoom = 6;
    (camera as THREE.OrthographicCamera).updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  });
  await page.screenshot({ path: 'test-results/walls-replace-railings.png' });
  expect(errors).toEqual([]);
});

test('gangway railings end at full height while ends beside slanted glazing stay tapered on every visible deck', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', (event) => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  const save = starterSave();
  save.sim.vesselClassId = 'party_ferry';
  save.sim.hullWidth = 12;
  save.sim.hullHeight = 8;
  save.sim.deckCount = 2;
  save.sim.rooms = [];
  save.sim.staff = [];
  save.doors = [];
  save.walls = [0, 1].flatMap((z) => Array.from({ length: 8 }, (_, y) => ({
    x: 11, y, z, edge: 1, style: 'slanted_tinted_glass' as const, bowWindow: true,
  })));
  await seed(page, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  for (const selectedDeck of [0, 1]) {
    if (selectedDeck) await page.locator('[data-mm-deck="1"]').click();
    await page.screenshot({ path: `test-results/rail-end-posts-deck-${selectedDeck}.png` });
    const data = await page.evaluate(() => {
      const ship = (window as ProbedWindow).__shipProbe!.scene.getObjectByName('ship-renderer')!;
      const meshes: { positions: number[]; matrix: number[] }[] = [];
      ship.getObjectByName('ship-hull')!.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && !Array.isArray(mesh.material) && (mesh.material as THREE.MeshStandardMaterial).color.getHex() === 0xe2e4d7) {
          meshes.push({ positions: Array.from(mesh.geometry.getAttribute('position').array), matrix: mesh.matrixWorld.toArray() });
        }
      });
      return { meshes, x: ship.position.x, z: ship.position.z };
    });
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const meshes = data.meshes.map(({ positions, matrix }) => new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
        .applyMatrix4(new THREE.Matrix4().fromArray(matrix)), material));
    const hasPost = (x: number, z: number, deck: number, height: number) => new THREE.Raycaster(
      new THREE.Vector3(data.x + x, deckElevation(deck) + height, data.z + z - 0.1),
      new THREE.Vector3(0, 0, 1), 0, 0.2).intersectObjects(meshes).length > 0;
    try {
      // Full-height end posts frame the gangway; glazing ends still taper to the deck.
      for (const height of [0.1, 0.28]) {
        for (const x of [6.5, 7.5]) expect(hasPost(x, -0.72, 0, height), `gangway end x=${x}, height=${height}`).toBe(true);
        expect(hasPost(7, -0.72, 0, height), 'gangway remains open').toBe(false);
        for (let deck = 0; deck <= selectedDeck; deck++) {
          for (const z of [-0.72, 7.72]) {
            const width = 13 - deck;
            expect(hasPost(width - 1.5 + deckOffsetX(deck), z, deck, height),
              `glazing end on deck ${deck + 1}, side ${z}, height=${height}`).toBe(false);
            expect(hasPost(width - 0.9 + deckOffsetX(deck), z, deck, height), 'glazing return remains clear').toBe(false);
          }
        }
      }
    } finally {
      meshes.forEach((mesh) => mesh.geometry.dispose());
      material.dispose();
    }
  }
  expect(errors).toEqual([]);
});

test('voyages, crew, pause and return-to-dock remain playable', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#top-btn-crew').click();
  await page.locator('[data-hire-role="housekeeping"]').click();
  await expect(page.locator('#top-crew-pill')).toContainText('1/4');
  await page.keyboard.press('Escape');
  // Mid-screen route tracker removed; Voyage Planner owns the route graphic.
  await expect(page.locator('#voyage-tracker')).toHaveCount(0);
  await page.locator('#btn-sail').click();
  await expect(page.locator('#top-phase-pill')).toHaveClass(/sailing/);
  await expect(page.locator('#btn-flip-view')).toHaveCount(0);
  await expect(page.locator('#top-passengers')).toContainText('1/');
  await page.keyboard.press('Space');
  await expect(page.locator('#btn-speed-0')).toHaveClass(/active/);
  await page.keyboard.press('2');
  await expect(page.locator('#btn-speed-2')).toHaveClass(/active/);
  await page.locator('#btn-return-now').click();
  await expect(page.locator('#top-phase-pill')).not.toHaveClass(/sailing/);
  await expect.poll(async () => (await saved(page))?.sim.staff?.length).toBe(1);
  await page.locator('#btn-return-drydock').click();
  await expect(page.locator('#voyage-tracker')).toHaveCount(0);
  await page.locator('#btn-sail').click();
  await expect(page.locator('#voyage-tracker')).toHaveCount(0);
});

test('F3 toggles the FPS perf overlay off by default', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  const overlay = page.locator('#perf-overlay');
  await expect(overlay).toBeHidden();
  await page.keyboard.press('F3');
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('[data-perf="text"]')).toContainText('fps', { timeout: 2000 });
  await expect(overlay.locator('[data-perf="text"]')).toContainText('draws');
  await page.keyboard.press('F3');
  await expect(overlay).toBeHidden();
});

test('hull expansion, upper decks, overlays, orbit, resize, and reset keep a single usable canvas', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#top-btn-shipyard').click();
  await page.locator('[data-widen-hull]').click();
  await expect(page.locator('#dock-deck-size')).toHaveText('12×7');
  await page.locator('[data-stamp-deck]').click();
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  // New decks start empty; glazing is optional.
  await expect.poll(async () => (await saved(page))?.walls.filter((w) => w.z === 1).length).toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('q');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 1/2');
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await page.keyboard.press('o');
  await expect(page.locator('[data-overlay="view"]')).toHaveClass(/active/);
  await page.keyboard.down('Alt');
  await drag(page, { x: 800, y: 500 }, { x: 930, y: 550 });
  await page.keyboard.up('Alt');
  await page.mouse.wheel(0, -200);
  for (const [width, height] of [[1920, 1080], [1366, 768], [2560, 1440], [3440, 1440], [1024, 640]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('canvas')).toHaveJSProperty('clientWidth', width);
    await expect(page.locator('canvas')).toHaveJSProperty('clientHeight', height);
  }
  await page.keyboard.press('v');
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect.poll(async () => (await saved(page))?.sim.deckCount).toBe(2);
  await page.reload();
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 1/2');
  await expect(page.locator('#dock-deck-size')).toHaveText('13×7');
});

test('all room models and the largest six-deck liner render from the existing save format', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const types = ['bunk', 'staff_cabin', 'snack', 'cocktail_bar', 'toilet', 'slots', 'cabin', 'buffet', 'restaurant', 'blackjack', 'medbay', 'deluxe_cabin', 'pool', 'theater', 'brig'];
  const save: SavedGame = { sim: { v: 1, funds: 100000, hullWidth: 22, hullHeight: 13, deckCount: 6, vesselClassId: 'mega_leviathan', reputation: 100, voyageNumber: 10,
    rooms: types.map((type, i) => room(i + 1, type, i % 5 * 4, 1 + Math.floor(i / 5) * 4, 5, 3, 2)) }, walls: [], doors: [] };
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 6/6');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/three-largest-liner.png' });
  expect(errors).toEqual([]);
});

test('fresh ship reset clears the prior layout instead of saving it again during unload', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#btn-reset-ship').click();
  await expect(page.locator('#top-funds')).toHaveText('$10,000');
  await expect(page.locator('#top-crew-pill')).toContainText('0/0');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 1/1');
  await expect.poll(async () => (await saved(page))?.walls).toEqual([]);
  await page.reload();
  await expect(page.locator('#top-funds')).toHaveText('$10,000');
  await expect.poll(async () => (await saved(page))?.walls).toEqual([]);
});

test('ray picking still builds and selects the correct cells on an elevated, rotated, zoomed deck', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#top-btn-shipyard').click();
  await page.locator('[data-stamp-deck]').click();
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await drag(page, project(page, 4, 2, 11, 6, 1), project(page, 5, 3, 11, 6, 1));
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter((room) => room.z === 1).length).toBe(1);
  await page.keyboard.down('Alt');
  await drag(page, { x: 800, y: 500 }, { x: 900, y: 500 });
  await page.keyboard.up('Alt');
  const azimuth = Math.PI * 3 / 4 - 0.6;
  await drag(page, project(page, 7, 2, 11, 6, 1, azimuth), project(page, 8, 3, 11, 6, 1, azimuth));
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter((room) => room.z === 1).length).toBe(2);
  const upperRooms = (await saved(page))!.sim.rooms.filter((room) => room.z === 1);
  expect(upperRooms[1].cells).toEqual(expect.arrayContaining([{ x: 7, y: 2 }, { x: 8, y: 3 }]));
  await page.mouse.wheel(0, -150);
  await page.waitForTimeout(100);
  await page.locator('#dock-tool-select').click();
  const point = project(page, 7, 2, 11, 6, 1, azimuth, 1.35 * Math.exp(0.15));
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText(`Room ${upperRooms[1].code}`);
});

test('room upgrades retain room identity and footprint while updating the 3D model', async ({ page }) => {
  const save = starterSave();
  save.sim.vesselClassId = 'resort_liner';
  save.sim.reputation = 80;
  save.sim.voyageNumber = 4;
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  const point = project(page, 0, 1);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('[data-upgrade-zone="cabin"]')).toBeEnabled();
  await page.locator('[data-upgrade-zone="cabin"]').click();
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].typeId).toBe('cabin');
  await page.locator('[data-upgrade-zone="deluxe_cabin"]').click();
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].typeId).toBe('deluxe_cabin');
  expect((await saved(page))?.sim.rooms[0].id).toBe('room-1');
  expect((await saved(page))?.sim.rooms[0].cells).toEqual(save.sim.rooms[0].cells);
});

test('hallway zones and drag-to-extend survive the merge into the 3D build tools', async ({ page }) => {
  const save = starterSave();
  // Leave the gangway corridor clear: the generic fixture's snack bar occupies (5,1–2).
  save.sim.rooms = save.sim.rooms.filter((room) => room.typeId !== 'snack');
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await drag(page, project(page, 1, 1), project(page, 2, 2));
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells.length).toBe(6);
  expect((await saved(page))?.sim.rooms[0].id).toBe('room-1');
  const funds = (await saved(page))!.sim.funds;
  await page.locator('#dock-tool-hallway').click();
  await drag(page, project(page, 3, 0), project(page, 3, 3));
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter((room) => room.typeId === 'hallway').length).toBe(1);
  const corridor = (await saved(page))!.sim.rooms.find((room) => room.typeId === 'hallway')!;
  expect(corridor.cells).toHaveLength(4);
  expect((await saved(page))!.sim.funds).toBe(funds);
  // Hall drag that includes the gold gangway (x=5 on a 10-wide hull) must succeed,
  // skipping the reserved entrance tile so Set Sail connectivity still works.
  await drag(page, project(page, 5, 0), project(page, 5, 3));
  await expect.poll(async () => {
    const halls = (await saved(page))?.sim.rooms.filter((room) => room.typeId === 'hallway') ?? [];
    return halls.some((room) => room.cells.some((c) => c.x === 5 && c.y === 1));
  }).toBe(true);
  const fromGangway = (await saved(page))!.sim.rooms.find(
    (room) => room.typeId === 'hallway' && room.cells.some((c) => c.x === 5 && c.y === 1)
  )!;
  expect(fromGangway.cells.every((c) => !(c.x === 5 && c.y === 0))).toBe(true);
  expect(fromGangway.cells).toEqual(
    expect.arrayContaining([{ x: 5, y: 1 }, { x: 5, y: 2 }, { x: 5, y: 3 }])
  );
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))!.sim.rooms.find((room) => room.id === corridor.id)?.cells).toEqual(corridor.cells);
});

test('room previews, drag placement, clicks and pasted rooms replace hallway carpet across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'hallway', 1, 1, 0, 8, 4)];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const previewColors = () => page.evaluate(() => (window as ProbedWindow).__shipProbe!.scene
    .getObjectByName('ship-preview')!.children.filter(child => child.type === 'Mesh')
    .map(child => (child as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.color.getHex()));
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const start = project(page, 1, 1), end = project(page, 2, 2);
  await page.mouse.move(start.x, start.y);
  await expect.poll(previewColors).not.toContain(0xe57373);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await expect.poll(previewColors).toHaveLength(4);
  expect(await previewColors()).not.toContain(0xe57373);
  await page.mouse.up();
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter(room => room.typeId === 'bunk').length).toBe(1);
  await page.locator('#dock-tool-copy').click();
  await drag(page, project(page, 1, 1), project(page, 2, 2));
  await expect(page.locator('#hud-toast')).toContainText('Copied');
  const paste = project(page, 6, 1);
  await page.mouse.move(paste.x, paste.y);
  await expect.poll(previewColors).toEqual([0x6bcf8e, 0x6bcf8e, 0x6bcf8e, 0x6bcf8e]);
  await page.mouse.click(paste.x, paste.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter(room => room.typeId === 'bunk').length).toBe(2);
  await zone(page, 'cabins', 'bunk', 4, 3);
  await expect.poll(async () => (await saved(page))?.sim.rooms.filter(room => room.typeId === 'bunk').length).toBe(3);
  const result = (await saved(page))!;
  const hallway = result.sim.rooms.find(room => room.typeId === 'hallway')!;
  expect(hallway.id).toBe('room-1');
  expect(hallway.cells).toHaveLength(23);
  const occupied = result.sim.rooms.flatMap(room => room.cells.map(cell => `${room.z}:${cell.x},${cell.y}`));
  expect(new Set(occupied).size).toBe(occupied.length);
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  expect((await saved(page))?.sim.rooms).toEqual(result.sim.rooms);
  expect(errors).toEqual([]);
});

test('clicking copied ghosts repeatedly places complete rooms, bulkheads, and doors without a Paste tool', async ({ page }) => {
  const save = starterSave();
  save.walls = [{ x: 0, y: 1, edge: 0, z: 0, style: 'glass' }];
  save.doors = [{ x: 1, y: 1, edge: 0, z: 0 }];
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('#dock-tool-paste')).toHaveCount(0);
  await page.locator('#dock-tool-copy').click();
  // A partial box must grab the complete room, including its second row of cells.
  await drag(page, project(page, 0, 1), project(page, 1, 1));
  await expect(page.locator('#hud-toast')).toContainText('Copied');
  await expect(page.locator('#active-tool-text')).toContainText('click to place');
  expect((await saved(page))!.sim.rooms).toHaveLength(4);
  const point = project(page, 6, 3);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(5);
  const result = (await saved(page))!;
  const copy = result.sim.rooms.find((room) => room.id !== 'room-1' && room.typeId === 'bunk')!;
  expect(copy.cells).toEqual(expect.arrayContaining([{ x: 6, y: 3 }, { x: 6, y: 4 }, { x: 7, y: 3 }, { x: 7, y: 4 }]));
  expect(result.walls).toEqual(expect.arrayContaining([{ x: 6, y: 3, edge: 0, z: 0, style: 'glass' }]));
  expect(result.doors).toEqual(expect.arrayContaining([{ x: 7, y: 3, edge: 0, z: 0 }]));
  // A blocked click keeps the ghost ready without spending money or changing the source.
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#hud-toast')).toContainText('occupied');
  expect((await saved(page))!.sim.rooms).toEqual(result.sim.rooms);
  expect((await saved(page))!.sim.funds).toBe(result.sim.funds);
  const next = project(page, 2, 1);
  await page.mouse.click(next.x, next.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(6);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await saved(page))?.sim.rooms).toEqual(result.sim.rooms);
  expect((await saved(page))!.sim.funds).toBe(result.sim.funds);
});

test('copied ghost placement cancels with Escape, right-click, Select, or Cancel and leaves rooms selectable', async ({ page }) => {
  const save = starterSave();
  save.sim.rooms = [room(1, 'bunk', 0, 1)];
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  const source = project(page, 0, 1), destination = project(page, 6, 3);
  for (const cancel of ['escape', 'right-click', 'select', 'cancel'] as const) {
    await page.locator('#dock-tool-copy').click();
    await page.mouse.click(source.x, source.y);
    await expect(page.locator('#active-tool-text')).toContainText('click to place');
    await page.mouse.move(destination.x, destination.y);
    if (cancel === 'escape') await page.keyboard.press('Escape');
    else if (cancel === 'right-click') await page.mouse.click(destination.x, destination.y, { button: 'right' });
    else await page.locator(cancel === 'select' ? '#dock-tool-select' : '#active-tool-cancel').click();
    await expect(page.locator('#active-tool-pill')).not.toHaveClass(/visible/);
    await page.mouse.click(destination.x, destination.y);
    await page.mouse.click(source.x, source.y);
    await expect(page.locator('#room-inspector')).toContainText('Room 1A');
    expect((await saved(page))!.sim.rooms).toHaveLength(1);
    expect((await saved(page))!.sim.funds).toBe(save.sim.funds);
  }
  // Cancel stops click placement while preserving the existing keyboard shortcut.
  await page.mouse.move(destination.x, destination.y);
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(2);
});

test('R rotates selected beds and desks independently, Shift+R rotates the room, and saves retain both', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    const hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
  });
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 0, 1)];
  initial.sim.rooms[0].cells[1].rotation = 3;
  initial.walls = [{ x: 0, y: 1, z: 0, edge: 0 }];
  initial.doors = [{ x: 1, y: 1, z: 0, edge: 0 }];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const geometry = () => page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const checksums: number[] = [];
    scene.getObjectByName('ship-rooms')!.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !(mesh.material as THREE.Material).name.startsWith('cabin/')) return;
      const values = mesh.geometry.getAttribute('position').array;
      let checksum = 0;
      for (let i = 0; i < values.length; i++) checksum += Math.round(values[i] * 10000) * (i % 61 + 1);
      checksums.push(checksum);
    });
    const props = ['cabin-interior-bunk', 'cabin-vanity-bunk', 'cabin-lounge-bunk'].map(name => {
      const object = scene.getObjectByName(name)!;
      return { name, position: object.position.toArray(), rotation: object.rotation.y };
    });
    return { checksums, props, camera: camera.matrixWorld.toArray(), projection: camera.projectionMatrix.toArray() };
  });
  const before = await geometry();
  expect(before.checksums.length).toBeGreaterThan(0);
  const selected = project(page, 0, 1);
  await page.mouse.click(selected.x, selected.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await expect(page.locator('#room-inspector')).toContainText('R: rotate hovered or selected furniture');
  const other = project(page, 4, 1);
  await page.mouse.move(other.x, other.y);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[0].rotation).toBe(1);
  const after = await geometry();
  expect(after.checksums).not.toEqual(before.checksums);
  expect(Math.cos(after.props[0].rotation - before.props[0].rotation)).toBeCloseTo(0);
  expect(Math.sin(after.props[0].rotation - before.props[0].rotation)).toBeCloseTo(-1);
  expect(after.props.slice(1)).toEqual(before.props.slice(1));
  expect(after.camera).toEqual(before.camera);
  expect(after.projection).toEqual(before.projection);
  expect((await saved(page))?.sim.rooms[0]).toEqual({ ...initial.sim.rooms[0],
    cells: initial.sim.rooms[0].cells.map((cell, index) => index === 0 ? { ...cell, rotation: 1 } : cell),
  });

  const desk = project(page, 0, 2);
  await page.mouse.click(desk.x, desk.y);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[1].rotation).toBe(0);
  const deskTurned = await geometry();
  expect(deskTurned.props[0]).toEqual(after.props[0]);
  expect(deskTurned.props[2]).toEqual(after.props[2]);
  expect(Math.cos(deskTurned.props[1].rotation - after.props[1].rotation)).toBeCloseTo(0);
  expect(Math.sin(deskTurned.props[1].rotation - after.props[1].rotation)).toBeCloseTo(-1);
  for (let i = 0; i < 3; i++) await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[1].rotation).toBe(3);
  expect((await geometry()).props).toEqual(after.props);
  await page.keyboard.press('Shift+r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].rotation).toBe(1);
  const allTurned = await geometry();
  for (let i = 0; i < allTurned.props.length; i++) {
    expect(allTurned.props[i].position).toEqual(after.props[i].position);
    expect(Math.sin(allTurned.props[i].rotation - after.props[i].rotation)).toBeCloseTo(-1);
    expect(Math.cos(allTurned.props[i].rotation - after.props[i].rotation)).toBeCloseTo(0);
  }
  const result = (await saved(page))!;
  expect(result.sim.funds).toBe(initial.sim.funds);
  expect(result.sim.rooms[0].cells).toEqual(initial.sim.rooms[0].cells.map((cell, index) => ({ ...cell,
    ...(index === 0 ? { rotation: 2 } : index === 1 ? { rotation: 0 } : {}),
  })));
  expect(result.walls).toEqual(initial.walls);
  expect(result.doors).toEqual(initial.doors);
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  await expect.poll(async () => (await geometry()).props).toEqual(allTurned.props);
  expect((await saved(page))!.sim.rooms).toEqual(result.sim.rooms);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const bed = scene.getObjectByName('cabin-interior-bunk')!;
    const center = bed.getWorldPosition(bed.position.clone());
    center.x += 0.5; center.z += 0.5; center.y += 0.2;
    camera.position.set(center.x + 6, center.y + 4, center.z + 6);
    camera.lookAt(center);
    (camera as THREE.OrthographicCamera).zoom = 7;
    (camera as THREE.OrthographicCamera).updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  });
  await page.screenshot({ path: 'test-results/independent-cabin-rotation.png' });
  expect(errors).toEqual([]);
});

test('R rotates hovered furniture without clicking, prioritizes hover, and falls back to the selection', async ({ page }) => {
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 0, 1), room(2, 'bunk', 4, 1)];
  await seed(page, initial);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  const selected = project(page, 0, 1), hovered = project(page, 4, 1), empty = project(page, 8, 4);
  await page.mouse.move(hovered.x, hovered.y);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[1].cells[0].rotation).toBe(1);
  expect((await saved(page))!.sim.rooms[0]).toEqual(initial.sim.rooms[0]);

  await page.mouse.click(selected.x, selected.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.mouse.move(hovered.x, hovered.y);
  await page.keyboard.press('Shift+r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[1].rotation).toBe(1);
  expect((await saved(page))!.sim.rooms[0]).toEqual(initial.sim.rooms[0]);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');

  await page.mouse.move(empty.x, empty.y);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[0].rotation).toBe(1);
  await page.locator('#top-funds').hover();
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[0].rotation).toBe(2);
  const result = (await saved(page))!;
  expect(result.sim.funds).toBe(initial.sim.funds);
  expect(result.walls).toEqual(initial.walls);
  expect(result.doors).toEqual(initial.doors);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))!.sim.rooms).toEqual(result.sim.rooms);
});

for (const interaction of ['selected', 'hovered'] as const) test(`Shift+R rotates all ${interaction} room contents while walls, doors and footprints remain fixed`, async ({ page }) => {
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 3, 1, 0, 3, 2), room(2, 'bunk', 0, 4, 0, 1, 1)];
  initial.walls = [{ x: 3, y: 1, z: 0, edge: 0, style: 'window_wall' }, { x: 8, y: 4, z: 0, edge: 1 }];
  initial.doors = [{ x: 5, y: 2, z: 0, edge: 2 }];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const furniture = () => page.evaluate(() => (window as ProbedWindow).__shipProbe!.scene.getObjectByName('deck-rooms-0')!
    .children.filter(prop => prop.userData.furnitureCell).map(prop => ({ name: prop.name,
      cell: prop.userData.furnitureCell as Cell, position: prop.position.toArray(), rotation: prop.rotation.y })));
  const before = await furniture(), target = project(page, 3, 1);
  if (interaction === 'selected') {
    await page.mouse.click(target.x, target.y);
    await expect(page.locator('#room-inspector')).toContainText('Room 1A');
    await page.locator('#top-funds').hover();
  } else await page.mouse.move(target.x, target.y);
  for (const [turn, rotation] of [1, 2, 3, 0].entries()) {
    await page.keyboard.press('Shift+r');
    await expect.poll(async () => (await saved(page))?.sim.rooms[0].rotation).toBe(rotation);
    const current = (await saved(page))!, after = await furniture();
    expect(current.sim.rooms[0]).toEqual({ ...initial.sim.rooms[0], rotation });
    expect(current.sim.rooms[1]).toEqual(initial.sim.rooms[1]);
    expect(current.sim.funds).toBe(initial.sim.funds);
    expect(current.walls).toEqual(initial.walls);
    expect(current.doors).toEqual(initial.doors);
    expect(after).toHaveLength(before.length);
    after.forEach((prop, index) => {
      expect(prop.position).toEqual(before[index].position);
      expect(prop.cell).toEqual(before[index].cell);
      const own = initial.sim.rooms[0].cells.some(cell => cell.x === prop.cell.x && cell.y === prop.cell.y);
      const expected = before[index].rotation - (own ? (turn + 1) * Math.PI / 2 : 0);
      expect(Math.cos(prop.rotation - expected)).toBeCloseTo(1);
      expect(Math.sin(prop.rotation - expected)).toBeCloseTo(0);
    });
  }
  const result = (await saved(page))!, rendered = await furniture();
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  expect((await saved(page))?.sim.rooms).toEqual(result.sim.rooms);
  expect((await saved(page))?.walls).toEqual(initial.walls);
  expect((await saved(page))?.doors).toEqual(initial.doors);
  expect(await furniture()).toEqual(rendered);
});

test('R keeps the selected piece when hovering empty floor in a different room', async ({ page }) => {
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 0, 1), room(2, 'bunk', 3, 1, 0, 3, 3)];
  initial.walls = [{ x: 0, y: 1, z: 0, edge: 0 }];
  await seed(page, initial);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  const piece = project(page, 0, 1), empty = project(page, 5, 1);
  await page.mouse.click(piece.x, piece.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.mouse.move(empty.x, empty.y);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells[0].rotation).toBe(1);
  expect((await saved(page))?.sim.rooms[1]).toEqual(initial.sim.rooms[1]);
  expect((await saved(page))?.walls).toEqual(initial.walls);
  expect((await saved(page))?.doors).toEqual(initial.doors);
});

test('R refreshes the hovered furnishing after the camera moves beneath a stationary pointer', async ({ page }) => {
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 3, 1, 0, 1, 1), room(2, 'bunk', 6, 1, 0, 1, 1)];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const target = project(page, 3, 1);
  await page.mouse.move(target.x, target.y);
  await page.evaluate(() => {
    const camera = (window as ProbedWindow).__shipProbe!.camera;
    camera.position.x += 3;
    camera.updateMatrixWorld(true);
  });
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[1].cells[0].rotation).toBe(1);
  expect((await saved(page))?.sim.rooms[0]).toEqual(initial.sim.rooms[0]);
});

for (const interaction of ['selected', 'hovered'] as const) test(`R on an empty ${interaction} room tile does not rotate other furniture`, async ({ page }) => {
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 3, 1, 0, 3, 3)];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const furniture = () => page.evaluate(() => (window as ProbedWindow).__shipProbe!.scene.getObjectByName('deck-rooms-0')!
    .children.filter(prop => prop.userData.furnitureCell).map(prop => ({ position: prop.position.toArray(), rotation: prop.rotation.y })));
  const before = await furniture(), empty = project(page, 5, 1);
  if (interaction === 'selected') {
    await page.mouse.click(empty.x, empty.y);
    await expect(page.locator('#room-inspector')).toContainText('Room 1A');
    await page.locator('#top-funds').hover();
  } else await page.mouse.move(empty.x, empty.y);
  await page.keyboard.press('r');
  await expect.poll(furniture).toEqual(before);
  expect((await saved(page))?.sim.rooms).toEqual(initial.sim.rooms);
  expect((await saved(page))?.walls).toEqual(initial.walls);
  expect((await saved(page))?.doors).toEqual(initial.doors);
});

for (const interaction of ['clicking', 'hovering'] as const) test(`${interaction} a raised slot cabinet rotates that furnishing instead of the floor behind it`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'slots', 3, 1, 0, 3, 3)];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const selected = await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const group = scene.getObjectByName('deck-rooms-0')!;
    const candidates = group.children.filter(prop => prop.userData.furnitureCell).map(prop => {
      // Cabinet top, above the deck plane: floor-only picking lands in another tile.
      const world = prop.localToWorld(prop.position.clone().set(0.213, 0.5, -0.3));
      const direction = camera.getWorldDirection(world.clone());
      const floor = world.clone().addScaledVector(direction, -(world.y - group.position.y) / direction.y);
      const screen = world.clone().project(camera);
      return { cell: prop.userData.furnitureCell as Cell, floor: { x: Math.floor(floor.x + 0.5), y: Math.floor(floor.z + 0.5) },
        screen: { x: (screen.x + 1) * innerWidth / 2, y: (1 - screen.y) * innerHeight / 2 } };
    });
    return candidates.sort((a, b) => b.screen.y - a.screen.y)[0];
  });
  expect(selected.floor).not.toEqual(selected.cell);
  if (interaction === 'clicking') {
    await page.mouse.click(selected.screen.x, selected.screen.y);
    await expect(page.locator('#room-inspector')).toContainText('Room 1A');
    await page.mouse.move(900, 750);
  } else {
    await page.mouse.move(selected.screen.x, selected.screen.y);
  }
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page))?.sim.rooms[0].cells.find(cell =>
    cell.x === selected.cell.x && cell.y === selected.cell.y)?.rotation).toBe(1);
  const result = (await saved(page))!;
  expect(result.sim.rooms[0].cells).toEqual(initial.sim.rooms[0].cells.map(cell =>
    cell.x === selected.cell.x && cell.y === selected.cell.y ? { ...cell, rotation: 1 } : cell));
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  expect((await saved(page))?.sim.rooms).toEqual(result.sim.rooms);
  expect(errors).toEqual([]);
});

test('placing a door in a multi-space bathroom preserves its stalls immediately and after reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await observeFurniture(page);
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'toilet', 4, 2, 0, 1, 2)];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const fixtures = () => page.evaluate(() => (window as ProbedWindow).__shipProbe!.scene.getObjectByName('deck-rooms-0')!
    .children.filter(prop => prop.userData.furnitureCell)
    .map(prop => ({ cell: prop.userData.furnitureCell, variant: prop.userData.furnitureVariant })));
  const before = await fixtures();
  expect(before.filter(prop => prop.variant === 'toilet_stall')).toHaveLength(2);
  await page.locator('#dock-tool-door').click();
  const doorway = project(page, 4, 2.49);
  await page.mouse.click(doorway.x, doorway.y);
  await expect.poll(async () => (await saved(page))?.doors.length).toBe(1);
  expect(await fixtures()).toEqual(before);
  expect((await saved(page))?.sim.rooms).toEqual(initial.sim.rooms);
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  expect(await fixtures()).toEqual(before);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__shipProbe!;
    const prop = scene.getObjectByName('deck-rooms-0')!.children.find(object => object.userData.furnitureCell)!;
    const center = prop.getWorldPosition(prop.position.clone());
    center.z += 0.5;
    camera.position.set(center.x + 6, center.y + 5, center.z + 6);
    camera.lookAt(center);
    (camera as THREE.OrthographicCamera).zoom = 7;
    (camera as THREE.OrthographicCamera).updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  });
  await page.screenshot({ path: 'test-results/multispace-bathroom-door.png' });
  expect(errors).toEqual([]);
});

async function observeFurniture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as ProbedWindow;
    const hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
  });
}

test('slanted glass clears existing furniture immediately and keeps placement previews clear across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const scope = window as ProbedWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  const initial = starterSave();
  initial.sim.rooms = [room(1, 'bunk', 0, 1)];
  initial.walls = [{ x: 0, y: 2, edge: 2, z: 0, style: 'glass' },
    { x: 3, y: 2, edge: 2, z: 0, style: 'slanted_glass' }];
  await seed(page, initial);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  const props = () => page.evaluate(() => {
    const scene = (window as ProbedWindow).__shipProbe!.scene;
    const rooms = scene.getObjectByName('ship-rooms')!;
    return ['cabin-interior-bunk', 'cabin-vanity-bunk', 'cabin-lounge-bunk'].map(name => Boolean(rooms.getObjectByName(name)));
  });
  expect(await props()).toEqual([true, true, true]);
  const edge = project(page, 0, 2.47);
  const replaceGlass = async (style: string) => {
    await page.locator('#dock-tool-wall').click();
    await page.locator(`[data-build-wall="${style}"]`).click();
    await page.mouse.click(edge.x, edge.y);
    await page.mouse.click(edge.x, edge.y);
    await expect.poll(async () => (await saved(page))?.walls.find(wall => wall.x === 0 && wall.y === 2)?.style).toBe(style);
  };
  await replaceGlass('slanted_tinted_glass');
  await expect.poll(props).toEqual([true, false, true]);
  await page.reload();
  await page.waitForFunction(() => (window as ProbedWindow).__shipProbe);
  expect(await props()).toEqual([true, false, true]);
  await replaceGlass('tinted_glass');
  await expect.poll(props).toEqual([true, true, true]);
  await replaceGlass('slanted_glass');
  await expect.poll(props).toEqual([true, false, true]);
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const previewCount = () => page.evaluate(() => (window as ProbedWindow).__shipProbe!.scene
    .getObjectByName('furniture-preview')?.children.length ?? -1);
  const blocked = project(page, 3, 2);
  await page.mouse.move(blocked.x, blocked.y);
  await page.mouse.down();
  await expect.poll(previewCount).toBe(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const clear = project(page, 4, 2);
  await page.mouse.move(clear.x, clear.y);
  await page.mouse.down();
  await expect.poll(previewCount).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await saved(page))!.sim.rooms).toEqual(initial.sim.rooms);
  expect(errors).toEqual([]);
});

test('R saves furniture orientation when placing and extending freeform rooms', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('.camera-tools')).toHaveCount(0);
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await page.keyboard.down('Alt');
  await drag(page, { x: 800, y: 500 }, { x: 900, y: 500 });
  await page.keyboard.up('Alt');
  const azimuth = Math.PI * 3 / 4 - 0.6;
  const point = project(page, 7, 3, 10, 6, 0, azimuth);
  await page.mouse.move(point.x, point.y);
  await page.screenshot({ path: 'test-results/furniture-preview-before-rotation.png' });
  await page.keyboard.press('r');
  await page.screenshot({ path: 'test-results/furniture-preview-after-rotation.png' });
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.some((room) => room.x === 7 && room.y === 3)).toBe(true);
  const placed = (await saved(page))!.sim.rooms.find((room) => room.x === 7 && room.y === 3)!;
  expect(placed.rotation).toBe(1);
  // New rooms inherit their orientation; only individually edited or extended cells need overrides.
  expect(placed.cells.every((cell) => cell.rotation === undefined)).toBe(true);
  await page.locator('[data-bottom-menu="ops"]').click();
  await page.locator('[data-build-room="toilet"]').click();
  const extension = project(page, 8, 3, 10, 6, 0, azimuth);
  await page.mouse.move(extension.x, extension.y);
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await page.mouse.click(extension.x, extension.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.some((room) => room.cells.some((cell) => cell.x === 8 && cell.y === 3))).toBe(true);
  const toiletCell = (await saved(page))!.sim.rooms.flatMap((room) => room.cells).find((cell) => cell.x === 8 && cell.y === 3)!;
  expect(toiletCell.rotation).toBe(2);
});

test('R rotates a room footprint before release and rejects a rotated footprint outside the deck', async ({ page }) => {
  const save = starterSave(); save.sim.rooms = [];
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const start = project(page, 2, 1), end = project(page, 4, 2);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.keyboard.press('r'); await page.mouse.up();
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(1);
  const placed = (await saved(page))!.sim.rooms[0];
  expect(placed.rotation).toBe(1);
  expect(placed.cells).toHaveLength(6);
  expect(placed.cells).toEqual(expect.arrayContaining([{ x: 2, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 3, y: 3 }]));
  const funds = (await saved(page))!.sim.funds;
  const edgeStart = project(page, 7, 5), edgeEnd = project(page, 9, 5);
  await page.mouse.move(edgeStart.x, edgeStart.y); await page.mouse.down();
  await page.mouse.move(edgeEnd.x, edgeEnd.y, { steps: 6 });
  await page.keyboard.press('r'); await page.mouse.up();
  await expect(page.locator('#hud-toast')).toContainText('fit entirely on the deck');
  expect((await saved(page))!.sim.rooms).toHaveLength(1);
  expect((await saved(page))!.sim.funds).toBe(funds);
});

test('R rotates copied rooms with their doors and walls and stays inactive outside drydock', async ({ page }) => {
  const save = starterSave();
  save.sim.rooms = [room(1, 'bunk', 0, 1, 0, 3, 2)];
  save.walls = [{ x: 0, y: 1, edge: 0, z: 0, style: 'slanted_tinted_glass' }];
  save.doors = [{ x: 2, y: 1, edge: 0, z: 0 }];
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-copy').click();
  await drag(page, project(page, 0, 1), project(page, 1, 1));
  await expect(page.locator('#active-tool-text')).toContainText('3×2');
  const point = project(page, 6, 2);
  await page.mouse.move(point.x, point.y);
  for (let i = 0; i < 4; i++) await page.keyboard.press('r');
  await expect(page.locator('#active-tool-text')).toContainText('3×2');
  await page.keyboard.press('r');
  await expect(page.locator('#active-tool-text')).toContainText('2×3');
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))?.sim.rooms.length).toBe(2);
  const result = (await saved(page))!;
  const copy = result.sim.rooms.find((room) => room.id !== 'room-1')!;
  expect(copy.rotation).toBe(1);
  expect(copy.cells).toEqual(expect.arrayContaining([{ x: 6, y: 2 }, { x: 7, y: 2 }, { x: 6, y: 3 }, { x: 7, y: 3 }, { x: 6, y: 4 }, { x: 7, y: 4 }]));
  expect(result.walls).toEqual(expect.arrayContaining([{ x: 7, y: 2, edge: 1, z: 0, style: 'slanted_tinted_glass' }]));
  expect(result.doors).toEqual(expect.arrayContaining([{ x: 7, y: 4, edge: 1, z: 0 }]));
  expect(result.sim.rooms.find((room) => room.id === 'room-1')!.cells).toEqual(save.sim.rooms[0].cells);
  // Rotation continues to affect the ghost while the pointer is over the room just placed.
  await page.keyboard.press('r');
  await expect(page.locator('#active-tool-text')).toContainText('3×2');
  expect((await saved(page))!.sim.rooms).toEqual(result.sim.rooms);
  for (let i = 0; i < 3; i++) await page.keyboard.press('r');
  const offDeck = project(page, 9, 5);
  await page.mouse.click(offDeck.x, offDeck.y);
  await expect(page.locator('#hud-toast')).toContainText('so they fit on this deck');
  expect((await saved(page))!.sim.rooms).toHaveLength(2);
  expect((await saved(page))!.sim.funds).toBe(result.sim.funds);
  await page.locator('#btn-sail').click();
  await expect(page.locator('#top-phase-pill')).toHaveClass(/sailing/);
  await page.keyboard.press('r');
  await expect(page.locator('#active-tool-pill')).not.toHaveClass(/visible/);
  expect((await saved(page))!.sim.rooms).toEqual(result.sim.rooms);
});

for (const [target, cost] of [['cocktail_bar', 900], ['buffet', 2100]] as const) {
  test(`branching snack upgrade to ${target} keeps the room and charges its own price`, async ({ page }) => {
    const save = starterSave();
    save.sim.vesselClassId = 'resort_liner';
    save.sim.reputation = 80;
    save.sim.unlockedTech = ['unlock_buffet'];
    // A mature ship has already received its progression rewards; isolate the upgrade price.
    save.sim.completedMilestones = ['ms_first_build', 'ms_first_voyage', 'ms_expand_vessel', 'ms_crew_up', 'ms_upgrade_vessel', 'ms_food_evolution', 'ms_perpetual_casino'];
    save.sim.unlockedAchievements = ACHIEVEMENT_CATALOG.map((achievement) => achievement.id);
    await seed(page, save);
    await page.goto('/');
    await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
    const point = project(page, 4, 1);
    await page.mouse.click(point.x, point.y);
    await expect(page.locator('[data-upgrade-zone="cocktail_bar"]')).toBeEnabled();
    await expect(page.locator('[data-upgrade-zone="buffet"]')).toBeEnabled();
    await page.locator(`[data-upgrade-zone="${target}"]`).click();
    await expect.poll(async () => (await saved(page))?.sim.rooms.find((room) => room.id === 'room-3')?.typeId).toBe(target);
    expect((await saved(page))!.sim.funds).toBe(save.sim.funds - cost);
    expect((await saved(page))!.sim.rooms.find((room) => room.id === 'room-3')?.cells).toEqual(save.sim.rooms[2].cells);
  });
}

test('reference home view overrides the retired flip setting and preserves picking after reload', async ({ page }) => {
  await seed(page, starterSave());
  await page.addInitScript(() => localStorage.setItem('mega_cruise_view_facing_left', 'true'));
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('#btn-flip-view')).toHaveCount(0);
  await expect(page.locator('#voyage-tracker')).toHaveCount(0);
  await page.mouse.move(800, 500);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(880, 500, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  const orbited = project(page, 0, 1, 10, 6, 0, Math.PI * 3 / 4 - 0.48);
  await page.mouse.click(orbited.x, orbited.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.keyboard.press('v');
  const point = project(page, 0, 1);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await page.keyboard.down('Alt');
  await drag(page, { x: 800, y: 500 }, { x: 910, y: 540 });
  await page.keyboard.up('Alt');
  await page.mouse.wheel(0, 300);
  await page.mouse.move(1100, 650);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(1180, 690, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.press('v');
  const crewCabin = project(page, 3, 4);
  await page.mouse.click(crewCabin.x, crewCabin.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1B');
  await page.mouse.wheel(0, -250);
  await page.keyboard.press('v');
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText('Room 1A');
  await expect(page.locator('canvas')).toHaveCount(1);
});

test('Pier 9 basin stays dry during refits and restores the ocean for sailing', async ({ page }) => {
  await seed(page, starterSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  // Sample open repair floor, below the ship and clear of the HUD. This catches
  // water drawn over the lowered concrete even when all gameplay controls work.
  const floorColor = async () => {
    const png = (await page.screenshot()).toString('base64');
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const surface = document.createElement('canvas');
      surface.width = image.width; surface.height = image.height;
      const context = surface.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return Array.from(context.getImageData(900, 790, 1, 1).data);
    }, png);
  };
  const isConcrete = async () => {
    const [r, , b] = await floorColor();
    return r > 25 && r > b * 0.95;
  };
  await expect.poll(isConcrete).toBe(true);
  await page.locator('#btn-sail').click();
  await expect(page.locator('#top-phase-pill')).toHaveClass(/sailing/);
  await expect.poll(async () => {
    const [r, , b] = await floorColor();
    return b > r * 1.5;
  }).toBe(true);
  await page.locator('#btn-return-now').click();
  await page.locator('#btn-return-drydock').click();
  await expect(page.locator('#btn-return-drydock')).toHaveCount(0);
  await expect(page.locator('#btn-sail')).toBeVisible();
  await expect.poll(isConcrete).toBe(true);
  await expect(page.locator('canvas')).toHaveCount(1);
  // A low, wide camera used to clip away the entire foreground land.
  await page.keyboard.down('Alt');
  await drag(page, { x: 1100, y: 500 }, { x: 1100, y: 600 });
  await page.keyboard.up('Alt');
  await page.mouse.wheel(0, 1200);
  await expect.poll(isConcrete).toBe(true);
});

test('stairs tool places a column, blocks rooms, and persists through reload', async ({ page }) => {
  const save = starterSave();
  save.sim.rooms = [];
  save.sim.deckCount = 2;
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-stair="column"]')).toBeVisible();
  await page.locator('[data-build-stair="column"]').click();
  const point = project(page, 2, 2, 11);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await saved(page))?.stairs?.length).toBe(2);
  const stairs = (await saved(page))!.stairs!;
  expect(stairs).toEqual(
    expect.arrayContaining([
      { x: 2, y: 2, z: 0, graphic: 'column' },
      { x: 1, y: 2, z: 1, graphic: 'column' },
    ])
  );
  // Rooms cannot overwrite stair cells.
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  await drag(page, project(page, 2, 2, 11), project(page, 3, 3, 11));
  await expect(page.locator('#hud-toast')).toContainText(/stairs|Gangway/i);
  expect((await saved(page))!.sim.rooms).toHaveLength(0);
  await page.reload();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  expect((await saved(page))!.stairs).toEqual(
    expect.arrayContaining([
      { x: 2, y: 2, z: 0, graphic: 'column' },
      { x: 1, y: 2, z: 1, graphic: 'column' },
    ])
  );
});

for (const interaction of ['selected', 'hovered'] as const) test(`R rotates stair previews and ${interaction} flights across decks and reload, and is inactive while sailing`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const save = starterSave();
  save.sim.deckCount = 2;
  await seed(page, save);
  await page.addInitScript(() => {
    const scope = window as ProbedWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__shipProbe = { scene, camera };
        render.call(this, scene, camera);
      };
    });
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  const cameraBefore = await page.evaluate(() => Array.from((window as ProbedWindow).__shipProbe!.camera.matrixWorld.elements));
  const yaw = (deck?: number) => page.evaluate(deck => {
    const scene = (window as ProbedWindow).__shipProbe!.scene;
    const parent = deck === undefined ? scene : scene.getObjectByName(`deck-floor-${deck}`);
    return parent?.getObjectByName(deck === 1 ? 'stair-2-2' : 'stair-3-2')?.rotation.y;
  }, deck);
  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="column"]').click();
  await expect(page.locator('#active-tool-text')).toContainText('R to rotate');
  const point = project(page, 3, 2, 11);
  await page.mouse.move(point.x, point.y);
  for (const rotation of [1, 2, 3, 0, 1]) {
    await page.keyboard.press('r');
    await expect.poll(() => yaw()).toBe(-rotation * Math.PI / 2);
  }
  await page.mouse.click(point.x, point.y);
  const placed: SavedStair[] = [
    { x: 3, y: 2, z: 0, graphic: 'column', rotation: 1 },
    { x: 2, y: 2, z: 1, graphic: 'column', rotation: 1 },
  ];
  await expect.poll(async () => (await saved(page))?.stairs).toEqual(placed);
  await expect.poll(() => yaw(0)).toBe(-Math.PI / 2);
  const funds = (await saved(page))!.sim.funds;
  await page.locator('#dock-tool-select').click();
  if (interaction === 'selected') await page.mouse.click(point.x, point.y);
  else await page.mouse.move(point.x, point.y);
  await page.keyboard.press('r');
  const rotated = placed.map(stair => ({ ...stair, rotation: 2 }));
  await expect.poll(async () => (await saved(page))?.stairs).toEqual(rotated);
  await expect.poll(() => yaw(0)).toBe(-Math.PI);
  expect((await saved(page))!.sim.funds).toBe(funds);
  expect(await page.evaluate(() => Array.from((window as ProbedWindow).__shipProbe!.camera.matrixWorld.elements))).toEqual(cameraBefore);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__shipProbe));
  expect((await saved(page))!.stairs).toEqual(rotated);
  await expect.poll(() => yaw(0)).toBe(-Math.PI);
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/2');
  await expect.poll(() => yaw(1)).toBe(-Math.PI);
  await page.keyboard.press('q');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 1/2');
  await page.locator('#btn-sail').click();
  await expect(page.locator('#top-phase-pill')).toHaveClass(/sailing/);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.press('r');
  await expect.poll(() => yaw(0)).toBe(-Math.PI);
  expect((await saved(page))!.stairs).toEqual(rotated);
  expect(errors).toEqual([]);
});

test('single stairs place paired graphics and red-block when a neighbor deck has a room', async ({ page }) => {
  const save = starterSave();
  save.sim.rooms = [room(1, 'bunk', 3, 2, 1, 1, 1)];
  save.sim.deckCount = 2;
  await seed(page, save);
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="single"]').click();
  // Deck 0 targeting (4,2) aligns with the occupied (3,2) on the shorter deck above.
  await page.mouse.click(project(page, 4, 2, 11).x, project(page, 4, 2, 11).y);
  await expect(page.locator('#hud-toast')).toContainText(/Blocked/i);
  expect((await saved(page))?.stairs ?? []).toHaveLength(0);
  // Clear path: a single stair at empty (1,1) pairs an up flight with a down landing.
  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="single"]').click();
  await page.mouse.click(project(page, 1, 1, 11).x, project(page, 1, 1, 11).y);
  await expect.poll(async () => (await saved(page))?.stairs?.length).toBe(2);
  expect((await saved(page))!.stairs).toEqual(
    expect.arrayContaining([
      { x: 1, y: 1, z: 0, graphic: 'up' },
      { x: 0, y: 1, z: 1, graphic: 'down' },
    ])
  );
});

test('drydock land leaves the full extended basins clear up to their outside gates', () => {
  for (const vessel of Object.values(VESSEL_CLASSES)) {
    for (const [width, height] of [[vessel.baseWidth, vessel.baseHeight], [vessel.maxWidth, vessel.maxHeight]]) {
      const layout = createDrydockLayout(width, height);
      for (const [index, lock] of layout.locks.entries()) {
        expect(lock.width).toBeGreaterThanOrEqual(height + 2);
        expect(lock.outerX).toBe(layout.basins[index].minX);
        expect(lock.centerZ - lock.width / 2).toBeGreaterThan(layout.basins[index].minZ + 1);
        expect(lock.centerZ + lock.width / 2).toBeLessThan(layout.basins[index].maxZ - 1);
      }
      for (const land of layout.land) {
        expect(land.maxX).toBeGreaterThan(land.minX);
        expect(land.maxZ).toBeGreaterThan(land.minZ);
        for (const clear of layout.basins) {
          const overlapX = Math.max(0, Math.min(land.maxX, clear.maxX) - Math.max(land.minX, clear.minX));
          const overlapZ = Math.max(0, Math.min(land.maxZ, clear.maxZ) - Math.max(land.minZ, clear.minZ));
          expect(overlapX * overlapZ).toBe(0);
        }
      }
    }
  }
});

test('single outside gates retain seaward anchors and ships center in equally spaced berths', () => {
  // Seaward X anchors stay fixed; the second berth moves closer to match later quay gaps.
  for (const [width, height, outerX, secondCenter] of [
    [10, 6, -26, -21.25], [12, 7, -26, -21.75], [12, 8, -26, -22.25], [14, 9, -28, -22.75],
    [16, 10, -30, -23.25], [18, 11, -32, -23.75], [20, 12, -34, -24.25], [22, 13, -36, -24.75],
  ]) {
    const layout = createDrydockLayout(width, height);
    expect(layout.locks).toEqual([
      { centerZ: (height - 1) / 2, width: height + 5, outerX },
      { centerZ: secondCenter, width: height + 5, outerX },
    ]);
    const [basin] = layout.basins;
    expect(basin.minX).toBeLessThan(-2);
    expect(basin.maxX).toBeGreaterThan(width + 2);
    expect(basin.minZ).toBeLessThan(-2);
    expect(basin.maxZ).toBeGreaterThan(height + 2);
    expect(basin.minX).toBe(outerX);
    expect(basin.maxX - basin.minX).toBeGreaterThan(width + bowLength(height) + 1.85 + 20);
    const stern = -1.85 + layout.shipOffsetX, bow = width + bowLength(height) + layout.shipOffsetX;
    expect(stern - basin.minX).toBeCloseTo(basin.maxX - bow);
    expect((stern + bow) / 2).toBeCloseTo((basin.minX + basin.maxX) / 2);
    expect(stern - basin.minX).toBeGreaterThan(10);
    expect(layout.yardStartX).toBe(-8);
  }
});
