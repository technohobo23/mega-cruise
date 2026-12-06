import { test, expect, type Page } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type SavedWallSegment, type StairCell } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { deckColumnOffsetX, SLANTED_WINDOW_RAKE, TIAMAT_STERN_VERSION, tiamatSternRows } from '@/sim/DeckLayout';
import type { OwnedShip, RoomInstance } from '@/sim/types';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { deckElevation, deckOffsetX } from '@/systems/ThreeAssets';
import { createFleetDrydockLayout } from '@/systems/DrydockLayout';

const KEY = 'mega_cruise_save_v2';
const cabin: RoomInstance = { id: 'room-1', code: '1A', typeId: 'bunk', x: 3, y: 1, z: 0,
  cells: [{ x: 3, y: 1 }, { x: 4, y: 1 }, { x: 3, y: 2 }, { x: 4, y: 2 }], cleanliness: 100, broken: false };
const walls: SavedWallSegment[] = [{ x: 7, y: 2, z: 0, edge: 0, style: 'glass' },
  { x: 2, y: 1, z: 3, edge: 0, style: 'glass' }];
const doors = [{ x: 8, y: 2, z: 0, edge: 0 as const }];
const stairs: StairCell[] = [{ x: 6, y: 3, z: 0, graphic: 'up' }, { x: 6, y: 3, z: 1, graphic: 'down' }];

function simulation() {
  return new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
}

function legacySave() {
  const sim = simulation();
  sim.importSaveData({ ...sim.exportSaveData(), funds: 900_000, reputation: 100, voyageNumber: 8,
    vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12, deckCount: 12,
    rooms: [structuredClone(cabin)], nextRoomSeq: 2 });
  const data = sim.exportSaveData();
  delete data.tiamatSternVersion;
  const inactive: OwnedShip = { ...sim.getOwnedShips()[0], id: 'ship-2', berth: 1 };
  data.inactiveShips = [inactive];
  return { sim: data, walls, doors, stairs, bowGlazingVersion: 1,
    shipLayouts: { 'ship-1': { walls, doors, stairs, activeDeck: 0 }, 'ship-2': { walls, doors, stairs, activeDeck: 3 } } };
}

test('reclaimed tiles fit the extended lower stern and unchanged upper wing profiles', () => {
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  const added: number[] = [];
  for (let z = 0; z < 12; z++) {
    const shape = tiamatDeckOutline(70, 12, z);
    const world = shape.getPoints(32).map(p => p.x + deckOffsetX(z, 'tiamat'));
    expect(Math.min(...world)).toBeCloseTo((z < 3 ? -10.4 : -7.4) + z * 0.08, 10);
    expect(shape.getPoints(32)).toHaveLength(z < 3 ? 132 : 200);
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 64), new THREE.MeshBasicMaterial());
    let count = 0;
    try {
      for (let x = 0; x < tiamatSternRows(z); x++) for (let y = 0; y < 12; y++) {
        if (!deck.isBuildableCell(x, y, z)) continue;
        count++;
        for (const dx of [-0.499, 0.499]) for (const dy of [-0.499, 0.499]) {
          const cast = new THREE.Raycaster(new THREE.Vector3(x + dx, -(y + dy), 1), new THREE.Vector3(0, 0, -1));
          expect(cast.intersectObject(mesh).length, `Deck ${z + 1}, tile ${x},${y}`).toBeGreaterThan(0);
        }
      }
    } finally { mesh.geometry.dispose(); mesh.material.dispose(); }
    added.push(count);
  }
  expect(added).toEqual([106, 106, 94, 34, 26, 22, 18, 14, 10, 4, 0, 0]);
  expect(deck.isBuildableCell(0, 0, 0)).toBe(false);
  expect(deck.isBuildableCell(0, 2, 0)).toBe(true);
  expect(deck.isBuildableCell(0, 1, 3)).toBe(true);
  expect(deck.isBuildableCell(0, 3, 3)).toBe(false);
  expect(deck.isBuildableCell(0, 5, 3)).toBe(false);
});

test('old active and berthed stern layouts convert once without moving interiors or boarding access', () => {
  const old = legacySave(), sim = simulation();
  expect(sim.importSaveData(old.sim)).toBe(true);
  const shifted = { ...cabin, x: cabin.x + 9, cells: cabin.cells.map(c => ({ ...c, x: c.x + 9 })) };
  expect(sim.getRooms()).toEqual([shifted]);
  expect(sim.getOwnedShips()[1].rooms).toEqual([shifted]);
  expect(sim.getSnapshot().funds).toBe(old.sim.funds);
  const dockBefore = createFleetDrydockLayout(sim.getSnapshot().fleet);
  const saved = JSON.parse(JSON.stringify(sim.exportSaveData()));
  expect(saved.tiamatSternVersion).toBe(TIAMAT_STERN_VERSION);
  sim.importSaveData(saved);
  expect(sim.getRooms()).toEqual([shifted]);
  expect(createFleetDrydockLayout(sim.getSnapshot().fleet)).toEqual(dockBefore);
  expect(sim.selectShip('ship-2').ok).toBe(true);
  expect(sim.getRooms()).toEqual([shifted]);
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  deck.importAllWalls(70, 12, 12, walls, doors, stairs, false, 1, 0);
  expect(deck.exportAllWalls()).toEqual(walls.map(w => ({ ...w, x: w.x + tiamatSternRows(w.z) })));
  expect(deck.exportAllDoors()).toEqual(doors.map(d => ({ ...d, x: d.x + tiamatSternRows(d.z) })));
  expect(deck.exportAllStairs()).toEqual(stairs.map(s => ({ ...s, x: s.x + tiamatSternRows(s.z) })));
  for (let z = 0; z < 12; z++) {
    expect(3 + tiamatSternRows(z) + deckOffsetX(z, 'tiamat')).toBeCloseTo(3 - z * SLANTED_WINDOW_RAKE);
    expect(deck.getGangwayCell(z).x + deckOffsetX(z, 'tiamat')).toBeCloseTo(35 - z * SLANTED_WINDOW_RAKE);
  }
});

test('stern construction and paths stay on solid deck and stairs align across the stepped grid', () => {
  const sim = simulation();
  sim.importSaveData(legacySave().sim);
  expect(sim.placeZoneRect('bunk', 0, 1, 1, 2, 0).ok).toBe(true);
  expect(sim.placeZoneRect('bunk', 0, 1, 1, 2, 3).ok).toBe(true);
  const saved = sim.exportSaveData();
  expect(sim.placeZoneRect('bunk', 0, 0, 1, 1, 0).ok).toBe(false);
  expect(sim.placeZoneRect('bunk', 2, 2, 4, 8, 3).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(saved);
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  expect(deck.validateRoomRect({ x0: 0, y0: 1, x1: 1, y1: 2 }, 0).ok).toBe(true);
  expect(deck.planStairPlacement('up', 1, 5, 0)).toHaveLength(2);
  expect(deck.planStairPlacement('column', 1, 5, 0)).toBeNull();
  const column = deck.planStairPlacement('column', 10, 2, 2)!;
  expect(column).toHaveLength(12);
  expect(new Set(column.map(c => c.x + deckColumnOffsetX(c.z, 'tiamat'))).size).toBe(1);
  const path = deck.findTilePath(0, 2, 10, 2, 0);
  expect(path.at(-1)).toEqual({ x: 10, y: 2 });
  expect(path.every(c => deck.isBuildableCell(c.x, c.y, 0))).toBe(true);
  const around = deck.findTilePath(0, 1, 0, 10, 3);
  expect(around.some(c => c.x >= 19)).toBe(true);
  expect(around.every(c => deck.isBuildableCell(c.x, c.y, 3))).toBe(true);
});

test('the previous reclaimed stern gains three lower rows once while rooms and access retain world positions', () => {
  const old = legacySave();
  old.sim.tiamatSternVersion = 1;
  const sim = simulation();
  expect(sim.importSaveData(old.sim)).toBe(true);
  expect(sim.getRooms()[0].x).toBe(cabin.x + 3);
  expect(sim.getOwnedShips()[1].rooms[0].x).toBe(cabin.x + 3);
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  deck.importAllWalls(70, 12, 12, walls, doors, stairs, false, 1, 1);
  expect(deck.exportAllWalls()).toEqual(walls.map(w => ({ ...w, x: w.x + (w.z < 3 ? 3 : 0) })));
  expect(deck.exportAllDoors()[0].x).toBe(doors[0].x + 3);
  expect(deck.exportAllStairs()).toEqual(stairs.map(s => ({ ...s, x: s.x + 3 })));
  const migrated = sim.exportSaveData();
  sim.importSaveData(migrated);
  expect(sim.getRooms()).toEqual(migrated.rooms);
  expect(sim.getSnapshot().funds).toBe(old.sim.funds);
});

type Saved = { sim: { tiamatSternVersion: number; funds: number; activeShipId: string; rooms: RoomInstance[]; inactiveShips: OwnedShip[] };
  walls: SavedWallSegment[]; doors: typeof doors; stairs: StairCell[]; shipLayouts: Record<string, unknown> };
type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __sternProbe?: { scene: THREE.Scene; camera: THREE.Camera } };
const savedGame = (page: Page): Promise<Saved> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY);

async function point(page: Page, x: number, y: number, z: number) {
  return page.evaluate(({ x, y, z, elevation }) => {
    const { scene, camera } = (window as ProbeWindow).__sternProbe!;
    const ship = scene.children.find(node => node.userData.active === true)!;
    const floor = ship.getObjectByName(`deck-floor-${z}`)!;
    const p = ship.position.clone().set(x + floor.position.x, elevation, y).applyMatrix4(ship.matrixWorld).project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
  }, { x, y, z, elevation: deckElevation(z) });
}

async function buildCabin(page: Page, x0: number, y0: number, x1: number, y1: number, z: number) {
  await page.locator('[data-bottom-menu="cabins"]').click();
  await page.locator('[data-build-room="bunk"]').click();
  const start = await point(page, x0, y0, z), end = await point(page, x1, y1, z);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 }); await page.mouse.up();
  await page.keyboard.press('Escape');
}

test('players reclaim lower stern and upper wings, place stairs, reload and switch boats without losing layouts', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(initial => {
    if (!sessionStorage.getItem('stern-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(initial));
      sessionStorage.setItem('stern-seeded', 'yes');
    }
    const scope = window as ProbeWindow, hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__sternProbe = { scene: scene as THREE.Scene, camera };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
  }, legacySave());
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbeWindow).__sternProbe);
  await expect(page.locator('#dock-deck-size')).toHaveText('79×12');
  await expect.poll(async () => (await savedGame(page)).sim.tiamatSternVersion).toBe(TIAMAT_STERN_VERSION);
  const converted = await savedGame(page);
  expect(converted.sim.rooms[0].x).toBe(12);
  expect(converted.walls[0].x).toBe(16);
  expect(converted.doors[0].x).toBe(17);
  expect(converted.stairs[0].x).toBe(15);
  await buildCabin(page, 0, 1, 1, 2, 0);
  await expect.poll(async () => (await savedGame(page)).sim.rooms.length).toBe(2);
  await page.locator('#dock-tool-stairs').click();
  await page.locator('[data-build-stair="up"]').click();
  const stair = await point(page, 1, 5, 0);
  await page.mouse.click(stair.x, stair.y);
  await expect.poll(async () => (await savedGame(page)).stairs.length).toBe(4);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/tiamat-reclaimed-lower-stern.png' });
  await page.locator('[data-mm-deck="3"]').click();
  await expect(page.locator('#dock-deck-size')).toHaveText('75×12');
  await buildCabin(page, 0, 1, 1, 2, 3);
  await expect.poll(async () => (await savedGame(page)).sim.rooms.length).toBe(3);
  const before = await savedGame(page);
  await buildCabin(page, 2, 2, 4, 8, 3);
  await expect(page.locator('#hud-toast')).toContainText('Keep the stern canyon open');
  expect((await savedGame(page)).sim.rooms).toEqual(before.sim.rooms);
  expect((await savedGame(page)).sim.funds).toBe(before.sim.funds);
  await page.screenshot({ path: 'test-results/tiamat-reclaimed-wing.png' });
  await page.reload();
  await expect(page.locator('[data-mm-deck="3"]')).toHaveClass(/active/);
  expect((await savedGame(page)).sim.rooms).toEqual(before.sim.rooms);
  expect((await savedGame(page)).stairs).toEqual(before.stairs);
  await page.locator('[data-select-ship="ship-2"]').click();
  await expect.poll(async () => (await savedGame(page)).sim.activeShipId).toBe('ship-2');
  expect((await savedGame(page)).sim.rooms).toEqual([converted.sim.rooms[0]]);
  expect((await savedGame(page)).walls).toEqual(converted.walls);
  await page.locator('[data-select-ship="ship-1"]').click();
  await expect.poll(async () => (await savedGame(page)).sim.activeShipId).toBe('ship-1');
  expect((await savedGame(page)).sim.rooms).toEqual(before.sim.rooms);
  expect((await savedGame(page)).stairs).toEqual(before.stairs);
  expect(errors).toEqual([]);
});
