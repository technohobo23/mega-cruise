import * as THREE from 'three';
import { DECK_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { buildBridgeWeather } from '@/systems/BridgeWeather';
import { bridgePlacement } from '@/systems/BridgeLayout';
import { RAIL_HEIGHT, RAIL_MID_HEIGHT } from '@/systems/RailingDimensions';
import { buildBridgeFlag } from '@/systems/BridgeFlag';
import { BRIDGE_CLEAR_HEIGHT, BRIDGE_FLAG_SCALE, BRIDGE_ROOF_THICKNESS, BRIDGE_ROOF_Y,
  BRIDGE_WEATHER_SCALE, BRIDGE_WINDOW_SILL } from '@/systems/BridgeDimensions';

export { hasForwardBridge } from '@/systems/BridgeLayout';

/** A faceted, full-beam wheelhouse with projecting wings, facing the +X bow. */
export function buildForwardBridge(parent: THREE.Group, assets: ThreeAssets,
  width: number, height: number, deckCount: number): THREE.Group {
  const bridge = new THREE.Group();
  bridge.name = 'forward-bridge';
  const anchor = bridgePlacement('resort_liner', width, height, deckCount);
  bridge.position.set(anchor.x, anchor.y, anchor.z);
  parent.add(bridge);
  const beam = height + 1.05;
  const hull = 0xe4e4d5, deck = 0xd6c39d, frame = 0xd0b47c, rail = 0xe2e4d7;
  const outline = (padding: number): THREE.Vector2[] => [
    new THREE.Vector2(-0.8 - padding, -beam / 2 - padding),
    new THREE.Vector2(0.15 + padding, -beam / 2 - padding),
    new THREE.Vector2(0.4 + padding, -beam * 0.37),
    new THREE.Vector2(0.72 + padding, -beam * 0.17),
    new THREE.Vector2(0.88 + padding, 0),
    new THREE.Vector2(0.72 + padding, beam * 0.17),
    new THREE.Vector2(0.4 + padding, beam * 0.37),
    new THREE.Vector2(0.15 + padding, beam / 2 + padding),
    new THREE.Vector2(-0.8 - padding, beam / 2 + padding),
  ];
  const slab = (group: THREE.Group, name: string, base: number, thickness: number,
    padding: number, material: THREE.Material): void => {
    const geometry = assets.geometry(`bridge:${beam}:${padding}:${thickness}`, () => {
      const shape = new THREE.Shape(outline(padding).map(p => new THREE.Vector2(p.x, -p.y)));
      const result = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
      result.rotateX(-Math.PI / 2);
      return result;
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.y = base;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const rod = (group: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, diameter: number, color: number): void => {
    const direction = to.clone().sub(from);
    const midpoint = from.clone().add(to).multiplyScalar(0.5);
    const mesh = assets.cylinder(group, midpoint.x, midpoint.y, midpoint.z, diameter, direction.length(), color, 0.4);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  };

  // The attachment meets the top deck's front fascia, leaving every build cell clear.
  const support = new THREE.Group();
  support.name = 'forward-bridge-support';
  bridge.add(support);
  assets.box(support, -0.68, -DECK_HEIGHT / 2, 0, 0.24, DECK_HEIGHT, height * 0.8, hull);
  assets.box(support, -0.78, -DECK_HEIGHT - 0.025, 0, 0.44, 0.07, height * 0.8, hull);
  for (const side of [-1, 1]) {
    const brace = assets.box(support, -0.45, -0.42, side * height * 0.33, 0.12, 0.84, 0.13, hull);
    brace.rotation.z = -0.42;
  }
  assets.batch(support);
  slab(bridge, 'bridge-wing-platform', -0.12, 0.12, 0.18, assets.material(deck, 0.08, 0.48));
  const cabin = new THREE.Group();
  cabin.name = 'forward-bridge-cabin';
  bridge.add(cabin);
  slab(cabin, 'bridge-bulkhead', 0, BRIDGE_WINDOW_SILL, 0, assets.material(hull, 0.08, 0.48));
  const glass = assets.surface('bridge-windscreen', () => new THREE.MeshStandardMaterial({
    color: 0x294d60, metalness: 0.18, roughness: 0.12,
  }));
  slab(cabin, 'bridge-wraparound-glazing', BRIDGE_WINDOW_SILL, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, 0, glass);
  slab(cabin, 'bridge-roof', BRIDGE_CLEAR_HEIGHT, BRIDGE_ROOF_THICKNESS, 0.12, assets.material(deck, 0.08, 0.48));

  const framing = new THREE.Group();
  framing.name = 'bridge-window-frames';
  bridge.add(framing);
  const perimeter = outline(0);
  perimeter.forEach((from, index) => {
    const to = perimeter[(index + 1) % perimeter.length];
    const divisions = Math.max(1, Math.ceil(from.distanceTo(to) / 0.6));
    for (let i = 0; i < divisions; i++) {
      const point = from.clone().lerp(to, i / divisions);
      assets.box(framing, point.x, (BRIDGE_WINDOW_SILL + BRIDGE_CLEAR_HEIGHT) / 2, point.y,
        0.022, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, 0.022, frame, 0.25);
    }
    rod(framing, new THREE.Vector3(from.x, BRIDGE_WINDOW_SILL, from.y), new THREE.Vector3(to.x, BRIDGE_WINDOW_SILL, to.y), 0.018, frame);
  });
  assets.batch(framing);

  const rails = new THREE.Group();
  rails.name = 'bridge-roof-railings';
  bridge.add(rails);
  const roof = outline(0.1);
  roof.forEach((from, index) => {
    const to = roof[(index + 1) % roof.length];
    for (const h of [RAIL_MID_HEIGHT, RAIL_HEIGHT]) rod(rails, new THREE.Vector3(from.x, BRIDGE_ROOF_Y + h, from.y), new THREE.Vector3(to.x, BRIDGE_ROOF_Y + h, to.y), 0.018, h === RAIL_HEIGHT ? 0xd0b682 : rail);
    const count = Math.max(1, Math.ceil(from.distanceTo(to) / 0.85));
    for (let i = 0; i < count; i++) {
      const p = from.clone().lerp(to, i / count);
      assets.cylinder(rails, p.x, BRIDGE_ROOF_Y + RAIL_HEIGHT / 2, p.y, 0.022, RAIL_HEIGHT, rail, 0.35);
    }
  });
  assets.batch(rails);

  buildBridgeWeather(bridge, assets, beam, BRIDGE_WEATHER_SCALE).position.y = BRIDGE_ROOF_Y;
  buildBridgeFlag(bridge, assets, -0.35, BRIDGE_ROOF_Y, -height * 0.37, BRIDGE_FLAG_SCALE);
  return bridge;
}
