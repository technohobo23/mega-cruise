import { test, expect } from '@playwright/test';
import * as THREE from 'three';
import { CabinMaterials, CabinType } from '@/systems/CabinMaterials';
import { RoomModels } from '@/systems/RoomModels';
import { planRoomProps } from '@/systems/FurnitureOrientation';
import { DECK_CLEAR_HEIGHT, deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

const TYPES: CabinType[] = ['bunk', 'cabin', 'deluxe_cabin', 'staff_cabin'];
const meshes = (root: THREE.Object3D): THREE.Mesh[] => {
  const result: THREE.Mesh[] = [];
  root.traverse(node => { if (node instanceof THREE.Mesh) result.push(node); });
  return result;
};

test('beds retain their mattress and inset plinth while crew bunks use thin top covers', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const type of TYPES) {
      const root = new THREE.Group(); models.build(type, root, 0, 0);
      root.updateMatrixWorld(true);
      for (const bed of root.getObjectsByProperty('name', 'cabin-bed')) {
        const plinth = bed.getObjectByName('cabin-bed-plinth') as THREE.Mesh;
        const mattress = bed.getObjectByName('cabin-bed-mattress') as THREE.Mesh;
        const duvet = bed.getObjectByName('cabin-bed-duvet') as THREE.Mesh;
        for (const [mesh, height] of [[plinth, 0.075], [mattress, 0.08]] as const) {
          mesh.geometry.computeBoundingBox();
          expect(mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).y).toBeCloseTo(height);
        }
        duvet.geometry.computeBoundingBox();
        const coverHeight = duvet.geometry.boundingBox!.getSize(new THREE.Vector3()).y;
        if (type === 'staff_cabin') expect(coverHeight).toBeLessThan(0.02);
        else expect(coverHeight).toBeGreaterThan(0.067);
        expect((plinth.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x263234);
        expect(meshes(bed).some(mesh => (mesh.material as THREE.Material).name.includes('/wood'))).toBe(false);
        expect(bed.children).toHaveLength(2);
        expect(bed.getObjectByName('cabin-bed-support')).toBeUndefined();
      }
      assets.clear(root);
    }
  } finally { assets.dispose(); }
});

test('randomized crew bunk stamps retain the original detailed beds and integrated lockers', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const variant of ['default', 'crew_bunk'] as const) {
      const root = new THREE.Group();
      models.build('staff_cabin', root, 0, 0, 0, variant);
      expect(root.getObjectsByProperty('name', 'cabin-bed')).toHaveLength(2);
      const locker = meshes(root).find(mesh =>
        mesh.position.distanceTo(new THREE.Vector3(0.304, 0.362, -0.213)) < 0.00001
      );
      expect(locker, `${variant} must use the historical compact locker model`).toBeDefined();
      locker!.geometry.computeBoundingBox();
      const size = locker!.geometry.boundingBox!.getSize(new THREE.Vector3()).toArray();
      [0.235, 0.63, 0.3].forEach((expected, i) => expect(size[i]).toBeCloseTo(expected, 5));
      assets.clear(root);
    }
  } finally { assets.dispose(); }
});

test('bunk posts, mattress supports and ladder form one connected frame at every rotation', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const rotation of [0, 1, 2, 3] as const) {
      const root = new THREE.Group();
      models.build('staff_cabin', root, 0, 0, rotation, 'crew_bunk');
      const frame = root.getObjectByName('crew-bunk-frame');
      expect(frame).toBeDefined();
      root.updateMatrixWorld(true);
      const members = meshes(frame!);
      expect(members.filter(mesh => mesh.name === 'bunk-corner-post')).toHaveLength(4);
      expect(members.filter(mesh => mesh.name === 'bunk-ladder-rung')).toHaveLength(6);
      const bounds = members.map(mesh => new THREE.Box3().setFromObject(mesh, true));
      const connected = new Set([0]);
      for (let expanded = true; expanded;) {
        expanded = false;
        bounds.forEach((box, index) => {
          if (!connected.has(index) && [...connected].some(other => box.intersectsBox(bounds[other]))) {
            connected.add(index);
            expanded = true;
          }
        });
      }
      expect(members.filter((_, index) => !connected.has(index)).map(mesh => mesh.name)).toEqual([]);
      for (const platform of root.getObjectsByProperty('name', 'cabin-bed-plinth')) {
        const platformBounds = new THREE.Box3().setFromObject(platform, true);
        expect(members.some((member, index) => member.name.endsWith('-slat') && platformBounds.intersectsBox(bounds[index]))).toBe(true);
      }
      assets.clear(root);
    }
  } finally { assets.dispose(); }
});

test('the randomized crew plan builds the reference desk, lounge and bunk furniture', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets), root = new THREE.Group();
  const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }];
  try {
    for (const slot of planRoomProps('staff_cabin', cells, () => [], 'crew-reference')) {
      if (slot.moduleIndex && slot.moduleIndex > 0) {
        models.buildCabinAnnex('staff_cabin', root, slot.cell.x, slot.cell.y, slot.rotation, slot.moduleIndex);
      } else models.build('staff_cabin', root, slot.cell.x, slot.cell.y, slot.rotation, slot.variant);
    }
    expect(root.getObjectsByProperty('name', 'cabin-bed')).toHaveLength(2);
    expect(root.getObjectByName('cabin-vanity-staff_cabin')).toBeDefined();
    expect(root.getObjectByName('cabin-lounge-staff_cabin')).toBeDefined();
    const materials = meshes(root).map(mesh => (mesh.material as THREE.Material).name);
    expect(materials.some(name => name.includes('cabin/coastal-art'))).toBe(true);
    expect(materials.some(name => name.includes('cabin/mirror'))).toBe(true);
  } finally { assets.clear(root); assets.dispose(); }
});

test('cabin beds, vanities and lounges stay within one cell and below every ceiling after rotation', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets);
  try {
    for (const type of TYPES) for (const rotation of [0, 1, 2, 3] as const) for (const module of [0, 1, 2]) {
      const parent = new THREE.Group();
      parent.position.y = deckElevation(3);
      if (module === 0) models.build(type, parent, 2, 4, rotation);
      else models.buildCabinAnnex(type, parent, 2, 4, rotation, module);
      const bounds = new THREE.Box3().setFromObject(parent);
      expect(bounds.min.x).toBeGreaterThan(1.5);
      expect(bounds.max.x).toBeLessThan(2.5);
      expect(bounds.min.z).toBeGreaterThan(3.5);
      expect(bounds.max.z).toBeLessThan(4.5);
      expect(bounds.min.y).toBeGreaterThan(deckElevation(3) + 0.018);
      expect(bounds.max.y).toBeLessThan(deckElevation(3) + DECK_CLEAR_HEIGHT - 0.019);
      expect(parent.children[0].position.toArray()).toEqual([2, 0, 4]);
      assets.clear(parent);
    }
  } finally { assets.dispose(); }
});

test('cabin surface color is sRGB while relief and roughness stay linear and share across fleet instances', () => {
  const assets = new ThreeAssets(), first = new CabinMaterials(assets), second = new CabinMaterials(assets);
  try {
    for (const surface of ['wood', 'linen', 'stone', 'carpet', 'planks'] as const) {
      const material = first.finish(surface, 0x53776a);
      expect(second.finish(surface, 0x53776a)).toBe(material);
      expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(material.bumpMap!.colorSpace).toBe(THREE.NoColorSpace);
      expect(material.roughnessMap!.colorSpace).toBe(THREE.NoColorSpace);
      expect(material.map!.generateMipmaps).toBe(true);
      expect(material.map!.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      const other = second.finish(surface, 0xb7ad95);
      expect(other.map).toBe(material.map);
      expect(other.bumpMap).toBe(material.bumpMap);
      expect(other.roughnessMap).toBe(material.roughnessMap);
    }
    for (const type of TYPES) expect(second.floor(type)).toBe(first.floor(type));
  } finally { assets.dispose(); }
});

test('static batching preserves transformed geometry and skips parametric reconstruction', () => {
  const assets = new ThreeAssets(), group = new THREE.Group(), nested = new THREE.Group();
  group.position.set(10, 3, -4); group.rotation.y = 0.4;
  nested.position.set(2, 1, 3); nested.rotation.y = -0.7; group.add(nested);
  assets.box(nested, 1, 0.5, 2, 2, 1, 3, 0xaabbcc);
  assets.box(nested, -1, 1, -2, 1, 2, 0.5, 0xaabbcc);
  const expectedBounds = new THREE.Box3().setFromObject(group, true);
  const expectedVertices = assets.boxGeometry.getAttribute('position').count * 2;
  const clone = assets.boxGeometry.clone;
  assets.boxGeometry.clone = () => { throw new Error('Regenerated parametric geometry'); };
  try {
    assets.batch(group);
    const result = meshes(group);
    expect(result).toHaveLength(1);
    expect(result[0].geometry.getAttribute('position').count).toBe(expectedVertices);
    expect(result[0].material).toBe(assets.material(0xaabbcc));
    const actual = new THREE.Box3().setFromObject(group, true);
    for (const bound of ['min', 'max'] as const) actual[bound].toArray().forEach((value, i) =>
      expect(value).toBeCloseTo(expectedBounds[bound].toArray()[i], 5));
  } finally {
    assets.boxGeometry.clone = clone; assets.clear(group); assets.dispose();
  }
});

test('a hundred detailed cabins batch into a fixed material budget and release only owned geometry on rebuild', () => {
  const assets = new ThreeAssets(), models = new RoomModels(assets), group = new THREE.Group();
  const materials = new Set<THREE.Material>(), geometry = new Set<THREE.BufferGeometry>(), textures = new Set<THREE.Texture>();
  let disposedMaterials = 0, disposedGeometry = 0, disposedTextures = 0;
  try {
    for (let i = 0; i < 100; i++) models.build(TYPES[i % TYPES.length], group, i % 10, Math.floor(i / 10));
    let triangles = 0;
    for (const mesh of meshes(group)) {
      geometry.add(mesh.geometry); materials.add(mesh.material as THREE.Material);
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
    }
    expect(triangles).toBeLessThan(1_600_000);
    for (const material of materials) {
      material.addEventListener('dispose', () => disposedMaterials++);
      const pbr = material as THREE.MeshStandardMaterial;
      for (const texture of [pbr.map, pbr.bumpMap, pbr.roughnessMap]) if (texture) textures.add(texture);
    }
    for (const texture of textures) texture.addEventListener('dispose', () => disposedTextures++);
    for (const source of geometry) source.addEventListener('dispose', () => disposedGeometry++);
    assets.batch(group);
    expect(meshes(group).length).toBeLessThanOrEqual(32);
    let batchedTriangles = 0;
    for (const mesh of meshes(group)) {
      batchedTriangles += mesh.geometry.getAttribute('position').count / 3;
      expect(Array.from(mesh.geometry.getAttribute('normal').array).every(Number.isFinite)).toBe(true);
      expect(mesh.castShadow).toBe(!(mesh.material as THREE.Material).transparent);
    }
    expect(batchedTriangles).toBe(triangles);
    assets.clear(group);
    expect(disposedMaterials).toBe(0);
    expect(disposedGeometry).toBe(0);
    expect(disposedTextures).toBe(0);
  } finally { assets.clear(group); assets.dispose(); }
  expect(disposedMaterials).toBe(materials.size);
  expect(disposedGeometry).toBe(geometry.size);
  expect(disposedTextures).toBe(textures.size);
});
