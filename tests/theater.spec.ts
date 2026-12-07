import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import type { PlacementRotation, RoomInstance, StaffMember } from '@/sim/types';
import { planRoomProps, rotationFacingToward, type WallEdge } from '@/systems/FurnitureOrientation';
import { RoomModels } from '@/systems/RoomModels';
import { ShipAgents } from '@/systems/ShipAgents';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { showLoungeStage, showStageOccupies, SHOW_STAGE_HEIGHT } from '@/systems/ShowLoungeLayout';
import { DECK_CLEAR_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';

function cells(w: number, h: number, x = 1, y = 1) {
  return Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
}
function room(w = 2, h = 2, x = 1): RoomInstance {
  return { id: `theater-${x}`, code: `1${x}`, typeId: 'theater', x, y: 1, z: 0,
    rotation: 0, cells: cells(w, h, x), cleanliness: 100, broken: false };
}
class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

test('theater growth creates one larger stage and audience blocks facing it, with doors and gaps clear', () => {
  let seats = 0, width = 0;
  for (const size of [2, 3, 5, 8]) {
    const footprint = cells(size, size);
    const plan = planRoomProps('theater', footprint, () => [], 'theater');
    const stages = plan.filter(p => p.stage);
    expect(stages).toHaveLength(1);
    expect(stages[0].stage!.area).toBe(size * size);
    expect(stages[0].stage!.width).toBeGreaterThan(width); width = stages[0].stage!.width;
    expect(plan.filter(p => p.variant === 'show_seats').length).toBeGreaterThan(seats);
    seats = plan.filter(p => p.variant === 'show_seats').length;
  }
  for (const footprint of [cells(1, 4), cells(4, 1), cells(6, 6).filter(c => !(c.x > 3 && c.y < 3))]) {
    const doors = (c: { x: number; y: number }): WallEdge[] => c.x === 2 && c.y === 1 ? [0] : [];
    for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      const plan = planRoomProps('theater', footprint, doors, 'theater', undefined, rotation);
      const slot = plan.find(p => p.stage)!;
      const stage = { ...slot.stage!, cell: slot.cell, rotation: slot.rotation };
      for (const seat of plan.filter(p => !p.stage)) {
        expect(doors(seat.cell)).toEqual([]);
        expect(showStageOccupies(stage, seat.cell)).toBe(false);
        expect(seat.rotation).toBe(rotationFacingToward(seat.cell, stage.position, stage.rotation));
      }
      const halfX = (stage.rotation % 2 ? stage.depth : stage.width) / 2;
      const halfY = (stage.rotation % 2 ? stage.width : stage.depth) / 2;
      for (let x = stage.position.x - halfX + 0.01; x < stage.position.x + halfX; x += 0.2)
        for (let y = stage.position.y - halfY + 0.01; y < stage.position.y + halfY; y += 0.2) {
          const tile = { x: Math.round(x), y: Math.round(y) };
          expect(footprint.some(c => c.x === tile.x && c.y === tile.y)).toBe(true);
          expect(doors(tile)).toEqual([]);
        }
    }
  }
});

test('theater detail upgrades with area, stays within its footprint and ceiling, and shares batched resources', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets), root = new THREE.Group();
  const shared = new Set<THREE.BufferGeometry | THREE.Material>();
  let disposed = 0;
  try {
    for (const size of [1, 2, 3, 5, 8]) for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      const stage = showLoungeStage(cells(size, size), rotation)!;
      models.build('theater', root, stage.position.x, stage.position.y, stage.rotation, 'show_stage', { ...stage, area: size * size });
      const model = root.children[0];
      expect(model.userData.theaterTier).toBe(size >= 5 ? 'grand' : size >= 3 ? 'concert' : 'recital');
      expect(Boolean(model.getObjectByName('stage-spotlight'))).toBe(size >= 3);
      expect(Boolean(model.getObjectByName('theater-grand-piano'))).toBe(size >= 5);
      expect(Boolean(model.getObjectByName('theater-drum-kit'))).toBe(size >= 5);
      const box = new THREE.Box3().setFromObject(root);
      expect(box.min.y).toBeGreaterThanOrEqual(0);
      expect(box.max.y).toBeLessThan(DECK_CLEAR_HEIGHT);
      expect(box.min.x).toBeGreaterThan(0.5); expect(box.max.x).toBeLessThan(size + 0.5);
      expect(box.min.z).toBeGreaterThan(0.5); expect(box.max.z).toBeLessThan(size + 0.5);
      assets.clear(root);
    }
    for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      models.build('theater', root, 0, 0, rotation, 'show_seats');
      const box = new THREE.Box3().setFromObject(root);
      expect(box.min.x).toBeGreaterThan(-0.45); expect(box.max.x).toBeLessThan(0.45);
      expect(box.min.z).toBeGreaterThan(-0.45); expect(box.max.z).toBeLessThan(0.45);
      expect(box.max.y).toBeLessThan(DECK_CLEAR_HEIGHT);
      expect(root.getObjectsByProperty('name', 'theater-audience-chair')).toHaveLength(4);
      assets.clear(root);
    }
    for (const slot of planRoomProps('theater', cells(8, 8), () => [], 'theater'))
      models.build('theater', root, slot.stage?.position.x ?? slot.cell.x, slot.stage?.position.y ?? slot.cell.y,
        slot.rotation, slot.variant, slot.stage);
    root.traverse(object => {
      if (object instanceof THREE.Mesh) { shared.add(object.geometry); shared.add(object.material as THREE.Material); }
    });
    for (const resource of shared) resource.addEventListener('dispose', () => { disposed++; });
    assets.batch(root);
    expect(root.children.filter(c => c instanceof THREE.Mesh).length).toBeLessThanOrEqual(12);
    assets.clear(root); expect(disposed).toBe(0);
  } finally { assets.clear(root); assets.dispose(); }
  expect(disposed).toBe(shared.size);
});

test('upgrading and extending the real room rebuilds the theater and keeps performers on its rotating stage', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const agents = new ShipAgents(new THREE.Scene(), assets), deck = new DeckManager(30, 12, 1);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    onRoomsChanged: () => renderer.redrawRooms(deck, sim.getSnapshot()) });
  const source = { ...room(), typeId: 'show_lounge' as const };
  const staff: StaffMember = { id: 'headliner', name: 'Headliner', role: 'entertainer', wagePerDay: 100,
    assignedRoomId: source.id, assignedRoomIds: [source.id], activeRoomId: null, tipsEarned: 0 };
  agents.setShowStageQuery(r => renderer.getShowStage(r.id));
  try {
    expect(sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, vesselClassId: 'mega_leviathan',
      hullWidth: 30, hullHeight: 12, deckCount: 1, unlockedTech: ['unlock_theater'], rooms: [source], staff: [staff] })).toBe(true);
    expect(sim.upgradeRoomZone(source.id)).toEqual({ ok: true });
    for (const size of [2, 3, 5]) {
      if (size > 2) expect(sim.placeZoneRect('theater', 1, 1, size, size, 0, false, { x: 1, y: 1 })).toEqual({ ok: true });
      const snap = sim.getSnapshot();
      expect(snap.rooms[0].id).toBe(source.id); expect(snap.rooms[0].cells).toHaveLength(size * size);
      const model = renderer.root.getObjectByName('grand-theater-stage')!;
      expect(model.userData.theaterTier).toBe(size >= 5 ? 'grand' : size >= 3 ? 'concert' : 'recital');
    }
    const footprint = sim.getSnapshot().rooms[0].cells.map(({ x, y }) => ({ x, y }));
    const funds = sim.getSnapshot().funds;
    for (const rotation of [1, 2, 3, 0]) {
      expect(sim.rotateRoomContents(source.id)).toEqual({ ok: true });
      const stage = renderer.getShowStage(source.id)!;
      expect(stage.rotation).toBe(rotation);
      agents.update(0.1, sim.getSnapshot(), 0, 30, 12, (_sx, _sy, x, y) => [{ x, y }]);
      const performers = agents.root.userData.showLoungePerformers;
      expect(performers).toHaveLength(1);
      expect(performers[0].position[1]).toBe(SHOW_STAGE_HEIGHT);
      expect(performers[0].facing).toBe(-rotation * Math.PI / 2);
      expect(sim.getSnapshot().rooms[0].cells.map(({ x, y }) => ({ x, y }))).toEqual(footprint);
    }
    expect(sim.getSnapshot().funds).toBe(funds);
    const restored = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
    expect(restored.importSaveData(JSON.parse(JSON.stringify(sim.exportSaveData())))).toBe(true);
    expect(restored.getSnapshot().rooms).toEqual(sim.getSnapshot().rooms);
  } finally { agents.dispose(); renderer.dispose(); assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __theaterProbe?: { scene: THREE.Scene; camera: THREE.OrthographicCamera; renderer: THREE.WebGLRenderer } };

test('live theater upgrade renders all three sizes, rotates as one auditorium and survives reload', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, vesselClassId: 'mega_leviathan', hullWidth: 30,
    hullHeight: 12, deckCount: 1, unlockedTech: ['unlock_theater'],
    rooms: [{ ...room(), typeId: 'show_lounge' }, room(3, 3, 5), room(6, 6, 10)], nextRoomSeq: 50 });
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__theaterProbe = {
          scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera, renderer };
        render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('theater-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [],
        bowGlazingVersion: 1, deckGrowthVersion: 1 }));
      sessionStorage.setItem('theater-seeded', 'yes');
    }
  }, sim.exportSaveData());
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__theaterProbe));
  const project = (x: number, y: number) => page.evaluate(({ x, y }) => {
    const { scene, camera } = (window as ProbeWindow).__theaterProbe!;
    const p = scene.getObjectByName('deck-rooms-0')!.localToWorld(camera.position.clone().set(x, 0.02, y)).project(camera);
    const r = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: r.left + (p.x + 1) * r.width / 2, y: r.top + (1 - p.y) * r.height / 2 };
  }, { x, y });
  await page.locator('#dock-tool-select').click();
  const point = await project(1, 2); await page.mouse.click(point.x, point.y);
  await expect(page.locator('[data-upgrade-zone="theater"]')).toBeEnabled();
  await page.locator('[data-upgrade-zone="theater"]').click();
  const state = () => page.evaluate(() => (window as ProbeWindow).__theaterProbe!.scene
    .getObjectsByProperty('name', 'grand-theater-stage').map(g => ({ tier: g.userData.theaterTier,
      size: g.userData.stageSize, rotation: g.rotation.y })));
  await expect.poll(async () => (await state()).map(g => g.tier)).toEqual(['recital', 'concert', 'grand']);
  const select = await project(1, 2); await page.mouse.click(select.x, select.y);
  await page.keyboard.press('Shift+r');
  await expect.poll(async () => (await state())[0].rotation).toBe(-Math.PI / 2);
  await page.reload(); await page.waitForFunction(() => Boolean((window as ProbeWindow).__theaterProbe));
  await expect.poll(async () => (await state())[0].rotation).toBe(-Math.PI / 2);
  for (const tier of ['recital', 'concert', 'grand']) {
    await page.evaluate(tier => {
      const { scene, camera, renderer } = (window as ProbeWindow).__theaterProbe!;
      const stage = scene.getObjectsByProperty('name', 'grand-theater-stage').find(g => g.userData.theaterTier === tier)!;
      const target = stage.localToWorld(camera.position.clone().set(0, 0.2, 1.2));
      const view = stage.localToWorld(camera.position.clone().set(4, 6, 8));
      camera.position.copy(view); camera.lookAt(target); camera.zoom = tier === 'grand' ? 6 : 10;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
      scene.getObjectByName('ship-labels')?.traverse(object => { object.visible = false; });
      renderer.render(scene, camera);
    }, tier);
    await page.screenshot({ path: testInfo.outputPath(`theater-${tier}.png`) });
  }
  expect(errors).toEqual([]);
});
