import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MedicalBayMaterials } from '@/systems/MedicalBayMaterials';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** A compact marine treatment station, with clear access at the foot and right side of the bed. */
export class MedicalBayModels {
  private readonly m: MedicalBayMaterials;
  constructor(private readonly a: ThreeAssets) { this.m = new MedicalBayMaterials(a); }

  build(g: THREE.Group): void {
    g.name = 'medical-treatment-station';
    this.bed(g);
    this.instruments(g);
    this.ivStand(g);
    this.headwall(g);
  }

  /** A complete working desk occupies its own square, separate from the treatment beds. */
  buildNurseStation(g: THREE.Group): void {
    g.name = 'medical-nurse-station';
    const { m } = this;
    const desk = new THREE.Group(); desk.name = 'medical-nursing-desk'; g.add(desk);
    // Pedestal drawers and an open knee space beneath a solid-surface worktop.
    this.box(desk, -0.3, 0.063, -0.19, 0.231, 0.079, 0.305, m.dark);
    this.box(desk, -0.3, 0.211, -0.19, 0.25, 0.25, 0.32, m.enamel);
    this.box(desk, 0.415, 0.19, -0.19, 0.031, 0.33, 0.32, m.enamel);
    this.box(desk, 0, 0.3, -0.353, 0.858, 0.071, 0.027, m.teal);
    this.box(desk, 0, 0.358, -0.19, 0.902, 0.036, 0.379, m.enamel, 0.012);
    this.box(desk, 0, 0.334, -0.006, 0.864, 0.024, 0.014, m.teal, 0.004);
    for (const y of [0.139, 0.218, 0.297]) {
      this.box(desk, -0.3, y, -0.023, 0.225, 0.07, 0.017, m.teal, 0.004);
      this.box(desk, -0.3, y + 0.016, -0.011, 0.079, 0.009, 0.015, m.steel, 0.003);
    }
    // Red identification cross on the exposed end of the desk.
    this.box(desk, -0.43, 0.222, -0.19, 0.008, 0.034, 0.109, m.red, 0.003);
    this.box(desk, -0.43, 0.222, -0.19, 0.008, 0.109, 0.034, m.red, 0.003);
    this.box(desk, -0.3, 0.224, -0.011, 0.085, 0.025, 0.006, m.red, 0.002);
    this.box(desk, -0.3, 0.224, -0.011, 0.025, 0.085, 0.006, m.red, 0.002);

    const computer = new THREE.Group(); computer.name = 'medical-nursing-computer';
    computer.position.set(0.065, 0, -0.244); desk.add(computer);
    this.box(computer, 0, 0.386, 0, 0.135, 0.018, 0.094, m.dark);
    this.cylinder(computer, 0, 0.424, -0.013, 0.024, 0.07, m.steel);
    this.box(computer, 0, 0.539, -0.013, 0.328, 0.206, 0.03, m.dark, 0.01);
    this.box(computer, 0, 0.54, 0.004, 0.309, 0.186, 0.008, m.enamel, 0.005);
    this.panel(computer, 0, 0.54, 0.0085, 0.288, 0.165, m.workstation).name = 'medical-nursing-screen';
    this.box(desk, 0.059, 0.385, -0.077, 0.245, 0.013, 0.073, m.dark, 0.005);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 10; col++) {
      this.box(desk, -0.039 + col * 0.0215, 0.393, -0.099 + row * 0.018,
        0.017, 0.004, 0.012, m.enamel, 0.001);
    }
    this.box(desk, 0.255, 0.379, -0.08, 0.081, 0.004, 0.094, m.teal, 0.002);
    this.box(desk, 0.255, 0.389, -0.082, 0.03, 0.017, 0.046, m.enamel, 0.007);
    // Paper charts, a pen holder and capped sanitiser give the desk a working scale.
    this.box(desk, -0.292, 0.381, -0.132, 0.131, 0.009, 0.182, m.teal, 0.003);
    this.box(desk, -0.292, 0.387, -0.125, 0.114, 0.003, 0.153, m.linen, 0);
    this.box(desk, -0.292, 0.393, -0.213, 0.048, 0.007, 0.022, m.steel, 0.002);
    for (let line = 0; line < 5; line++) this.box(desk, -0.292, 0.389, -0.166 + line * 0.02,
      line === 0 ? 0.063 : 0.088, 0.001, 0.003, m.teal, 0);
    this.cylinder(desk, 0.349, 0.404, -0.306, 0.043, 0.052, m.teal);
    for (let pen = 0; pen < 3; pen++) this.cylinder(desk, 0.337 + pen * 0.012, 0.442, -0.306, 0.005, 0.054, m.dark);
    this.box(desk, -0.364, 0.415, -0.3, 0.035, 0.079, 0.038, m.fluid, 0.007);
    this.box(desk, -0.357, 0.461, -0.3, 0.04, 0.012, 0.017, m.enamel, 0.004);

    const chair = new THREE.Group(); chair.name = 'medical-nurse-chair'; chair.position.set(0.11, 0, 0.205); g.add(chair);
    this.cylinder(chair, 0, 0.129, 0, 0.028, 0.184, m.steel);
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 2 / 5, x = Math.cos(angle) * 0.125, z = Math.sin(angle) * 0.125;
      this.rod(chair, [0, 0.053, 0], [x, 0.031, z], 0.012, m.steel);
      this.cylinder(chair, x, 0.027, z, 0.027, 0.027, m.rubber);
    }
    this.box(chair, 0, 0.23, 0, 0.22, 0.047, 0.215, m.teal, 0.018);
    for (const x of [-0.082, 0.082]) this.rod(chair, [x, 0.223, 0.077], [x, 0.357, 0.102], 0.01, m.steel);
    this.box(chair, 0, 0.353, 0.105, 0.225, 0.154, 0.04, m.teal, 0.016);

    for (const x of [-0.344, 0.344]) this.box(g, x, 0.536, -0.406, 0.015, 0.336, 0.02, m.steel, 0.003);
    this.box(g, 0, 0.697, -0.404, 0.842, 0.137, 0.027, m.enamel, 0.008);
    this.panel(g, 0, 0.697, -0.3895, 0.818, 0.125, m.nurseSign).name = 'medical-nurses-sign';
    this.panel(g, 0, 0.697, -0.4185, 0.818, 0.125, m.nurseSign).rotation.y = Math.PI;
  }

  private bed(parent: THREE.Group): void {
    const g = new THREE.Group(); g.name = 'medical-treatment-bed'; g.position.x = -0.12; parent.add(g);
    const { m } = this;
    // Four swivel casters carry an open, height-adjustable chassis.
    for (const x of [-0.185, 0.185]) for (const z of [-0.2, 0.29]) {
      const wheel = this.cylinder(g, x, 0.045, z, 0.065, 0.03, m.rubber);
      wheel.name = 'medical-bed-caster'; wheel.rotation.z = Math.PI / 2;
      const hub = this.cylinder(g, x + Math.sign(x) * 0.017, 0.045, z, 0.027, 0.004, m.steel);
      hub.rotation.z = Math.PI / 2;
      this.box(g, x, 0.083, z, 0.021, 0.057, 0.026, m.steel);
    }
    for (const x of [-0.17, 0.17]) this.box(g, x, 0.112, 0.045, 0.036, 0.033, 0.59, m.enamel);
    for (const z of [-0.19, 0.28]) this.box(g, 0, 0.112, z, 0.37, 0.033, 0.035, m.enamel);
    this.box(g, 0, 0.143, 0.04, 0.16, 0.08, 0.22, m.dark);
    this.cylinder(g, 0, 0.2, 0.04, 0.085, 0.11, m.steel);
    this.box(g, 0, 0.246, 0.045, 0.45, 0.043, 0.71, m.enamel);
    this.box(g, 0, 0.266, 0.14, 0.423, 0.012, 0.48, m.dark, 0.003);
    this.box(g, 0, 0.304, 0.145, 0.414, 0.068, 0.475, m.vinyl, 0.025).name = 'medical-bed-mattress';
    this.box(g, 0, 0.333, 0.16, 0.421, 0.025, 0.445, m.linen, 0.011);
    // Articulated backrest, pillow and sheeting follow the same hinge.
    const back = new THREE.Group(); back.name = 'medical-bed-raised-backrest';
    back.position.set(0, 0.298, -0.09); back.rotation.x = 0.3; g.add(back);
    this.box(back, 0, -0.012, -0.119, 0.421, 0.032, 0.249, m.enamel);
    this.box(back, 0, 0.017, -0.119, 0.414, 0.061, 0.249, m.vinyl, 0.023);
    this.box(back, 0, 0.05, -0.119, 0.421, 0.015, 0.249, m.linen, 0.007);
    this.box(back, 0, 0.082, -0.154, 0.3, 0.059, 0.15, m.linen, 0.025).name = 'medical-bed-pillow';
    this.box(g, 0, 0.358, 0.2, 0.433, 0.031, 0.347, m.blanket, 0.013);
    this.box(g, 0, 0.379, 0.043, 0.431, 0.013, 0.057, m.linen, 0.005);
    for (const x of [-0.216, 0.216]) this.box(g, x, 0.327, 0.2, 0.011, 0.06, 0.333, m.blanket, 0.004);
    for (const x of [-0.15, -0.075, 0, 0.075, 0.15]) {
      this.box(g, x, 0.375, 0.21, 0.002, 0.0015, 0.275, m.linen, 0);
    }
    // Open tubular rails retain the bed silhouette when viewed from either side.
    for (const x of [-0.24, 0.24]) {
      const rail = new THREE.Group(); rail.name = 'medical-bed-safety-rail'; g.add(rail);
      for (const z of [-0.075, 0.195]) this.rod(rail, [x, 0.256, z], [x, 0.43, z], 0.012, m.steel);
      for (const y of [0.349, 0.43]) this.rod(rail, [x, y, -0.075], [x, y, 0.195], 0.012, m.steel);
      this.box(rail, x, 0.443, 0.06, 0.025, 0.026, 0.22, m.teal, 0.011);
    }
    for (const z of [-0.343, 0.414]) {
      this.box(g, 0, 0.346, z, 0.444, 0.17, 0.032, m.enamel, 0.012);
      this.box(g, 0, 0.389, z + 0.018, 0.31, 0.026, 0.004, m.teal, 0.006);
    }
    this.box(g, 0, 0.323, 0.433, 0.1, 0.017, 0.004, m.teal, 0.002);
    this.box(g, 0.205, 0.142, 0.278, 0.048, 0.012, 0.045, m.teal, 0.004);
  }

  private instruments(parent: THREE.Group): void {
    const g = new THREE.Group(); g.name = 'medical-instrument-cabinet'; parent.add(g);
    const { m } = this, x = 0.323, z = -0.223;
    this.box(g, x, 0.073, z, 0.182, 0.095, 0.241, m.dark);
    this.box(g, x, 0.215, z, 0.216, 0.258, 0.277, m.enamel);
    this.box(g, x, 0.356, z, 0.239, 0.028, 0.296, m.enamel, 0.009);
    for (const y of [0.143, 0.222, 0.301]) {
      this.box(g, x, y, -0.079, 0.193, 0.069, 0.016, m.teal, 0.004);
      this.box(g, x, y + 0.014, -0.068, 0.075, 0.008, 0.012, m.steel, 0.003);
    }
    this.cylinder(g, x, 0.415, -0.275, 0.025, 0.106, m.steel);
    this.box(g, x, 0.377, -0.275, 0.109, 0.014, 0.088, m.dark);
    const monitor = new THREE.Group(); monitor.name = 'medical-vitals-monitor';
    monitor.position.set(x, 0.523, -0.277); monitor.rotation.x = -0.12; g.add(monitor);
    this.box(monitor, 0, 0, 0, 0.251, 0.187, 0.046, m.enamel, 0.012);
    this.box(monitor, 0, 0.006, 0.025, 0.229, 0.154, 0.008, m.dark, 0.006);
    this.panel(monitor, 0, 0.006, 0.0295, 0.213, 0.133, m.monitor).name = 'medical-vitals-screen';
    this.box(monitor, 0.103, -0.079, 0.027, 0.011, 0.006, 0.004, m.light, 0.002);
    for (let i = 0; i < 4; i++) this.box(monitor, -0.045 + i * 0.023, -0.079, 0.027, 0.012, 0.004, 0.004, m.teal, 0.001);
    // A capped disinfectant pump and stainless tray sit clear of the monitor stand.
    this.box(g, 0.272, 0.401, -0.132, 0.032, 0.065, 0.034, m.fluid, 0.007);
    this.box(g, 0.272, 0.438, -0.132, 0.023, 0.014, 0.024, m.enamel, 0.003);
    this.box(g, 0.283, 0.447, -0.131, 0.039, 0.008, 0.013, m.enamel, 0.003);
    this.box(g, 0.376, 0.379, -0.132, 0.064, 0.014, 0.064, m.steel, 0.006);
    this.box(g, 0.376, 0.387, -0.132, 0.049, 0.003, 0.045, m.linen, 0.001);
    const cable = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.218, 0.5, -0.281), new THREE.Vector3(0.171, 0.403, -0.23),
      new THREE.Vector3(0.165, 0.289, -0.12), new THREE.Vector3(0.12, 0.29, -0.075),
    ]);
    this.part(g, this.a.geometry('medical/monitor-cable', () => new THREE.TubeGeometry(cable, 14, 0.003, 5, false)), m.rubber);
  }

  private ivStand(parent: THREE.Group): void {
    const g = new THREE.Group(); g.name = 'medical-iv-stand'; g.position.set(-0.422, 0, -0.282); parent.add(g);
    const { m } = this;
    this.cylinder(g, 0, 0.364, 0, 0.012, 0.657, m.steel);
    this.cylinder(g, 0, 0.238, 0, 0.02, 0.031, m.teal);
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2 + Math.PI / 4, x = Math.cos(angle) * 0.067, z = Math.sin(angle) * 0.067;
      this.rod(g, [0, 0.055, 0], [x, 0.026, z], 0.01, m.steel);
      this.cylinder(g, x, 0.02, z, 0.022, 0.025, m.rubber);
    }
    this.rod(g, [0, 0.689, 0], [0.092, 0.689, 0], 0.009, m.steel);
    this.rod(g, [0.092, 0.689, 0], [0.092, 0.668, 0], 0.008, m.steel);
    this.box(g, 0.09, 0.595, 0.002, 0.073, 0.121, 0.031, m.fluid, 0.014).name = 'medical-saline-bag';
    this.box(g, 0.09, 0.658, 0.002, 0.035, 0.014, 0.017, m.enamel, 0.004);
    this.panel(g, 0.09, 0.6, 0.018, 0.047, 0.069, m.salineLabel);
    this.cylinder(g, 0.09, 0.526, 0.002, 0.013, 0.024, m.enamel);
    const tube = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.09, 0.519, 0.002), new THREE.Vector3(0.07, 0.411, 0.005),
      new THREE.Vector3(0.12, 0.3, 0.02), new THREE.Vector3(0.13, 0.32, 0.18),
    ]);
    this.part(g, this.a.geometry('medical/iv-tube', () => new THREE.TubeGeometry(tube, 18, 0.0025, 5, false)), m.fluid);
  }

  private headwall(g: THREE.Group): void {
    const { m } = this;
    for (const x of [-0.428, 0.428]) {
      this.box(g, x, 0.267, -0.432, 0.026, 0.5, 0.028, m.enamel, 0.004);
      this.box(g, x, 0.023, -0.423, 0.056, 0.02, 0.072, m.dark, 0.004);
    }
    this.box(g, 0, 0.496, -0.432, 0.904, 0.093, 0.032, m.enamel, 0.006);
    this.box(g, 0, 0.501, -0.413, 0.876, 0.041, 0.009, m.teal, 0.003);
    for (const x of [-0.24, -0.18]) {
      const port = this.cylinder(g, x, 0.501, -0.403, 0.021, 0.012, m.steel); port.rotation.x = Math.PI / 2;
    }
    this.box(g, 0.04, 0.504, -0.402, 0.054, 0.024, 0.009, m.enamel, 0.003);
    for (const x of [0.029, 0.051]) this.box(g, x, 0.504, -0.396, 0.004, 0.009, 0.003, m.dark, 0);
    // Short posts support the sign without adding a wall across a painted room zone.
    for (const x of [-0.255, 0.255]) this.box(g, x, 0.624, -0.433, 0.012, 0.193, 0.018, m.steel, 0.003);
    this.box(g, 0, 0.685, -0.428, 0.59, 0.153, 0.027, m.enamel, 0.008);
    this.panel(g, 0, 0.685, -0.4135, 0.56, 0.14, m.sign).name = 'medical-station-sign';
    this.panel(g, 0, 0.685, -0.4425, 0.56, 0.14, m.sign).rotation.y = Math.PI;
    this.box(g, 0, 0.604, -0.423, 0.51, 0.011, 0.023, m.light, 0.003);
  }

  private part(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh); return mesh;
  }

  private box(parent: THREE.Object3D, x: number, y: number, z: number, w: number, h: number, d: number,
    material: THREE.Material, radius = 0.006): THREE.Mesh {
    const r = Math.min(radius, Math.min(w, h, d) * 0.45);
    const geometry = this.a.geometry(`medical/box/${w}/${h}/${d}/${r}`, () =>
      r > 0 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d));
    const mesh = this.part(parent, geometry, material); mesh.position.set(x, y, z); return mesh;
  }

  private cylinder(parent: THREE.Object3D, x: number, y: number, z: number, diameter: number, height: number,
    material: THREE.Material): THREE.Mesh {
    const mesh = this.part(parent, this.a.cylinderGeometry, material);
    mesh.position.set(x, y, z); mesh.scale.set(diameter, height, diameter); return mesh;
  }

  private rod(parent: THREE.Object3D, from: [number, number, number], to: [number, number, number], diameter: number,
    material: THREE.Material): void {
    const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to), direction = end.clone().sub(start);
    const center = start.clone().add(end).multiplyScalar(0.5);
    const mesh = this.cylinder(parent, center.x, center.y, center.z, diameter, direction.length(), material);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  }

  private panel(parent: THREE.Object3D, x: number, y: number, z: number, w: number, h: number,
    material: THREE.Material): THREE.Mesh {
    const mesh = this.part(parent, this.a.planeGeometry, material);
    mesh.position.set(x, y, z); mesh.scale.set(w, h, 1); mesh.castShadow = false; return mesh;
  }
}
