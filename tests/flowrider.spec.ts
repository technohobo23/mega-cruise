import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { RoomInstance, PlacementRotation, SimSnapshot } from '@/sim/types';
import { ThreeAssets, deckElevation } from '@/systems/ThreeAssets';
import { ShipAgents } from '@/systems/ShipAgents';
import { changingBooths } from '@/systems/ChangingRooms';
import { FlowRiderModels, flowBoardGeometry } from '@/systems/FlowRiderModels';
import { FLOW_ENTRY, flowHeight, flowPoint, flowTransform } from '@/systems/FlowRiderLayout';
import { FlowRiderRides } from '@/systems/FlowRiderRides';
import { parkPathBlockers } from '@/systems/WaterslideLayout';

const rectangle = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
const attraction = (rotation: PlacementRotation = 0): RoomInstance => ({ id: 'surf', code: 'SURF', typeId: 'flowrider',
  x: 1, y: 1, z: 0, cells: rectangle(1, 1, rotation % 2 ? 7 : 5, rotation % 2 ? 5 : 7), rotation, broken: false, cleanliness: 100 });
function simulation(decks = 1) {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, reputation: 100, hullWidth: 14, hullHeight: 9, deckCount: decks,
    vesselClassId: 'party_ferry', rooms: [], completedMilestones: sim.getSnapshot().milestones.map(m => m.id),
    unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id), completedRefits: ['hull_8x6'] });
  return sim;
}

test('surf simulators enforce top deck, fixed footprint, independent placement, rotation and save/reload', () => {
  const sim = simulation(2), before = structuredClone(sim.exportSaveData());
  expect(sim.placeRoom('flowrider', 1, 1, 0).ok).toBe(false);
  expect(sim.placeRoomCells('flowrider', rectangle(1, 1, 4, 7), 1).ok).toBe(false);
  expect(sim.exportSaveData()).toEqual(before);
  expect(sim.placeRoom('flowrider', 1, 1, 1).ok).toBe(true);
  expect(sim.getServiceCapacity().fun).toBe(35);
  const room = sim.getRoomAt(1, 1, 1)!;
  expect(room.cells).toHaveLength(35);
  expect(sim.rotateRoom(room.id).ok).toBe(true);
  expect(room.cells).toEqual(rectangle(1, 1, 7, 5));
  expect(sim.placeRoomCells('flowrider', rectangle(8, 1, 5, 7), 1).ok).toBe(true);
  expect(sim.getSnapshot().rooms).toHaveLength(2);
  expect(sim.stampVesselDeck().ok).toBe(false);
  const restored = simulation(); restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())));
  expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
});

test('wave, cubicles, boards and rails fit human scale and all rotated footprints before and after batching', () => {
  const assets = new ThreeAssets();
  try {
    for (const rotation of [0, 1, 2, 3] as const) {
      const room = attraction(rotation), root = new THREE.Group();
      new FlowRiderModels(assets).buildZone(root, room.cells, rotation); root.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(root);
      expect(bounds.min.x).toBeGreaterThan(0.5); expect(bounds.max.x).toBeLessThan(rotation % 2 ? 7.5 : 5.5);
      expect(bounds.min.z).toBeGreaterThan(0.5); expect(bounds.max.z).toBeLessThan(rotation % 2 ? 5.5 : 7.5);
      expect(bounds.min.y).toBeGreaterThan(0.018);
      expect(root.getObjectsByProperty('name', 'changing-room')).toHaveLength(2);
      const booths = changingBooths(room), cubicles = root.getObjectsByProperty('name', 'changing-room');
      for (let i = 0; i < 2; i++) {
        const b = new THREE.Box3().setFromObject(cubicles[i]);
        expect(b.containsPoint(booths[i].inside.clone().add(new THREE.Vector3(0, 0.3, 0)))).toBe(true);
        expect(b.containsPoint(booths[i].approach)).toBe(false);
        expect(b.getSize(new THREE.Vector3()).y).toBeGreaterThan(0.60);
      }
      const sheet = root.getObjectByName('flowrider-blue-wave-bed') as THREE.Mesh;
      const size = new THREE.Box3().setFromObject(sheet).getSize(new THREE.Vector3());
      expect(rotation % 2 ? size.z : size.x).toBeCloseTo(9.75 * 0.32, 5);
      expect(rotation % 2 ? size.x : size.z).toBeCloseTo(16.25 * 0.32, 5);
      assets.batch(root);
      expect(root.children.filter(o => o instanceof THREE.Mesh).length).toBeLessThan(24);
      expect(root.children.some(o => o instanceof THREE.Mesh && (o.material as THREE.Material).name === 'flowrider/water')).toBe(true);
      assets.clear(root);
    }
    for (const mode of ['surf', 'bodyboard'] as const) {
      const g = flowBoardGeometry(assets, mode); g.computeBoundingBox();
      const size = g.boundingBox!.getSize(new THREE.Vector3());
      expect(size.z).toBeLessThan(0.56); expect(size.z).toBeGreaterThan(0.30);
      expect(size.x).toBeLessThan(0.23); expect(size.x).toBeGreaterThan(0.14);
    }
  } finally { assets.dispose(); }
});

test('two independent surf lanes queue, ride both board styles and finish at the gate without admitting street clothes', () => {
  for (const rotation of [0, 1, 2, 3] as const) {
    const room = attraction(rotation), rides = new FlowRiderRides();
    expect(rides.join(99, room, false)).toBe(false);
    for (let i = 0; i < 8; i++) expect(rides.join(i, room, true)).toBe(true);
    expect(rides.join(9, room, true)).toBe(false);
    const phases = new Set<string>();
    let overcrowded = false, duplicateLane = false, escaped = false, surfaceError = 0, largestStep = 0;
    for (let frame = 0; frame < 3000; frame++) {
      rides.update(0.05, [room]);
      const busy = rides.diagnostics().filter(v => !['queue', 'done'].includes(v.phase));
      overcrowded ||= busy.length > 2; duplicateLane ||= new Set(busy.map(v => v.lane)).size !== busy.length;
      for (let i = 0; i < 8; i++) {
        const v = rides.get(i)!; phases.add(v.phase);
        largestStep = Math.max(largestStep, v.stepDistance);
        const local = v.position.clone().sub(new THREE.Vector3(flowTransform(room).x, 0, flowTransform(room).z))
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), -flowTransform(room).angle);
        escaped ||= Math.abs(local.x) >= 2.25 || Math.abs(local.z) >= 3.25;
        if (v.board) surfaceError = Math.max(surfaceError, Math.abs(v.position.y - flowHeight(local.z) - 0.038));
      }
    }
    expect([...phases].sort()).toEqual(['done', 'enter', 'exit', 'queue', 'recover', 'ride']);
    expect({ overcrowded, duplicateLane, escaped }).toEqual({ overcrowded: false, duplicateLane: false, escaped: false });
    expect(surfaceError).toBeLessThan(1e-6);
    expect(largestStep).toBeLessThan(0.15);
    expect(rides.completed).toEqual({ surf: 4, bodyboard: 4 });
    for (let i = 0; i < 8; i++) expect(rides.get(i)!.position.distanceTo(flowPoint(room, ...FLOW_ENTRY))).toBeLessThan(1e-6);
    expect(rides.join(20, room, true)).toBe(true);
    const frozen = JSON.stringify(rides.diagnostics()); rides.update(0, [room]); expect(JSON.stringify(rides.diagnostics())).toBe(frozen);
    rides.update(0, [{ ...room, broken: true }]); expect(rides.diagnostics()).toEqual([]);
    expect(rides.cancelled.length).toBeGreaterThan(0);
    expect(rides.cancelled.every(v => v.exit.distanceTo(flowPoint(room, ...FLOW_ENTRY)) < 1e-6)).toBe(true);
  }
});

test('live passengers change privately, use visible boards in both poses, change back, and instructors stay dry', () => {
  const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets), deck = new DeckManager(14, 9, 1), sim = simulation();
  const surf = attraction(), snack: RoomInstance = { ...surf, id: 'food', typeId: 'snack', x: 10, y: 4, cells: rectangle(10, 4, 2, 2) };
  sim.importSaveData({ ...sim.exportSaveData(), rooms: [surf, snack], staff: [{ id: 'instructor', name: 'Instructor', role: 'entertainer',
    wagePerLeg: 100, assignedRoomId: surf.id, assignedRoomIds: [surf.id], activeRoomId: surf.id, tipsEarned: 0 }] });
  const snap: SimSnapshot = { ...sim.getSnapshot(), phase: 'sailing', passengers: 16, activeEvent: null, speed: 1 };
  let sawPrivate = false, changedBack = false, wrongOutfit = false, instructorAtPost = false, boardMismatch = false, wetWorker = false;
  const modes = new Set<string>(), random = Math.random; let seed = 713;
  Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  try {
    for (let frame = 0; frame < 5000; frame++) {
      agents.update(0.05, snap, 0, 14, 9, (sx, sy, tx, ty, z, swimwear) => deck.findTilePath(sx, sy, tx, ty, z, parkPathBlockers(snap.rooms, !swimwear).get(z)));
      const riders = agents.root.userData.flowriderRiders as { id: number; mode: 'surf' | 'bodyboard'; board: boolean }[];
      const outfits = agents.root.userData.passengerOutfits as { id: number; swimwear: boolean }[];
      const changes = agents.root.userData.changingGuests as { phase: string; hidden: boolean; desiredSwimwear: boolean }[];
      sawPrivate ||= changes.some(c => c.phase === 'changing' && c.hidden);
      changedBack ||= changes.some(c => !c.desiredSwimwear);
      for (const rider of riders) { wrongOutfit ||= !outfits.find(p => p.id === rider.id)!.swimwear; if (rider.board) modes.add(rider.mode); }
      for (const mode of ['surf', 'bodyboard'] as const) boardMismatch ||= (agents.root.getObjectByName(`flowrider-${mode}-boards`) as THREE.InstancedMesh).count
        !== riders.filter(r => r.board && r.mode === mode).length;
      for (const worker of agents.root.userData.workerPositions as { position: number[] }[]) {
        const [x, z] = worker.position, localX = x - 3, localZ = z - 4;
        wetWorker ||= Math.abs(localX) < 1.73 && localZ > -2.61 && localZ < 2.61;
        instructorAtPost ||= Math.hypot(localX + 1.96, localZ - 0.3) < 0.1;
      }
    }
    expect({ sawPrivate, changedBack, wrongOutfit, instructorAtPost }, JSON.stringify(agents.root.userData.workerPositions)).toEqual({ sawPrivate: true, changedBack: true, wrongOutfit: false, instructorAtPost: true });
    expect({ boardMismatch, wetWorker }).toEqual({ boardMismatch: false, wetWorker: false });
    expect([...modes].sort()).toEqual(['bodyboard', 'surf']);
    expect(agents.root.userData.flowriderCompleted.surf).toBeGreaterThan(2);
    expect(agents.root.userData.flowriderCompleted.bodyboard).toBeGreaterThan(2);
    agents.update(0, { ...snap, phase: 'drydock' }, 0, 14, 9, () => []);
    expect(agents.root.userData.flowriderRiders).toEqual([]);
    expect((agents.root.getObjectByName('flowrider-surf-boards') as THREE.InstancedMesh).count).toBe(0);
  } finally { Math.random = random; agents.dispose(); assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __flowProbe?: { scene: THREE.Object3D; camera: THREE.Camera; renderer: THREE.WebGLRenderer } };
test('surf instructors reject shortcuts through an adjacent pool while approaching the station', () => {
  for (const mode of ['bfs', 'straight'] as const) {
    const sim = simulation(), surf = attraction(), pool: RoomInstance = { ...surf, id: 'pool', typeId: 'swimming_pool', x: 6, y: 0, cells: rectangle(6, 0, 1, 2) };
    sim.importSaveData({ ...sim.exportSaveData(), rooms: [surf, pool], staff: [{ id: 'instructor', name: 'Instructor', role: 'entertainer', wagePerLeg: 100,
      assignedRoomId: surf.id, assignedRoomIds: [surf.id], activeRoomId: surf.id, tipsEarned: 0 }] });
    const assets = new ThreeAssets(), agents = new ShipAgents(new THREE.Scene(), assets), deck = new DeckManager(14, 9, 1), snap = sim.getSnapshot();
    let wet = false, reached = false;
    try {
      for (let frame = 0; frame < 500; frame++) {
        agents.update(0.05, snap, 0, 14, 9, (sx, sy, tx, ty, z) => mode === 'straight' ? [{ x: tx, y: ty }]
          : deck.findTilePath(sx, sy, tx, ty, z, parkPathBlockers(snap.rooms, true).get(z)));
        for (const worker of agents.root.userData.workerPositions as { position: number[] }[]) {
          wet ||= pool.cells.some(c => c.x === Math.round(worker.position[0]) && c.y === Math.round(worker.position[1]));
          reached ||= Math.hypot(worker.position[0] - 1.04, worker.position[1] - 4.3) < 0.1;
        }
      }
      expect(wet, mode).toBe(false); if (mode === 'bfs') expect(reached).toBe(true);
    } finally { agents.dispose(); assets.dispose(); }
  }
});

async function seed(page: Page, sim: GameSim) {
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget();
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) { if (scene.getObjectByName('ship-renderer')) scope.__flowProbe = { scene, camera, renderer }; render.call(this, scene, camera); };
    });
    scope.__THREE_DEVTOOLS__ = hook;
    if (!sessionStorage.getItem('flow-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [], bowGlazingVersion: 1, deckGrowthVersion: 1 }));
      sessionStorage.setItem('flow-seeded', 'yes');
    }
  }, sim.exportSaveData());
}
async function point(page: Page, x: number, z: number) {
  return page.evaluate(({ x, z, elevation }) => {
    const { scene, camera } = (window as ProbeWindow).__flowProbe!, p = scene.position.clone().set(x, elevation, z);
    scene.getObjectByName('ship-renderer')!.localToWorld(p); p.project(camera);
    return { x: (p.x + 1) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
  }, { x, z, elevation: deckElevation(0) });
}

test('players place, rotate, reload and demolish a FlowRider through the build menu with animated water', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await seed(page, simulation()); await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__flowProbe));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms as RoomInstance[]);
  await page.locator('[data-bottom-menu="fun"]').click();
  await expect(page.locator('[data-build-room="flowrider"]')).toContainText('FlowRider Surf Simulator');
  await page.locator('[data-build-room="flowrider"]').click();
  const start = await point(page, 1, 1); await page.mouse.move(start.x, start.y);
  await page.screenshot({ path: 'test-results/flowrider-preview.png' });
  await page.mouse.click(start.x, start.y); await expect.poll(async () => (await saved()).length).toBe(1);
  expect((await saved())[0]).toMatchObject({ typeId: 'flowrider', rotation: 0 });
  await page.locator('#dock-tool-select').click(); await page.mouse.click(start.x, start.y);
  await expect(page.locator('#room-inspector')).toContainText('FlowRider');
  await page.keyboard.press('r'); await expect.poll(async () => (await saved())[0].rotation).toBe(1);
  await page.reload(); await page.waitForFunction(() => Boolean((window as ProbeWindow).__flowProbe));
  expect((await saved())[0].rotation).toBe(1);
  const water = () => page.evaluate(() => {
    const { scene } = (window as ProbeWindow).__flowProbe!; let time = -1;
    scene.getObjectByName('ship-rooms')!.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (m?.name === 'flowrider/water') time = m.userData.waterslideTime.value;
    }); return time;
  });
  const before = await water(); expect(before).toBeGreaterThanOrEqual(0);
  await expect.poll(water).toBeGreaterThan(before + 0.3);
  await page.screenshot({ path: 'test-results/flowrider-built.png' });
  await page.locator('#dock-tool-demolish').click(); await page.mouse.click(start.x, start.y);
  await expect.poll(async () => (await saved()).length).toBe(0);
  expect(errors).toEqual([]);
});

test('sailing guests visibly surf and bodyboard in swimwear with a dry instructor and moving water', async ({ page }) => {
  test.setTimeout(140000);
  const sim = simulation(2);
  expect(sim.placeRoom('flowrider', 1, 1, 1).ok).toBe(true);
  const surf = structuredClone(sim.getRoomAt(1, 1, 1)!);
  const room = (id: string, typeId: RoomInstance['typeId'], x: number, y: number, w = 1, h = 1): RoomInstance =>
    ({ id, code: id, typeId, x, y, z: 0, cells: rectangle(x, y, w, h), cleanliness: 100, broken: false });
  const rooms: RoomInstance[] = [surf,
    ...Array.from({ length: 12 }, (_, i) => room(`cabin-${i}`, 'bunk', i % 4 * 2, 1 + Math.floor(i / 4) * 2)),
    room('crew-bunks', 'staff_cabin', 0, 7, 4, 2), room('food', 'snack', 9, 2, 2, 2), room('toilets', 'toilet', 11, 2, 2, 2)];
  for (const z of [0, 1]) {
    const occupied = new Set(rooms.filter(r => r.z === z).flatMap(r => r.cells.map(c => `${c.x},${c.y}`)));
    const hall = rectangle(0, 0, 14, 9).filter(c => !occupied.has(`${c.x},${c.y}`) && !(c.x === 7 && c.y === 0));
    rooms.push({ ...room(`hall-${z}`, 'hallway', hall[0].x, hall[0].y), z, cells: hall });
  }
  sim.importSaveData({ ...sim.exportSaveData(), rooms, voyageNumber: 10, selectedCruiseLength: 'perpetual',
    staff: [{ id: 'instructor', name: 'Surf Instructor', role: 'entertainer', wagePerLeg: 250,
      assignedRoomId: surf.id, assignedRoomIds: [surf.id], activeRoomId: surf.id, tipsEarned: 0 }] });
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await seed(page, sim);
  await page.addInitScript(() => {
    const save = JSON.parse(localStorage.getItem('mega_cruise_save_v2')!);
    save.stairs = [{ x: 7, y: 0, z: 0, graphic: 'up' }, { x: 7, y: 0, z: 1, graphic: 'down' }];
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
  });
  await page.goto('/'); await page.waitForFunction(() => Boolean((window as ProbeWindow).__flowProbe));
  await page.locator('#dock-deck-up').click(); await page.locator('#btn-sail').click();
  await expect(page.locator('#btn-speed-2')).toBeVisible(); await page.locator('#btn-speed-2').click();
  const read = () => page.evaluate(() => {
    const agents = (window as ProbeWindow).__flowProbe!.scene.getObjectByName('ship-agents')!;
    return { riders: agents.userData.flowriderRiders as { id: number; mode: string; board: boolean; phase: string }[],
      outfits: agents.userData.passengerOutfits as { id: number; swimwear: boolean }[],
      changes: agents.userData.changingGuests as { phase: string; hidden: boolean }[],
      completed: agents.userData.flowriderCompleted as { surf: number; bodyboard: number },
      boards: ['surf', 'bodyboard'].map(mode => (agents.getObjectByName(`flowrider-${mode}-boards`) as THREE.InstancedMesh).count),
      workers: agents.userData.workerPositions as { position: number[] }[] };
  });
  let privateChange = false, wrongOutfit = false; const seen = new Set<string>();
  await expect.poll(async () => {
    const choice = page.locator('[data-choice-id]:enabled').first();
    if (await choice.isVisible()) await choice.click();
    const state = await read();
    privateChange ||= state.changes.some(c => c.phase === 'changing' && c.hidden);
    for (const rider of state.riders) {
      wrongOutfit ||= !state.outfits.find(p => p.id === rider.id)?.swimwear;
      if (rider.board) seen.add(rider.mode);
    }
    return seen.size;
  }, { timeout: 80000, intervals: [200] }).toBe(2);
  const state = await read();
  expect(wrongOutfit).toBe(false); expect(privateChange).toBe(true);
  expect(state.boards.reduce((a, b) => a + b, 0)).toBe(state.riders.filter(r => r.board).length);
  await page.screenshot({ path: 'test-results/flowrider-sailing.png' });
  // Render the production scene from a close review camera, keeping the player's camera intact.
  const close = await page.evaluate(({ x, y, z }) => {
    const { scene, camera, renderer } = (window as ProbeWindow).__flowProbe!;
    const review = camera.clone() as THREE.OrthographicCamera;
    const target = scene.position.clone().set(x, y, z); scene.getObjectByName('ship-renderer')!.localToWorld(target);
    review.position.copy(target).add(scene.position.clone().set(7, 7, 9)); review.lookAt(target);
    review.left = -4.5; review.right = 4.5; review.top = 2.8125; review.bottom = -2.8125; review.zoom = 1; review.updateProjectionMatrix();
    renderer.render(scene as THREE.Scene, review);
    return renderer.domElement.toDataURL('image/png');
  }, { x: 3, y: deckElevation(1) + 0.45, z: 4 });
  writeFileSync('test-results/flowrider-riding-closeup.png', Buffer.from(close.split(',')[1], 'base64'));
  await expect.poll(async () => {
    const choice = page.locator('[data-choice-id]:enabled').first();
    if (await choice.isVisible()) await choice.click();
    const s = await read(); return Math.min(s.completed.surf, s.completed.bodyboard);
  }, { timeout: 45000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await read()).workers.some(w => Math.hypot(w.position[0] - 1.04, w.position[1] - 4.3) < 0.15)).toBe(true);
  expect(errors).toEqual([]);
});
