import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { getEligibleRoomsForRole } from '@/sim/staffing';
import type { RoomInstance, SimSnapshot } from '@/sim/types';
import { planRoomProps } from '@/systems/FurnitureOrientation';
import { RoomModels } from '@/systems/RoomModels';
import { ShipAgents } from '@/systems/ShipAgents';
import { DECK_CLEAR_HEIGHT, ThreeAssets, deckElevation } from '@/systems/ThreeAssets';
import { parkPathBlockers } from '@/systems/WaterslideLayout';

const rectangle = (x: number, y: number, w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));

function simulation(overrides: Record<string, unknown> = {}): GameSim {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, reputation: 100, hullWidth: 14, hullHeight: 9,
    deckCount: 1, vesselClassId: 'party_ferry', rooms: [], unlockedTech: ['unlock_pool'],
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id),
    unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id), ...overrides });
  return sim;
}

test('cabanas unlock with Pool Engineering and expand separately from Pool Deck, charging only new tiles', () => {
  const sim = simulation({ unlockedTech: [], voyageNumber: 3 }), funds = sim.getSnapshot().funds;
  expect(sim.placeRoom('cabana', 2, 2, 0)).toMatchObject({ ok: false, message: expect.stringContaining('Pool Engineering license') });
  expect(sim.getSnapshot().funds).toBe(funds);
  expect(sim.unlockTech('unlock_pool')).toEqual({ ok: true });
  const licensedFunds = sim.getSnapshot().funds;
  expect(sim.placeRoom('cabana', 2, 2, 0)).toEqual({ ok: true });
  const id = sim.getRoomAt(2, 2, 0)!.id;
  expect(sim.placeRoom('cabana', 3, 2, 0)).toEqual({ ok: true });
  expect(sim.placeZoneRect('cabana', 2, 2, 4, 3, 0, false, { x: 2, y: 2 })).toEqual({ ok: true });
  expect(sim.getRoomAt(4, 3, 0)).toMatchObject({ id, cells: expect.any(Array) });
  expect(sim.getRoomAt(2, 2, 0)!.cells).toHaveLength(6);
  expect(sim.getSnapshot().funds).toBe(licensedFunds - 3400 - 5 * 450);
  expect(sim.undoBuildAction()).toEqual({ ok: true });
  expect(sim.getRoomAt(2, 2, 0)!.cells).toHaveLength(2);
  expect(sim.getSnapshot().funds).toBe(licensedFunds - 3400 - 450);
  expect(sim.rotateFurniture(id, 2, 2)).toEqual({ ok: true });
  expect(sim.placeRoom('pool', 2, 3, 0)).toEqual({ ok: true });
  expect(sim.getSnapshot().rooms.map(room => room.typeId)).toEqual(['cabana', 'pool']);
  expect(sim.placeRoomCells('cabana', rectangle(6, 2, 2, 1), 0, 1)).toMatchObject({ ok: true });
  const restored = simulation({ unlockedTech: [] });
  expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
  expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
  expect(restored.getSnapshot().funds).toBe(sim.getSnapshot().funds);
  expect(restored.removeRoom(2, 2, 0)).toMatchObject({ ok: true });
  expect(restored.getSnapshot().rooms.map(room => room.typeId)).toEqual(['pool', 'cabana']);
});

test('cabana needs bartender coverage (strict); Pool Deck stays full Fun without bartender', () => {
  const sim = simulation();
  expect(sim.placeZoneRect('cabana', 2, 2, 3, 3, 0).ok).toBe(true);
  const cabana = sim.getRoomAt(2, 2, 0)!;
  expect(getEligibleRoomsForRole('bartender', [cabana])).toEqual([cabana]);
  expect(getEligibleRoomsForRole('janitor', [cabana])).toEqual([cabana]);
  const unattended = sim.computeRoomStaffingMap()[cabana.id];
  expect(unattended).toMatchObject({
    rawCapacity: 12,
    multiplier: 0,
    requiredStaffCount: 1,
    status: 'closed',
  });

  expect(sim.placeZoneRect('staff_cabin', 7, 2, 8, 3, 0)).toMatchObject({ ok: true });
  const hired = sim.hireStaff('bartender');
  expect(hired.ok).toBe(true);
  sim.assignStaffToRoom(hired.staffId!, cabana.id);
  const staffed = sim.computeRoomStaffingMap()[cabana.id];
  expect(staffed.multiplier).toBe(1);
  expect(staffed.effectiveCapacity).toBeGreaterThan(unattended.effectiveCapacity);

  expect(sim.placeRoom('cabana', 4, 2, 0).ok).toBe(true);
  const expanded = sim.computeRoomStaffingMap()[cabana.id];
  expect(expanded).toMatchObject({ rawCapacity: 15, requiredStaffCount: 2, coveringStaffCount: 1 });
  expect(expanded.multiplier).toBe(0.5);

  const deckSim = simulation();
  expect(deckSim.placeZoneRect('pool', 2, 2, 3, 3, 0).ok).toBe(true);
  const deck = deckSim.getRoomAt(2, 2, 0)!;
  expect(getEligibleRoomsForRole('bartender', [deck])).toEqual([]);
  expect(getEligibleRoomsForRole('waiter', [deck])).toEqual([deck]);
  expect(deckSim.computeRoomStaffingMap()[deck.id]).toMatchObject({
    rawCapacity: 12,
    multiplier: 1,
    requiredStaffCount: 0,
  });
});

test('cabana zones furnish every tile and their round chairs and end tables fit at all rotations', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  for (const [w, h] of [[1, 1], [5, 2], [3, 3], [4, 4]]) {
    const cells = rectangle(2, 2, w, h);
    expect(planRoomProps('cabana', cells, () => [], 'cabana')).toHaveLength(cells.length);
  }
  try {
    for (const rotation of [0, 1, 2, 3] as const) {
      const root = new THREE.Group(); models.build('cabana', root, 2, 3, rotation);
      const bounds = new THREE.Box3().setFromObject(root, true);
      expect(bounds.min.x).toBeGreaterThan(1.5); expect(bounds.max.x).toBeLessThan(2.5);
      expect(bounds.min.z).toBeGreaterThan(2.5); expect(bounds.max.z).toBeLessThan(3.5);
      expect(bounds.min.y).toBeGreaterThanOrEqual(-1e-6); expect(bounds.max.y).toBeLessThan(DECK_CLEAR_HEIGHT);
      expect(root.getObjectsByProperty('name', 'cabana-post')).toHaveLength(4);
      expect(root.getObjectsByProperty('name', 'cabana-curtain')).toHaveLength(4);
      expect(root.getObjectsByProperty('name', 'cabana-canopy')).toHaveLength(2);
      expect(root.getObjectsByProperty('name', 'cabana-round-chair')).toHaveLength(3);
      expect(root.getObjectsByProperty('name', 'cabana-end-table')).toHaveLength(2);
      expect(root.getObjectByName('cabana-daybed')).toBeUndefined();
      expect(root.getObjectByName('pool-water')).toBeUndefined();
      assets.clear(root);
    }
  } finally { assets.dispose(); }
});

for (const aquatic of [false, true]) test(`guests visit cabanas in ${aquatic ? 'swimwear after swimming' : 'regular clothes without changing rooms'}`, () => {
  const sim = simulation();
  expect(sim.placeZoneRect('cabana', 7, 3, 8, 4, 0).ok).toBe(true);
  if (aquatic) {
    expect(sim.placeZoneRect('square_pool', 2, 3, 4, 4, 0).ok).toBe(true);
    expect(sim.placeZoneRect('changing_room', 2, 6, 3, 6, 0).ok).toBe(true);
  }
  const snap: SimSnapshot = { ...sim.getSnapshot(), phase: 'sailing', passengers: 12, speed: 1, activeEvent: null };
  const cabana = snap.rooms.find(room => room.typeId === 'cabana')!, assets = new ThreeAssets();
  const agents = new ShipAgents(new THREE.Scene(), assets), deck = new DeckManager(14, 9, 1);
  const wet = parkPathBlockers(snap.rooms), dry = parkPathBlockers(snap.rooms, true), random = Math.random;
  let seed = 173, visited = false, changedBack = false;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  try {
    for (let frame = 0; frame < (aquatic ? 2200 : 500); frame++) {
      agents.update(0.05, snap, 0, 14, 9, (sx, sy, tx, ty, z, swimwear) =>
        deck.findTilePath(sx, sy, tx, ty, z, (swimwear ? wet : dry).get(z)));
      const guests = agents.root.userData.passengerOutfits as { swimwear: boolean; position: number[]; targetRoomId: string | null }[];
      visited ||= guests.some(guest => guest.swimwear === aquatic && guest.targetRoomId === cabana.id &&
        cabana.cells.some(cell => Math.hypot(guest.position[0] - cell.x, guest.position[1] - cell.y) < 0.3));
      changedBack ||= (agents.root.userData.changingGuests as { desiredSwimwear: boolean }[]).some(visit => !visit.desiredSwimwear);
    }
    expect(visited).toBe(true); expect(changedBack).toBe(false);
    if (!aquatic) expect(agents.root.userData.changingCompleted).toBe(0);
  } finally { Math.random = random; agents.dispose(); assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __cabanaProbe?: { scene: THREE.Scene; camera: THREE.Camera } };

test('players build and preview cabana tiles in Fun, expand, rotate, reload and demolish them', async ({ page }, testInfo) => {
  const sim = simulation(), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()); });
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__cabanaProbe = { scene: scene as THREE.Scene, camera };
        render.call(this, scene, camera);
      };
    });
    if (sessionStorage.getItem('cabana-seeded')) return;
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [],
      bowGlazingVersion: 1, deckGrowthVersion: 1, sternBalconyVersion: 4, sternBalconyRows: 1 }));
    sessionStorage.setItem('cabana-seeded', 'yes');
  }, sim.exportSaveData());
  const rooms = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms as RoomInstance[]);
  const count = () => page.evaluate(() => (window as ProbeWindow).__cabanaProbe!.scene
    .getObjectByName('ship-rooms')!.getObjectsByProperty('name', 'cabana-tile').length);
  const point = (x: number, y: number, height = 0.018) => page.evaluate(({ x, y, elevation }) => {
    const { scene, camera } = (window as ProbeWindow).__cabanaProbe!;
    const p = scene.getObjectByName('ship-renderer')!.localToWorld(camera.position.clone().set(x, elevation, y)).project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
  }, { x, y, elevation: deckElevation(0) + height });
  await page.goto('/'); await page.waitForFunction(() => Boolean((window as ProbeWindow).__cabanaProbe));
  await page.locator('[data-bottom-menu="fun"]').click();
  const card = page.locator('[data-build-room="cabana"]');
  await expect(card.locator('strong')).toHaveText('Cabana'); await expect(card).toContainText('1 tile minimum');
  await card.click();
  const start = await point(2, 2), end = await point(4, 4);
  await page.mouse.move(start.x, start.y);
  await expect.poll(() => page.evaluate(() => Boolean((window as ProbeWindow).__cabanaProbe!.scene
    .getObjectByName('ship-preview')!.getObjectByName('cabana-tile')))).toBe(true);
  await page.mouse.click(start.x, start.y);
  await expect.poll(count).toBe(1);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 }); await page.mouse.up();
  await expect.poll(async () => (await rooms())[0]?.cells.length).toBe(9); await expect.poll(count).toBe(9);
  await page.locator('#dock-tool-select').click();
  const canopy = await point(2, 2, 0.66); await page.mouse.click(canopy.x, canopy.y); await page.keyboard.press('r');
  await expect.poll(async () => (await rooms())[0]?.cells.find(cell => cell.x === 2 && cell.y === 2)?.rotation).toBe(1);
  const before = await rooms();
  await page.reload(); await page.waitForFunction(() => Boolean((window as ProbeWindow).__cabanaProbe));
  expect(await rooms()).toEqual(before); await expect.poll(count).toBe(9);
  const teak = await page.evaluate(() => (window as ProbeWindow).__cabanaProbe!.scene.getObjectByName('ship-rooms')!
    .getObjectsByProperty('isMesh', true).some(object => (object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.name === 'deck/teak'));
  expect(teak).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('cabana-tiles.png') });
  await page.locator('#dock-tool-demolish').click();
  const target = await point(2, 2); await page.mouse.click(target.x, target.y);
  await expect.poll(rooms).toEqual([]); await expect.poll(count).toBe(0); expect(errors).toEqual([]);
});
