import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { STERN_BALCONY_VERSION, TIAMAT_STERN_VERSION } from '@/sim/DeckLayout';
import { openDeckPlate } from '@/systems/DeckOpenings';
import { shipOutline } from '@/systems/ShipHull';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import { balconyRailSegments } from '@/systems/ShipRails';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';

test('balcony gaps invalidate access, route around holes, and reject rooms and stairs', () => {
  const deck = new DeckManager(10, 6, 1);
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    isBuildableCell: (x, y, z) => deck.isBuildableCell(x, y, z) });
  expect(deck.computeShipAccessConnectivity([]).reachableByDeck.get(0)!.has('3,2')).toBe(true);
  expect(deck.removeDecking(3, 2)).toBe(true);
  expect(deck.computeShipAccessConnectivity([]).reachableByDeck.get(0)!.has('3,2')).toBe(false);
  const path = deck.findTilePath(2, 2, 4, 2);
  expect(path.length).toBeGreaterThan(2);
  expect(path).not.toContainEqual({ x: 3, y: 2 });
  expect(deck.planStairPlacement('column', 3, 2)).toBeNull();
  expect(sim.placeZoneRect('hallway', 2, 2, 4, 2, 0).ok).toBe(false);
  expect(sim.getSnapshot().rooms).toEqual([]);
  const gangway = deck.getGangwayCell();
  expect(deck.removeDecking(gangway.x, gangway.y)).toBe(false);
  deck.setStair(5, 3, 'column');
  expect(deck.removeDecking(5, 3)).toBe(false);
  deck.setCell(6, 3, { roomType: 'hallway' });
  expect(deck.removeDecking(6, 3)).toBe(false);
  expect(deck.restoreDecking(3, 2)).toBe(true);
  expect(deck.findTilePath(2, 2, 4, 2)).toEqual([{ x: 3, y: 2 }, { x: 4, y: 2 }]);
  expect(sim.placeZoneRect('hallway', 2, 2, 4, 2, 0).ok).toBe(true);
});

test('openings survive save roundtrip and deck growth, and trim with the footprint', () => {
  const deck = new DeckManager(10, 6, 2);
  deck.removeDecking(3, 2, 1);
  deck.addDeck();
  expect(deck.exportDeckOpenings()).toEqual([{ x: 4, y: 2, z: 1 }]);
  const restored = new DeckManager(10, 6, 3);
  restored.importDeckOpenings(JSON.parse(JSON.stringify(deck.exportDeckOpenings())));
  expect(restored.isBuildableCell(4, 2, 1)).toBe(false);
  expect(restored.isBuildableCell(4, 2, 0)).toBe(true);
  restored.resizeFootprint(2, 2);
  expect(restored.exportDeckOpenings()).toEqual([]);
  const tiamat = new DeckManager(70, 12, 12, 'tiamat');
  expect(tiamat.removeDecking(30, 5, 11)).toBe(true);
  expect(tiamat.removeDecking(68, 5, 11)).toBe(false);
  tiamat.addDeck();
  expect(tiamat.exportDeckOpenings()).toEqual([{ x: 30, y: 5, z: 11 }]);
});

test('adjacent deck cutouts remove the whole plate through its edge and keep the surround', () => {
  const cells = [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 3 }, { x: 9, y: 2 }];
  const geometry = openDeckPlate(shipOutline(10, 6, 1), 0.14, cells);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  const hits = (x: number, y: number) => new THREE.Raycaster(new THREE.Vector3(x, 1, y), new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
  for (const cell of cells) for (const dx of [-0.4, 0, 0.4]) for (const dy of [-0.4, 0, 0.4]) {
    expect(hits(cell.x + dx, cell.y + dy), `gap ${cell.x + dx},${cell.y + dy}`).toEqual([]);
  }
  expect(hits(2, 2).length).toBeGreaterThan(0);
  expect(hits(5, 2).length).toBeGreaterThan(0);
  geometry.dispose(); material.dispose();
});

test('balcony rails follow only the exposed perimeter, respect walls and stop at the deck edge', () => {
  const deck = new DeckManager(10, 6, 1);
  deck.clearAllWallsAndDoors();
  for (const x of [3, 4]) for (const y of [2, 3]) deck.removeDecking(x, y);
  const segments = balconyRailSegments(deck, 0);
  expect(segments).toHaveLength(8);
  expect(segments.reduce((length, [from, to]) => length + from.distanceTo(to), 0)).toBe(8);
  for (const [from, to] of segments) {
    expect(from.x === to.x ? [2.5, 4.5].includes(from.x) : [1.5, 3.5].includes(from.y)).toBe(true);
  }
  deck.importDeckOpenings([{ x: 9, y: 2, z: 0 }]);
  // The usable foredeck remains on the other side of this opening.
  expect(balconyRailSegments(deck, 0)).toHaveLength(4);
  deck.addWall(8, 2, 1, 0, 'glass');
  expect(balconyRailSegments(deck, 0).some(([from, to]) => from.x === 8.5 && to.x === 8.5)).toBe(false);
  deck.toggleWall(8, 2, 1);
  expect(balconyRailSegments(deck, 0)).toHaveLength(4);
});

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
  override label(): THREE.Sprite { return new THREE.Sprite(); }
}

for (const vessel of ['party_ferry', 'tiamat'] as const) for (const exterior of [false, true]) {
  test(`${vessel} balcony rails render at deck height, update after restoration and appear on berthed ships (${exterior})`, () => {
    const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets, exterior);
    const deck = new DeckManager(vessel === 'tiamat' ? 70 : 12, 12, 3, vessel);
    const x = vessel === 'tiamat' ? 30 : 5;
    deck.clearAllWallsAndDoors(); deck.setActiveDeck(1);
    deck.removeDecking(x, 3, 1); deck.removeDecking(x + 1, 3, 1);
    const draw = () => renderer.redraw(deck, { vesselClassId: vessel, rooms: [], phase: 'drydock' });
    const railAt = (px: number, py: number) => {
      renderer.root.updateMatrixWorld(true);
      const guard = renderer.root.getObjectByName('balcony-rails-1');
      if (!guard) return [];
      return new THREE.Raycaster(new THREE.Vector3(px + deckOffsetX(1, vessel), deckElevation(1) + 0.5, py),
        new THREE.Vector3(0, -1, 0), 0, 0.25).intersectObject(guard);
    };
    try {
      draw();
      for (const [px, py] of [[x, 2.5], [x + 1, 2.5], [x, 3.5], [x - 0.5, 3], [x + 1.5, 3]]) {
        const hits = railAt(px, py);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits[0].point.y - deckElevation(1)).toBeCloseTo(RAIL_HEIGHT + 0.01, 2);
      }
      expect(railAt(x + 0.5, 3)).toEqual([]);
      deck.addWall(x, 2, 2, 1, 'glass'); renderer.redrawWalls(deck);
      expect(railAt(x, 2.5)).toEqual([]);
      expect(railAt(x + 1, 2.5).length).toBeGreaterThan(0);
      deck.toggleWall(x, 2, 2, 1); renderer.redrawWalls(deck);
      expect(railAt(x, 2.5).length).toBeGreaterThan(0);
      deck.restoreDecking(x, 3, 1); draw();
      expect(railAt(x - 0.5, 3)).toEqual([]);
      expect(railAt(x + 0.5, 3).length).toBeGreaterThan(0);
      deck.restoreDecking(x + 1, 3, 1); draw();
      expect(renderer.root.getObjectByName('balcony-rails-1')).toBeUndefined();
    } finally { renderer.dispose(); assets.dispose(); }
  });
}

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget;
  __balconyProbe?: { scene: THREE.Scene; camera: THREE.Camera; renderer: THREE.WebGLRenderer } };

async function tile(page: Page, x: number, y: number, z = 1): Promise<{ x: number; y: number }> {
  return page.evaluate(({ x, y, offset, elevation }) => {
    const { scene, camera } = (window as ProbeWindow).__balconyProbe!;
    const ship = scene.getObjectByName('ship-renderer')!;
    // Use the render camera matrix to project a point without exposing game internals.
    const e = camera.projectionMatrix.elements, v = camera.matrixWorldInverse.elements;
    const world = [x + offset + ship.position.x, elevation, y + ship.position.z, 1];
    const view = Array.from({ length: 4 }, (_, row) => world.reduce((sum, value, col) => sum + v[col * 4 + row] * value, 0));
    const clip = Array.from({ length: 4 }, (_, row) => view.reduce((sum, value, col) => sum + e[col * 4 + row] * value, 0));
    return { x: (clip[0] / clip[3] + 1) * innerWidth / 2, y: (1 - clip[1] / clip[3]) * innerHeight / 2 };
  }, { x, y, offset: deckOffsetX(z, 'party_ferry'), elevation: deckElevation(z) });
}

test('Stairs menu balcony drag cuts real decking; Shift and Clear restore it and remove rails', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const save = {
    sim: { v: 1, funds: 100_000, hullWidth: 12, hullHeight: 8, deckCount: 3, vesselClassId: 'party_ferry',
      activeShipId: 'ship-1', sternBalconyRows: 1, sternBalconyVersion: STERN_BALCONY_VERSION, tiamatSternVersion: TIAMAT_STERN_VERSION,
      rooms: [{ id: 'room-1', code: '2A', typeId: 'hallway', x: 6, y: 3, z: 1, cells: [{ x: 6, y: 3 }], cleanliness: 100, broken: false }], nextRoomSeq: 2 },
    walls: [], doors: [], stairs: [{ x: 6, y: 4, z: 1, graphic: 'down' }], bowGlazingVersion: 1,
  };
  await page.addInitScript(save => {
    if (!sessionStorage.getItem('balcony-initialized')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
      sessionStorage.setItem('balcony-initialized', '1');
    }
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__balconyProbe = { scene: scene as THREE.Scene, camera, renderer };
        render.call(this, scene, camera);
      };
    });
  }, save);
  const openings = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).deckOpenings ?? []);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  await page.locator('#dock-tool-stairs').click();
  await expect(page.locator('[data-build-balcony]')).toHaveText(/Balcony/);
  await page.locator('[data-build-balcony]').click();
  await expect(page.locator('#active-tool-text')).toContainText('Balcony');
  const from = await tile(page, 3, 2), to = await tile(page, 4, 3);
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
  await expect.poll(openings).toHaveLength(4);
  await expect.poll(() => page.evaluate(() => (window as ProbeWindow).__balconyProbe!.scene
    .getObjectByName('balcony-rails-1')?.children.length ?? 0)).toBe(2);
  const geometry = await page.evaluate(() => {
    const ship = (window as ProbeWindow).__balconyProbe!.scene.getObjectByName('ship-renderer')!;
    ship.updateWorldMatrix(true, true);
    const floor = ship.getObjectByName('deck-floor-1')!;
    const meshes: { positions: number[]; matrix: number[]; index: number[] | null; instances: number[] | null }[] = [];
    const collect = (object: THREE.Object3D) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes.push({ positions: Array.from(mesh.geometry.getAttribute('position').array), matrix: mesh.matrixWorld.toArray(),
        index: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
        instances: (mesh as THREE.InstancedMesh).isInstancedMesh ? Array.from((mesh as THREE.InstancedMesh).instanceMatrix.array) : null });
    };
    floor.children.forEach(collect);
    ship.getObjectByName('ship-hull')!.traverse(collect);
    return { meshes, floor: floor.matrixWorld.toArray() };
  });
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const meshes = geometry.meshes.map(source => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(source.positions, 3));
    if (source.index) geo.setIndex(source.index);
    const mesh = source.instances ? new THREE.InstancedMesh(geo, material, source.instances.length / 16) : new THREE.Mesh(geo, material);
    if (source.instances) (mesh as THREE.InstancedMesh).instanceMatrix.array.set(source.instances);
    mesh.matrixWorld.fromArray(source.matrix);
    return mesh;
  });
  for (const x of [3, 3.4, 4]) for (const y of [2, 2.4, 3]) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x + geometry.floor[12], geometry.floor[13] + 0.05, y + geometry.floor[14]), new THREE.Vector3(0, -1, 0), 0, 0.22);
    expect(ray.intersectObjects(meshes)).toEqual([]);
  }
  for (const mesh of meshes) mesh.geometry.dispose(); material.dispose();
  await page.screenshot({ path: '.tmp/balcony-railing.png' });
  for (const [x, y] of [[6, 3], [6, 4]]) {
    const p = await tile(page, x, y); await page.mouse.click(p.x, p.y);
  }
  expect(await openings()).toHaveLength(4);
  const cancel = await tile(page, 5, 5);
  await page.mouse.move(cancel.x, cancel.y); await page.mouse.down();
  await page.locator('canvas').dispatchEvent('pointercancel'); await page.mouse.up();
  expect(await openings()).toHaveLength(4);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  expect(await openings()).toHaveLength(4);
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => (window as ProbeWindow).__balconyProbe!.scene
    .getObjectByName('balcony-rails-1')?.children.length ?? 0)).toBe(2);
  await page.locator('#dock-tool-stairs').click(); await page.locator('[data-build-balcony]').click();
  const restore = await tile(page, 3, 2);
  await page.keyboard.down('Shift'); await page.mouse.click(restore.x, restore.y); await page.keyboard.up('Shift');
  await expect.poll(openings).toHaveLength(3);
  const beforeClear = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  await page.locator('#dock-tool-demolish').click();
  const clear = await tile(page, 4, 2);
  await page.mouse.click(clear.x, clear.y);
  await expect.poll(openings).toHaveLength(2);
  const clearFrom = await tile(page, 4, 3), clearTo = await tile(page, 3, 3);
  await page.mouse.move(clearFrom.x, clearFrom.y); await page.mouse.down();
  await page.mouse.move(clearTo.x, clearTo.y, { steps: 8 }); await page.mouse.up();
  await expect.poll(openings).toHaveLength(0);
  await expect.poll(() => page.evaluate(() => Boolean((window as ProbeWindow).__balconyProbe!.scene
    .getObjectByName('balcony-rails-1')))).toBe(false);
  const afterClear = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!));
  expect(afterClear.sim.rooms).toEqual(beforeClear.sim.rooms);
  expect(afterClear.stairs).toEqual(beforeClear.stairs);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  expect(await openings()).toHaveLength(0);
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => Boolean((window as ProbeWindow).__balconyProbe!.scene
    .getObjectByName('balcony-rails-1')))).toBe(false);
  await page.locator('[data-bottom-menu="ops"]').click();
  await page.locator('[data-build-room="hallway"]').click();
  const build = await tile(page, 3, 3);
  await page.mouse.click(build.x, build.y);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim.rooms
    .some((room: { z: number; cells: { x: number; y: number }[] }) => room.z === 1
      && room.cells.some(cell => cell.x === 3 && cell.y === 3)))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dock-tool-select')).toHaveClass(/active/);
  expect(errors).toEqual([]);
});

test('deck eraser selects exterior aprons, refits the original outside band and protects the top bridge', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('exterior-eraser-initialized')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({
        sim: { v: 1, funds: 100_000, hullWidth: 12, hullHeight: 8, deckCount: 3, vesselClassId: 'party_ferry',
          activeShipId: 'ship-1', sternBalconyRows: 1, sternBalconyVersion: 4, tiamatSternVersion: 2, rooms: [] },
        walls: [], doors: [], stairs: [], bowGlazingVersion: 1,
      }));
      sessionStorage.setItem('exterior-eraser-initialized', '1');
    }
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__balconyProbe = { scene: scene as THREE.Scene, camera, renderer };
        render.call(this, scene, camera);
      };
    });
  });
  const openings = () => page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).deckOpenings ?? []);
  const click = async (x: number, y: number, z = 1) => {
    const point = await tile(page, x, y, z);
    await page.mouse.click(point.x, point.y);
  };
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  await page.locator('#dock-tool-stairs').click(); await page.locator('[data-build-balcony]').click();
  await click(-1, 3);
  await expect.poll(openings).toContainEqual({ x: -1, y: 3, z: 1 });
  await click(0, 3);
  await expect.poll(openings).toContainEqual({ x: 0, y: 3, z: 1 });
  await click(3, -0.6);
  await expect.poll(openings).toContainEqual({ x: 3, y: -1, z: 1 });
  await click(3, 0);
  await expect.poll(openings).toContainEqual({ x: 3, y: 0, z: 1 });
  await click(13 - 0.2, 3);
  await expect.poll(openings).toContainEqual({ x: 13, y: 3, z: 1 });
  await expect.poll(() => page.evaluate(() => {
    let rim = false;
    (window as ProbeWindow).__balconyProbe!.scene.getObjectByName('ship-hull')!.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.material.name.startsWith('deck-outside-band/')) rim = true;
    });
    return rim;
  })).toBe(true);
  await page.mouse.move(1500, 500);
  await page.screenshot({ path: '.tmp/deck-eraser-outside-band.png' });
  const closeup = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as ProbeWindow).__balconyProbe!;
    const view = (camera as THREE.OrthographicCamera).clone();
    const ship = scene.getObjectByName('ship-renderer')!;
    const target = ship.position.clone().set(-0.8, 1.74, 3);
    ship.localToWorld(target);
    view.position.copy(target).add(ship.position.clone().set(-5, 4, 5)); view.lookAt(target);
    view.left = -2.8; view.right = 2.8; view.top = 1.75; view.bottom = -1.75; view.zoom = 1;
    view.updateProjectionMatrix(); renderer.render(scene, view);
    return renderer.domElement.toDataURL('image/png');
  });
  writeFileSync('.tmp/deck-eraser-outside-band-closeup.png', Buffer.from(closeup.split(',')[1], 'base64'));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 3/3');
  await click(-1, 3, 2);
  expect(await openings()).toHaveLength(5);
  await page.reload();
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  expect(await openings()).toHaveLength(5);
  await page.keyboard.press('e');
  await page.locator('#dock-tool-stairs').click(); await page.locator('[data-build-balcony]').click();
  await page.keyboard.down('Shift'); await click(-1, 3); await page.keyboard.up('Shift');
  await expect.poll(openings).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('wide stern setback keeps the sweeping band and railing joined beside stairs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({
      sim: { v: 1, funds: 100_000, hullWidth: 12, hullHeight: 8, deckCount: 3, vesselClassId: 'party_ferry',
        activeShipId: 'ship-1', sternBalconyRows: 1, sternBalconyVersion: 4, tiamatSternVersion: 2, rooms: [] },
      walls: [], doors: [], stairs: [{ x: 1, y: 6, z: 0, graphic: 'up' }, { x: 1, y: 6, z: 1, graphic: 'down' }],
      deckOpenings: Array.from({ length: 22 }, (_, i) => ({ x: 2 + Math.floor(i / 2), y: 6 + i % 2, z: 1 })), bowGlazingVersion: 1,
    }));
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__balconyProbe = { scene: scene as THREE.Scene, camera, renderer };
        render.call(this, scene, camera);
      };
    });
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as ProbeWindow).__balconyProbe));
  await page.keyboard.press('e');
  await expect(page.locator('#dock-deck-num')).toHaveText('Deck 2/3');
  const result = await page.evaluate(() => {
    const { scene, camera, renderer } = (window as ProbeWindow).__balconyProbe!;
    const ship = scene.getObjectByName('ship-renderer')!;
    const guard = ship.getObjectByName('balcony-rails-1')!;
    const paths = guard.userData.contours as { x: number; y: number }[][];
    const view = (camera as THREE.OrthographicCamera).clone();
    const target = ship.position.clone().set(3.7, 1.74, 5.8); ship.localToWorld(target);
    view.position.copy(target).add(ship.position.clone().set(-5, 4, 7)); view.lookAt(target);
    view.left = -4.5; view.right = 4.5; view.top = 2.8125; view.bottom = -2.8125; view.zoom = 1;
    view.updateProjectionMatrix(); renderer.render(scene, view);
    return { paths, image: renderer.domElement.toDataURL('image/png'), stairs: Boolean(ship.getObjectByName('stair-1-6')) };
  });
  expect(result.stairs).toBe(true);
  expect(result.paths.flat().filter(p => p.x > 1.5 && p.x < 5.5 && p.y > 5.75 && p.y < 7.7).length).toBeGreaterThan(20);
  writeFileSync('.tmp/deck-eraser-sweeping-stern.png', Buffer.from(result.image.split(',')[1], 'base64'));
  expect(errors).toEqual([]);
});
