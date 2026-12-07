import * as THREE from 'three';
import type { FlagId } from '@/sim/types';
import { registryFlagPixels } from '@/systems/FlagArtwork';
import { ThreeAssets } from '@/systems/ThreeAssets';

function flagMaterial(assets: ThreeAssets, id: FlagId): THREE.MeshStandardMaterial {
  return assets.surface(`registry-flag/${id}`, () => new THREE.MeshStandardMaterial({
    map: assets.dataTexture(registryFlagPixels(id), 256, true),
    side: THREE.DoubleSide, roughness: 0.95, metalness: 0,
  }));
}

/** A roof-mounted staff with a halyard, brass truck, and a pinned, wind-rippled ensign. */
export function buildBridgeFlag(bridge: THREE.Group, assets: ThreeAssets,
  x: number, roofY: number, z: number, scale = 1, id: FlagId = 'domestic'): THREE.Group {
  const pole = new THREE.Group();
  pole.name = 'bridge-flagpole';
  pole.position.set(x, roofY, z);
  pole.scale.setScalar(scale);
  pole.userData.staticBatch = false;
  bridge.add(pole);
  assets.cylinder(pole, 0, 0.025, 0, 0.19, 0.05, 0x667b84, 0.65);
  assets.cylinder(pole, 0, 0.12, 0, 0.09, 0.19, 0xe8ece8, 0.45);
  const staff = new THREE.Mesh(assets.geometry('bridge-flagstaff', () => new THREE.CylinderGeometry(0.018, 0.028, 1.9, 12)),
    assets.material(0xe8ece8, 0.55, 0.35));
  staff.position.y = 0.98;
  staff.castShadow = staff.receiveShadow = true;
  pole.add(staff);
  assets.sphere(pole, 0, 1.955, 0, 0.075, 0xd6b367);
  for (const side of [-1, 1]) assets.cylinder(pole, -0.036, 1.07, side * 0.018, 0.007, 1.58, 0xded4b3);
  assets.box(pole, 0.035, 0.33, 0, 0.075, 0.018, 0.025, 0x667b84, 0.5);
  assets.batch(pole);

  const width = 1.12, height = 0.72;
  const geometry = new THREE.PlaneGeometry(width, height, 24, 10);
  // Positive UV X is the fly, so the design reads correctly from the port side.
  geometry.rotateY(Math.PI);
  geometry.translate(-0.035 - width / 2, 1.76 - height / 2, 0);
  const rest = Float32Array.from(geometry.attributes.position.array);
  const cloth = new THREE.Mesh(geometry, flagMaterial(assets, id));
  cloth.name = 'bridge-registry-flag';
  cloth.userData.ownedGeometry = true;
  cloth.userData.flagId = id;
  cloth.castShadow = cloth.receiveShadow = true;
  pole.add(cloth);
  assets.animateObject(cloth, time => {
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const fly = Math.max(0, Math.min(1, (-rest[i * 3] - 0.035) / width));
      const y = rest[i * 3 + 1];
      position.setY(i, y - 0.055 * fly + Math.sin(time * 3.2 - fly * 5) * 0.018 * fly);
      position.setZ(i, fly * (Math.sin(fly * 7 - time * 4.1 + y * 1.4) * 0.11
        + Math.sin(fly * 13 - time * 6.2) * 0.025));
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  });
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += 0.2;
  return pole;
}

/** Swap only the cloth finish; preserve the pole, animation, and cached hull geometry. */
export function updateBridgeFlag(root: THREE.Object3D, assets: ThreeAssets, id: FlagId): void {
  const cloth = root.getObjectByName('bridge-registry-flag') as THREE.Mesh | undefined;
  if (!cloth || cloth.userData.flagId === id) return;
  cloth.material = flagMaterial(assets, id);
  cloth.userData.flagId = id;
}
