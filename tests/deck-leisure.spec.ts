import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import type { RoomInstance, SimSnapshot } from '@/sim/types';
import { DeckLeisure } from '@/systems/DeckLeisure';
import { PeopleRenderer, personAppearance } from '@/systems/PeopleRenderer';
import { ShipAgents } from '@/systems/ShipAgents';
import { DECK_CLEAR_HEIGHT, deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

interface Visit { id: number; activity: string; partnerId: number | null; arrived: boolean;
  z: number; position: number[]; target: number[]; facing: number }

function fixture(passengers = 12) {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const deck = new DeckManager(10, 6, 2);
  const room: RoomInstance = { id: 'cabin', code: '1A', typeId: 'bunk', x: 0, y: 0, z: 0,
    cells: Array.from({ length: 66 }, (_, i) => ({ x: i % 11, y: Math.floor(i / 11) })), cleanliness: 100, broken: false };
  const snap: SimSnapshot = { ...sim.getSnapshot(), phase: 'sailing', speed: 1, passengers, deckCount: 2, rooms: [room] };
  for (let x = 0; x < 11; x++) { deck.addWall(x, 0, 0); deck.addWall(x, 5, 2); }
  for (let y = 0; y < 6; y++) { deck.addWall(0, y, 3); deck.addWall(10, y, 1); }
  const path = (sx: number, sy: number, tx: number, ty: number, z: number) => deck.findTilePath(sx, sy, tx, ty, z);
  const leisure = new DeckLeisure(); leisure.setWallQuery((...args) => deck.hasWall(...args));
  return { deck, snap, path, leisure };
}

test('the rounded stern promenade is accessible through its real doorway and guests can return indoors', () => {
  const { deck, snap, path, leisure } = fixture();
  expect(leisure.path(snap, 3, 2, -1, 3, 0, false, path)).toEqual([]);
  deck.toggleDoor(0, 2, 3);
  const route = leisure.path(snap, 3, 2, -1, 3, 0, false, path);
  expect(route).toContainEqual({ x: 0, y: 2 });
  expect(route).toContainEqual({ x: -1, y: 2 });
  expect(route[route.length - 1]).toEqual({ x: -1, y: 3 });
  const returning = leisure.path(snap, -1, 3, 3, 2, 0, false, path);
  expect(returning).toContainEqual({ x: -1, y: 2 });
  expect(returning[returning.length - 1]).toEqual({ x: 3, y: 2 });
  deck.addWall(0, 2, 3);
  expect(leisure.path(snap, 3, 2, -1, 3, 0, false, path)).toEqual([]);
  expect(leisure.path(snap, 3, 2, -2, 3, 0, false, path)).toEqual([]);
});

test('leisure stops exclude rooms, stairs, pool water, the wheelhouse support and Tiamat canyon voids', () => {
  const { snap, leisure } = fixture();
  const pool: RoomInstance = { id: 'pool', code: '2P', typeId: 'swimming_pool', x: 2, y: 0, z: 1,
    cells: [{ x: 2, y: 0 }, { x: 3, y: 0 }], cleanliness: 100, broken: false };
  const upper = { ...snap, rooms: [pool], hallwayReport: { ...snap.hallwayReport, stairCells: [{ x: 4, y: 0, z: 1 }] } };
  const stops = leisure.spots(upper, 1);
  expect(stops.length).toBeGreaterThan(0);
  expect(stops.some(p => p.y === 0 && [2, 3, 4].includes(p.x))).toBe(false);
  expect(stops.some(p => p.x === -1 && p.y >= 2 && p.y <= 3)).toBe(false);
  const tiamat: SimSnapshot = { ...snap, vesselClassId: 'tiamat', hullWidth: 52, hullHeight: 18, deckCount: 12, rooms: [] };
  leisure.setWallQuery(() => false);
  const canyon = leisure.spots(tiamat, 7);
  expect(canyon.length).toBeGreaterThan(0);
  expect(canyon.some(p => p.x < 14 && p.y >= 4 && p.y < 14)).toBe(false);
  expect(leisure.path(tiamat, 15, 5, 5, 7, 7, false, () => [])).toEqual([]);
});

test('sailing guests walk outside, face the sea, hold paired conversations, return to rooms, pause and reset', () => {
  const { deck, snap, path } = fixture(); deck.toggleDoor(0, 2, 3);
  const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets);
  agents.setWallQuery((...args) => deck.hasWall(...args));
  const visits = () => agents.root.userData.deckActivities as Visit[];
  const seen = new Set<string>(), outside = new Set<number>(), returned = new Set<number>();
  let conversation: Visit[] = [];
  try {
    for (let frame = 0; frame < 1250; frame++) {
      agents.update(0.08, snap, 1, 11, 6, path);
      const current = visits();
      for (const visit of current) if (visit.arrived) {
        seen.add(visit.activity);
        if (visit.position[0] < 0) outside.add(visit.id);
        if (visit.activity === 'watching_water' && visit.position[0] === -1 &&
          Math.abs(Math.sin(visit.facing) + 1) < 0.1) seen.add('facing-sea');
        if (visit.activity === 'talking') {
          const partner = current.find(p => p.id === visit.partnerId);
          if (partner?.arrived) {
            expect(partner.partnerId).toBe(visit.id);
            expect(Math.hypot(visit.position[0] - partner.position[0], visit.position[1] - partner.position[1])).toBeCloseTo(1);
            if (Math.abs(Math.sin(visit.facing) + Math.sin(partner.facing)) < 0.1 &&
              Math.abs(Math.cos(visit.facing) + Math.cos(partner.facing)) < 0.1) conversation = [visit, partner];
          }
        }
      }
      for (const guest of agents.root.userData.passengerOutfits) {
        if (outside.has(guest.id) && guest.position[0] >= 0 && guest.targetRoomId === 'cabin') returned.add(guest.id);
      }
      if (seen.size >= 3 && conversation.length && returned.size && current.some(v => v.arrived)) break;
    }
    expect([...seen]).toEqual(expect.arrayContaining(['watching_water', 'talking', 'facing-sea']));
    expect(conversation).toHaveLength(2); expect(returned.size).toBeGreaterThan(0);
    const before = JSON.stringify(visits());
    const limbs = agents.root.getObjectByName('ship-agent-limbs') as THREE.InstancedMesh;
    const matrices = Array.from(limbs.instanceMatrix.array.slice(0, limbs.count * 16));
    for (let frame = 0; frame < 5; frame++) agents.update(0.1, { ...snap, speed: 0 }, 1, 11, 6, path);
    expect(JSON.stringify(visits())).toBe(before);
    expect(Array.from(limbs.instanceMatrix.array.slice(0, limbs.count * 16))).toEqual(matrices);
    agents.update(0.1, { ...snap, passengers: 1 }, 1, 11, 6, path);
    expect(visits().every(v => v.partnerId == null)).toBe(true);
    agents.update(0.1, { ...snap, phase: 'drydock' }, 1, 11, 6, path);
    expect(visits()).toEqual([]);
    agents.resetAgents(); expect(visits()).toEqual([]);
  } finally { agents.dispose(); assets.dispose(); }
});

test('sealed decks never send passengers through walls to reach leisure stops', () => {
  const { deck, snap, path } = fixture(3);
  const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets);
  agents.setWallQuery((...args) => deck.hasWall(...args));
  try {
    for (let frame = 0; frame < 120; frame++) agents.update(0.1, snap, 0, 11, 6, path);
    expect(agents.root.userData.deckActivities).toEqual([]);
    expect(agents.root.userData.passengerOutfits.every((p: { position: number[] }) => p.position[0] >= 0 && p.position[0] < 11)).toBe(true);
  } finally { agents.dispose(); assets.dispose(); }
});

test('passenger routes avoid removed decking even when the exterior route is used', () => {
  const { deck, snap, path, leisure } = fixture();
  leisure.setWalkableQuery((x, y, z) => deck.isDeckingCell(x, y, z) && !deck.hasDeckOpening(x, y, z));
  deck.toggleDoor(0, 2, 3); expect(deck.removeDecking(0, 2, 0)).toBe(true);
  expect(leisure.path(snap, 3, 2, -1, 2, 0, false, path)).toEqual([]);
  deck.restoreDecking(0, 2, 0);
  expect(leisure.path(snap, 3, 2, -1, 2, 0, false, path).length).toBeGreaterThan(0);
  expect(deck.removeDecking(-1, 2, 0)).toBe(true);
  expect(leisure.path(snap, 3, 2, -1, 2, 0, false, path)).toEqual([]);
  expect(leisure.spots(snap, 0)).not.toContainEqual(expect.objectContaining({ x: -1, y: 2 }));
  deck.restoreDecking(-1, 2, 0);
  expect(leisure.path(snap, 3, 2, -1, 2, 0, false, path).length).toBeGreaterThan(0);
});

test('conversation gestures animate hands without moving feet or exceeding deck clearance', () => {
  const assets = new ThreeAssets(), root = new THREE.Group(), people = new PeopleRenderer(root, assets);
  const render = (time: number) => {
    people.begin(); people.person(personAppearance('speaker'), null, 0, 0, 0, 0, 0, 0, time,
      { elevation: 0.025, activity: 'talking' }); people.end();
  };
  try {
    render(0);
    const limbs = root.getObjectByName('ship-agent-limbs') as THREE.InstancedMesh;
    const start = Array.from(limbs.instanceMatrix.array.slice(0, limbs.count * 16));
    render(0.6);
    expect(Array.from(limbs.instanceMatrix.array.slice(0, limbs.count * 16))).not.toEqual(start);
    for (const index of [0, 1, 5, 6]) expect(Array.from(limbs.instanceMatrix.array.slice(index * 16, index * 16 + 16)))
      .toEqual(start.slice(index * 16, index * 16 + 16));
    const bounds = new THREE.Box3(), matrix = new THREE.Matrix4();
    for (const child of root.children) {
      const mesh = child as THREE.InstancedMesh; mesh.geometry.computeBoundingBox();
      for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, matrix); bounds.union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix)); }
    }
    expect(bounds.min.y).toBeGreaterThan(deckElevation(0));
    expect(bounds.max.y).toBeLessThan(deckElevation(0) + DECK_CLEAR_HEIGHT);
  } finally { people.dispose(); assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __leisureProbe?: { scene: THREE.Scene; camera: THREE.OrthographicCamera; renderer: THREE.WebGLRenderer } };

test('sailing passengers visibly gather outside the stern doorway in the production scene', async ({ page }) => {
  test.setTimeout(90000);
  const { deck } = fixture(); deck.toggleDoor(0, 3, 3);
  deck.setStair(6, 0, 'up', 0); deck.setStair(6, 0, 'down', 1);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const rectangle = (x: number, y: number, width: number, height: number) =>
    Array.from({ length: width * height }, (_, i) => ({ x: x + i % width, y: y + Math.floor(i / width) }));
  const cabins = [rectangle(0, 1, 2, 2), rectangle(2, 1, 3, 2), rectangle(6, 1, 2, 2), rectangle(8, 1, 3, 2),
    rectangle(0, 4, 3, 2), rectangle(3, 4, 3, 2), rectangle(6, 4, 2, 2), rectangle(8, 4, 3, 2)]
    .map((cells, i): RoomInstance => ({ id: `cabin-${i}`, code: `1${String.fromCharCode(65 + i)}`,
      typeId: 'bunk', x: cells[0].x, y: cells[0].y, z: 0, cells, cleanliness: 100, broken: false }));
  cabins[7].typeId = 'snack';
  const save = { sim: { ...sim.exportSaveData(), hullWidth: 10, hullHeight: 6, deckCount: 2,
    funds: 1000000, reputation: 100, voyageNumber: 10, selectedCruiseLength: 'perpetual', rooms: cabins,
    sternBalconyVersion: 4, sternBalconyRows: 1, tiamatSternVersion: 2 },
    walls: deck.exportAllWalls(), doors: deck.exportAllDoors(), stairs: deck.exportAllStairs(), bowGlazingVersion: 1 };
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-agents')) scope.__leisureProbe = {
          scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera, renderer };
        render.call(this, scene, camera);
      };
    });
    scope.__THREE_DEVTOOLS__ = hook;
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
  }, save);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__leisureProbe));
  await page.locator('#btn-sail').click();
  await expect(page.locator('#btn-speed-2')).toBeVisible(); await page.locator('#btn-speed-2').click();
  await expect.poll(() => page.evaluate(() => (window as ProbeWindow).__leisureProbe!.scene
    .getObjectByName('ship-agents')!.userData.passengerOutfits.length)).toBeGreaterThanOrEqual(3);
  const read = () => page.evaluate(() => (window as ProbeWindow).__leisureProbe!.scene
    .getObjectByName('ship-agents')!.userData.deckActivities as Visit[]);
  await expect.poll(async () => {
    const choice = page.locator('[data-choice-id]:enabled').first();
    if (await choice.isVisible()) await choice.click();
    const visits = await read();
    const outside = visits.filter(v => v.arrived && v.position[0] < 0);
    return outside.some(v => v.activity === 'watching_water') && outside.some(v => v.activity === 'talking' &&
      outside.some(partner => partner.id === v.partnerId && partner.partnerId === v.id));
  }, { timeout: 65000, intervals: [200] }).toBe(true);
  await page.locator('#btn-speed-0').click();
  const paused = await read();
  await page.screenshot({ path: 'test-results/deck-leisure-sailing.png' });
  const image = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as ProbeWindow).__leisureProbe!;
    const review = camera.clone(), target = scene.position.clone().set(-0.6, 1.2, 2.5);
    scene.getObjectByName('ship-renderer')!.localToWorld(target);
    review.position.copy(target).add(scene.position.clone().set(-7, 4, 7)); review.lookAt(target);
    review.left = -3.8; review.right = 3.8; review.top = 2.375; review.bottom = -2.375; review.zoom = 1;
    review.updateProjectionMatrix(); renderer.render(scene, review);
    return renderer.domElement.toDataURL('image/png');
  });
  writeFileSync('test-results/deck-leisure-stern-closeup.png', Buffer.from(image.split(',')[1], 'base64'));
  expect(await read()).toEqual(paused);
  expect(errors).toEqual([]);
});
