import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { RoomModels } from '@/systems/RoomModels';
import { DECK_CLEAR_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import type { PlacementRotation } from '@/sim/types';

/** Geometry tests replace canvas artwork; the browser test exercises the actual painted maps. */
class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

test('casino furniture stays within its tile and below the ceiling at every rotation', () => {
  const assets = new GeometryAssets(), models = new RoomModels(assets);
  try {
    for (const type of ['slots', 'blackjack'] as const) for (const rotation of [0, 1, 2, 3] as PlacementRotation[]) {
      const group = new THREE.Group();
      models.build(type, group, 3, 4, rotation);
      const bounds = new THREE.Box3().setFromObject(group);
      expect(bounds.min.x).toBeGreaterThan(2.51); expect(bounds.max.x).toBeLessThan(3.49);
      expect(bounds.min.z).toBeGreaterThan(3.51); expect(bounds.max.z).toBeLessThan(4.49);
      expect(bounds.min.y).toBeGreaterThanOrEqual(0);
      expect(bounds.max.y).toBeLessThan(DECK_CLEAR_HEIGHT - 0.1);
      const seats = group.getObjectsByProperty('name', 'casino-chair');
      expect(seats).toHaveLength(type === 'slots' ? 2 : 3);
      // The bucket back is behind the cushion in the chair's own coordinates.
      for (const seat of seats) {
        const back = seat.getObjectByName('chair-curved-back') as THREE.Mesh;
        back.geometry.computeBoundingBox();
        expect(back.geometry.boundingBox!.min.z).toBeGreaterThan(0);
      }
      assets.clear(group);
    }
  } finally { assets.dispose(); }
});

test('slot cabinets and dealt blackjack cards retain clearance from the player seats and felt', () => {
  const assets = new GeometryAssets(), models = new RoomModels(assets), group = new THREE.Group();
  try {
    models.build('slots', group, 0, 0, 0, 'slots');
    const cabinets = group.getObjectsByProperty('name', 'casino-slot-machine');
    expect(cabinets).toHaveLength(2);
    for (const cabinet of cabinets) {
      const bounds = new THREE.Box3().setFromObject(cabinet);
      expect(bounds.max.z).toBeLessThan(-0.06);
      const screen = cabinet.getObjectByName('slot-curved-screen') as THREE.Mesh;
      screen.geometry.computeBoundingBox();
      expect(screen.geometry.boundingBox!.max.z).toBeGreaterThan(0.01);
    }
    assets.clear(group);
    models.build('blackjack', group, 0, 0);
    const felt = group.getObjectByName('table-felt')!;
    const top = new THREE.Box3().setFromObject(felt).max.y;
    const cards = group.getObjectsByProperty('name', 'blackjack-playing-card');
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      const bounds = new THREE.Box3().setFromObject(card);
      expect(bounds.min.y).toBeGreaterThan(top);
      expect(card.getObjectByName('card-print')).toBeDefined();
    }
    expect(group.getObjectsByProperty('name', 'casino-chip-denomination')).toHaveLength(10);
  } finally { assets.clear(group); assets.dispose(); }
});

test('large casinos batch into a fixed material budget and rebuild without disposing shared assets', () => {
  const assets = new GeometryAssets(), models = new RoomModels(assets), group = new THREE.Group();
  const shared = new Set<THREE.BufferGeometry | THREE.Material>();
  let sharedDisposals = 0, mergedDisposals = 0;
  try {
    const build = (count: number) => {
      for (let i = 0; i < count; i++) models.build(i % 2 ? 'slots' : 'blackjack', group, i % 10, Math.floor(i / 10));
    };
    build(2);
    group.traverse(object => {
      if (object instanceof THREE.Mesh) { shared.add(object.geometry); shared.add(object.material as THREE.Material); }
    });
    for (const resource of shared) resource.addEventListener('dispose', () => { sharedDisposals++; });
    assets.batch(group);
    const budget = group.children.filter(object => object instanceof THREE.Mesh).length;
    expect(budget).toBeLessThanOrEqual(26);
    assets.clear(group);
    expect(sharedDisposals).toBe(0);
    build(40);
    assets.batch(group);
    const merged = group.children.filter(object => object instanceof THREE.Mesh) as THREE.Mesh[];
    expect(merged).toHaveLength(budget);
    for (const mesh of merged) {
      expect(mesh.userData.ownedGeometry).toBe(true);
      mesh.geometry.addEventListener('dispose', () => { mergedDisposals++; });
    }
    assets.clear(group);
    expect(mergedDisposals).toBe(budget);
    expect(sharedDisposals).toBe(0);
  } finally { assets.clear(group); assets.dispose(); }
  expect(sharedDisposals).toBe(shared.size);
});

test('the playable casino loads full-resolution artwork and keeps its models after reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const observed = window as unknown as { __THREE_DEVTOOLS__: EventTarget; casinoScene?: THREE.Object3D };
    observed.__THREE_DEVTOOLS__ = new EventTarget();
    observed.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const object = (event as CustomEvent).detail;
      if (!object.isWebGLRenderer) return;
      const render = object.render;
      object.render = function(scene: THREE.Scene, camera: THREE.Camera) {
        if (scene.getObjectByName('ship-agents')) observed.casinoScene = scene;
        return render.call(this, scene, camera);
      };
    });
    if (sessionStorage.getItem('casino-seeded')) return;
    const room = (id: number, typeId: string, x: number) => ({id:`room-${id}`,code:`1${id}`,typeId,x,y:1,z:0,
      cells:Array.from({length:6},(_,i)=>({x:x+i%3,y:1+Math.floor(i/3)})),cleanliness:100,broken:false});
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({sim:{v:1,funds:100000,hullWidth:10,hullHeight:6,
      deckCount:1,vesselClassId:'coastal_bucket',nextRoomSeq:10,rooms:[room(1,'slots',1),room(2,'blackjack',5)]},
      walls:[],doors:[],stairs:[],bowGlazingVersion:1,sternBalconyVersion:3,sternBalconyRows:1,deckGrowthVersion:1}));
    sessionStorage.setItem('casino-seeded','yes');
  });
  for (let load = 0; load < 2; load++) {
    await page.goto('/');
    await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
    await page.waitForFunction(() => (window as unknown as {casinoScene?: THREE.Object3D}).casinoScene
      ?.getObjectByName('casino-blackjack-table'));
    const maps = await page.evaluate(() => {
      const scene = (window as unknown as {casinoScene: THREE.Object3D}).casinoScene;
      const result: Record<string, {width: number; height: number; emissive: number}> = {};
      scene.getObjectByName('deck-rooms-0')!.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const surface = material as THREE.MeshStandardMaterial;
          if (surface.name.startsWith('casino/') && surface.map) {
            const image = surface.map.image as HTMLCanvasElement;
            result[surface.name] = {width:image.width,height:image.height,emissive:surface.emissiveIntensity};
          }
        }
      });
      return result;
    });
    expect(maps['casino/art/screen-0']).toEqual({width:512,height:768,emissive:0.72});
    expect(maps['casino/art/screen-1']).toEqual({width:512,height:768,emissive:0.72});
    expect(maps['casino/table-felt']).toEqual({width:1024,height:768,emissive:0});
    expect(Object.keys(maps).filter(key => key.includes('/card-'))).toHaveLength(2);
    expect(Object.keys(maps).filter(key => key.includes('/chip-'))).toHaveLength(3);
  }
  expect(errors).toEqual([]);
});
