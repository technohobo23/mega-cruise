import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { GameSim } from '@/sim/GameSim';
import { type ShipLight, validShipLight } from '@/sim/ShipLights';
import { ShipLighting } from '@/systems/ShipLighting';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { DECK_CLEAR_HEIGHT } from '@/sim/DeckLayout';
import type { RoomInstance } from '@/sim/types';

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
  expect(d.placeLight(light({ x: -1 }))).toBe(false);
  expect(d.placeLight(light({ z: 2 }))).toBe(false);
  expect(d.placeLight(light({ style: 'wall_light' }))).toBe(false);
  d.addWall(4, 2, 0, 0);
  expect(d.placeLight(light({ style: 'wall_light' }))).toBe(true);
  expect(d.placeLight(light({ style: 'wall_light', rotation: 1 }))).toBe(false);
  d.setStair(5, 2, 'up', 0);
  expect(d.placeLight(light({ x: 5 }))).toBe(false);
  d.removeDecking(6, 2, 0);
  expect(d.placeLight(light({ x: 6 }))).toBe(false);
  for (const value of [null, {}, light({ color: 'red' }), light({ color: '#ff0000"' }), light({ intensity: NaN }), light({ rotation: 5 as 0 })])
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
    const uniforms = shader.uniforms as { shipLightAtlas: { value: THREE.DataTexture }; shipLightSize: { value: THREE.Vector4 }; shipLightNight: { value: number } };
    const { width, data } = uniforms.shipLightAtlas.value.image;
    const values = data as Float32Array;
    const at = (x: number, y: number, z: number) => {
      const i = ((z * 7 * 6 + (y + 1) * 6) * width + x * 6 + 3) * 4;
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
