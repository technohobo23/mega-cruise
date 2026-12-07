import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DECK_PLATE_THICKNESS } from '@/systems/ThreeAssets';
import { STERN_BALCONY_VERSION, TIAMAT_STERN_VERSION } from '@/sim/DeckLayout';
import { STAIR_OPENING_HALF, STAIR_OPENING_HALF_WIDTH } from '@/systems/ShipStairs';

type ProbeWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __stairProbe?: THREE.Scene;
};

for (const vessel of ['party_ferry', 'tiamat'] as const) for (const rotation of [0, 1, 2, 3]) {
  test(`${vessel} stair openings align above the lower flight at ${rotation * 90} degrees`, async ({ page }) => {
    const tiamat = vessel === 'tiamat', x = tiamat ? 30 : 6, y = tiamat ? 5 : 2;
    const stairs = [0, 1, 2].map(z => ({ x: x - (tiamat ? 0 : z), y, z, graphic: 'column', rotation }));
    const save = {
      sim: { v: 1, funds: 100_000, hullWidth: tiamat ? 70 : 12, hullHeight: tiamat ? 12 : 8,
        deckCount: tiamat ? 12 : 3, vesselClassId: vessel, activeShipId: 'ship-1',
        sternBalconyRows: 1, sternBalconyVersion: STERN_BALCONY_VERSION, tiamatSternVersion: TIAMAT_STERN_VERSION,
        rooms: [{ id: 'room-1', code: '2A', typeId: 'hallway', x: stairs[1].x + 1, y, z: 1,
          cells: [{ x: stairs[1].x + 1, y }], cleanliness: 100, broken: false }], nextRoomSeq: 2 },
      stairs, walls: [], doors: [], bowGlazingVersion: 1,
      shipLayouts: { 'ship-1': { walls: [], doors: [], stairs, activeDeck: 1 } },
    };
    await page.addInitScript(save => {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify(save));
      const scope = window as ProbeWindow, hook = new EventTarget();
      scope.__THREE_DEVTOOLS__ = hook;
      hook.addEventListener('observe', event => {
        const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
        if (typeof renderer.render !== 'function') return;
        const render = renderer.render;
        renderer.render = function(scene, camera) {
          if (scene.getObjectByName('ship-renderer')) scope.__stairProbe = scene as THREE.Scene;
          render.call(this, scene, camera);
        };
      });
    }, save);
    await page.goto('/');
    await page.waitForFunction(() => Boolean((window as ProbeWindow).__stairProbe));
    if (!tiamat) await page.keyboard.press('e');
    for (const z of [1, 2]) {
      await expect(page.locator('#dock-deck-num')).toHaveText(`Deck ${z + 1}/${tiamat ? 12 : 3}`);
      const data = await page.evaluate(({ stairs, z, tiamat }) => {
        const scene = (window as ProbeWindow).__stairProbe!;
        const ship = scene.getObjectByName('ship-renderer')!;
        ship.updateWorldMatrix(true, true);
        const floor = ship.getObjectByName(`deck-floor-${z}`)!;
        const current = stairs[z], below = stairs[z - 1];
        const flight = ship.getObjectByName(`deck-floor-${z - 1}`)!.getObjectByName(`stair-${below.x}-${below.y}`)!;
        const stair = floor.getObjectByName(`stair-${current.x}-${current.y}`)!;
        const opening = stair.getObjectByName('stair-opening')!;
        const meshes: { positions: number[]; index: number[] | null; matrix: number[]; instances: number[] | null }[] = [];
        const collect = (object: THREE.Object3D) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) return;
          meshes.push({ positions: Array.from(mesh.geometry.getAttribute('position').array),
            index: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
            matrix: mesh.matrixWorld.toArray(),
            instances: (mesh as THREE.InstancedMesh).isInstancedMesh
              ? Array.from((mesh as THREE.InstancedMesh).instanceMatrix.array) : null });
        };
        floor.children.forEach(collect);
        ship.getObjectByName(`deck-rooms-${z}`)?.children.forEach(collect);
        ship.getObjectByName('ship-hull')!.traverse(object => {
          const mesh = object as THREE.Mesh;
          if (mesh.isMesh && !Array.isArray(mesh.material)
            && (mesh.material as THREE.MeshStandardMaterial).color.getHex() === (tiamat ? 0xf0f4f5 : 0xd6c39d)) collect(mesh);
        });
        return { meshes, flight: flight.matrixWorld.toArray(), opening: opening.matrixWorld.toArray(),
          stair: stair.matrixWorld.toArray(), floor: floor.matrixWorld.toArray() };
      }, { stairs, z, tiamat });
      expect(data.opening[12]).toBeCloseTo(data.flight[12], 6);
      expect(data.opening[14]).toBeCloseTo(data.flight[14], 6);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const meshes = data.meshes.map(source => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(source.positions, 3));
        if (source.index) geometry.setIndex(source.index);
        const mesh = source.instances
          ? new THREE.InstancedMesh(geometry, material, source.instances.length / 16)
          : new THREE.Mesh(geometry, material);
        if (source.instances) (mesh as THREE.InstancedMesh).instanceMatrix.array.set(source.instances);
        mesh.matrixWorld.fromArray(source.matrix);
        return mesh;
      });
      try {
        const hits = (x: number, y: number) => new THREE.Raycaster(
          new THREE.Vector3(x, data.floor[13] + 0.06, y), new THREE.Vector3(0, -1, 0), 0, DECK_PLATE_THICKNESS + 0.12
        ).intersectObjects(meshes, false);
        const flightMatrix = new THREE.Matrix4().fromArray(data.flight);
        for (const dx of [-STAIR_OPENING_HALF_WIDTH + 0.03, 0, STAIR_OPENING_HALF_WIDTH - 0.03])
          for (const dy of [-STAIR_OPENING_HALF + 0.06, 0, STAIR_OPENING_HALF - 0.06]) {
          const point = new THREE.Vector3(dx, 0, dy).applyMatrix4(flightMatrix);
          const blocked = hits(point.x, point.z).map(hit => ({
            point: hit.point.toArray(), matrix: hit.object.matrixWorld.toArray(),
            triangle: hit.face ? [hit.face.a, hit.face.b, hit.face.c].map(index =>
              new THREE.Vector3().fromBufferAttribute((hit.object as THREE.Mesh).geometry.getAttribute('position'), index).toArray()) : [],
          }));
          expect(blocked, `opening at ${dx},${dy} on deck ${z}; flight=${data.flight[12]}, opening=${data.opening[12]}`).toEqual([]);
        }
        // Decking and structural plate surround the new, narrower flight on both sides.
        for (const side of [-1, 1]) {
          const point = new THREE.Vector3(side * (STAIR_OPENING_HALF_WIDTH + 0.06), 0, 0).applyMatrix4(flightMatrix);
          expect(hits(point.x, point.z).length).toBeGreaterThanOrEqual(2);
        }
        // The old, displaced center is covered again by both teak and the structural plate.
        expect(hits(data.stair[12], data.stair[14]).length).toBeGreaterThanOrEqual(2);
      } finally {
        meshes.forEach(mesh => mesh.geometry.dispose());
        material.dispose();
      }
      if (rotation === 0 && z === 1) await page.screenshot({ path: `test-results/${vessel}-aligned-stair-opening.png` });
      if (z === 1) await page.keyboard.press('e');
    }
  });
}
