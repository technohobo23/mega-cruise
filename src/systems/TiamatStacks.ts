import * as THREE from 'three';
import { TIAMAT_STACKS } from '@/sim/DeckLayout';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';

const BODY_HEIGHT = 3.45;
const SIDES = 64;

/** Swept oval sections: broad skirt, pinched waist and a flared, aft-raked crown. */
function section(t: number) {
  return { x: -0.62 * t + 0.14 * Math.sin(t * Math.PI),
    rx: 2.12 - 0.61 * Math.sin(t * Math.PI * 0.78) - 0.08 * t,
    rz: 1.34 - 0.28 * Math.sin(t * Math.PI * 0.85) + 0.025 * t };
}

function skinGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  const rows = 40;
  for (let row = 0; row <= rows; row++) {
    const t = row / rows, s = section(t);
    for (let j = 0; j <= SIDES; j++) {
      const angle = j / SIDES * Math.PI * 2;
      positions.push(s.x + s.rx * Math.cos(angle), t * BODY_HEIGHT, s.rz * Math.sin(angle));
    }
  }
  for (let row = 0; row < rows; row++) for (let j = 0; j < SIDES; j++) {
    const a = row * (SIDES + 1) + j, b = a + SIDES + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function oval(rx: number, rz: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absellipse(0, 0, rx, rz, 0, Math.PI * 2, false, 0);
  return shape;
}

function slab(parent: THREE.Group, shape: THREE.Shape, y: number, depth: number,
  material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 32 });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = y;
  mesh.userData.ownedGeometry = true;
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function exhaust(parent: THREE.Group, assets: ThreeAssets, x: number, z: number, length: number): void {
  const pipe = new THREE.Group();
  pipe.position.set(x, BODY_HEIGHT + 0.07, z);
  pipe.rotation.z = 0.34; // Lean toward the -X stern, with open mouths visible from above.
  parent.add(pipe);
  const silver = assets.surface('tiamat-exhaust-silver', () => new THREE.MeshStandardMaterial({
    color: 0xd4e0e6, metalness: 0.8, roughness: 0.26,
  }));
  const bore = assets.surface('tiamat-exhaust-bore', () => new THREE.MeshStandardMaterial({
    color: 0x101a22, metalness: 0.25, roughness: 0.8, side: THREE.DoubleSide,
  }));
  const shell = new THREE.Mesh(assets.geometry('tiamat-exhaust-tube', () => new THREE.CylinderGeometry(0.145, 0.16, 1, 20, 1, true)), silver);
  shell.scale.y = length;
  shell.position.y = length / 2;
  pipe.add(shell);
  const inner = new THREE.Mesh(assets.geometry('tiamat-exhaust-inner', () => new THREE.CylinderGeometry(0.12, 0.12, 1, 20, 1, true)), bore);
  inner.scale.y = length - 0.025;
  inner.position.y = length / 2;
  pipe.add(inner);
  const lip = new THREE.Mesh(assets.geometry('tiamat-exhaust-lip', () => new THREE.TorusGeometry(0.132, 0.018, 8, 24)), silver);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = length;
  pipe.add(lip);
  assets.cylinder(pipe, 0, 0.03, 0, 0.37, 0.085, 0xb8cbd5, 0.7);
  // A recessed dark floor gives each tube depth, rather than capping its mouth.
  const floor = new THREE.Mesh(assets.geometry('tiamat-exhaust-bottom', () => new THREE.CircleGeometry(0.12, 20)), bore);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.15;
  pipe.add(floor);
}

/** Twin Icon-inspired funnels, installed on a shared sculpted white canopy ahead of the aft split. */
export function buildTiamatStacks(parent: THREE.Group, assets: ThreeAssets, height: number, deckCount: number): THREE.Group {
  const assembly = new THREE.Group();
  assembly.name = 'tiamat-stacks';
  assembly.position.set(TIAMAT_STACKS.centerX + deckOffsetX(deckCount - 1, 'tiamat'), deckElevation(deckCount - 1), (height - 1) / 2);
  parent.add(assembly);
  const white = assets.surface('tiamat-funnel-porcelain', () => new THREE.MeshPhysicalMaterial({
    color: 0xf4f6f4, metalness: 0.1, roughness: 0.28, clearcoat: 0.45,
  }));
  const blue = assets.surface('tiamat-funnel-blue', () => new THREE.MeshPhysicalMaterial({
    color: 0x047fb9, metalness: 0.38, roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.15,
  }));
  const fins = assets.surface('tiamat-funnel-fins', () => new THREE.MeshStandardMaterial({
    color: 0x8ad5eb, metalness: 0.6, roughness: 0.25,
  }));
  const dark = assets.material(0x173144, 0.3, 0.5);
  const canopy = new THREE.Group();
  canopy.name = 'tiamat-funnel-canopy';
  assembly.add(canopy);
  const shape = new THREE.Shape();
  shape.moveTo(-2.8, 0);
  shape.bezierCurveTo(-3.3, 1.5, -3.3, 3.6, -2.1, 4.25);
  shape.bezierCurveTo(-0.4, 5.1, 2.85, 4.7, 3.1, 3.05);
  shape.bezierCurveTo(3.2, 1.65, 2.55, 0.8, 2.55, 0);
  shape.bezierCurveTo(2.55, -0.8, 3.2, -1.65, 3.1, -3.05);
  shape.bezierCurveTo(2.85, -4.7, -0.4, -5.1, -2.1, -4.25);
  shape.bezierCurveTo(-3.3, -3.6, -3.3, -1.5, -2.8, 0);
  shape.closePath();
  slab(canopy, shape, 0.07, 0.35, white);
  const skirt = slab(canopy, shape, 0.01, 0.07, dark);
  skirt.scale.set(0.97, 1, 0.97);
  assets.batch(canopy);

  for (const side of [-1, 1]) {
    const stack = new THREE.Group();
    stack.name = side < 0 ? 'tiamat-stack-port' : 'tiamat-stack-starboard';
    stack.position.set(0, 0.43, side * 2.4);
    assembly.add(stack);
    slab(stack, oval(2.3, 1.48), -0.02, 0.18, white);
    const skin = new THREE.Mesh(assets.geometry('tiamat-funnel-skin', skinGeometry), blue);
    skin.castShadow = skin.receiveShadow = true;
    stack.add(skin);
    for (let i = 1; i <= 20; i++) {
      const t = i / 21, s = section(t);
      const rim = oval(s.rx + 0.095, s.rz + 0.075);
      const hole = new THREE.Path();
      hole.absellipse(0, 0, s.rx - 0.015, s.rz - 0.015, 0, Math.PI * 2, true, 0);
      rim.holes.push(hole);
      const fin = slab(stack, rim, t * BODY_HEIGHT, 0.033, fins);
      fin.position.x = s.x;
    }
    const crown = section(1);
    const cap = oval(crown.rx + 0.13, crown.rz + 0.13);
    const opening = new THREE.Path();
    opening.absellipse(0, 0, crown.rx - 0.17, crown.rz - 0.17, 0, Math.PI * 2, true, 0);
    cap.holes.push(opening);
    slab(stack, cap, BODY_HEIGHT, 0.095, white).position.x = crown.x;
    slab(stack, oval(crown.rx - 0.17, crown.rz - 0.17), BODY_HEIGHT - 0.18, 0.02, dark).position.x = crown.x;
    for (const z of [-0.48, 0.48]) for (let row = 0; row < 3; row++) {
      exhaust(stack, assets, crown.x - 0.7 + row * 0.65, z, 1.02 + row * 0.12);
    }
    assets.batch(stack);
    stack.userData.exhaustCount = 6;
  }
  // Keep the independently batched assembly intact when the enclosing hull batches.
  assembly.userData.staticBatch = false;
  return assembly;
}
