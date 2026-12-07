import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { ShipStairs, SHIP_STAIR, STAIR_OPENING_HALF, STAIR_OPENING_HALF_WIDTH } from '@/systems/ShipStairs';
import { DECK_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';

test('ship stairs reach the next deck with small treads and continuous handrails in every orientation', () => {
  const assets = new ThreeAssets(), models = new ShipStairs(assets);
  try {
    for (const rotation of [0, 1, 2, 3]) {
      const root = new THREE.Group(), flight = models.buildFlight(root);
      root.rotation.y = -rotation * Math.PI / 2;
      root.updateMatrixWorld(true);
      const meshes = flight.children as THREE.Mesh[];
      const surfaceAt = (x: number, z: number) => {
        const origin = new THREE.Vector3(x, DECK_HEIGHT + RAIL_HEIGHT + 0.1, z);
        root.localToWorld(origin);
        return new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0)).intersectObjects(meshes, false)[0];
      };
      for (let i = 0; i < SHIP_STAIR.steps; i++) {
        const z = -SHIP_STAIR.run / 2 + (i + 0.5) * SHIP_STAIR.run / SHIP_STAIR.steps;
        const y = (i + 1) * DECK_HEIGHT / SHIP_STAIR.steps;
        // Actual rendered walking surfaces, including the thin grip ribs.
        const tread = surfaceAt(0, z);
        expect(tread, `missing tread ${i}, rotation ${rotation}`).toBeDefined();
        expect(tread.point.y - y).toBeGreaterThan(0.0025);
        expect(tread.point.y - y).toBeLessThan(0.0046);
        for (const x of [-SHIP_STAIR.railX, SHIP_STAIR.railX]) {
          const rail = surfaceAt(x, z);
          expect(rail, `missing handrail over tread ${i}, rotation ${rotation}`).toBeDefined();
          expect(rail.point.y - y).toBeGreaterThanOrEqual(RAIL_HEIGHT - 0.002);
          expect(rail.point.y - y).toBeLessThan(RAIL_HEIGHT + 0.015);
        }
      }
      const localBounds = new THREE.Box3().setFromObject(models.buildFlight(new THREE.Group()));
      expect(localBounds.min.x).toBeGreaterThan(-STAIR_OPENING_HALF_WIDTH);
      expect(localBounds.max.x).toBeLessThan(STAIR_OPENING_HALF_WIDTH);
      expect(localBounds.min.z).toBeGreaterThan(-STAIR_OPENING_HALF);
      expect(localBounds.max.z).toBeLessThan(STAIR_OPENING_HALF);
      expect(localBounds.max.y).toBeLessThan(DECK_HEIGHT + RAIL_HEIGHT + 0.015);
      assets.clear(root);
    }
  } finally { assets.dispose(); }
});

test('opening guards leave a clear landing exit and the detailed model shares cached buffers safely', () => {
  const assets = new ThreeAssets(), models = new ShipStairs(assets);
  try {
    const first = new THREE.Group(), second = new THREE.Group();
    const a = models.buildFlight(first), b = models.buildFlight(second);
    expect(a.children.length).toBeLessThanOrEqual(5);
    expect(a.children.length).toBeGreaterThan(1);
    for (let i = 0; i < a.children.length; i++) {
      expect((a.children[i] as THREE.Mesh).geometry).toBe((b.children[i] as THREE.Mesh).geometry);
      expect(a.children[i].userData.ownedGeometry).toBe(false);
    }
    let disposed = false;
    (a.children[0] as THREE.Mesh).geometry.addEventListener('dispose', () => { disposed = true; });
    assets.clear(first);
    expect(disposed).toBe(false);
    const otherModels = new ShipStairs(assets), c = otherModels.buildFlight(new THREE.Group());
    expect((b.children[0] as THREE.Mesh).geometry).toBe((c.children[0] as THREE.Mesh).geometry);

    const opening = new THREE.Group();
    models.buildOpening(opening);
    opening.updateMatrixWorld(true);
    const ray = (x: number, z: number, direction: THREE.Vector3) => new THREE.Raycaster(
      new THREE.Vector3(x, RAIL_HEIGHT - 0.002, z), direction, 0, 0.3
    ).intersectObject(opening, true);
    for (const x of [-0.18, 0, 0.18]) {
      expect(ray(x, 0.3, new THREE.Vector3(0, 0, 1))).toHaveLength(0);
      expect(ray(x, -0.3, new THREE.Vector3(0, 0, -1)).length).toBeGreaterThan(0);
    }
    for (const side of [-1, 1]) expect(ray(side * 0.18, 0, new THREE.Vector3(side, 0, 0)).length).toBeGreaterThan(0);
    assets.clear(second);
    assets.clear(opening);
  } finally { assets.dispose(); }
});
