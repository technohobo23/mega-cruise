import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type SavedWallSegment, type StairCell } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { deckColumnOffsetX, deckShellOffsetX, STERN_BALCONY_VERSION } from '@/sim/DeckLayout';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import type { OwnedShip, RoomInstance } from '@/sim/types';
import { deckOffsetX } from '@/systems/ThreeAssets';

const cabin: RoomInstance = { id: 'room-1', code: '1A', typeId: 'bunk', x: 3, y: 1, z: 0,
  cells: [{ x: 3, y: 1 }, { x: 4, y: 1 }], cleanliness: 75, broken: false };
const simulation = () => new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });

for (const vessel of Object.values(VESSEL_CLASSES)) {
  test(`${vessel.name}: lower stern terraces remain outside the upper deck at every supported deck count`, () => {
    for (let count = vessel.baseDecks; count <= vessel.maxDecks; count++) {
      const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, count, vessel.id);
      const sim = simulation();
      sim.importSaveData({ ...sim.exportSaveData(), vesselClassId: vessel.id,
        hullWidth: vessel.baseWidth, hullHeight: vessel.baseHeight, deckCount: count });
      for (let z = 0; z < count; z++) {
        const extension = vessel.id === 'tiamat' ? 0 : count - 1 - z;
        expect(deck.getWidth(z)).toBe(vessel.baseWidth + extension);
        expect(sim.getDeckWidth(z)).toBe(deck.getWidth(z));
        expect(sim.getGangwayCell(z)).toEqual(deck.getGangwayCell(z));
        if (vessel.id === 'tiamat') continue;
        expect(deck.isBuildableCell(0, 1, z)).toBe(z % 2 === 0);
        expect(deck.isBuildableCell(deck.getWidth(z) - 1, 1, z)).toBe(true);
        expect(deck.isBuildableCell(deck.getWidth(z), 1, z)).toBe(false);
        if (z > 0) {
          // The fractional setback belongs to the two ends; interior grids stay aligned.
          expect(deckShellOffsetX(z, vessel.id) - deckShellOffsetX(z - 1, vessel.id)).toBe(0.5);
          expect(deck.getWidth(z) + deckShellOffsetX(z, vessel.id))
            .toBe(deck.getWidth(z - 1) + deckShellOffsetX(z - 1, vessel.id) - 0.5);
        }
      }
    }
  });
}

function legacyFleet() {
  const sim = simulation();
  const fleet = Object.values(VESSEL_CLASSES).map((vessel, index): OwnedShip => ({
    ...sim.getOwnedShips()[0], id: `ship-${index + 1}`, berth: index, vesselClassId: vessel.id,
    hullWidth: vessel.baseWidth, hullHeight: vessel.baseHeight, deckCount: vessel.maxDecks,
    rooms: [structuredClone(cabin)],
  }));
  const active = fleet[0];
  return { ...sim.exportSaveData(), ...active, activeShipId: active.id, activeBerth: 0,
    funds: 54321, sternBalconyVersion: 2, sternBalconyRows: 1, inactiveShips: fleet.slice(1) };
}

test('shared-grid saves migrate active and berthed interiors and access cells once, excluding Tiamat', () => {
  const old = legacyFleet(), sim = simulation();
  expect(sim.importSaveData(old)).toBe(true);
  for (const ship of sim.getOwnedShips()) {
    const extension = ship.vesselClassId === 'tiamat' ? 0 : ship.deckCount - 1;
    expect(ship.rooms).toEqual([{ ...cabin, x: cabin.x + extension,
      cells: cabin.cells.map(cell => ({ ...cell, x: cell.x + extension })) }]);
    const wall: SavedWallSegment = { x: 3, y: 1, edge: 0, z: 0, style: 'glass' };
    const door = { x: 4, y: 1, edge: 0 as const, z: 0 };
    const stairs: StairCell[] = Array.from({ length: ship.deckCount }, (_, z) => ({ x: 7, y: 2, z, graphic: 'column' }));
    const deck = new DeckManager(ship.hullWidth, ship.hullHeight, ship.deckCount, ship.vesselClassId);
    deck.importAllWalls(ship.hullWidth, ship.hullHeight, ship.deckCount, [wall], [door], stairs, false, 1, 2, 2);
    expect(deck.exportAllWalls()).toEqual([{ ...wall, x: wall.x + extension }]);
    expect(deck.exportAllDoors()).toEqual([{ ...door, x: door.x + extension }]);
    expect(deck.exportAllStairs()).toEqual(stairs.map(stair => ({ ...stair,
      x: stair.x + extension - deckColumnOffsetX(stair.z, ship.vesselClassId) })));
    if (ship.vesselClassId !== 'tiamat') expect(deck.computeShipAccessConnectivity(ship.rooms).stairsConnectAllDecks).toBe(true);
    const saved = deck.exportAllWalls(), savedDoors = deck.exportAllDoors(), savedStairs = deck.exportAllStairs();
    deck.importAllWalls(ship.hullWidth, ship.hullHeight, ship.deckCount, saved, savedDoors, savedStairs);
    expect(deck.exportAllWalls()).toEqual(saved);
    expect(deck.exportAllDoors()).toEqual(savedDoors);
    expect(deck.exportAllStairs()).toEqual(savedStairs);
  }
  const saved = sim.exportSaveData();
  expect(saved.sternBalconyVersion).toBe(STERN_BALCONY_VERSION);
  const fleet = sim.getOwnedShips();
  expect(sim.importSaveData(JSON.parse(JSON.stringify(saved)))).toBe(true);
  expect(sim.getOwnedShips()).toEqual(fleet);
  expect(sim.getSnapshot().funds).toBe(old.funds);
});

test('saved fleet stern rows render correctly after loading, switching ships and reloading', async ({ page }) => {
  test.setTimeout(120_000);
  const old = legacyFleet();
  const layouts = Object.fromEntries(['ship-2', 'ship-3', 'ship-4', 'ship-5'].map(id => [id,
    { walls: [{ x: 3, y: 1, edge: 0, z: 0, style: 'glass' }], doors: [], stairs: [], activeDeck: 0 }]));
  await page.addInitScript(initial => {
    if (!sessionStorage.getItem('stern-decks-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(initial));
      sessionStorage.setItem('stern-decks-seeded', 'yes');
    }
    const hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('ship-renderer')) Object.assign(window, { __sternDeckScene: scene });
        render.call(this, scene, camera);
      };
    });
    Object.assign(window, { __THREE_DEVTOOLS__: hook });
  }, { sim: old, walls: [{ x: 3, y: 1, edge: 0, z: 0, style: 'glass' }], doors: [], stairs: [], bowGlazingVersion: 1, shipLayouts: layouts });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  for (const [index, vessel] of Object.values(VESSEL_CLASSES).entries()) {
    const id = `ship-${index + 1}`, extension = vessel.id === 'tiamat' ? 0 : vessel.maxDecks - 1;
    await page.locator(`[data-select-ship="${id}"]`).click();
    await page.locator(`[data-mm-deck="${vessel.maxDecks - 1}"]`).click();
    const floors = await page.evaluate(() => {
      const scene = (window as Window & { __sternDeckScene?: THREE.Scene }).__sternDeckScene!;
      const ship = scene.children.find(node => node.userData.active === true)!;
      return Array.from({ length: 12 }, (_, z) => ship.getObjectByName(`deck-floor-${z}`))
        .filter((floor): floor is THREE.Object3D => !!floor)
        .map(floor => ({ x: floor.position.x,
          count: (floor.children.find(node => (node as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh).count }));
    });
    expect(floors).toHaveLength(vessel.maxDecks);
    for (let z = 0; z < floors.length; z++) {
      expect(floors[z].x).toBeCloseTo(deckOffsetX(z, vessel.id));
      if (vessel.id !== 'tiamat') expect(floors[z].count).toBe((vessel.baseWidth + extension - z) * vessel.baseHeight
        - (z % 2 ? vessel.baseHeight + 4 : 4));
    }
    await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.activeShipId)).toBe(id);
    const loaded = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
    expect(loaded.sim.rooms[0].x).toBe(cabin.x + extension);
    expect(loaded.walls).toEqual([{ x: 3 + extension, y: 1, edge: 0, z: 0, style: 'glass' }]);
    expect(loaded.sim.funds).toBe(old.funds);
    if (vessel.id === 'mega_leviathan') await page.screenshot({ path: 'test-results/restored-stern-decks.png' });
    await page.reload();
    await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms[0].x)).toBe(cabin.x + extension);
  }
  expect(errors).toEqual([]);
});
