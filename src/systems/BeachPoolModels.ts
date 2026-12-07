import * as THREE from 'three';
import type { PlacementRotation } from '@/sim/types';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { beachPoolShape, beachSurfaces } from '@/systems/BeachPoolGeometry';
import { beachOverflowMaterial, beachSandMaterial, beachWaterMaterial } from '@/systems/TiamatBeachMaterials';
import { BEACH_DECK_Y, BEACH_OFFSET_X, BEACH_WATER_Y, beachTransform } from '@/systems/BeachPoolLayout';

/** The Tiamat's actual beach basin on a low, self-contained terrace with a dry stair entry. */
export class BeachPoolModels {
  constructor(private readonly assets: ThreeAssets) {}

  buildZone(parent: THREE.Group, cells: readonly { x: number; y: number }[], rotation: PlacementRotation): void {
    if (!cells.length) return;
    const t = beachTransform({ cells: [...cells], rotation }), root = new THREE.Group();
    root.name = 'beach-pool'; root.position.set(t.x, 0, t.z); root.rotation.y = t.angle;
    root.userData.staticBatch = false;
    parent.add(root); root.updateWorldMatrix(true, false);
    const waterline = root.getWorldPosition(new THREE.Vector3()).y + BEACH_WATER_Y;
    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
      const object = new THREE.Mesh(geometry, material); object.name = name;
      object.userData.ownedGeometry = true; object.receiveShadow = true; object.castShadow = !material.transparent;
      if (material.userData.oceanCapture === false) object.userData.oceanCapture = false;
      object.renderOrder = material.userData.renderOrder ?? 0;
      root.add(object); return object;
    };
    const shape = new THREE.Shape();
    shape.moveTo(-2.45, 1.95); shape.lineTo(1.67, 1.95); shape.lineTo(1.67, -1.95); shape.lineTo(-2.45, -1.95); shape.closePath();
    const hole = beachPoolShape(0, 2).getPoints(32).map(p => new THREE.Vector2(p.x + BEACH_OFFSET_X, p.y));
    shape.holes.push(new THREE.Path(hole.reverse()));
    const platform = new THREE.ExtrudeGeometry(shape, { depth: BEACH_DECK_Y - 0.02, bevelEnabled: false });
    platform.rotateX(-Math.PI / 2).translate(0, 0.02, 0);
    mesh(platform, this.assets.material(0xefdfbb, 0, 0.7), 'beach-pool-terrace');
    const surfaces = beachSurfaces(0, 2, BEACH_DECK_Y, BEACH_WATER_Y);
    surfaces.sand.translate(BEACH_OFFSET_X, 0, 0); surfaces.water.translate(BEACH_OFFSET_X, 0, 0);
    mesh(surfaces.sand, beachSandMaterial(this.assets, waterline), 'beach-pool-sand');
    mesh(surfaces.water, beachWaterMaterial(this.assets, waterline), 'beach-pool-water');
    const glass = this.assets.surface('tiamat-stern-glass', () => new THREE.MeshPhysicalMaterial({
      color: 0x355865, metalness: 0.35, roughness: 0.19, transparent: true, opacity: 0.72,
      depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.8,
    }));
    const panel = (x: number, z: number, width: number, height: number, angle: number, material: THREE.Material, name: string) => {
      const geometry = new THREE.PlaneGeometry(width, height);
      geometry.rotateY(angle).translate(x, 0.031 + height / 2, z);
      return mesh(geometry, material, name);
    };
    panel(-2.35, 0, 3.6, 0.183, Math.PI / 2, glass, 'beach-pool-glass-edge');
    for (const side of [-1, 1]) panel(-1.28, side * 1.8, 2.14, 0.183, 0, glass, 'beach-pool-glass-edge');
    panel(-2.375, 0, 3.6, 0.189, Math.PI / 2, beachOverflowMaterial(this.assets), 'beach-pool-overflow');
    for (let step = 0; step < 3; step++) {
      const height = (step + 1) * (BEACH_DECK_Y - 0.02) / 3;
      const tread = this.assets.box(root, 2.32 - step * 0.26, 0.02 + height / 2, 0, 0.26, height, 0.9, 0xefdfbb);
      tread.name = 'beach-pool-entry-step';
    }
  }
}
