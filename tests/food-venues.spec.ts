import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { ROOM_CATALOG } from '@/sim/data/catalog';
import { FOOD_VENUE_IDS, isSpecialtyRestaurant } from '@/sim/data/foodVenues';
import { getEligibleRoomsForRole } from '@/sim/staffing';
import type { FoodVenueId, PlacementRotation, RoomInstance, StaffMember } from '@/sim/types';
import { planRoomProps, type WallEdge } from '@/systems/FurnitureOrientation';
import { RoomModels } from '@/systems/RoomModels';
import { DECK_CLEAR_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';

const rectangle = (x: number, y: number, w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
function room(type: FoodVenueId, x = 2, y = 1): RoomInstance {
  return { id: `venue-${type}`, code: type.toUpperCase(), typeId: type, x, y, z: 0,
    cells: rectangle(x, y, 3, 3), rotation: 0, broken: false, cleanliness: 100 };
}
function simulation() {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, reputation: 55,
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id) });
  return sim;
}
function worker(type: FoodVenueId, role: StaffMember['role']): StaffMember {
  return { id: role, name: role, role, wagePerDay: 100, assignedRoomId: `venue-${type}`,
    assignedRoomIds: [`venue-${type}`], activeRoomId: null, tipsEarned: 0 };
}

test('stands are available immediately and all six restaurants unlock at Tier 2', () => {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  for (const type of FOOD_VENUE_IDS) {
    expect(sim.isRoomUnlocked(type)).toBe(!isSpecialtyRestaurant(type));
  }
  sim.importSaveData({ ...sim.exportSaveData(), reputation: 18 });
  for (const type of FOOD_VENUE_IDS) expect(sim.isRoomUnlocked(type)).toBe(true);
});

for (const type of FOOD_VENUE_IDS) {
  test(`${type}: zoning, expansion, staffing, rotation and persistence`, () => {
    const sim = simulation(), def = ROOM_CATALOG[type];
    const funds = sim.getSnapshot().funds;
    expect(sim.placeRoom(type, 2, 1, 0).ok).toBe(true);
    const placed = sim.getRoomAt(2, 1, 0)!;
    expect(sim.getSnapshot().funds).toBe(funds - def.cost);
    expect(sim.placeZoneRect(type, 2, 1, 3, 2, 0, false, { x: 2, y: 1 })).toEqual({ ok: true });
    expect(sim.getSnapshot().rooms).toHaveLength(1);
    expect(sim.getRoomAt(2, 1, 0)!.cells).toHaveLength(4);
    expect(sim.rotateRoom(placed.id).ok).toBe(true);
    const rotated = structuredClone(sim.getSnapshot().rooms);
    const saved = sim.exportSaveData();
    sim.importSaveData(saved);
    expect(sim.getSnapshot().rooms).toEqual(rotated);

    const venue = room(type);
    const role = def.operatingRoles![0];
    expect(getEligibleRoomsForRole(role, [venue])).toEqual([venue]);
    expect(getEligibleRoomsForRole('janitor', [venue])).toEqual([venue]);
    expect(getEligibleRoomsForRole(type === 'bar' ? 'short_order_cook' : 'bartender', [venue])).toEqual([]);
    sim.importSaveData({ ...saved, rooms: [venue], staff: [] });
    const unstaffed = sim.computeRoomStaffingMap()[venue.id];
    expect(unstaffed.multiplier).toBe(def.unstaffedMultiplier);
    const crew = Array.from({ length: 3 }, (_, i) => ({ ...worker(type, role), id: `${role}-${i}` }));
    sim.importSaveData({ ...saved, rooms: [venue], staff: crew });
    expect(sim.computeRoomStaffingMap()[venue.id].effectiveCapacity).toBeGreaterThan(unstaffed.effectiveCapacity);
    expect(sim.getServiceCapacity().food).toBeGreaterThan(0);
    if (isSpecialtyRestaurant(type)) {
      expect(getEligibleRoomsForRole('chef', [venue])).toEqual([venue]);
      expect(getEligibleRoomsForRole('waiter', [venue])).toEqual([venue]);
    }
  });
}

test('food layouts retain kitchen counters and themed tables with doorways and irregular footprints', () => {
  for (const type of FOOD_VENUE_IDS) for (const footprint of [rectangle(1, 1, 1, 1), rectangle(1, 1, 4, 3),
    rectangle(1, 1, 1, 5), rectangle(1, 1, 4, 4).filter(c => !(c.x > 2 && c.y < 3))]) {
    const doors = (cell: { x: number; y: number }): WallEdge[] => cell.x === 2 && cell.y === 1 ? [0] : [];
    const plan = planRoomProps(type, footprint, doors, 'food-layout');
    expect(plan.length, type).toBeGreaterThan(0);
    expect(plan.filter(p => p.variant === 'food_counter'), type).toHaveLength(1);
    expect(planRoomProps(type, footprint, doors, 'food-layout')).toEqual(plan);
    for (const p of plan) {
      expect(footprint.some(c => c.x === p.cell.x && c.y === p.cell.y)).toBe(true);
      if (footprint.length > 1) expect(doors(p.cell)).toEqual([]);
    }
    if (isSpecialtyRestaurant(type) && footprint.length >= 5) {
      expect(plan.some(p => p.variant === 'food_table'), type).toBe(true);
    }
    expect(new Set(plan.map(p => `${p.cell.x},${p.cell.y}`)).size).toBe(plan.length);
  }
});

test('one kiosk grows into a contiguous service counter and full kitchen, with no duplicated kiosk models', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const type of FOOD_VENUE_IDS) for (const [width, height, format, count] of [
      [1, 1, 'kiosk', 1], [3, 1, 'kiosk', 1], [2, 2, 'counter', 2],
      [3, 3, 'kitchen', 3], [6, 6, 'kitchen', 6],
    ] as const) {
      const plan = planRoomProps(type, rectangle(1, 1, width, height), () => [], `growth-${type}`);
      const service = plan.filter(slot => slot.foodService);
      expect(plan.filter(slot => slot.variant === 'food_counter'), type).toHaveLength(1);
      expect(service, `${type}/${width}x${height}`).toHaveLength(count);
      expect(new Set(service.map(slot => slot.rotation)).size).toBe(1);
      for (let i = 0; i < service.length; i++) {
        expect(service[i].foodService!.format).toBe(format);
        if (i > 0) expect(Math.abs(service[i].cell.x - service[i - 1].cell.x)
          + Math.abs(service[i].cell.y - service[i - 1].cell.y)).toBe(1);
      }
      if (count >= 4) expect(service.some(slot => slot.foodService!.role === 'wash')).toBe(true);
      const parent = new THREE.Group();
      for (const slot of service) for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
        const part = new THREE.Group();
        models.build(type, part, slot.cell.x, slot.cell.y, rotation, slot.variant, undefined, slot.foodService);
        const bounds = new THREE.Box3().setFromObject(part);
        expect(bounds.min.x).toBeGreaterThanOrEqual(slot.cell.x - 0.501);
        expect(bounds.max.x).toBeLessThanOrEqual(slot.cell.x + 0.501);
        expect(bounds.min.z).toBeGreaterThanOrEqual(slot.cell.y - 0.501);
        expect(bounds.max.z).toBeLessThanOrEqual(slot.cell.y + 0.501);
        expect(bounds.max.y).toBeLessThan(DECK_CLEAR_HEIGHT - 0.025);
        if (rotation === slot.rotation) parent.add(part);
        else assets.clear(part);
      }
      expect(parent.children.filter(child => child.children[0].name === `food-${type}-counter`)).toHaveLength(1);
      if (type === 'pizza_stand' || type === 'italian_restaurant')
        expect(parent.getObjectsByProperty('name', 'food-brick-pizza-oven')).toHaveLength(1);
      if (type === 'hot_dog_stand') expect(parent.getObjectsByProperty('name', 'hot-dog-striped-canopy'))
        .toHaveLength(format === 'kiosk' ? 1 : 0);
      assets.clear(parent);
    }
  } finally { assets.dispose(); }
});

test('each new venue serves passengers and earns money during a real simulated voyage', () => {
  for (const type of FOOD_VENUE_IDS) {
    const sim = simulation(), venue = room(type), role = ROOM_CATALOG[type].operatingRoles![0];
    const cabin: RoomInstance = { ...venue, id: 'cabin', typeId: 'bunk', x: 0, y: 0,
      cells: [{ x: 0, y: 0 }] };
    sim.importSaveData({ ...sim.exportSaveData(), rooms: [venue, cabin], staff: [worker(type, role)] });
    expect(sim.startVoyage(), type).toEqual({ ok: true });
    const before = sim.getSnapshot();
    for (let i = 0; i < 10; i++) sim.tick(0.1);
    const after = sim.getSnapshot();
    expect(after.passengers, type).toBeGreaterThan(0);
    expect(after.serviceCapacity.food, type).toBeGreaterThan(0);
    expect(after.staff[0].activeRoomId, type).toBe(venue.id);
    expect(after.funds, type).toBeGreaterThan(before.funds);
    expect(after.stats.hunger, type).toBeGreaterThan(before.stats.hunger);
  }
});

test('all detailed counter and dining models stay within their tile and deck ceiling at every rotation', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  const landmarks: Record<FoodVenueId, string> = {
    hot_dog_stand: 'hot-dog-roller-grill', pizza_stand: 'food-brick-pizza-oven',
    sushi_bar: 'sushi-glass-display', bar: 'bar-brass-beer-taps', hibachi: 'hibachi-onion-volcano',
    steakhouse: 'steakhouse-charbroiler', mexican_restaurant: 'mexican-papel-picado',
    italian_restaurant: 'italian-pasta-preparation', thai_restaurant: 'thai-curry-pots',
    chinese_restaurant: 'chinese-bamboo-steamers',
  };
  try {
    for (const type of FOOD_VENUE_IDS) for (const variant of ['food_counter', 'food_table'] as const) {
      for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
        const parent = new THREE.Group(); models.build(type, parent, 0, 0, rotation, variant);
        const box = new THREE.Box3().setFromObject(parent);
        expect(box.min.x, `${type}/${variant}`).toBeGreaterThanOrEqual(-0.49);
        expect(box.max.x, `${type}/${variant}`).toBeLessThanOrEqual(0.49);
        expect(box.min.z, `${type}/${variant}`).toBeGreaterThanOrEqual(-0.49);
        expect(box.max.z, `${type}/${variant}`).toBeLessThanOrEqual(0.49);
        expect(box.min.y, `${type}/${variant}`).toBeGreaterThanOrEqual(0.018);
        expect(box.max.y, `${type}/${variant}`).toBeLessThan(DECK_CLEAR_HEIGHT - 0.025);
        if (variant === 'food_counter') expect(parent.getObjectByName(landmarks[type])).toBeTruthy();
        let meshes = 0;
        parent.traverse(obj => { if (obj instanceof THREE.Mesh) {
          meshes++;
          expect(Array.from(obj.geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true);
        } });
        expect(meshes, `${type}/${variant}`).toBeGreaterThan(20);
        assets.clear(parent);
      }
    }
  } finally { assets.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __foodProbe?: { scene: THREE.Scene; camera: THREE.OrthographicCamera; renderer: THREE.WebGLRenderer } };

test('live food menu places new venues, renders every cuisine, rotates and reloads the saved furniture', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const sim = simulation();
  const venues = FOOD_VENUE_IDS.map((type, i) => room(type, 1 + i % 5 * 5, 1 + Math.floor(i / 5) * 5));
  sim.importSaveData({ ...sim.exportSaveData(), vesselClassId: 'mega_leviathan', hullWidth: 30, hullHeight: 12,
    deckCount: 1, rooms: venues, nextRoomSeq: 20 });
  await page.addInitScript(save => {
    const scope = window as ProbeWindow, hook = new EventTarget(); scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__foodProbe = {
          scene: scene as THREE.Scene, camera: camera as THREE.OrthographicCamera, renderer };
        render.call(this, scene, camera);
      };
    });
    if (!sessionStorage.getItem('food-test-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [],
        bowGlazingVersion: 1, deckGrowthVersion: 1 }));
      sessionStorage.setItem('food-test-seeded', 'yes');
    }
  }, sim.exportSaveData());
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__foodProbe));
  await page.locator('[data-bottom-menu="food"]').click();
  await expect(page.locator('[data-build-room="snack"]')).toHaveCount(0);
  await expect(page.locator('[data-build-room]')).toHaveCount(FOOD_VENUE_IDS.length);
  for (const type of FOOD_VENUE_IDS) {
    await expect(page.locator(`[data-build-room="${type}"]`)).toBeEnabled();
    expect(await page.evaluate(type => {
      const root = (window as ProbeWindow).__foodProbe!.scene;
      const counters = root.getObjectsByProperty('name', `food-${type}-counter`);
      const main = counters[0]?.userData.foodService;
      return counters.length === 1 && main?.format === 'kitchen' && main?.count === 3;
    }, type)).toBe(true);
    const floor = await page.evaluate(type => {
      const root = (window as ProbeWindow).__foodProbe!.scene;
      let style: string | null = null;
      root.traverse(object => {
        const material = (object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (material?.name === `deck/food/${type}`) style = material.userData.floorStyle;
      });
      return style;
    }, type);
    expect(floor, `${type} must use its themed flooring`).toBeTruthy();
  }
  await page.locator('[data-build-room="pizza_stand"]').click();
  const point = await page.evaluate(() => {
    const { camera, scene } = (window as ProbeWindow).__foodProbe!;
    const deck = scene.getObjectByName('deck-rooms-0')!;
    const point = deck.localToWorld(camera.position.clone().set(14, 0.02, 4)).project(camera);
    const rect = document.querySelector('canvas')!.getBoundingClientRect();
    return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms as RoomInstance[]);
  await expect.poll(async () => (await saved()).some(r => r.typeId === 'pizza_stand' && r.x === 14)).toBe(true);
  const serviceState = () => page.evaluate(() => {
    const root = (window as ProbeWindow).__foodProbe!.scene.getObjectByName('deck-rooms-0')!;
    const service = root.children.filter(object => object.userData.foodVenue === 'pizza_stand'
      && object.userData.foodService && object.userData.furnitureCell.x >= 14);
    return { main: service.filter(object => object.userData.foodService.role === 'main').length,
      sections: service.length, format: service[0]?.userData.foodService.format };
  });
  await expect.poll(serviceState).toEqual({ main: 1, sections: 1, format: 'kiosk' });
  for (const [endY, cells, sections, format] of [[5, 4, 2, 'counter'], [8, 10, 4, 'kitchen']] as const) {
    const end = await page.evaluate(y => {
      const { camera, scene } = (window as ProbeWindow).__foodProbe!;
      const deck = scene.getObjectByName('deck-rooms-0')!;
      const p = deck.localToWorld(camera.position.clone().set(15, 0.02, y)).project(camera);
      const rect = document.querySelector('canvas')!.getBoundingClientRect();
      return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    }, endY);
    await page.mouse.move(point.x, point.y); await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 }); await page.mouse.up();
    await expect.poll(async () => (await saved()).find(r => r.x === 14)?.cells.length).toBe(cells);
    await expect.poll(serviceState).toEqual({ main: 1, sections, format });
  }
  await page.locator('#dock-tool-select').click();
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#room-inspector')).toContainText('Pizza Stand');
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved()).find(r => r.x === 14)?.cells.some(cell => cell.rotation === 1)).toBe(true);
  const before = await saved();
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__foodProbe));
  expect(await saved()).toEqual(before);
  for (const type of FOOD_VENUE_IDS) {
    await page.evaluate(type => {
      const { scene, camera, renderer } = (window as ProbeWindow).__foodProbe!;
      const model = scene.getObjectByName(`food-${type}-counter`)!;
      const target = model.localToWorld(camera.position.clone().set(0, 0.27, 0));
      // Counter groups survive batching; bounds and camera framing remain at deck scale.
      const view = model.localToWorld(camera.position.clone().set(1.4, 1.5, 2));
      camera.position.copy(view); camera.lookAt(target); camera.zoom = 16;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
      scene.getObjectByName('ship-labels')?.traverse(obj => { obj.visible = false; });
      renderer.render(scene, camera);
    }, type);
    await page.screenshot({ path: testInfo.outputPath(`${type}-live.png`) });
  }
  expect(errors).toEqual([]);
});
