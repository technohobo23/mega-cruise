import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { DECK_HEIGHT, TIAMAT_CROSSWAY, TIAMAT_STERN, TIAMAT_STERN_VERSION, tiamatSternProfile } from '@/sim/DeckLayout';
import { buildTiamatStern } from '@/systems/TiamatStern';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import path from 'node:path';
import { CameraController } from '@/systems/CameraController';
import { tiamatHullBounds } from '@/systems/TiamatStructure';

test('suspended basin stays between the wings, the canyon remains open, and the arch clears the balconies', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    const stern = buildTiamatStern(parent, assets, 12, 11, 70);
    parent.updateMatrixWorld(true);
    const pool = stern.getObjectByName('tiamat-stern-pool-terrace')!;
    const bounds = new THREE.Box3().setFromObject(pool.getObjectByName('tiamat-stern-beach-pool')!);
    expect(bounds.min.z).toBeGreaterThanOrEqual(TIAMAT_STERN.wingWidth - 0.55);
    expect(bounds.max.z).toBeLessThanOrEqual(12 - TIAMAT_STERN.wingWidth - 0.45);
    expect(bounds.min.y).toBeGreaterThan(deckElevation(8));
    const down = new THREE.Vector3(0, -1, 0);
    const waterHits = new THREE.Raycaster(new THREE.Vector3(-4.8, 10, 5.5), down).intersectObject(pool, true);
    expect(((waterHits[0].object as THREE.Mesh).material as THREE.Material).name).toBe('tiamat-beach-water');
    const water = waterHits.find(hit => ((hit.object as THREE.Mesh).material as THREE.Material).name === 'tiamat-beach-water');
    expect(water).toBeDefined();
    expect(water!.point.y).toBeCloseTo(deckElevation(9) - 0.037, 3);
    expect(new THREE.Raycaster(new THREE.Vector3(2, 12, 5.5), down).intersectObject(stern, true)).toEqual([]);
    // From astern the ribbon must be visible in front of each wing, without being cut by its glass bands.
    for (const t of [0.6, Math.PI - 0.6]) {
      const origin = new THREE.Vector3(-11.5, deckElevation(2) + 0.04 + Math.sin(t) * 3.63, 5.5 + Math.cos(t) * 4.63);
      const hit = new THREE.Raycaster(origin, new THREE.Vector3(1, 0, 0)).intersectObject(stern, true)[0];
      expect(hit.object.parent?.name).toBe('tiamat-stern-arch');
    }
    const arch = new THREE.Box3().setFromObject(stern.getObjectByName('tiamat-stern-arch')!);
    expect(arch.max.x).toBeLessThan(-9.6); // More than two full tiles of open apron ahead of the upper wings.
    const sand = new THREE.Raycaster(new THREE.Vector3(-2.7, 10, 5.5), down).intersectObject(pool, true)[0];
    expect(((sand.object as THREE.Mesh).material as THREE.Material).name).toBe('tiamat-beach-sand');
    const corner = new THREE.Raycaster(new THREE.Vector3(-2.7, 10, 7), down).intersectObject(pool, true);
    expect(corner.some(hit => ((hit.object as THREE.Mesh).material as THREE.Material).name === 'tiamat-beach-water')).toBe(false);
    // At the rounded end the shoreline bends away, leaving dry deck in the corners.
    const glass = stern.getObjectByName('tiamat-stern-balconies')!.children.find(child =>
      child instanceof THREE.Mesh && (child.material as THREE.Material).name === 'tiamat-stern-glass') as THREE.Mesh;
    const vertices = glass.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      const level = Math.ceil((vertices.getY(i) - deckElevation(0)) / DECK_HEIGHT - 1e-5);
      const profile = tiamatSternProfile(12, level);
      expect(vertices.getX(i)).toBeLessThanOrEqual(profile.x + profile.radius + deckOffsetX(level, 'tiamat') + 1e-5);
    }
    const before = new THREE.Box3().setFromObject(stern);
    assets.batch(parent);
    parent.updateMatrixWorld(true);
    expect(new THREE.Box3().setFromObject(stern).equals(before)).toBe(true);
    let draws = 0, triangles = 0;
    stern.traverse(object => { if (object instanceof THREE.Mesh) {
      draws++;
      triangles += (object.geometry.index?.count ?? object.geometry.getAttribute('position').count) / 3;
    } });
    expect(draws).toBeLessThanOrEqual(14);
    expect(triangles).toBeLessThan(45_000);
  } finally { assets.clear(parent); assets.dispose(); }
});

test('the beach has a continuous sand bottom and keeps its water depth through ship batching and transforms', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    buildTiamatStern(parent, assets, 12, 9);
    const basin = parent.getObjectByName('tiamat-stern-beach-pool')!;
    const meshes: THREE.Mesh[] = [];
    basin.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object); });
    const sand = meshes.find(object => (object.material as THREE.Material).name === 'tiamat-beach-sand')!;
    const water = meshes.find(object => (object.material as THREE.Material).name === 'tiamat-beach-water')!;
    const material = sand.material as THREE.MeshStandardMaterial;
    expect(material.map).toBeInstanceOf(THREE.DataTexture);
    expect(material.bumpMap).toBeTruthy();
    expect(material.map?.generateMipmaps).toBe(true);
    expect(material.userData.waterslideTime).toBe(assets.visualTime);
    const positions = sand.geometry.getAttribute('position'), depths = water.geometry.getAttribute('beachDepth');
    expect(positions.count).toBe(depths.count);
    expect(Math.min(...depths.array)).toBeLessThan(0); // Dry beach rises above the water plane.
    expect(Math.max(...depths.array)).toBeGreaterThan(0.18);
    for (let i = 0; i < positions.count; i++) {
      expect(positions.getY(i) + depths.getX(i)).toBeCloseTo(deckElevation(9) - 0.037, 5);
    }
    assets.batch(parent);
    expect(water.geometry.getAttribute('beachDepth')).toBe(depths);
    parent.position.set(31, 0, -42); parent.rotation.y = 0.7; parent.updateMatrixWorld(true);
    const wetPoint = parent.localToWorld(new THREE.Vector3(-4.8, 10, 5.5));
    const hits = new THREE.Raycaster(wetPoint, new THREE.Vector3(0, -1, 0)).intersectObject(basin, true);
    expect((hits[0].object as THREE.Mesh).material).toBe(water.material);
    expect(hits.some(hit => (hit.object as THREE.Mesh).material === material)).toBe(true);
    assets.animate(0.5);
    expect(material.userData.waterslideTime.value).toBe(0.5);
    expect((water.material as THREE.Material).userData.waterslideTime).toBe(assets.visualTime);
  } finally { assets.clear(parent); assets.dispose(); }
});

test('each cutaway omits higher stern landmarks and retains every original construction tile', () => {
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    const deck = new DeckManager(70, 12, 12, 'tiamat');
    for (const z of [0, 2, 3, 6, 7, 8, 9, 11]) {
      const stern = buildTiamatStern(parent, assets, 12, z, 70);
      parent.updateMatrixWorld(true);
      expect(!!stern.getObjectByName('tiamat-stern-arch')).toBe(z >= 7);
      expect(!!stern.getObjectByName('tiamat-stern-pool-terrace')).toBe(z >= 9);
      const bounds = new THREE.Box3().setFromObject(stern);
      if (!bounds.isEmpty()) expect(bounds.max.y).toBeLessThan(deckElevation(z) + 0.4);
      // The existing playable wings remain available; no pool or structural reservation consumes them.
      expect(deck.isBuildableCell(0, 1, z)).toBe(true);
      expect(deck.isStructureCell(0, 1, z)).toBe(false);
      assets.clear(parent);
    }
  } finally { assets.clear(parent); assets.dispose(); }
});

test('the crossway provides a solid, unobstructed navigation connection between both wings', () => {
  const deck = new DeckManager(70, 12, 12, 'tiamat');
  const z = TIAMAT_CROSSWAY.deck, x = TIAMAT_CROSSWAY.walkColumn;
  const path = deck.findTilePath(x, 2, x, 9, z);
  expect(path.at(-1)).toEqual({ x, y: 9 });
  expect(path.every(cell => cell.x === x && deck.isBuildableCell(cell.x, cell.y, z))).toBe(true);
  expect(path.some(cell => cell.x === x && cell.y === 5)).toBe(true);
  expect(deck.isBuildableCell(x, 5, z - 1)).toBe(false);
  expect(deck.isBuildableCell(x, 5, z + 1)).toBe(false);
  const assets = new ThreeAssets(), parent = new THREE.Group();
  try {
    buildTiamatStern(parent, assets, 12, z, 70);
    parent.updateMatrixWorld(true);
    for (const y of [3, 4, 5, 6, 7, 8]) for (const dx of [-0.499, 0.499]) for (const dz of [-0.499, 0.499]) {
      const hits = new THREE.Raycaster(new THREE.Vector3(x + deckOffsetX(z, 'tiamat') + dx, 10, y + dz),
        new THREE.Vector3(0, -1, 0)).intersectObject(parent, true);
      expect(hits[0].point.y).toBeCloseTo(deckElevation(z) + 0.003, 3);
    }
  } finally { assets.clear(parent); assets.dispose(); }
});

test('Tiamat view reset frames the extended stern and rounded bow together', () => {
  const canvas = { addEventListener: () => {} } as unknown as HTMLCanvasElement;
  const controller = new CameraController(canvas), bounds = tiamatHullBounds(70, 12);
  try {
    controller.resize(1600, 1000);
    controller.frame(79, 12, deckElevation(0), true, bounds);
    expect(controller.target.x).toBeCloseTo((bounds.minX + bounds.maxX) / 2);
    for (const x of [bounds.minX, bounds.maxX]) for (const z of [-0.72, 11.72]) {
      const point = new THREE.Vector3(x, deckElevation(0), z).project(controller.camera);
      expect(Math.abs(point.x)).toBeLessThan(1);
      expect(Math.abs(point.y)).toBeLessThan(1);
    }
  } finally { controller.dispose(); }
});

type ProbeWindow = Window & { __THREE_DEVTOOLS__?: EventTarget; __aftScene?: THREE.Scene;
  __aftRenderer?: THREE.WebGLRenderer; __aftRestored?: boolean };

test('the live Tiamat retains teak decking with white exposed deck surfaces and cutaway-correct beach water', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/__test-three-core.js', route => route.fulfill({
    path: path.resolve('node_modules/three/build/three.core.js'), contentType: 'text/javascript',
  }));
  await page.addInitScript(version => {
    const scope = window as ProbeWindow, hook = new EventTarget();
    scope.__THREE_DEVTOOLS__ = hook;
    hook.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      scope.__aftRenderer = renderer;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ship-renderer')) scope.__aftScene = scene as THREE.Scene;
        render.call(this, scene, camera);
      };
    });
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({
      sim: { v: 1, funds: 1_000_000, reputation: 100, vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12,
        deckCount: 12, rooms: [], tiamatSternVersion: version }, walls: [], doors: [], stairs: [], bowGlazingVersion: 1,
    }));
  }, TIAMAT_STERN_VERSION);
  await page.goto('/');
  await page.waitForFunction(() => (window as ProbeWindow).__aftScene);
  await expect(page.locator('[data-mm-deck="11"]')).toHaveClass(/active/);
  const landmarks = () => page.evaluate(() => {
    const ship = (window as ProbeWindow).__aftScene!.children.find(node => node.userData.active)!;
    return { pool: !!ship.getObjectByName('tiamat-stern-beach-pool'), arch: !!ship.getObjectByName('tiamat-stern-arch') };
  });
  await expect.poll(landmarks).toEqual({ pool: true, arch: true });
  const finishes = await page.evaluate(() => {
    const ship = (window as ProbeWindow).__aftScene!.children.find(node => node.userData.active)!;
    return Array.from({ length: 12 }, (_, z) => ship.getObjectByName(`deck-floor-${z}`)!.children
      .filter(child => (child as THREE.InstancedMesh).isInstancedMesh)
      .map(child => ({ count: (child as THREE.InstancedMesh).count,
        color: ((child as THREE.InstancedMesh).material as THREE.MeshStandardMaterial).color.getHex(),
        textured: Boolean(((child as THREE.InstancedMesh).material as THREE.MeshStandardMaterial).map) })));
  });
  expect(finishes.every(level => level.length === 1 && level[0].color === 0xffefd4 && level[0].textured)).toBe(true);
  for (const [z, expected] of [[9, { pool: true, arch: true }], [8, { pool: false, arch: true }], [6, { pool: false, arch: false }]] as const) {
    await page.locator(`[data-mm-deck="${z}"]`).click();
    await expect.poll(landmarks).toEqual(expected);
    if (z === 9) {
      const openings = await page.evaluate(async elevation => {
        const coreUrl = '/__test-three-core.js';
        const { Raycaster, Vector3 } = await import(coreUrl);
        const ship = (window as ProbeWindow).__aftScene!.children.find(node => node.userData.active)!;
        ship.updateMatrixWorld(true);
        const solids: THREE.Object3D[] = [];
        ship.getObjectByName('ship-hull')!.traverse(child => {
          if ((child as THREE.Mesh).isMesh) solids.push(child);
        });
        const blocked: number[] = [];
        for (const [from, direction] of [[2.5, 1], [8.5, -1]]) for (const height of [0.19, 0.35]) {
          const ray = new Raycaster(new Vector3(-2.05, elevation + height, from).applyMatrix4(ship.matrixWorld),
            new Vector3(0, 0, direction).transformDirection(ship.matrixWorld), 0, 2.5);
          blocked.push(ray.intersectObjects(solids, false).length);
        }
        const deck = ship.getObjectByName('deck-floor-9')!.children.find(child => (child as THREE.InstancedMesh).isInstancedMesh) as THREE.Mesh;
        let sharedTeak = false;
        ship.getObjectByName('tiamat-stern-pool-terrace')!.traverse(child => {
          if ((child as THREE.Mesh).isMesh && (child as THREE.Mesh).material === deck.material) sharedTeak = true;
        });
        // The broad bow apron lies beyond the teak construction grid.
        const apron = new Raycaster(new Vector3(65.5, elevation + 1, 5.5).applyMatrix4(ship.matrixWorld),
          new Vector3(0, -1, 0), 0, 2).intersectObjects(solids, false)[0];
        const apronColor = ((apron.object as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex();
        return { blocked, sharedTeak, apronColor };
      }, deckElevation(9));
      expect(openings).toEqual({ blocked: [0, 0, 0, 0], sharedTeak: true, apronColor: 0xffffff });
      const waterSystem = await page.evaluate(() => {
        const scene = (window as ProbeWindow).__aftScene!;
        const ocean = scene.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
        let pool: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | undefined;
        scene.getObjectByName('tiamat-stern-beach-pool')!.traverse(object => {
          if ((object as THREE.Mesh).isMesh && ((object as THREE.Mesh).material as THREE.Material).name === 'tiamat-beach-water') {
            pool = object as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
          }
        });
        const material = pool!.material, u = material.uniforms;
        return {
          sameShader: material.fragmentShader === ocean.material.fragmentShader,
          sharedWaves: [0, 1, 2].every(band => u[`uSlope${band}`].value === ocean.material.uniforms[`uSlope${band}`].value
            && u[`uDisplacement${band}`].value === ocean.material.uniforms[`uDisplacement${band}`].value),
          poolPreset: material.defines.POOL_WATER,
          reflection: (u.uReflection.value as THREE.Texture).name,
          refraction: (u.uSceneColor.value as THREE.Texture).name,
          separateMirror: !(u.uReflectionMatrix.value as THREE.Matrix4).equals(ocean.material.uniforms.uReflectionMatrix.value),
          excludedFromCapture: pool!.userData.oceanCapture === false,
        };
      });
      expect(waterSystem).toEqual({ sameShader: true, sharedWaves: true, poolPreset: 1,
        reflection: 'pool-planar-reflection', refraction: 'pool-scene-color', separateMirror: true, excludedFromCapture: true });
    }
  }
  await page.locator('[data-mm-deck="9"]').click();
  await page.setViewportSize({ width: 1200, height: 850 });
  await expect.poll(() => page.evaluate(() => {
    const scope = window as ProbeWindow;
    let resolution: THREE.Vector2 | undefined;
    scope.__aftScene!.getObjectByName('tiamat-stern-beach-pool')!.traverse(object => {
      const material = (object as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (material?.name === 'tiamat-beach-water') resolution = material.uniforms.uResolution.value;
    });
    const canvas = scope.__aftRenderer!.domElement;
    return resolution?.x === canvas.width && resolution?.y === canvas.height;
  })).toBe(true);
  await page.evaluate(() => {
    const scope = window as ProbeWindow, renderer = scope.__aftRenderer!;
    scope.__aftRestored = false;
    renderer.domElement.addEventListener('webglcontextrestored', () => { scope.__aftRestored = true; }, { once: true });
    const extension = renderer.getContext().getExtension('WEBGL_lose_context')!;
    extension.loseContext();
    setTimeout(() => extension.restoreContext(), 150);
  });
  await page.waitForFunction(() => (window as ProbeWindow).__aftRestored);
  const oceanTime = () => page.evaluate(() => {
    const water = (window as ProbeWindow).__aftScene!.getObjectByName('ocean-surface') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    return water.material.uniforms.uTime.value as number;
  });
  const restoredTime = await oceanTime();
  await expect.poll(oceanTime).toBeGreaterThan(restoredTime + 0.3);
  expect(errors).toEqual([]);
});
