import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import type { PlacementRotation, RoomInstance, StaffMember } from '@/sim/types';
import { planRoomProps, rotationFacingToward, type WallEdge } from '@/systems/FurnitureOrientation';
import { SHOW_STAGE_HEIGHT, showLoungeStage, showPerformerPost, showStageOccupies } from '@/systems/ShowLoungeLayout';
import { RoomModels } from '@/systems/RoomModels';
import { ShipAgents } from '@/systems/ShipAgents';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { DECK_CLEAR_HEIGHT, deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

function cells(width: number, height: number, x = 1, y = 1) {
  return Array.from({ length: width * height }, (_, i) => ({ x: x + i % width, y: y + Math.floor(i / width) }));
}
function lounge(width = 6, height = 4): RoomInstance {
  return { id: 'room-show', code: '1A', typeId: 'show_lounge', x: 1, y: 1, z: 0,
    rotation: 0, cells: cells(width, height), cleanliness: 100, broken: false };
}
function entertainer(id: string, roomId = 'room-show'): StaffMember {
  return { id, name: id, role: 'entertainer', wagePerDay: 100, assignedRoomId: roomId,
    assignedRoomIds: [roomId], activeRoomId: null, tipsEarned: 0 };
}
class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

test('the stage grows in width and depth and stays centered through all four room turns', () => {
  const small = showLoungeStage(cells(2, 2))!;
  const large = showLoungeStage(cells(8, 8))!;
  expect(large.width).toBeGreaterThan(small.width * 3);
  expect(large.depth).toBeGreaterThan(small.depth * 2);
  for (const [width, height] of [[1, 1], [1, 4], [4, 1], [2, 2], [6, 5], [8, 8]]) {
    const footprint = cells(width, height);
    const base = showLoungeStage(footprint)!.rotation;
    for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      const plan = planRoomProps('show_lounge', footprint, () => [], 'show', undefined, rotation);
      const stages = plan.filter(p => p.variant === 'show_stage');
      expect(stages).toHaveLength(1);
      const stage = { ...stages[0].stage!, cell: stages[0].cell, rotation: stages[0].rotation };
      expect(stage.rotation).toBe((base + rotation) % 4);
      const horizontal = stage.rotation % 2 === 0;
      expect(horizontal ? stage.position.x : stage.position.y).toBe(horizontal ? (width + 1) / 2 : (height + 1) / 2);
      for (const seat of plan.filter(p => p.variant === 'show_seats')) {
        expect(showStageOccupies(stage, seat.cell)).toBe(false);
        expect(seat.rotation).toBe(rotationFacingToward(seat.cell, stage.position, stage.rotation));
      }
    }
  }
});

test('doorways and irregular footprints keep the full stage inside clear room cells', () => {
  const footprints = [cells(7, 6), cells(7, 6).filter(c => !(c.x > 3 && c.y < 3)),
    cells(7, 6).filter(c => !(c.x >= 3 && c.x <= 4 && c.y >= 3 && c.y <= 4))];
  for (const footprint of footprints) for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
    const doorsFor = (c: { x: number; y: number }): WallEdge[] => c.x === 4 && c.y === 1 ? [0] : [];
    const stage = showLoungeStage(footprint, rotation, doorsFor)!;
    const horizontal = stage.rotation % 2 === 0;
    const halfX = (horizontal ? stage.width : stage.depth) / 2;
    const halfY = (horizontal ? stage.depth : stage.width) / 2;
    for (let x = stage.position.x - halfX + 0.01; x < stage.position.x + halfX; x += 0.1) {
      for (let y = stage.position.y - halfY + 0.01; y < stage.position.y + halfY; y += 0.1) {
        const tile = { x: Math.round(x), y: Math.round(y) };
        expect(footprint.some(c => c.x === tile.x && c.y === tile.y)).toBe(true);
        expect(doorsFor(tile)).toHaveLength(0);
      }
    }
  }
});

test('rotating lounge contents preserves the footprint and survives reload', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 1);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => renderer.redrawRooms(deck, sim.getSnapshot()) });
  try {
    const room = lounge();
    sim.importSaveData({ ...sim.exportSaveData(), rooms: [room], nextRoomSeq: 2 });
    const original = structuredClone(sim.getSnapshot().rooms[0]);
    const funds = sim.getSnapshot().funds;
    for (const rotation of [1, 2, 3, 0]) {
      expect(sim.rotateRoomContents(room.id)).toEqual({ ok: true });
      const current = sim.getSnapshot().rooms[0];
      expect(current.rotation).toBe(rotation);
      expect(current.cells.map(({ x, y }) => ({ x, y }))).toEqual(original.cells.map(({ x, y }) => ({ x, y })));
      const stage = renderer.getShowStage(room.id)!;
      expect(stage.rotation).toBe(rotation);
      expect(stage.rotation % 2 ? stage.position.y : stage.position.x).toBe(stage.rotation % 2 ? 2.5 : 3.5);
      const group = renderer.root.getObjectByName('deck-rooms-0')!;
      expect(group.children.filter(p => p.name === 'show-lounge-stage')).toHaveLength(1);
      const target = new THREE.Vector3(stage.position.x, deckElevation(0) + 0.1, stage.position.y);
      expect(renderer.pickFurniture(new THREE.Ray(target.clone().add(new THREE.Vector3(0, 2, 0)),
        new THREE.Vector3(0, -1, 0)), 0)).toEqual(stage.cell);
    }
    expect(sim.getSnapshot().funds).toBe(funds);
    const restored = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
    expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('hired entertainers perform on the rotated stage, follow assignments and disappear when fired', () => {
  const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  const room = lounge(), other = { ...lounge(2, 2), id: 'room-other', z: 1 };
  const snap = { ...sim.getSnapshot(), rooms: [room, other], staff: [] as StaffMember[], deckCount: 2 };
  const path = (_sx: number, _sy: number, x: number, y: number) => [{ x, y }];
  try {
    agents.update(0.1, snap, 1, 10, 6, path);
    expect(agents.root.userData.showLoungePerformers).toEqual([]);
    snap.staff = [entertainer('headliner'), entertainer('support')];
    for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      room.rotation = rotation;
      agents.update(0.1, snap, 1, 10, 6, path);
      const stage = showLoungeStage(room.cells, rotation)!;
      const performers = agents.root.userData.showLoungePerformers;
      expect(performers).toHaveLength(2);
      performers.forEach((p: { position: number[]; facing: number }, index: number) => {
        const post = showPerformerPost(stage, index, 2);
        expect(p.position).toEqual([post.x, SHOW_STAGE_HEIGHT, post.y]);
        expect(p.facing).toBe(-stage.rotation * Math.PI / 2);
      });
    }
    snap.staff[1] = entertainer('support', other.id);
    agents.update(0.1, snap, 1, 10, 6, path);
    expect(agents.root.userData.showLoungePerformers.map((p: { roomId: string }) => p.roomId)).toEqual([room.id, other.id]);
    snap.staff = [];
    agents.update(0.1, snap, 1, 10, 6, path);
    expect(agents.root.userData.showLoungePerformers).toEqual([]);
    expect(agents.root.userData.workerPositions).toEqual([]);
  } finally { agents.dispose(); assets.dispose(); }
});

test('detailed stage, seating and performing entertainers fit below the ceiling', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const [width, height] of [[1, 1], [2, 2], [8, 8]]) {
      const room = lounge(width, height), root = new THREE.Group();
      const stage = showLoungeStage(room.cells)!;
      models.build('show_lounge', root, stage.position.x, stage.position.y, stage.rotation, 'show_stage', stage);
      models.build('show_lounge', root, 0, 0, 0, 'show_seats');
      const box = new THREE.Box3().setFromObject(root);
      expect(box.max.y).toBeLessThan(DECK_CLEAR_HEIGHT);
      expect(box.min.y).toBeGreaterThanOrEqual(0);
    }
    const agents = new ShipAgents(new THREE.Scene(), assets);
    const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    const snap = { ...sim.getSnapshot(), rooms: [lounge()], staff: [entertainer('headliner')] };
    try {
      for (let frame = 0; frame < 30; frame++) {
        agents.update(0.1, snap, 0, 10, 6, () => []);
        const matrix = new THREE.Matrix4();
        for (const mesh of agents.root.children) if (mesh instanceof THREE.InstancedMesh && mesh.name.startsWith('ship-agent-')) {
          mesh.geometry.computeBoundingBox();
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            const box = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
            expect(box.min.y).toBeGreaterThanOrEqual(deckElevation(0) + SHOW_STAGE_HEIGHT);
            expect(box.max.y).toBeLessThan(deckElevation(0) + DECK_CLEAR_HEIGHT);
          }
        }
      }
    } finally { agents.dispose(); }
  } finally { assets.dispose(); }
});

type ProbedWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __loungeProbe?: { scene: THREE.Scene; camera: THREE.Camera } };

test('live lounge: R rotates a selected stage, Shift+R rotates the contents, and walls stay fixed across reload', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const room = lounge(4, 4);
  await page.addInitScript(({ room }) => {
    const scope = window as ProbedWindow;
    const hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__loungeProbe = { scene: scene as THREE.Scene, camera };
        render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('show-lounge-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({
        sim: { v: 1, funds: 100000, hullWidth: 10, hullHeight: 6, deckCount: 1, vesselClassId: 'coastal_bucket',
          sternBalconyVersion: 3, nextRoomSeq: 10, rooms: [room, { ...room, id: 'crew-cabin', code: '1B',
            typeId: 'staff_cabin', x: 7, y: 1, cells: [{ x: 7, y: 1 }, { x: 8, y: 1 }] }], staff: [] },
        walls: [], doors: [], stairs: [], bowGlazingVersion: 1,
      }));
      sessionStorage.setItem('show-lounge-seeded', 'yes');
    }
  }, { room });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__loungeProbe));
  const live = () => page.evaluate(() => {
    const { scene } = (window as ProbedWindow).__loungeProbe!;
    const stage = scene.getObjectByName('show-lounge-stage')!;
    return { position: stage.position.toArray(), rotation: stage.rotation.y,
      performers: scene.getObjectByName('ship-agents')!.userData.showLoungePerformers as { position: number[]; facing: number }[] };
  });
  await expect.poll(async () => (await live()).performers).toEqual([]);
  await page.locator('#top-btn-crew').click();
  await page.locator('[data-hire-role="entertainer"]').click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await live()).performers.length).toBe(1);
  await page.locator('#dock-tool-select').click();
  const point = await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__loungeProbe!;
    const stage = scene.getObjectByName('show-lounge-stage')!;
    const point = camera.position.clone().set(0, 0.12, 0.15);
    stage.localToWorld(point); point.project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText('Show Lounge');
  await expect(page.locator('#room-inspector')).toContainText('Shift+R: rotate all room contents');
  await page.locator('#top-funds').hover();
  const beforePiece = await page.evaluate(() => (window as ProbedWindow).__loungeProbe!.scene.getObjectByName('deck-rooms-0')!
    .children.filter(prop => prop.userData.furnitureCell).map(prop => ({ name: prop.name,
      cell: prop.userData.furnitureCell, position: prop.position.toArray(), rotation: prop.rotation.y })));
  await page.keyboard.press('r');
  await expect.poll(async () => (await live()).rotation).toBe(-Math.PI / 2);
  const pieceState = await page.evaluate(() => (window as ProbedWindow).__loungeProbe!.scene.getObjectByName('deck-rooms-0')!
    .children.filter(prop => prop.userData.furnitureCell).map(prop => ({ name: prop.name,
      cell: prop.userData.furnitureCell, position: prop.position.toArray(), rotation: prop.rotation.y })));
  expect(pieceState.filter(prop => prop.name !== 'show-lounge-stage')).toEqual(beforePiece.filter(prop => prop.name !== 'show-lounge-stage'));
  for (let turn = 0; turn < 3; turn++) await page.keyboard.press('r');
  await expect.poll(async () => (await live()).rotation).toBeCloseTo(0);
  for (const rotation of [1, 2, 3, 0, 1]) {
    await page.keyboard.press('Shift+r');
    await expect.poll(async () => (await live()).rotation).toBe(-rotation * Math.PI / 2);
    const state = await live();
    expect(rotation % 2 ? state.position[2] : state.position[0]).toBe(2.5);
    expect(state.performers[0].facing).toBe(-rotation * Math.PI / 2);
  }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms
    .find((room: { id: string }) => room.id === 'room-show').rotation)).toBe(1);
  expect(await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('mega_cruise_save_v2')!);
    return { walls: saved.walls, doors: saved.doors,
      cells: saved.sim.rooms.find((room: { id: string }) => room.id === 'room-show').cells.map(({ x, y }: { x: number; y: number }) => ({ x, y })) };
  })).toEqual({ walls: [], doors: [], cells: room.cells });
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbedWindow).__loungeProbe));
  await expect.poll(async () => (await live()).rotation).toBe(-Math.PI / 2);
  await expect.poll(async () => (await live()).performers.length).toBe(1);
  await page.evaluate(() => {
    const { scene, camera } = (window as ProbedWindow).__loungeProbe!;
    const stage = scene.getObjectByName('show-lounge-stage')!;
    const center = stage.localToWorld(camera.position.clone().set(0, 0.2, 0.9));
    const view = stage.localToWorld(camera.position.clone().set(4, 8, 7));
    camera.position.copy(view); camera.lookAt(center);
    (camera as THREE.OrthographicCamera).zoom = 4;
    (camera as THREE.OrthographicCamera).updateProjectionMatrix(); camera.updateMatrixWorld(true);
  });
  await page.screenshot({ path: testInfo.outputPath('show-lounge-live.png') });
  expect(errors).toEqual([]);
});
