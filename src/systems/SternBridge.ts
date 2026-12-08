import * as THREE from 'three';
import { DECK_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { bridgePlacement } from '@/systems/BridgeLayout';
import { buildBridgeWeather } from '@/systems/BridgeWeather';
import { RAIL_HEIGHT, RAIL_MID_HEIGHT } from '@/systems/RailingDimensions';
import { buildBridgeFlag } from '@/systems/BridgeFlag';
import { BRIDGE_CLEAR_HEIGHT, BRIDGE_FLAG_SCALE, BRIDGE_ROOF_THICKNESS, BRIDGE_ROOF_Y,
  BRIDGE_WEATHER_SCALE, BRIDGE_WINDOW_SILL } from '@/systems/BridgeDimensions';

/** The bridge sits one level above the top deck, supported only by that deck's stern apron. */
export function buildSternBridge(parent: THREE.Group, assets: ThreeAssets, height: number, deckCount: number): THREE.Group {
  const bridge = new THREE.Group();
  bridge.name = 'stern-bridge';
  const anchor = bridgePlacement('coastal_bucket', 0, height, deckCount);
  bridge.position.set(anchor.x, anchor.y, anchor.z);
  parent.add(bridge);
  const depth = Math.max(1.7, height * 0.45);
  const roofDepth = Math.max(1.9, height * 0.49);
  const white = assets.material(0xe4e4d5, 0.12, 0.43);
  const trim = assets.material(0xc7cbbd, 0.4, 0.4);
  const navy = assets.material(0x334f5a, 0.4, 0.4);
  const roofFinish = assets.material(0xd6c39d, 0.08, 0.68);
  const glass = assets.surface('stern-bridge/glazing', () => new THREE.MeshPhysicalMaterial({
    color: 0x294d60, metalness: 0.25, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.12,
  }));
  const dark = assets.material(0x273137, 0.25, 0.65);
  const brass = assets.material(0xbba16d, 0.65, 0.35);
  const box = (group: THREE.Group, x: number, y: number, z: number, w: number, h: number, d: number,
    material: THREE.Material = white): THREE.Mesh => {
    const mesh = assets.box(group, x, y, z, w, h, d, 0xe4e4d5);
    mesh.material = material;
    return mesh;
  };
  const rod = (group: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, diameter: number,
    material: THREE.Material = trim): THREE.Mesh => {
    const direction = to.clone().sub(from), middle = from.clone().add(to).multiplyScalar(0.5);
    const mesh = assets.cylinder(group, middle.x, middle.y, middle.z, diameter, direction.length(), 0xe4e4d5);
    mesh.material = material;
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    return mesh;
  };
  const outline = (width: number, beam: number, corner: number): THREE.Vector2[] => [
    new THREE.Vector2(-width / 2, -beam / 2), new THREE.Vector2(width / 2 - corner, -beam / 2),
    new THREE.Vector2(width / 2, -beam / 2 + corner), new THREE.Vector2(width / 2, beam / 2 - corner),
    new THREE.Vector2(width / 2 - corner, beam / 2), new THREE.Vector2(-width / 2, beam / 2),
  ];
  const slab = (group: THREE.Group, name: string, y: number, thickness: number, width: number,
    beam: number, corner: number, material: THREE.Material): void => {
    const geometry = assets.geometry(`stern-bridge/slab/${width}/${beam}/${corner}/${thickness}`, () => {
      const shape = new THREE.Shape(outline(width, beam, corner).map(p => new THREE.Vector2(p.x, -p.y)));
      const result = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
      result.rotateX(-Math.PI / 2);
      return result;
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.y = y;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };

  // The original support and platform retain their size and anchor above the stern apron.
  const support = assets.box(bridge, 0, -DECK_HEIGHT / 2, 0, 0.82, DECK_HEIGHT, depth * 0.88, 0xe4e4d5);
  support.material = white;
  support.name = 'stern-bridge-support';
  for (const side of [-1, 1]) {
    box(bridge, 0, -DECK_HEIGHT + 0.65, side * (depth * 0.44 + 0.015), 0.44, 0.3, 0.025, glass);
    for (const x of [-0.23, 0, 0.23]) box(bridge, x, -DECK_HEIGHT + 0.65,
      side * (depth * 0.44 + 0.03), 0.018, 0.32, 0.018);
    for (const y of [-DECK_HEIGHT + 0.49, -DECK_HEIGHT + 0.81]) box(bridge, 0, y,
      side * (depth * 0.44 + 0.03), 0.49, 0.018, 0.018, trim);
  }
  box(bridge, 0, -0.055, 0, 1.22, 0.11, depth + 0.3, roofFinish);
  const cabin = new THREE.Group();
  cabin.name = 'stern-bridge-cabin';
  bridge.add(cabin);
  slab(cabin, 'stern-bridge-bulkhead', 0, BRIDGE_WINDOW_SILL, 0.92, depth, 0.16, white);
  slab(cabin, 'stern-bridge-wraparound-glazing', BRIDGE_WINDOW_SILL,
    BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, 0.92, depth, 0.16, glass);
  slab(cabin, 'stern-bridge-window-header', BRIDGE_CLEAR_HEIGHT - 0.025, 0.025, 0.94, depth + 0.02, 0.17, white);
  const perimeter = outline(0.938, depth + 0.018, 0.17);
  perimeter.forEach((from, index) => {
    const to = perimeter[(index + 1) % perimeter.length];
    const divisions = Math.max(1, Math.ceil(from.distanceTo(to) / 0.44));
    for (let i = 0; i < divisions; i++) {
      const point = from.clone().lerp(to, i / divisions);
      box(cabin, point.x, (BRIDGE_WINDOW_SILL + BRIDGE_CLEAR_HEIGHT) / 2, point.y,
        0.018, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, 0.018);
    }
    for (const y of [BRIDGE_WINDOW_SILL, BRIDGE_CLEAR_HEIGHT]) rod(cabin, new THREE.Vector3(from.x, y, from.y), new THREE.Vector3(to.x, y, to.y), 0.018, trim);
  });
  // Wipers sit on the forward panes; the aft weather door has a glazed inset and real hardware.
  for (const z of [-depth * 0.28, 0, depth * 0.28]) {
    rod(cabin, new THREE.Vector3(0.486, 0.245, z), new THREE.Vector3(0.486, 0.46, z + 0.07), 0.01, dark);
    rod(cabin, new THREE.Vector3(0.492, 0.36, z + 0.04), new THREE.Vector3(0.492, 0.5, z + 0.09), 0.012, dark);
  }
  box(cabin, -0.477, 0.34, 0, 0.026, 0.66, 0.3, trim);
  box(cabin, -0.497, 0.34, 0, 0.015, 0.62, 0.255);
  box(cabin, -0.508, 0.47, 0, 0.014, 0.22, 0.19, glass);
  box(cabin, -0.52, 0.3, 0.088, 0.022, 0.018, 0.075, brass);
  for (const y of [0.15, 0.52]) box(cabin, -0.51, y, -0.14, 0.022, 0.065, 0.024, brass);
  for (const side of [-1, 1]) {
    box(cabin, -0.48, 0.13, side * depth * 0.31, 0.018, 0.16, 0.32, trim);
    for (let i = 0; i < 4; i++) box(cabin, -0.493, 0.077 + i * 0.034,
      side * depth * 0.31, 0.012, 0.012, 0.26, navy);
  }

  const roof = new THREE.Group();
  roof.name = 'stern-bridge-roof';
  // Keep the existing roof fittings seated on the thinner, full-height cabin.
  roof.position.y = BRIDGE_ROOF_Y - 0.743;
  bridge.add(roof);
  slab(roof, 'stern-bridge-roof-visor', 0.743 - BRIDGE_ROOF_THICKNESS, 0.055, 1.08, roofDepth, 0.19, roofFinish);
  slab(roof, 'stern-bridge-roof-rim', 0.71, 0.025, 1.04, roofDepth - 0.04, 0.18, white);
  slab(roof, 'stern-bridge-roof-inset', 0.735, 0.008, 0.91, roofDepth - 0.17, 0.15, trim);
  for (const side of [-1, 1]) {
    const z = side * depth * 0.34;
    box(roof, 0.49, 0.65, z, 0.085, 0.052, 0.105, navy);
    const lamp = assets.surface('stern-bridge/deck-lamp', () => new THREE.MeshStandardMaterial({
      color: 0xf4e4b8, emissive: 0xf4d392, emissiveIntensity: 0.35, roughness: 0.35,
    }));
    box(roof, 0.536, 0.65, z, 0.008, 0.033, 0.08, lamp);
    box(roof, 0.38, 0.765, side * depth * 0.16, 0.14, 0.045, 0.31, roofFinish);
    for (let i = 0; i < 5; i++) box(roof, 0.38, 0.79, side * depth * 0.16 - 0.1 + i * 0.05, 0.11, 0.006, 0.012, navy);
    // Narrow side balconies follow the original platform, clear of the build grid.
    for (const x of [-0.55, 0, 0.55]) rod(bridge, new THREE.Vector3(x, 0, side * (depth / 2 + 0.12)),
      new THREE.Vector3(x, RAIL_HEIGHT, side * (depth / 2 + 0.12)), 0.017);
    for (const y of [RAIL_MID_HEIGHT, RAIL_HEIGHT]) rod(bridge, new THREE.Vector3(-0.55, y, side * (depth / 2 + 0.12)),
      new THREE.Vector3(0.55, y, side * (depth / 2 + 0.12)), 0.016, y === RAIL_HEIGHT ? brass : trim);
  }
  box(roof, 0.06, 0.753, -depth * 0.36, 0.31, 0.02, 0.28, roofFinish);
  box(roof, 0.06, 0.768, -depth * 0.36, 0.25, 0.012, 0.22, white);
  box(roof, 0.16, 0.779, -depth * 0.36, 0.025, 0.008, 0.09, navy);

  const ladder = new THREE.Group();
  ladder.name = 'stern-bridge-access-ladder';
  bridge.add(ladder);
  const ladderZ = depth * 0.29;
  for (const side of [-1, 1]) rod(ladder, new THREE.Vector3(-0.65, -DECK_HEIGHT, ladderZ + side * 0.075),
    new THREE.Vector3(-0.65, 0.79, ladderZ + side * 0.075), 0.018);
  for (let i = 0; i < 13; i++) {
    const y = -DECK_HEIGHT + 0.09 + i * 0.12;
    rod(ladder, new THREE.Vector3(-0.66, y, ladderZ - 0.075), new THREE.Vector3(-0.66, y, ladderZ + 0.075), 0.018, navy);
  }
  const weather = buildBridgeWeather(bridge, assets, depth, BRIDGE_WEATHER_SCALE);
  weather.position.y = BRIDGE_ROOF_Y + 0.002;
  buildBridgeFlag(bridge, assets, 0.25, BRIDGE_ROOF_Y, -depth * 0.32, BRIDGE_FLAG_SCALE);
  return bridge;
}
