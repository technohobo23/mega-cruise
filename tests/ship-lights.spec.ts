import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { type ShipLight, validShipLight } from '@/sim/ShipLights';
import { ShipLighting } from '@/systems/ShipLighting';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { DECK_CLEAR_HEIGHT } from '@/sim/DeckLayout';
import type { RoomInstance } from '@/sim/types';
import { HULL_WATERLINE_Y, underwaterHullGeometry } from '@/systems/ShipHull';
import { underwaterLightContour } from '@/systems/ShipLightPlacement';
import { UnderwaterLightField } from '@/systems/UnderwaterLightField';

const light = (overrides: Partial<ShipLight> = {}): ShipLight => ({ x: 4, y: 2, z: 0, style: 'neon_strip', rotation: 0,
  color: '#00e5ff', intensity: 1, ...overrides });
const deck = () => { const d = new DeckManager(10, 6, 2); d.clearAllWallsAndDoors(); return d; };

test('fixtures decorate occupied rooms without zoning, and recolor without duplicates', () => {
  const d = deck();
  d.setCell(4, 2, { roomType: 'passenger' }, 0);
  expect(d.placeLight(light())).toBe(true);
  expect(d.placeLight(light())).toBe(false);
  expect(d.placeLight(light({ color: '#ff1493', intensity: 2 }))).toBe(true);
  expect(d.getLights()).toEqual([light({ color: '#ff1493', intensity: 2 })]);
  expect(d.placeLight(light({ rotation: 1 }))).toBe(true);
  expect(d.placeLight(light({ style: 'deck_lamp', rotation: 1 }))).toBe(true);
  expect(d.placeLight(light({ style: 'deck_lamp', rotation: 3, color: '#65ff39' }))).toBe(true);
  expect(d.getLights()).toHaveLength(3);
  expect(d.getCell(4, 2, 0)?.roomType).toBe('passenger');
});

test('fixtures respect stairs, holes, gangway, walls, and malformed saves', () => {
  const d = deck();
  const gangway = d.getGangwayCell();
  expect(d.placeLight(light({ ...gangway }))).toBe(false);
  expect(d.placeLight(light({ x: -30 }))).toBe(false);
  expect(d.placeLight(light({ z: 2 }))).toBe(false);
  expect(d.placeLight(light({ style: 'wall_light' }))).toBe(false);
  d.addWall(4, 2, 0, 0);
  expect(d.placeLight(light({ style: 'wall_light' }))).toBe(true);
  expect(d.placeLight(light({ style: 'wall_light', rotation: 1 }))).toBe(false);
  d.setStair(5, 2, 'up', 0);
  expect(d.placeLight(light({ x: 5 }))).toBe(false);
  d.removeDecking(6, 2, 0);
  expect(d.placeLight(light({ x: 6 }))).toBe(false);
  for (const value of [null, {}, light({ color: 'red' }), light({ color: '#ff0000"' }), light({ intensity: NaN }), light({ rotation: 5 as 0 }),
    { ...light(), mount: 'invalid' }])
    expect(validShipLight(value)).toBe(false);
  d.importLights([null, light({ color: 'red' }), light()]);
  expect(d.getLights()).toEqual([light()]);
  d.importLights({ malformed: true });
  expect(d.getLights()).toEqual([]);
});

test('save roundtrip, deck growth and reset retain the correct fixture positions', () => {
  const d = deck();
  d.placeLight(light()); d.placeLight(light({ z: 1, color: '#9400ff' }));
  const saved = JSON.parse(JSON.stringify(d.getLights()));
  const restored = deck(); restored.importLights(saved);
  expect(restored.getLights()).toEqual(saved);
  restored.addDeck();
  expect(restored.getLights().map(value => value.x)).toEqual([5, 5]);
  expect(restored.getLights(2)).toHaveLength(0);
  restored.clearAllWallsAndDoors(); expect(restored.getLights()).toEqual([]);
});

test('undo restores a light placement, recolor and removal without touching room data or funds', () => {
  const d = deck();
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {},
    captureBuildLayout: () => ({ walls: d.exportAllWalls(), doors: [], stairs: [], lights: d.getLights(), activeDeck: 0 }),
    restoreBuildLayout: layout => d.importLights(layout.lights) });
  const funds = sim.getSnapshot().funds;
  sim.withBuildAction(() => d.placeLight(light()));
  sim.withBuildAction(() => d.placeLight(light({ color: '#ff1493' })));
  sim.withBuildAction(() => d.removeLight(light()));
  expect(d.getLights()).toEqual([]);
  expect(sim.undoBuildAction().ok).toBe(true); expect(d.getLights()[0].color).toBe('#ff1493');
  expect(sim.undoBuildAction().ok).toBe(true); expect(d.getLights()[0].color).toBe('#00e5ff');
  expect(sim.undoBuildAction().ok).toBe(true); expect(d.getLights()).toEqual([]);
  expect(sim.getSnapshot().funds).toBe(funds);
});

test('irradiance colors surfaces, stops at bulkheads, keeps decks separate, and auto lights enclosed rooms', () => {
  const d = deck(), root = new THREE.Group(), assets = new ThreeAssets();
  const lighting = new ShipLighting(root, assets);
  const mesh = assets.box(root, 4, 1, 2, 1, 1, 1, 0xffffff);
  const room = { id: 'inside', z: 1, cells: [{ x: 3, y: 2 }] } as RoomInstance;
  for (const edge of [0, 1, 2, 3] as const) d.addWall(3, 2, edge, 1);
  for (const edge of [0, 1, 2, 3] as const) d.addWall(7, 4, edge, 1);
  for (let y = 0; y < 6; y++) d.addWall(4, y, 1, 0);
  d.placeLight(light({ style: 'deck_lamp', color: '#ff0000' }));
  try {
    lighting.sync(d, [room]);
    const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <emissivemap_fragment>' };
    (mesh.material as THREE.MeshStandardMaterial).onBeforeCompile(shader as never, {} as THREE.WebGLRenderer);
    const uniforms = shader.uniforms as { shipLightAtlas: { value: THREE.DataTexture }; shipLightSize: { value: THREE.Vector4 };
      shipLightBounds: { value: THREE.Vector2 }; shipLightNight: { value: number } };
    const { width, data } = uniforms.shipLightAtlas.value.image;
    const values = data as Float32Array;
    const at = (x: number, y: number, z: number) => {
      const bounds = uniforms.shipLightBounds.value, size = uniforms.shipLightSize.value;
      const i = ((z * (size.y + 1) * 6 + (y - bounds.y + 1) * 6) * width + (x - bounds.x) * 6 + 3) * 4;
      return [...values.slice(i, i + 4)];
    };
    expect(at(4, 2, 0)[0]).toBeGreaterThan(0.5);
    expect(at(4, 2, 0)[1]).toBe(0);
    expect(at(5, 2, 0).slice(0, 3)).toEqual([0, 0, 0]);
    expect(at(4, 2, 1)).toEqual([0, 0, 0, 0]);
    expect(at(3, 2, 1)[3]).toBeCloseTo(0.42);
    expect(at(7, 4, 1)[3]).toBeCloseTo(0.42); // Unzoned interiors are lit too.
    lighting.update(0); expect(uniforms.shipLightNight.value).toBe(1);
    lighting.update(12); expect(uniforms.shipLightNight.value).toBe(0.28);
    expect(shader.fragmentShader).toContain('totalEmissiveRadiance += diffuseColor.rgb');
    expect(lighting.fixtures.children).toHaveLength(1);
    root.position.set(50, 0, -20); lighting.update(0);
    expect((shader.uniforms as Record<string, { value: THREE.Vector3 }>).shipLightOrigin.value.toArray()).toEqual([50, 0, -20]);
  } finally { lighting.dispose(); assets.dispose(); }
});

for (const vessel of ['coastal_bucket', 'tiamat'] as const) test(`${vessel}: exposed bow and stern decks accept lights and retain them through saves and growth`, () => {
  const d = new DeckManager(vessel === 'tiamat' ? 70 : 10, vessel === 'tiamat' ? 12 : 6, 3, vessel);
  d.clearAllWallsAndDoors();
  const y = Math.floor(d.getHeight() / 2);
  const lights = [light({ x: d.getWidth(0) + 3, y }), light({ x: -1, y, style: 'deck_lamp' }),
    light({ x: -1, y: 2, z: 1, style: 'deck_lamp' })];
  for (const fixture of lights) {
    expect(d.isBuildableCell(fixture.x, fixture.y, fixture.z)).toBe(false);
    expect(d.placeLight(fixture), JSON.stringify(fixture)).toBe(true);
  }
  const saved = JSON.parse(JSON.stringify(d.getLights()));
  d.importLights(saved); expect(d.getLights()).toEqual(saved);
  d.resizeFootprint(d.getCoreWidth(), d.getHeight()); expect(d.getLights()).toEqual(saved);
  expect(d.removeDecking(lights[0].x, y, 0)).toBe(true);
  expect(d.placeLight(lights[0])).toBe(false);
  expect(d.getLights()).toHaveLength(2);
  if (vessel === 'coastal_bucket') {
    d.addDeck();
    expect(d.getLights().every(fixture => fixture.x === -1 && d.canPlaceLight(fixture))).toBe(true);
  }
});

test('underwater fixtures mount to the hull independently of deck openings, walls and deck lights', () => {
  const d = deck();
  const submerged = light({ x: 4, y: 0, mount: 'underwater', style: 'wall_light' });
  expect(d.placeLight(submerged)).toBe(true);
  expect(d.placeLight({ ...submerged, mount: 'deck' })).toBe(false);
  d.addWall(4, 0, 0, 0);
  expect(d.placeLight({ ...submerged, mount: 'deck' })).toBe(true);
  expect(d.getLights()).toHaveLength(2);
  expect(d.removeDecking(4, 0, 0)).toBe(true);
  expect(d.getLights()).toEqual([submerged]);
  expect(d.placeLight({ ...submerged, x: 4, y: 3 })).toBe(false);
  expect(d.placeLight({ ...submerged, z: 1 })).toBe(false);
  expect(d.placeLight({ ...submerged, x: -30 })).toBe(false);
  const saved = JSON.parse(JSON.stringify(d.getLights()));
  d.importLights(saved); expect(d.getLights()).toEqual(saved);
  expect(d.removeLight(submerged)).toBe(true);
});

test('underwater fixtures follow the hull surface and every rotation stays below the waterline', () => {
  const d = deck(), root = new THREE.Group(), assets = new ThreeAssets(), lighting = new ShipLighting(root, assets);
  const hull = new THREE.Mesh(underwaterHullGeometry(d.getWidth(0), d.getHeight()), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  try {
    const contour = underwaterLightContour(d);
    for (const p of [contour[0], contour[Math.floor(contour.length / 3)], contour[Math.floor(contour.length * 2 / 3)]]) {
      const x = Math.round(p.x), y = Math.round(p.y), mount = d.getHullLightMount(x, y)!;
      expect(mount).not.toBeNull();
      for (const style of ['neon_strip', 'deck_lamp', 'wall_light'] as const) for (const rotation of [0, 1, 2, 3] as const) {
        const fixture = light({ x, y, mount: 'underwater', style, rotation });
        const group = new THREE.Group(); root.add(group);
        lighting.positionFixture(group, d, fixture); lighting.buildFixture(group, fixture, true);
        root.updateMatrixWorld(true);
        const bounds = new THREE.Box3();
        group.traverse(object => { if (object instanceof THREE.Mesh) bounds.union(new THREE.Box3().setFromObject(object)); });
        expect(bounds.max.y).toBeLessThan(HULL_WATERLINE_Y);
        const normal = new THREE.Vector3(mount.normalX, 0, mount.normalY);
        const ray = new THREE.Raycaster(group.position.clone().addScaledVector(normal, 0.1), normal.negate());
        expect(ray.intersectObject(hull)[0].distance).toBeCloseTo(0.125, 2);
        assets.clear(group); group.removeFromParent();
      }
    }
  } finally { hull.geometry.dispose(); (hull.material as THREE.Material).dispose(); lighting.dispose(); assets.dispose(); }
});

test('exterior deck spill reaches the bow and stern while submerged spill remains on the hull layer', () => {
  const d = deck(), root = new THREE.Group(), assets = new ThreeAssets(), lighting = new ShipLighting(root, assets);
  const mesh = assets.box(root, 0, 0, 0, 1, 1, 1, 0xffffff);
  d.placeLight(light({ x: -1, y: 3, style: 'deck_lamp', color: '#ff0000' }));
  d.placeLight(light({ x: 14, y: 3, style: 'deck_lamp', color: '#ff0000' }));
  d.placeLight(light({ x: 6, y: 0, mount: 'underwater', color: '#0000ff' }));
  try {
    lighting.sync(d, []);
    const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <emissivemap_fragment>' };
    (mesh.material as THREE.MeshStandardMaterial).onBeforeCompile(shader as never, {} as THREE.WebGLRenderer);
    const uniforms = shader.uniforms as { shipLightAtlas: { value: THREE.DataTexture }; shipLightSize: { value: THREE.Vector4 };
      shipLightBounds: { value: THREE.Vector2 } };
    const { width, data } = uniforms.shipLightAtlas.value.image, size = uniforms.shipLightSize.value, bounds = uniforms.shipLightBounds.value;
    const at = (x: number, y: number, layer: number) => {
      const i = ((layer * (size.y + 1) * 6 + (y - bounds.y + 1) * 6) * width + (x - bounds.x) * 6 + 3) * 4;
      return [...(data as Float32Array).slice(i, i + 3)];
    };
    expect(at(-1, 3, 0)[0]).toBeGreaterThan(0.5);
    expect(at(14, 3, 0)[0]).toBeGreaterThan(0.5);
    expect(at(6, 0, d.getDeckCount())[2]).toBeGreaterThan(0.5);
    expect(at(6, 0, 0)).toEqual([0, 0, 0]);
    expect(at(6, 0, 1)).toEqual([0, 0, 0]);
  } finally { lighting.dispose(); assets.dispose(); }
});

test('every marine fixture fits below the next deck and previews retain its orientation', () => {
  const root = new THREE.Group(), assets = new ThreeAssets(), lighting = new ShipLighting(root, assets);
  try {
    for (const style of ['neon_strip', 'deck_lamp', 'wall_light'] as const) for (const rotation of [0, 1, 2, 3] as const) {
      const fixture = new THREE.Group(); root.add(fixture);
      lighting.buildFixture(fixture, light({ style, rotation }), true);
      root.updateMatrixWorld(true);
      const bounds = new THREE.Box3();
      fixture.traverse(object => { if (object instanceof THREE.Mesh) bounds.union(new THREE.Box3().setFromObject(object)); });
      expect(bounds.max.y).toBeLessThan(DECK_CLEAR_HEIGHT);
      expect(bounds.min.y).toBeGreaterThanOrEqual(0);
      expect(fixture.rotation.y).toBe(-rotation * Math.PI / 2);
      assets.clear(fixture); fixture.removeFromParent();
    }
  } finally { lighting.dispose(); assets.dispose(); }
});

test('water scattering follows visible hull lamps, recoloring, brightness and ship movement without stale glow', () => {
  const d = deck(), scene = new THREE.Scene(), root = new THREE.Group(), assets = new ThreeAssets();
  const lighting = new ShipLighting(root, assets), water = new UnderwaterLightField();
  const submerged = light({ x: 6, y: 0, mount: 'underwater', style: 'wall_light', color: '#ff0000' });
  scene.add(root); d.placeLight(submerged);
  const sample = (x: number, z: number) => {
    const { uUnderwaterLightField: { value: texture }, uUnderwaterLightBounds: { value: bounds } } = water.uniforms;
    const { width, height, data } = texture.image;
    const u = (x - bounds.x) / bounds.z, v = (z - bounds.y) / bounds.w;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return [0, 0, 0];
    const index = (Math.floor(v * height) * width + Math.floor(u * width)) * 4;
    return [...(data as Float32Array).slice(index, index + 3)];
  };
  try {
    lighting.sync(d, []); water.sync(scene);
    const origin = lighting.fixtures.children[0].position.clone();
    const glow = sample(origin.x, origin.z - 1.5);
    expect(glow[0]).toBeGreaterThan(0.3);
    expect(glow.slice(1)).toEqual([0, 0]);
    expect(sample(origin.x, origin.z + 1.5)).toEqual([0, 0, 0]);
    const cached = water.uniforms.uUnderwaterLightField.value;
    water.sync(scene); expect(water.uniforms.uUnderwaterLightField.value).toBe(cached);
    d.placeLight({ ...submerged, color: '#0000ff', intensity: 2 });
    lighting.sync(d, []); water.sync(scene);
    const blue = sample(origin.x, origin.z - 1.5);
    expect(blue.slice(0, 2)).toEqual([0, 0]);
    expect(blue[2]).toBeCloseTo(glow[0] * 2);
    root.position.set(40, 0, -20); water.sync(scene);
    expect(sample(origin.x, origin.z - 1.5)).toEqual([0, 0, 0]);
    expect(sample(origin.x + 40, origin.z - 21.5)[2]).toBeCloseTo(blue[2]);
    root.visible = false; water.sync(scene);
    expect((water.uniforms.uUnderwaterLightField.value.image.data as Float32Array).every(value => value === 0)).toBe(true);
    root.visible = true; d.removeLight(submerged); lighting.sync(d, []); water.sync(scene);
    expect((water.uniforms.uUnderwaterLightField.value.image.data as Float32Array).every(value => value === 0)).toBe(true);
  } finally { water.dispose(); lighting.dispose(); assets.dispose(); }
});

test('underwater emitters, halos and hull spill switch off in daylight and fade back at dusk', () => {
  const d = deck(), root = new THREE.Group(), assets = new ThreeAssets(), lighting = new ShipLighting(root, assets);
  const hull = assets.box(root, 6, -0.6, 0, 1, 1, 1, 0xffffff);
  const submerged = light({ x: 6, y: 0, mount: 'underwater', style: 'wall_light' });
  d.placeLight(submerged); d.placeLight(light({ style: 'deck_lamp' }));
  const underwaterMaterials = () => {
    const emitters: THREE.MeshStandardMaterial[] = [], halos: THREE.SpriteMaterial[] = [];
    lighting.fixtures.children.find(fixture => fixture.userData.light.mount === 'underwater')!.traverse(object => {
      if (object instanceof THREE.Sprite) halos.push(object.material);
      if (object instanceof THREE.Mesh && object.material.userData.underwater) emitters.push(object.material);
    });
    return { emitters, halos };
  };
  try {
    lighting.sync(d, []);
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    (hull.material as THREE.MeshStandardMaterial).onBeforeCompile(shader as never, {} as THREE.WebGLRenderer);
    const uniforms = shader.uniforms as Record<string, { value: number }>;
    lighting.update(12);
    expect(uniforms.shipUnderwaterLightNight.value).toBe(0);
    expect(uniforms.shipLightNight.value).toBe(0.28);
    expect(underwaterMaterials().emitters.every(material => material.emissiveIntensity === 0)).toBe(true);
    expect(underwaterMaterials().halos.every(material => material.opacity === 0)).toBe(true);
    lighting.update(18);
    expect(uniforms.shipUnderwaterLightNight.value).toBeGreaterThan(0);
    expect(uniforms.shipUnderwaterLightNight.value).toBeLessThan(1);
    lighting.update(0);
    expect(uniforms.shipUnderwaterLightNight.value).toBe(1);
    expect(underwaterMaterials().emitters.every(material => material.emissiveIntensity > 7)).toBe(true);
    expect(underwaterMaterials().halos.every(material => material.opacity > 0)).toBe(true);
    lighting.update(12); d.placeLight({ ...submerged, color: '#ff1493' }); lighting.sync(d, []);
    expect(underwaterMaterials().emitters.every(material => material.emissiveIntensity === 0)).toBe(true);
    expect(underwaterMaterials().halos.every(material => material.opacity === 0)).toBe(true);
  } finally { lighting.dispose(); assets.dispose(); }
});
