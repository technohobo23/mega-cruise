import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { buildForwardBridge, hasForwardBridge } from '@/systems/ForwardBridge';
import { buildSternBridge } from '@/systems/SternBridge';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { PeopleRenderer, personAppearance } from '@/systems/PeopleRenderer';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

test('every wheelhouse gives the tallest rendered adults headroom and an eye-level windshield', () => {
  const assets = new ThreeAssets(), root = new THREE.Group(), peopleRoot = new THREE.Group();
  const people = new PeopleRenderer(peopleRoot, assets);
  try {
    people.begin();
    people.person({ ...personAppearance('bridge-clearance'), height: 1.03, width: 1.09 },
      'chef', 0, 0, 0, 0, 0, 0, 0);
    people.end();
    const person = new THREE.Box3().setFromObject(peopleRoot);
    const head = peopleRoot.getObjectByName('ship-agent-heads') as THREE.InstancedMesh;
    const headMatrix = new THREE.Matrix4();
    head.getMatrixAt(0, headMatrix);
    const eyeY = headMatrix.elements[13] - deckElevation(0);
    const headY = person.max.y - deckElevation(0);

    for (const vessel of Object.values(VESSEL_CLASSES)) {
      const bridge = vessel.id === 'tiamat'
        ? buildTiamatBridge(root, assets, vessel.baseWidth, vessel.baseHeight, vessel.baseDecks)
        : hasForwardBridge(vessel.id)
          ? buildForwardBridge(root, assets, vessel.baseWidth, vessel.baseHeight, vessel.baseDecks)
          : buildSternBridge(root, assets, vessel.baseHeight, vessel.baseDecks);
      root.updateMatrixWorld(true);
      const roofName = vessel.id === 'tiamat' ? 'tiamat-bridge-roof' : hasForwardBridge(vessel.id) ? 'bridge-roof' : 'stern-bridge-roof-visor';
      const roof = new THREE.Box3().setFromObject(bridge.getObjectByName(roofName)!);
      const clearance = roof.min.y - bridge.position.y;
      expect(clearance, vessel.id).toBeGreaterThan(headY + 0.02);
      expect(clearance, vessel.id).toBeLessThan(headY * 1.3);
      expect(roof.max.y - roof.min.y, vessel.id).toBeLessThan(0.1);
      const cabin = bridge.getObjectByName(vessel.id === 'tiamat' ? 'tiamat-bridge-wheelhouse'
        : hasForwardBridge(vessel.id) ? 'forward-bridge-cabin' : 'stern-bridge-cabin')!;
      const ray = new THREE.Raycaster(new THREE.Vector3(bridge.position.x + 4,
        bridge.position.y + eyeY, bridge.position.z + 0.08), new THREE.Vector3(-1, 0, 0));
      const hit = ray.intersectObject(cabin, true)[0];
      expect(hit, vessel.id).toBeDefined();
      expect(((hit.object as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex(), vessel.id)
        .toBe(vessel.id === 'tiamat' ? 0x142a39 : 0x294d60);
      assets.batch(root);
      const radar = bridge.getObjectByName('bridge-radar-rotor')!;
      const before = radar.rotation.y;
      assets.animate(0.25);
      expect(radar.rotation.y, vessel.id).not.toBe(before);
      assets.clear(root);
    }
  } finally { people.dispose(); assets.clear(root); assets.dispose(); }
});
