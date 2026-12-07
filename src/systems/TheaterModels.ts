import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { SHOW_STAGE_HEIGHT } from '@/systems/ShowLoungeLayout';
import { TheaterMaterials } from '@/systems/TheaterMaterials';

/** One proscenium and an expanding auditorium, authored at the existing deck scale. */
export class TheaterModels {
  private readonly m: TheaterMaterials;
  constructor(private readonly a: ThreeAssets) { this.m = new TheaterMaterials(a); }

  private box(g: THREE.Object3D, name: string, x: number, y: number, z: number,
    w: number, h: number, d: number, material: THREE.Material, radius = 0.004): THREE.Mesh {
    const geometry = this.a.geometry(`theater/box/${w}/${h}/${d}/${radius}`, () =>
      new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 2, h / 2, d / 2)));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name; mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh); return mesh;
  }

  private cylinder(g: THREE.Object3D, name: string, x: number, y: number, z: number,
    diameter: number, height: number, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(this.a.geometry('theater/cylinder', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 24)), material);
    mesh.name = name; mesh.position.set(x, y, z); mesh.scale.set(diameter, height, diameter);
    mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); return mesh;
  }

  stage(g: THREE.Group, width: number, depth: number, area: number): void {
    const tier = area >= 25 ? 'grand' : area >= 9 ? 'concert' : 'recital';
    g.name = 'grand-theater-stage'; g.userData.theaterTier = tier;
    g.userData.stageSize = { width, depth };
    const m = this.m, back = -depth / 2 + 0.035, front = depth / 2;
    this.box(g, 'stage-foundation', 0, 0.035, 0, width, 0.05, depth, m.shell);
    this.box(g, 'stage-walnut-floor', 0, SHOW_STAGE_HEIGHT - 0.006, 0, width - 0.02, 0.012, depth - 0.02, m.wood);
    const boards = Math.max(3, Math.ceil(width / 0.18));
    for (let i = 1; i < boards; i++) this.box(g, 'stage-board-joint', -width / 2 + i * width / boards,
      SHOW_STAGE_HEIGHT + 0.0005, 0, 0.002, 0.001, depth - 0.025, m.velvetShade, 0);
    this.box(g, 'stage-brass-apron', 0, 0.045, front - 0.008, width, 0.018, 0.016, m.brass);
    const stepWidth = Math.min(width * 0.52, 1.2);
    this.box(g, 'stage-step', 0, 0.032, front + 0.015, stepWidth, 0.025, 0.075, m.velvetShade);
    this.box(g, 'stage-step-nosing', 0, 0.046, front + 0.041, stepWidth, 0.005, 0.014, m.brass);

    this.box(g, 'stage-blackout', 0, 0.348, back, width - 0.02, 0.55, 0.018, m.black);
    const wing = Math.min(0.23, width * 0.18), folds = Math.max(3, Math.ceil(wing / 0.035));
    for (const side of [-1, 1]) {
      const x = side * (width / 2 - wing / 2 - 0.012);
      this.box(g, 'proscenium-column', side * (width / 2 - 0.018), 0.35, back + 0.025,
        0.032, 0.57, 0.062, m.brass);
      this.box(g, 'velvet-wing', x, 0.342, back + 0.055, wing, 0.54, 0.065, m.velvetShade);
      for (let i = 0; i < folds; i++) this.cylinder(g, 'curtain-pleat', x - wing / 2 + (i + 0.5) * wing / folds,
        0.342, back + 0.09, wing / folds * 1.1, 0.53, i % 2 ? m.velvetShade : m.velvet);
      this.box(g, 'curtain-tieback', x, 0.235, back + 0.112, wing + 0.015, 0.012, 0.016, m.brass);
      this.box(g, 'column-base', side * (width / 2 - 0.03), 0.087, back + 0.04, 0.06, 0.04, 0.085, m.brass);
      if (tier !== 'recital') {
        const speakerX = side * (width / 2 - 0.1), z = back + 0.22;
        this.box(g, 'theater-speaker', speakerX, 0.17, z, 0.125, 0.21, 0.115, m.shell);
        for (const y of [0.125, 0.205]) {
          const cone = this.cylinder(g, 'speaker-cone', speakerX, y, z + 0.06, 0.074, 0.008, m.black);
          cone.rotation.x = Math.PI / 2;
          const rim = this.cylinder(g, 'speaker-dome', speakerX, y, z + 0.066, 0.025, 0.009, m.brass);
          rim.rotation.x = Math.PI / 2;
        }
      }
    }
    this.box(g, 'proscenium-cornice', 0, 0.628, back + 0.055, width, 0.055, 0.13, m.velvet);
    for (const y of [0.607, 0.652]) this.box(g, 'cornice-gold-moulding', 0, y, back + 0.123,
      width, 0.009, 0.016, m.brass);
    const swags = Math.max(1, Math.ceil(width / 0.65));
    for (let i = 0; i < swags; i++) {
      const x = -width / 2 + (i + 0.5) * width / swags;
      const swag = this.box(g, 'curtain-swag', x, 0.587, back + 0.095,
        width / swags * 0.97, 0.045, 0.055, m.velvetShade, 0.02);
      swag.rotation.z = i % 2 ? 0.035 : -0.035;
    }
    const lights = Math.max(3, Math.ceil(width / 0.24));
    for (let i = 0; i < lights; i++) {
      const x = -width * 0.44 + i * width * 0.88 / (lights - 1);
      this.box(g, 'footlight-housing', x, 0.08, front - 0.035, 0.048, 0.024, 0.036, m.shell);
      this.box(g, 'theater-footlight', x, 0.094, front - 0.035, 0.031, 0.004, 0.021, m.light());
    }
    const micZ = Math.min(0.15, front - 0.13);
    this.cylinder(g, 'microphone-base', 0, SHOW_STAGE_HEIGHT + 0.007, micZ, 0.083, 0.012, m.shell);
    this.cylinder(g, 'microphone-stand', 0, 0.224, micZ, 0.009, 0.304, m.brass);
    const mic = this.cylinder(g, 'microphone', 0, 0.383, micZ, 0.02, 0.06, m.shell);
    mic.rotation.x = Math.PI / 2;

    if (tier !== 'recital') {
      // Emissive fixtures batch with furniture instead of adding per-room lights.
      const count = Math.max(2, Math.ceil(width / 0.7));
      this.box(g, 'lighting-bridge', 0, 0.639, front - 0.08, width - 0.08, 0.018, 0.025, m.shell);
      for (let i = 0; i < count; i++) {
        const x = -width * 0.37 + i * width * 0.74 / (count - 1);
        const lamp = this.cylinder(g, 'stage-spotlight', x, 0.6, front - 0.08, 0.065, 0.075, m.shell);
        lamp.rotation.x = -0.45;
        const lens = this.cylinder(g, 'spotlight-lens', x, 0.565, front - 0.063, 0.052, 0.006, m.light(i % 2 === 0));
        lens.rotation.x = -0.45;
      }
      const stars = Math.max(5, Math.ceil(width * 6));
      for (let i = 0; i < stars; i++) this.box(g, 'star-cloth-light',
        ((i * 0.61803398875) % 1 - 0.5) * (width - wing * 2.3),
        0.16 + ((i * 0.381966) % 1) * 0.38, back + 0.012, 0.007, 0.007, 0.003, m.light(true), 0);
    }
    if (tier === 'grand' && width >= 3.1 && depth >= 0.8) {
      this.piano(g, -width / 2 + 0.55, back + 0.3);
      this.drums(g, width / 2 - 0.52, back + 0.3);
    }
  }

  private piano(parent: THREE.Group, x: number, z: number): void {
    const g = new THREE.Group(); g.name = 'theater-grand-piano'; g.position.set(x, SHOW_STAGE_HEIGHT, z); parent.add(g);
    const m = this.m;
    this.box(g, 'piano-body', 0, 0.19, -0.02, 0.46, 0.11, 0.32, m.lacquer, 0.035);
    this.box(g, 'piano-tail', -0.06, 0.19, -0.18, 0.34, 0.11, 0.18, m.lacquer, 0.07);
    const lid = this.box(g, 'piano-open-lid', 0, 0.292, -0.08, 0.47, 0.014, 0.44, m.lacquer);
    lid.rotation.z = -0.22;
    this.cylinder(g, 'piano-lid-prop', 0.17, 0.253, 0.02, 0.008, 0.1, m.brass);
    this.box(g, 'piano-keybed', 0, 0.183, 0.18, 0.44, 0.035, 0.11, m.lacquer);
    for (let i = 0; i < 14; i++) {
      const px = -0.194 + i * 0.03;
      this.box(g, 'piano-ivory-key', px, 0.208, 0.18, 0.028, 0.012, 0.09, m.ivory, 0.001);
      if (![2, 6].includes(i % 7)) this.box(g, 'piano-black-key', px + 0.015, 0.219, 0.16,
        0.016, 0.012, 0.048, m.black, 0.001);
    }
    for (const [px, pz] of [[-0.18, 0.09], [0.18, 0.09], [-0.06, -0.22]])
      this.cylinder(g, 'piano-leg', px, 0.076, pz, 0.026, 0.15, m.lacquer);
    this.box(g, 'piano-bench', 0, 0.096, 0.32, 0.26, 0.04, 0.13, m.velvet);
    for (const px of [-0.1, 0.1]) this.box(g, 'bench-leg', px, 0.04, 0.32, 0.018, 0.08, 0.08, m.lacquer);
  }

  private drums(parent: THREE.Group, x: number, z: number): void {
    const g = new THREE.Group(); g.name = 'theater-drum-kit'; g.position.set(x, SHOW_STAGE_HEIGHT, z); parent.add(g);
    const m = this.m;
    const bass = this.cylinder(g, 'bass-drum', 0, 0.115, 0.06, 0.22, 0.15, m.velvet);
    bass.rotation.x = Math.PI / 2;
    const head = this.cylinder(g, 'bass-drum-head', 0, 0.115, 0.14, 0.207, 0.007, m.ivory);
    head.rotation.x = Math.PI / 2;
    for (const px of [-0.12, 0.12]) {
      this.cylinder(g, 'tom-shell', px, 0.225, -0.02, 0.125, 0.09, m.velvet);
      this.cylinder(g, 'tom-rim', px, 0.272, -0.02, 0.132, 0.009, m.brass);
      this.cylinder(g, 'tom-head', px, 0.278, -0.02, 0.115, 0.005, m.ivory);
    }
    for (const side of [-1, 1]) {
      this.cylinder(g, 'cymbal-stand', side * 0.22, 0.15, -0.07, 0.009, 0.3, m.brass);
      this.cylinder(g, 'cymbal', side * 0.22, 0.307, -0.07, 0.19, 0.006, m.brass);
      for (const dx of [-0.055, 0.055]) this.box(g, 'cymbal-foot', side * 0.22 + dx, 0.013,
        -0.07, 0.11, 0.012, 0.013, m.shell);
    }
    this.cylinder(g, 'drum-stool', 0, 0.12, -0.19, 0.12, 0.035, m.velvetShade);
  }

  seats(g: THREE.Group): void {
    g.name = 'grand-theater-seating';
    const m = this.m;
    for (const x of [-0.21, 0.21]) for (const z of [-0.22, 0.22]) {
      const chair = new THREE.Group(); chair.name = 'theater-audience-chair'; chair.position.set(x, 0, z); g.add(chair);
      this.box(chair, 'chair-floor-foot', 0, 0.033, 0.025, 0.17, 0.024, 0.17, m.shell);
      this.box(chair, 'chair-pedestal', 0, 0.092, 0.025, 0.038, 0.11, 0.06, m.shell);
      this.box(chair, 'chair-seat-piping', 0, 0.158, 0, 0.23, 0.047, 0.236, m.brass, 0.014);
      this.box(chair, 'chair-velvet-cushion', 0, 0.175, -0.003, 0.223, 0.048, 0.228, m.velvet, 0.022);
      const back = new THREE.Group(); back.name = 'chair-reclined-back'; back.position.set(0, 0.27, 0.095);
      back.rotation.x = 0.1; chair.add(back);
      this.box(back, 'chair-back-shell', 0, 0, 0.013, 0.237, 0.235, 0.035, m.shell, 0.022);
      this.box(back, 'chair-back-piping', 0, 0.006, -0.008, 0.228, 0.223, 0.025, m.brass, 0.02);
      this.box(back, 'chair-back-velvet', 0, 0.005, -0.022, 0.215, 0.21, 0.028, m.velvet, 0.02);
      for (const side of [-1, 1]) {
        this.box(chair, 'chair-arm-support', side * 0.125, 0.202, 0.015, 0.018, 0.13, 0.15, m.shell);
        this.box(chair, 'chair-padded-armrest', side * 0.125, 0.272, 0.005, 0.035, 0.022, 0.2, m.velvetShade, 0.009);
        this.cylinder(chair, 'chair-cupholder', side * 0.125, 0.285, -0.055, 0.025, 0.006, m.brass);
      }
    }
    for (const x of [-0.37, 0.37]) this.box(g, 'auditorium-aisle-light', x, 0.027, 0,
      0.014, 0.005, 0.07, m.light());
  }
}
