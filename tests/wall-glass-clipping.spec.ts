import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager, type WallEdge, type WallSegment } from '@/core/DeckManager';
import { deckEdgeRemainder } from '@/sim/DeckLayout';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { WINDOW_BASE_Y, WINDOW_RAKE, WINDOW_TOP_Y } from '@/systems/WallPanels';

class GeometryAssets extends ThreeAssets {
  override surface<T extends THREE.Material>(key: string, create: () => T): T {
    return key.startsWith('deck/')
      ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T
      : super.surface(key, create);
  }
  override label(): THREE.Sprite { return new THREE.Sprite(); }
}

function vertices(group: THREE.Object3D, colors?: number[]): THREE.Vector3[] {
  group.updateWorldMatrix(true, true);
  const inverse = group.matrixWorld.clone().invert(), result: THREE.Vector3[] = [];
  group.traverse(node => {
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
    if (colors && !colors.includes((node.material as THREE.MeshStandardMaterial).color.getHex())) return;
    const transform = inverse.clone().multiply(node.matrixWorld);
    const positions = node.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      result.push(new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(transform));
    }
  });
  return result;
}

// Derive the actual pane surface independently of the clipping implementation.
function glassPlane(glass: WallSegment, offset: number): THREE.Plane {
  const normal = [new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)][glass.edge];
  const base = new THREE.Vector3(glass.x + offset + normal.x * 0.5, WINDOW_BASE_Y,
    glass.y + normal.z * 0.5);
  normal.y = WINDOW_RAKE / (WINDOW_TOP_Y - WINDOW_BASE_Y);
  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal.normalize(), base);
}

const partitionColors = [0xe7e4d7, 0x567875, 0xe7e3cf, 0xd3b87b, 0x66a699];

for (const z of [0, 1, 2]) for (const edge of [0, 1, 2, 3] as WallEdge[]) {
  test(`rendered walls, doors and previews clear exterior glass on edge ${edge}, deck ${z + 1}`, () => {
    const deck = new DeckManager(10, 8, 3);
    deck.clearAllWallsAndDoors();
    deck.setActiveDeck(z);
    const glass: WallSegment = { x: edge === 1 ? deck.getWidth(z) - 1 : edge === 3 ? 0 : 4,
      y: edge === 0 ? 0 : edge === 2 ? 7 : 3, edge };
    const wall: WallSegment = { x: glass.x, y: glass.y, edge: edge % 2 === 0 ? 1 : 2 };
    const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
    renderer.root.position.set(12, 2, -4);
    renderer.root.rotation.y = 0.3;
    const plane = glassPlane(glass, deckEdgeRemainder(z));
    const expectClipped = (points: THREE.Vector3[]) => {
      expect(points.length).toBeGreaterThan(0);
      expect(Math.max(...points.map(point => plane.distanceToPoint(point)))).toBeLessThanOrEqual(-0.0075);
    };
    const redraw = () => renderer.redrawWalls(deck);
    const partition = () => vertices(renderer.root.getObjectByName(`deck-walls-${z}`)!, partitionColors);
    try {
      renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
      deck.addWall(wall.x, wall.y, wall.edge, z, 'solid');
      redraw();
      const uncutDistance = Math.max(...partition().map(point => plane.distanceToPoint(point)));
      for (const style of ['slanted_glass', 'slanted_tinted_glass'] as const) {
        deck.addWall(glass.x, glass.y, edge, z, style);
        for (const kind of ['solid', 'window_wall', 'door'] as const) {
          if (kind === 'door') deck.toggleDoor(wall.x, wall.y, wall.edge, z);
          else deck.addWall(wall.x, wall.y, wall.edge, z, kind);
          redraw();
          expectClipped(partition());
          renderer.highlight([], [wall], kind === 'door');
          expectClipped(vertices(renderer.root.getObjectByName('ship-preview')!));
        }
        // A style replacement or removal must restore the uncut partition.
        deck.addWall(wall.x, wall.y, wall.edge, z, 'solid');
        deck.addWall(glass.x, glass.y, edge, z, 'glass');
        redraw();
        expect(Math.max(...partition().map(point => plane.distanceToPoint(point)))).toBeCloseTo(uncutDistance, 5);
        deck.toggleWall(glass.x, glass.y, edge, z);
        redraw();
        expect(Math.max(...partition().map(point => plane.distanceToPoint(point)))).toBeCloseTo(uncutDistance, 5);
      }
    } finally { renderer.dispose(); assets.dispose(); }
  });
}

test('offset exterior walls clear inset slanted glass, including a pasted wall and glass preview', () => {
  const deck = new DeckManager(10, 8, 2);
  deck.clearAllWallsAndDoors();
  deck.setActiveDeck(1);
  const glass: WallSegment = { x: 4, y: 3, edge: 0, style: 'slanted_tinted_glass' };
  const wall: WallSegment = { x: 0, y: 3, edge: 3, style: 'solid' };
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  try {
    // An inset glass run crosses an exterior wall on the half-offset facade.
    deck.addWall(0, 3, 0, 1, glass.style);
    deck.addWall(0, 3, 3, 1, wall.style);
    renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
    const level = renderer.root.getObjectByName('deck-walls-1')!;
    const plane = glassPlane({ ...glass, x: 0 }, 0);
    const points = vertices(level, partitionColors);
    expect(points.length).toBeGreaterThan(0);
    expect(Math.max(...points.map(point => plane.distanceToPoint(point)))).toBeLessThanOrEqual(-0.0075);
    renderer.highlight([], [{ x: 4, y: 3, edge: 1 }, glass]);
    const preview = renderer.root.getObjectByName('ship-preview')!;
    const wallPoints = vertices(preview.children[0]);
    // The preview wall is translated to its own edge; evaluate in deck coordinates.
    const surface = glassPlane(glass, 0);
    const transform = preview.matrixWorld.clone().invert().multiply(preview.children[0].matrixWorld);
    expect(Math.max(...wallPoints.map(point => surface.distanceToPoint(point.applyMatrix4(transform)))))
      .toBeLessThanOrEqual(-0.0075);
  } finally { renderer.dispose(); assets.dispose(); }
});
