import * as THREE from 'three';
import { buildBridgeWeather } from '@/systems/BridgeWeather';
import { RAIL_HEIGHT } from '@/systems/RailingDimensions';
import { DECK_HEIGHT, ThreeAssets } from '@/systems/ThreeAssets';
import { bridgePlacement } from '@/systems/BridgeLayout';
import { buildBridgeFlag } from '@/systems/BridgeFlag';
import { BRIDGE_CLEAR_HEIGHT, BRIDGE_FLAG_SCALE, BRIDGE_ROOF_THICKNESS, BRIDGE_ROOF_Y,
  BRIDGE_WEATHER_SCALE, BRIDGE_WINDOW_SILL } from '@/systems/BridgeDimensions';

/** Rounded forward wheelhouse, swept bridge wings and the reference's broad white roof. */
export function buildTiamatBridge(parent: THREE.Group, assets: ThreeAssets,
  width: number, height: number, deckCount: number): THREE.Group {
  const bridge = new THREE.Group();
  bridge.name = 'tiamat-bridge';
  const anchor = bridgePlacement('tiamat', width, height, deckCount);
  bridge.position.set(anchor.x, anchor.y, anchor.z);
  parent.add(bridge);
  const radius = height * 0.48;
  // Share the actual hull-fascia material so the bridge has the same paint and sheen.
  const white = assets.material(0xf0f4f5, 0.08, 0.48);
  const glass = assets.surface('tiamat-bridge-glazing', () => new THREE.MeshPhysicalMaterial({
    color: 0x142a39, metalness: 0.26, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08,
  }));
  const roofFinish = assets.material(0xd7dbda, 0.28, 0.5);
  const seam = assets.material(0x879498, 0.25, 0.6);

  const outline = (padding = 0): THREE.Shape => {
    const r = radius + padding;
    const shape = new THREE.Shape();
    shape.moveTo(-2 - padding, -r + 0.6);
    shape.quadraticCurveTo(-2 - padding, -r, -1.4 - padding, -r);
    shape.lineTo(0, -r);
    // Shape XY becomes world XZ: positive X is the bow, and both sides wrap smoothly.
    shape.absellipse(0, 0, 2.6 + padding, r, -Math.PI / 2, Math.PI / 2, false, 0);
    shape.lineTo(-1.4 - padding, r);
    shape.quadraticCurveTo(-2 - padding, r, -2 - padding, r - 0.6);
    shape.closePath();
    return shape;
  };
  const group = (name: string): THREE.Group => {
    const part = new THREE.Group(); part.name = name; bridge.add(part); return part;
  };
  const slab = (part: THREE.Group, shape: THREE.Shape, y: number, thickness: number, material: THREE.Material): void => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 40 });
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    mesh.userData.ownedGeometry = true;
    mesh.castShadow = mesh.receiveShadow = true;
    part.add(mesh);
  };
  const box = (part: THREE.Group, x: number, y: number, z: number, w: number, h: number, d: number, material = white): THREE.Mesh => {
    const mesh = assets.box(part, x, y, z, w, h, d, 0xffffff);
    mesh.material = material;
    return mesh;
  };
  const rod = (part: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, diameter: number, material = white): void => {
    const delta = to.clone().sub(from), middle = from.clone().add(to).multiplyScalar(0.5);
    const mesh = assets.cylinder(part, middle.x, middle.y, middle.z, diameter, delta.length(), 0xffffff);
    mesh.material = material;
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  };

  const foundation = group('tiamat-bridge-foundation');
  // A second curved window band and white apron tie the wheelhouse into the top deck.
  slab(foundation, outline(-0.12), -DECK_HEIGHT, 0.25, white);
  slab(foundation, outline(-0.1), -DECK_HEIGHT + 0.25, 0.31, glass);
  slab(foundation, outline(0.1), -0.28, 0.28, white);
  for (let i = 0; i <= 24; i++) {
    const t = -Math.PI / 2 + i / 24 * Math.PI;
    const x = 2.5 * Math.cos(t), z = (radius - 0.1) * Math.sin(t);
    rod(foundation, new THREE.Vector3(x, -0.59, z), new THREE.Vector3(x, -0.28, z), 0.028);
  }
  assets.batch(foundation);

  const cabin = group('tiamat-bridge-wheelhouse');
  slab(cabin, outline(0.17), 0, 0.04, white);
  slab(cabin, outline(), 0.04, BRIDGE_WINDOW_SILL - 0.04, white);
  slab(cabin, outline(), BRIDGE_WINDOW_SILL, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, glass);
  slab(cabin, outline(0.035), BRIDGE_CLEAR_HEIGHT - 0.025, 0.025, white);
  // Close-spaced slim mullions follow the continuous curved windshield.
  for (let i = 0; i <= 32; i++) {
    const t = -Math.PI / 2 + i / 32 * Math.PI;
    const x = 2.605 * Math.cos(t), z = (radius + 0.005) * Math.sin(t);
    rod(cabin, new THREE.Vector3(x, BRIDGE_WINDOW_SILL, z), new THREE.Vector3(x, BRIDGE_CLEAR_HEIGHT, z), 0.02);
    if (i % 4 === 0 && i > 0 && i < 32) {
      rod(cabin, new THREE.Vector3(x + 0.015, 0.3, z),
        new THREE.Vector3(x + 0.025, 0.57, z + 0.09), 0.01, seam);
    }
  }
  for (let z = -radius + 0.75; z <= radius - 0.75; z += 0.65) {
    box(cabin, -2.005, (BRIDGE_WINDOW_SILL + BRIDGE_CLEAR_HEIGHT) / 2, z,
      0.02, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, 0.02);
  }
  // Rear weather doors and service hatches on the flat aft face of the wheelhouse.
  for (const side of [-1, 1]) {
    box(cabin, -2.035, 0.36, side * radius * 0.63, 0.04, 0.64, 0.3);
    box(cabin, -2.075, 0.48, side * radius * 0.63, 0.018, 0.22, 0.2, glass);
  }
  assets.batch(cabin);

  const roof = group('tiamat-bridge-roof');
  slab(roof, outline(0.24), BRIDGE_CLEAR_HEIGHT, 0.055, white);
  slab(roof, outline(0.13), BRIDGE_CLEAR_HEIGHT + 0.055, 0.017, white);
  slab(roof, outline(-0.15), BRIDGE_ROOF_Y - 0.008, 0.008, roofFinish);
  // Inset gray roof panels inside the rounded white visor, as in the supplied photograph.
  for (let z = -radius + 0.6; z <= radius - 0.6; z += 0.82) {
    const fore = 2.45 * Math.sqrt(Math.max(0, 1 - z * z / ((radius - 0.15) ** 2)));
    const aft = -1.76;
    box(roof, (aft + fore) / 2, BRIDGE_ROOF_Y + 0.004, z, fore - aft, 0.008, 0.018, seam);
  }
  assets.batch(roof);

  for (const side of [-1, 1]) {
    const wing = group(side < 0 ? 'tiamat-bridge-port-wing' : 'tiamat-bridge-starboard-wing');
    const points = [new THREE.Vector2(-1.9, side * (radius - 0.3)),
      new THREE.Vector2(-1.1, side * (height / 2 + 1.3)),
      new THREE.Vector2(0.65, side * (height / 2 + 1.55)),
      new THREE.Vector2(1.35, side * (height / 2 + 0.85)),
      new THREE.Vector2(0.85, side * (radius - 0.35))];
    const shape = new THREE.Shape(points.map(p => new THREE.Vector2(p.x, -p.y)));
    slab(wing, shape, -0.12, 0.12, white);
    slab(wing, shape, 0, BRIDGE_WINDOW_SILL, white);
    slab(wing, shape, BRIDGE_WINDOW_SILL, BRIDGE_CLEAR_HEIGHT - BRIDGE_WINDOW_SILL, glass);
    slab(wing, shape, BRIDGE_CLEAR_HEIGHT, BRIDGE_ROOF_THICKNESS, white);
    for (const p of points.slice(1, 4)) rod(wing, new THREE.Vector3(p.x, BRIDGE_WINDOW_SILL, p.y), new THREE.Vector3(p.x, BRIDGE_CLEAR_HEIGHT, p.y), 0.025);
    for (let i = 1; i < 3; i++) {
      const from = points[i], to = points[i + 1];
      rod(wing, new THREE.Vector3(from.x, BRIDGE_ROOF_Y + RAIL_HEIGHT, from.y), new THREE.Vector3(to.x, BRIDGE_ROOF_Y + RAIL_HEIGHT, to.y), 0.022);
      for (const t of [0, 0.5, 1]) {
        const p = from.clone().lerp(to, t);
        rod(wing, new THREE.Vector3(p.x, BRIDGE_ROOF_Y, p.y), new THREE.Vector3(p.x, BRIDGE_ROOF_Y + RAIL_HEIGHT, p.y), 0.02);
      }
    }
    rod(wing, new THREE.Vector3(-1.5, -DECK_HEIGHT + 0.1, side * (radius - 0.3)),
      new THREE.Vector3(0.4, -0.12, side * (height / 2 + 1.35)), 0.18);
    assets.batch(wing);
  }

  const weather = buildBridgeWeather(bridge, assets, height, BRIDGE_WEATHER_SCALE);
  weather.position.y = BRIDGE_ROOF_Y + 0.008;
  weather.getObjectByName('bridge-radar-mast')!.position.x = -1.05;
  // Match Tiamat's white finish while retaining the existing working radar and wind instruments.
  weather.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
    const color = object.material.color.getHex();
    if (color === 0xe4e4d5 || color === 0xe2e4d7 || color === 0xd0b682) object.material = white;
    else if (color === 0xd6c39d) object.material = roofFinish;
  });
  bridge.userData.staticBatch = false;
  buildBridgeFlag(bridge, assets, 0.6, BRIDGE_ROOF_Y + 0.008, -height * 0.28, BRIDGE_FLAG_SCALE);
  return bridge;
}
