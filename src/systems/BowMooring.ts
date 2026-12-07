import * as THREE from 'three';
import { bowLength } from '@/systems/ShipHull';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

/** Fixed foredeck fittings, clear of the construction grid and inset from the bow rail. */
export function buildBowMooring(parent: THREE.Group, assets: ThreeAssets, width: number, height: number, offsetX = 0): void {
  const fittings = new THREE.Group();
  fittings.name = 'bow-mooring-equipment';
  fittings.position.set(width + offsetX, deckElevation(0), (height - 1) / 2);
  parent.add(fittings);
  const finish = (name: string, color: number, metalness: number, roughness: number) =>
    assets.surface(`bow-mooring-${name}`, () => new THREE.MeshStandardMaterial({ color, metalness, roughness }));
  const steel = finish('painted-steel', 0x29434b, 0.45, 0.43);
  const bronze = finish('bronze', 0xa88549, 0.75, 0.34);
  const bright = finish('machined-metal', 0xb4b9b4, 0.8, 0.27);
  const dark = finish('recess', 0x252d2c, 0.15, 0.78);

  function part(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material,
    x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function box(group: THREE.Group, material: THREE.Material, x: number, y: number, z: number,
    w: number, h: number, d: number): THREE.Mesh {
    return part(group, assets.boxGeometry, material, x, y, z, w, h, d);
  }
  function lathe(group: THREE.Group, name: string, profile: number[][], material: THREE.Material): THREE.Mesh {
    return part(group, assets.geometry(`bow-mooring-${name}`, () =>
      new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 32)), material, 0, 0, 0);
  }
  const washer = assets.geometry('bow-mooring-washer', () => new THREE.CylinderGeometry(0.022, 0.022, 0.006, 16));
  const bolt = assets.geometry('bow-mooring-bolt', () => new THREE.CylinderGeometry(0.014, 0.014, 0.012, 6));
  function fastener(group: THREE.Group, x: number, y: number, z: number): void {
    part(group, washer, dark, x, y, z);
    part(group, bolt, bright, x, y + 0.007, z);
  }

  const foredeck = bowLength(height);
  const capstan = new THREE.Group();
  capstan.name = 'bow-capstan';
  capstan.position.x = foredeck * 0.8;
  fittings.add(capstan);
  // A bolted pedestal supports the waisted bronze rope drum and its turned flanges.
  lathe(capstan, 'capstan-pedestal', [[0, 0.004], [0.205, 0.004], [0.22, 0.012], [0.22, 0.035],
    [0.205, 0.045], [0.125, 0.045], [0.125, 0.075], [0, 0.075]], steel);
  lathe(capstan, 'capstan-drum', [[0, 0.065], [0.15, 0.065], [0.185, 0.08], [0.185, 0.105],
    [0.16, 0.12], [0.133, 0.15], [0.123, 0.2], [0.133, 0.245], [0.16, 0.27],
    [0.185, 0.28], [0.185, 0.31], [0.17, 0.325], [0, 0.325]], bronze);
  const ring = assets.geometry('bow-mooring-drum-ring', () => new THREE.TorusGeometry(0.178, 0.006, 6, 32));
  for (const y of [0.086, 0.301]) {
    const trim = part(capstan, ring, bright, 0, y, 0);
    trim.rotation.x = Math.PI / 2;
  }
  lathe(capstan, 'capstan-top-plate', [[0, 0.325], [0.105, 0.325], [0.105, 0.33], [0, 0.33]], steel);
  box(capstan, dark, 0, 0.332, 0, 0.048, 0.004, 0.048);
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    fastener(capstan, Math.cos(angle) * 0.188, 0.047, Math.sin(angle) * 0.188);
    if (i % 2 === 0) fastener(capstan, Math.cos(angle) * 0.075, 0.334, Math.sin(angle) * 0.075);
  }
  // Shallow vertical grip ribs remain part of the bronze casting.
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    const rib = box(capstan, bronze, Math.sin(angle) * 0.127, 0.195, Math.cos(angle) * 0.127, 0.014, 0.09, 0.013);
    rib.rotation.y = angle;
  }

  for (const side of [-1, 1]) {
    const bollard = new THREE.Group();
    bollard.name = side < 0 ? 'bow-bollard-port' : 'bow-bollard-starboard';
    bollard.position.set(foredeck * 0.65, 0, side * 0.5);
    fittings.add(bollard);
    box(bollard, dark, 0, 0.009, 0, 0.31, 0.018, 0.24);
    box(bollard, steel, 0, 0.03, 0, 0.29, 0.028, 0.22);
    lathe(bollard, 'bollard-pedestal', [[0, 0.044], [0.083, 0.044], [0.09, 0.055], [0.09, 0.075],
      [0.065, 0.09], [0.06, 0.255], [0.075, 0.27], [0, 0.27]], steel);
    const horns = lathe(bollard, 'bollard-horns', [[0, -0.21], [0.027, -0.21], [0.038, -0.196],
      [0.042, -0.165], [0.034, -0.11], [0.03, -0.065], [0.044, 0],
      [0.03, 0.065], [0.034, 0.11], [0.042, 0.165], [0.038, 0.196], [0.027, 0.21], [0, 0.21]], steel);
    horns.position.y = 0.275;
    horns.rotation.z = Math.PI / 2;
    for (const x of [-0.105, 0.105]) for (const z of [-0.072, 0.072]) fastener(bollard, x, 0.047, z);
    for (const sign of [-1, 1]) {
      const brace = box(bollard, steel, sign * 0.069, 0.098, 0, 0.022, 0.115, 0.1);
      brace.rotation.z = sign * -0.43;
    }
    box(bollard, bright, 0, 0.32, 0, 0.1, 0.008, 0.048);
  }
}
