import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** Shaded circular lounge chairs and end tables, shared by previews and fleet exteriors. */
export class CabanaModels {
  constructor(private readonly assets: ThreeAssets) {}

  build(parent: THREE.Group): void {
    const cabana = new THREE.Group(); cabana.name = 'cabana-tile'; parent.add(cabana);
    const timber = this.assets.material(0x997044, 0, 0.8);
    const linen = this.assets.surface('cabana/linen', () => new THREE.MeshStandardMaterial({
      color: 0xf4e9d2, roughness: 0.96,
    }));
    const cushion = this.assets.surface('cabana/cushion', () => new THREE.MeshStandardMaterial({
      color: 0x55a7a5, roughness: 0.9,
    }));
    const box = (name: string, x: number, y: number, z: number, w: number, h: number, d: number,
      material: THREE.Material = timber) => {
      const mesh = this.assets.box(cabana, x, y, z, w, h, d, 0x997044);
      mesh.name = name; mesh.material = material; return mesh;
    };

    // The open front and tied curtains keep the seating visible from the deck.
    for (const x of [-0.39, 0.39]) for (const z of [-0.36, 0.36]) {
      box('cabana-post', x, 0.37, z, 0.035, 0.74, 0.035);
      box('cabana-curtain', x - Math.sign(x) * 0.035, 0.43, z, 0.065, 0.55, 0.055, linen);
      box('cabana-curtain-tie', x - Math.sign(x) * 0.035, 0.32, z, 0.07, 0.018, 0.06, cushion);
    }
    for (const z of [-0.36, 0.36]) box('cabana-frame', 0, 0.735, z, 0.84, 0.035, 0.035);
    for (const x of [-0.39, 0.39]) box('cabana-frame', x, 0.735, 0, 0.035, 0.035, 0.75);
    // A shallow pitched canvas roof, with a small overhang on all four sides.
    for (const side of [-1, 1]) {
      const roof = box('cabana-canopy', side * 0.225, 0.782, 0, 0.46, 0.025, 0.86, linen);
      roof.rotation.z = -side * 0.14;
    }
    box('cabana-roof-ridge', 0, 0.816, 0, 0.025, 0.022, 0.86, linen);

    const cylinder = (parent: THREE.Group, name: string, y: number, diameter: number, height: number,
      material: THREE.Material = timber) => {
      const mesh = this.assets.cylinder(parent, 0, y, 0, diameter, height, 0x997044);
      mesh.name = name; mesh.material = material; return mesh;
    };
    const chairBack = this.assets.geometry('cabana/round-chair-back', () => {
      // An open circular back wraps around the cushion to form both armrests.
      const shape = new THREE.Shape(), start = -Math.PI * 0.18, end = Math.PI * 1.18;
      shape.absarc(0, 0, 0.142, start, end, false);
      shape.absarc(0, 0, 0.123, end, start, true);
      shape.closePath();
      return new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: true,
        bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, steps: 1, curveSegments: 16 })
        .rotateX(-Math.PI / 2);
    });
    // Three round chairs face one another, with a small table between each side pair.
    for (const angle of [-Math.PI / 2, Math.PI / 6, Math.PI * 5 / 6]) {
      const chair = new THREE.Group(); chair.name = 'cabana-round-chair';
      chair.position.set(Math.cos(angle) * 0.23, 0, Math.sin(angle) * 0.23);
      chair.rotation.y = Math.atan2(-chair.position.x, -chair.position.z); cabana.add(chair);
      cylinder(chair, 'cabana-chair-foot', 0.015, 0.18, 0.03);
      cylinder(chair, 'cabana-chair-pedestal', 0.08, 0.12, 0.13);
      cylinder(chair, 'cabana-chair-seat', 0.15, 0.26, 0.045);
      const seat = this.assets.sphere(chair, 0, 0.19, 0, 1, 0x55a7a5);
      seat.name = 'cabana-chair-cushion'; seat.scale.set(0.24, 0.065, 0.24); seat.material = cushion;
      const back = new THREE.Mesh(chairBack, timber); back.name = 'cabana-chair-back';
      back.position.y = 0.16; back.castShadow = back.receiveShadow = true; chair.add(back);
    }
    for (const side of [-1, 1]) {
      const table = new THREE.Group(); table.name = 'cabana-end-table';
      table.position.set(side * 0.235, 0, -0.12); cabana.add(table);
      cylinder(table, 'cabana-table-foot', 0.015, 0.1, 0.03);
      cylinder(table, 'cabana-table-pedestal', 0.115, 0.035, 0.2);
      cylinder(table, 'cabana-table-top', 0.225, 0.145, 0.025, linen);
    }
  }
}
