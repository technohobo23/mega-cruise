import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import type { RoomInstance, RoomTypeId } from '@/sim/types';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/') || key.startsWith('casino/art/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
}

function room(id: number, typeId: RoomTypeId, x: number, y: number, z = 0): RoomInstance {
  return { id: `room-${id}`, code: `${z + 1}${id}`, typeId, x, y, z,
    cells: [{ x, y }], cleanliness: 100, broken: false };
}

/** Sample the actual batched floor and border geometry, below the furnishings. */
function surfaceHeight(renderer: ShipRenderer, x: number, y: number, z = 0): number {
  const parent = renderer.root.getObjectByName(`deck-rooms-${z}`)!;
  parent.updateWorldMatrix(true, true);
  const origin = parent.localToWorld(new THREE.Vector3(x, 0.07, y));
  const hit = new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0), 0, 0.06)
    .intersectObjects(parent.children, false)[0];
  expect(hit, `missing floor at ${x},${y} on deck ${z}`).toBeDefined();
  return parent.worldToLocal(hit.point.clone()).y;
}

test('separate carpeted rooms join without raised borders in all four directions and across colorways', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 1);
  const neighbors = [room(2, 'bunk', 4, 1), room(3, 'slots', 5, 2),
    room(4, 'hallway', 4, 3), room(5, 'cocktail_bar', 3, 2)];
  try {
    renderer.redrawRooms(deck, { rooms: [room(1, 'hallway', 4, 2), ...neighbors] });
    for (const neighbor of neighbors) {
      const dx = neighbor.x - 4, dy = neighbor.y - 2;
      for (const offset of [0.48, 0.5, 0.52]) {
        expect(surfaceHeight(renderer, 4 + dx * offset, 2 + dy * offset)).toBeCloseTo(0.018, 5);
      }
    }
    // A diagonal neighbor must not erase the exposed outer edges.
    expect(surfaceHeight(renderer, 5.48, 2)).toBeGreaterThan(0.04);
    expect(surfaceHeight(renderer, 4, 3.48)).toBeGreaterThan(0.04);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('carpet borders return after a neighbor is removed and remain beside wood or rooms on another deck', () => {
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const deck = new DeckManager(10, 6, 2);
  const hallway = room(1, 'hallway', 4, 2);
  try {
    renderer.redrawRooms(deck, { rooms: [hallway, room(2, 'hallway', 5, 2)] });
    expect(surfaceHeight(renderer, 4.48, 2)).toBeCloseTo(0.018, 5);
    for (const neighbors of [[], [room(2, 'pool', 5, 2)], [room(2, 'hallway', 5, 2, 1)]]) {
      renderer.redrawRooms(deck, { rooms: [hallway, ...neighbors] });
      expect(surfaceHeight(renderer, 4.48, 2)).toBeGreaterThan(0.04);
    }
  } finally { renderer.dispose(); assets.dispose(); }
});
