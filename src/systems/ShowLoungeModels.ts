import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { SHOW_STAGE_HEIGHT } from '@/systems/ShowLoungeLayout';

const GOLD = 0xcda65a, VELVET = 0x71314d, INK = 0x252332;

/** Lounge furnishings authored at deck scale, including clearance above the raised stage. */
export class ShowLoungeModels {
  constructor(private readonly a: ThreeAssets) {}

  stage(g: THREE.Group, width: number, depth: number): void {
    g.name = 'show-lounge-stage';
    g.userData.stageSize = { width, depth };
    const a = this.a, back = -depth / 2 + 0.025, front = depth / 2;
    const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, metal = 0) =>
      a.box(g, x, y, z, w, h, d, color, metal);
    box(0, 0.035, 0, width, 0.05, depth, 0x382533);
    box(0, SHOW_STAGE_HEIGHT - 0.004, 0, width - 0.025, 0.008, depth - 0.025, 0x784d3d);
    // Individual walnut boards and a brass apron read as one uninterrupted platform.
    const boards = Math.ceil(width / 0.18);
    for (let i = 0; i < boards; i++) {
      box(-width / 2 + (i + 0.5) * width / boards, SHOW_STAGE_HEIGHT + 0.001, 0,
        width / boards - 0.006, 0.003, depth - 0.03, i % 3 === 0 ? 0x976b4d : 0x80543e);
    }
    box(0, 0.047, front - 0.012, width, 0.012, 0.018, GOLD, 0.65);
    const stepWidth = Math.min(width * 0.6, 1.4);
    box(0, 0.03, front - 0.02, stepWidth, 0.03, 0.12, 0x4d3440);
    box(0, 0.047, front + 0.005, stepWidth, 0.006, 0.075, GOLD, 0.55);

    // Pleated velvet backdrop, pelmet and gathered wing curtains.
    box(0, 0.35, back, width, 0.56, 0.035, 0x331b35);
    const folds = Math.max(6, Math.ceil(width / 0.085));
    for (let i = 0; i < folds; i++) {
      const x = -width / 2 + (i + 0.5) * width / folds;
      a.cylinder(g, x, 0.35, back + 0.025, Math.min(0.075, width / folds), 0.55,
        i % 2 ? 0x55223f : VELVET);
    }
    box(0, 0.63, back + 0.025, width + 0.015, 0.055, 0.095, VELVET);
    box(0, 0.608, back + 0.078, width, 0.008, 0.012, GOLD, 0.5);
    for (const side of [-1, 1]) {
      const wing = side * (width / 2 - 0.075);
      box(wing, 0.35, back + 0.05, 0.11, 0.56, 0.09, 0x8f3e57);
      box(wing, 0.30, back + 0.105, 0.12, 0.018, 0.015, GOLD, 0.6);
      const speakerX = side * (width / 2 - 0.105);
      const speakerZ = Math.min(front - 0.09, back + 0.25);
      box(speakerX, 0.19, speakerZ, 0.13, 0.25, 0.12, INK);
      for (const y of [0.135, 0.23]) {
        const cone = a.cylinder(g, speakerX, y, speakerZ + 0.062, 0.075, 0.009, 0x42434d, 0.2);
        cone.rotation.x = Math.PI / 2;
        a.sphere(g, speakerX, y, speakerZ + 0.068, 0.025, 0x171b27);
      }
    }
    const glow = a.surface('show-lounge/footlights', () => new THREE.MeshStandardMaterial({
      color: 0xffe5a8, emissive: 0xffbb59, emissiveIntensity: 1.1, roughness: 0.35,
    }));
    for (let i = 0; i < Math.max(3, Math.ceil(width / 0.3)); i++) {
      const lights = Math.max(3, Math.ceil(width / 0.3));
      const x = -width * 0.44 + i * width * 0.88 / (lights - 1);
      const lamp = box(x, 0.08, front - 0.04, 0.035, 0.018, 0.025, 0xffe5a8);
      lamp.material = glow;
    }
    // A slim microphone leaves the middle of even the smallest stage usable.
    a.cylinder(g, 0, SHOW_STAGE_HEIGHT + 0.006, Math.min(0.25, front - 0.09), 0.09, 0.012, INK);
    a.cylinder(g, 0, 0.23, Math.min(0.25, front - 0.09), 0.012, 0.32, 0x9b9695, 0.75);
    box(0, 0.397, Math.min(0.25, front - 0.09), 0.027, 0.022, 0.06, INK);

    if (width > 2.5 && depth > 1) {
      const x = -width / 2 + 0.45, z = back + 0.36;
      const piano = new THREE.Group(); piano.name = 'show-lounge-piano'; g.add(piano);
      a.box(piano, x, 0.27, z, 0.5, 0.15, 0.34, INK);
      a.box(piano, x, 0.355, z, 0.53, 0.025, 0.36, 0x352a32);
      a.box(piano, x, 0.28, z + 0.19, 0.44, 0.018, 0.1, 0xf2e7d0);
      for (let i = 0; i < 12; i++) a.box(piano, x - 0.2 + i * 0.036, 0.292, z + 0.17, 0.015, 0.015, 0.055, INK);
      for (const dx of [-0.2, 0.2]) for (const dz of [-0.12, 0.12])
        a.box(piano, x + dx, 0.14, z + dz, 0.025, 0.15, 0.025, INK);
      a.cylinder(piano, x, 0.16, z + 0.38, 0.16, 0.17, VELVET);
    }
  }

  seats(g: THREE.Group): void {
    g.name = 'show-lounge-seating';
    const a = this.a;
    for (const x of [-0.23, 0.23]) for (const z of [-0.22, 0.22]) {
      a.box(g, x, 0.09, z, 0.025, 0.15, 0.025, GOLD, 0.55);
      a.box(g, x, 0.16, z, 0.23, 0.075, 0.22, 0x542840);
      a.box(g, x, 0.205, z - 0.01, 0.21, 0.035, 0.20, VELVET);
      a.box(g, x, 0.29, z + 0.09, 0.23, 0.21, 0.055, VELVET);
      a.box(g, x, 0.386, z + 0.09, 0.235, 0.012, 0.06, GOLD, 0.5);
      for (const side of [-1, 1]) {
        a.box(g, x + side * 0.12, 0.24, z, 0.025, 0.12, 0.18, 0x542840);
        a.box(g, x + side * 0.12, 0.30, z, 0.028, 0.018, 0.19, GOLD, 0.45);
      }
    }
    // Shared drinks table, glass stems and an amber candle between the rows.
    a.cylinder(g, 0, 0.14, 0, 0.025, 0.25, GOLD, 0.6);
    a.cylinder(g, 0, 0.27, 0, 0.17, 0.025, 0x44303f);
    for (const x of [-0.045, 0.045]) {
      a.cylinder(g, x, 0.296, 0, 0.01, 0.035, 0xb7c9cf, 0.3);
      a.cylinder(g, x, 0.32, 0, 0.035, 0.025, 0xbd7785, 0.2);
    }
    a.sphere(g, 0, 0.305, 0.045, 0.025, 0xffd896);
  }
}
