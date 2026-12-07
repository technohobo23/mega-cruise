import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { CasinoMaterials } from '@/systems/CasinoMaterials';

/** Casino furniture at physical deck scale; all parts share fleet-owned resources. */
export class CasinoModels {
  private readonly m: CasinoMaterials;
  constructor(private readonly a: ThreeAssets) { this.m = new CasinoMaterials(a); }

  private box(g: THREE.Object3D, name: string, x: number, y: number, z: number,
    w: number, h: number, d: number, material: THREE.Material, radius = 0.006): THREE.Mesh {
    const geometry = this.a.geometry(`casino/box/${w}/${h}/${d}/${radius}`, () =>
      new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 2, h / 2, d / 2)));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name; mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh); return mesh;
  }

  private cylinder(g: THREE.Object3D, name: string, x: number, y: number, z: number,
    diameter: number, height: number, material: THREE.Material): THREE.Mesh {
    const geometry = this.a.geometry('casino/cylinder', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 32));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name; mesh.position.set(x, y, z); mesh.scale.set(diameter, height, diameter);
    mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); return mesh;
  }

  private plane(g: THREE.Object3D, name: string, x: number, y: number, z: number,
    w: number, h: number, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(this.a.planeGeometry, material);
    mesh.name = name; mesh.position.set(x, y, z); mesh.scale.set(w, h, 1);
    g.add(mesh); return mesh;
  }

  /** Padded bucket seats with a curved back, champagne piping, pedestal and foot ring. */
  private chair(g: THREE.Group, x: number, z: number, turn = 0): void {
    const chair = new THREE.Group(); chair.name = 'casino-chair';
    chair.position.set(x, 0, z); chair.rotation.y = turn; g.add(chair);
    this.cylinder(chair, 'chair-base', 0, 0.017, 0, 0.156, 0.024, this.m.shell);
    this.cylinder(chair, 'chair-base-trim', 0, 0.029, 0, 0.147, 0.006, this.m.trim);
    this.cylinder(chair, 'chair-pedestal', 0, 0.112, 0, 0.031, 0.17, this.m.chrome);
    const ring = this.a.geometry('casino/foot-ring', () => new THREE.TorusGeometry(0.062, 0.005, 6, 28));
    const foot = new THREE.Mesh(ring, this.m.chrome); foot.name = 'chair-foot-ring';
    foot.rotation.x = Math.PI / 2; foot.position.y = 0.075; chair.add(foot);
    this.box(chair, 'chair-seat-piping', 0, 0.198, 0, 0.179, 0.033, 0.177, this.m.trim, 0.014);
    this.box(chair, 'chair-cushion', 0, 0.217, -0.002, 0.176, 0.045, 0.174, this.m.leather, 0.019);
    const back = this.a.geometry('casino/chair-back', () => {
      const shape = new THREE.Shape();
      shape.absarc(0, 0, 0.098, Math.PI * 0.08, Math.PI * 0.92, false);
      shape.absarc(0, 0, 0.081, Math.PI * 0.92, Math.PI * 0.08, true); shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.145, bevelEnabled: true,
        bevelSegments: 2, steps: 1, bevelSize: 0.005, bevelThickness: 0.005, curveSegments: 20 });
      geometry.rotateX(Math.PI / 2); geometry.translate(0, 0.145, 0); return geometry;
    });
    const cushion = new THREE.Mesh(back, this.m.leather); cushion.name = 'chair-curved-back';
    cushion.position.set(0, 0.224, 0.002); cushion.castShadow = cushion.receiveShadow = true; chair.add(cushion);
    for (const side of [-1, 1]) {
      this.box(chair, 'chair-arm-support', side * 0.086, 0.255, 0.012, 0.009, 0.079, 0.012, this.m.trim);
      this.box(chair, 'chair-armrest', side * 0.086, 0.292, 0.009, 0.023, 0.017, 0.099, this.m.leather);
    }
  }

  slots(g: THREE.Group): void {
    g.name = 'casino-slot-bank';
    for (const [index, x] of [-0.213, 0.213].entries()) {
      const cabinet = new THREE.Group(); cabinet.name = 'casino-slot-machine'; cabinet.position.x = x; g.add(cabinet);
      this.box(cabinet, 'cabinet-plinth', 0, 0.023, -0.292, 0.304, 0.043, 0.297, this.m.rubber);
      this.box(cabinet, 'cabinet-base', 0, 0.134, -0.302, 0.276, 0.207, 0.253, this.m.shell, 0.018);
      this.box(cabinet, 'cabinet-lower-inlay', 0, 0.125, -0.172, 0.236, 0.122, 0.008, this.m.wood);
      this.box(cabinet, 'cabinet-kick-light', 0, 0.048, -0.161, 0.243, 0.006, 0.008, this.m.light('teal'));
      this.box(cabinet, 'cabinet-spine', 0, 0.365, -0.363, 0.285, 0.369, 0.13, this.m.shell, 0.021);
      this.box(cabinet, 'rear-service-panel-trim', 0, 0.359, -0.431, 0.241, 0.3, 0.006, this.m.trim);
      this.box(cabinet, 'rear-service-panel', 0, 0.359, -0.435, 0.232, 0.291, 0.006, this.m.shell);
      for (let vent = 0; vent < 7; vent++) this.box(cabinet, 'rear-cooling-vent', 0, 0.384 + vent * 0.011,
        -0.44, 0.175, 0.004, 0.004, this.m.rubber, 0.001);
      const rearBrand = this.plane(cabinet, 'rear-brand-plate', 0, 0.332, -0.44, 0.151, 0.031, this.m.marquee);
      rearBrand.rotation.y = Math.PI;
      for (const side of [-1, 1]) for (const y of [0.232, 0.486]) {
        const screw = this.cylinder(cabinet, 'service-panel-fastener', side * 0.101, y, -0.44, 0.006, 0.004, this.m.chrome);
        screw.rotation.x = Math.PI / 2;
      }
      const head = new THREE.Group(); head.name = 'slot-display-housing';
      head.position.set(0, 0.387, -0.26); head.rotation.x = -0.12; cabinet.add(head);
      this.box(head, 'display-champagne-bezel', 0, 0, -0.003, 0.287, 0.313, 0.047, this.m.trim, 0.015);
      this.box(head, 'display-black-surround', 0, 0, 0.023, 0.273, 0.3, 0.015, this.m.shell, 0.012);
      const display = this.a.geometry('casino/curved-display', () => {
        const geometry = new THREE.PlaneGeometry(0.247, 0.274, 1, 24);
        const positions = geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          const t = positions.getY(i) / 0.137; positions.setZ(i, 0.012 * (1 - t * t));
        }
        geometry.computeVertexNormals(); return geometry;
      });
      const screen = new THREE.Mesh(display, this.m.screen(index));
      screen.name = 'slot-curved-screen'; screen.position.z = 0.032; head.add(screen);
      for (const side of [-1, 1]) this.box(head, 'display-led-edge', side * 0.14, 0, 0.027,
        0.004, 0.275, 0.005, this.m.light(index ? 'gold' : 'teal'), 0.002);
      this.box(cabinet, 'marquee-frame', 0, 0.56, -0.32, 0.277, 0.041, 0.114, this.m.shell);
      this.plane(cabinet, 'slot-marquee', 0, 0.56, -0.261, 0.251, 0.029, this.m.marquee);
      const console = this.box(cabinet, 'slot-control-deck', 0, 0.235, -0.151, 0.3, 0.026, 0.144, this.m.shell);
      console.rotation.x = -0.12;
      this.box(cabinet, 'console-gold-lip', 0, 0.23, -0.076, 0.284, 0.009, 0.009, this.m.trim);
      const spin = this.cylinder(cabinet, 'slot-spin-button-rim', 0.092, 0.259, -0.132, 0.043, 0.01, this.m.trim);
      spin.rotation.x = -0.12;
      this.cylinder(cabinet, 'slot-spin-button', 0.092, 0.266, -0.132, 0.031, 0.008, this.m.light('teal'));
      for (let i = 0; i < 3; i++) this.box(cabinet, 'slot-bet-button', -0.088 + i * 0.039, 0.255, -0.131,
        0.028, 0.008, 0.019, i === 1 ? this.m.light('gold') : this.m.chrome, 0.003);
      this.box(cabinet, 'ticket-reader', -0.043, 0.209, -0.169, 0.083, 0.015, 0.011, this.m.rubber);
      this.box(cabinet, 'ticket-reader-led', -0.043, 0.216, -0.176, 0.066, 0.003, 0.005, this.m.light('teal'), 0.001);
      for (let i = 0; i < 5; i++) this.box(cabinet, 'speaker-grille', 0.086, 0.107 + i * 0.008,
        -0.179, 0.051, 0.003, 0.005, this.m.rubber, 0.001);
      this.chair(g, x, 0.205);
    }
  }

  /** D-shaped tabletop with a dealer recess along the straight back edge. */
  private tableGeometry(w: number, d: number, thickness: number): THREE.BufferGeometry {
    return this.a.geometry(`casino/table/${w}/${d}/${thickness}`, () => {
      const shape = new THREE.Shape();
      shape.moveTo(-w / 2, -d * 0.39); shape.lineTo(-w * 0.17, -d * 0.39);
      shape.quadraticCurveTo(0, -d * 0.15, w * 0.17, -d * 0.39);
      shape.lineTo(w / 2, -d * 0.39); shape.lineTo(w / 2, -d * 0.12);
      shape.bezierCurveTo(w / 2, d * 0.67, -w / 2, d * 0.67, -w / 2, -d * 0.12); shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, steps: 1,
        bevelEnabled: true, bevelSegments: 2, bevelSize: 0.004, bevelThickness: 0.003, curveSegments: 32 });
      geometry.rotateX(Math.PI / 2);
      const positions = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
      for (let i = 0; i < positions.count; i++) uv.setXY(i, positions.getX(i) / w + 0.5, 0.5 - positions.getZ(i) / d);
      return geometry;
    });
  }

  private chipStack(g: THREE.Group, x: number, y: number, z: number, count: number,
    color: 'red' | 'blue' | 'gold'): void {
    const colors = { red: 0xaf3855, blue: 0x287e9a, gold: 0xc7a15e };
    for (let i = 0; i < count; i++) this.cylinder(g, 'casino-chip', x, y + i * 0.0055, z, 0.029, 0.005,
      this.a.material(i % 2 ? colors[color] : 0xe7dcc0, 0, 0.67));
    const face = this.plane(g, 'casino-chip-denomination', x, y + (count - 1) * 0.0055 + 0.0028,
      z, 0.028, 0.028, this.m.chip(color));
    face.geometry = this.a.geometry('casino/chip-face', () => new THREE.CircleGeometry(0.5, 32));
    face.rotation.x = -Math.PI / 2;
  }

  blackjack(g: THREE.Group): void {
    g.name = 'casino-blackjack-table';
    for (const x of [-0.22, 0.22]) {
      this.box(g, 'table-pedestal-foot', x, 0.025, -0.035, 0.19, 0.031, 0.22, this.m.shell);
      this.box(g, 'table-pedestal', x, 0.172, -0.035, 0.09, 0.281, 0.104, this.m.wood, 0.012);
      this.box(g, 'table-pedestal-inlay', x, 0.18, 0.02, 0.052, 0.24, 0.004, this.m.trim, 0.002);
    }
    const layer = (name: string, y: number, w: number, d: number, h: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(this.tableGeometry(w, d, h), material);
      mesh.name = name; mesh.position.set(0, y, -0.057); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh);
    };
    layer('table-walnut-apron', 0.329, 0.822, 0.48, 0.058, this.m.wood);
    layer('table-brass-inlay', 0.338, 0.836, 0.494, 0.01, this.m.trim);
    layer('table-padded-rail', 0.364, 0.827, 0.484, 0.026, this.m.leather);
    layer('table-felt', 0.371, 0.697, 0.38, 0.009, this.m.table);
    this.box(g, 'dealer-chip-tray-rim', 0, 0.379, -0.175, 0.25, 0.015, 0.066, this.m.trim, 0.004);
    this.box(g, 'dealer-chip-tray', 0, 0.388, -0.175, 0.237, 0.009, 0.058, this.m.rubber, 0.003);
    for (let i = 0; i < 7; i++) this.chipStack(g, -0.096 + i * 0.032, 0.396, -0.175, 3,
      i < 3 ? 'red' : i < 5 ? 'blue' : 'gold');
    for (const [hand, x, z] of [[0, -0.209, 0.015], [1, 0, 0.065], [2, 0.209, 0.015]] as const) {
      for (let card = 0; card < 2; card++) {
        const piece = this.box(g, 'blackjack-playing-card', x + card * 0.021, 0.378 + card * 0.0015,
          z, 0.043, 0.0014, 0.061, this.m.white, 0.0006);
        piece.rotation.y = (card ? -0.12 : 0.15) + (hand - 1) * 0.14;
        const print = this.plane(piece, 'card-print', 0, 0.0008, 0, 0.042, 0.06, this.m.card(card ? 'K' : 'A'));
        print.rotation.x = -Math.PI / 2;
      }
      this.chipStack(g, x - 0.028, 0.382, z + 0.075, 4, hand === 1 ? 'gold' : 'red');
    }
    this.box(g, 'card-shoe', 0.284, 0.399, -0.13, 0.063, 0.046, 0.1, this.m.shell);
    this.box(g, 'card-shoe-deck', 0.284, 0.425, -0.137, 0.049, 0.009, 0.067, this.m.white, 0.001);
    this.box(g, 'discard-tray', -0.283, 0.383, -0.13, 0.068, 0.015, 0.084, this.m.shell, 0.003);
    this.box(g, 'discard-card-stack', -0.283, 0.395, -0.13, 0.044, 0.016, 0.063, this.m.white, 0.001);
    for (const side of [-1, 1]) {
      this.cylinder(g, 'rail-cup-holder-rim', side * 0.346, 0.366, -0.022, 0.034, 0.005, this.m.chrome);
      this.cylinder(g, 'rail-cup-holder', side * 0.346, 0.369, -0.022, 0.025, 0.003, this.m.rubber);
    }
    this.chair(g, -0.29, 0.238, -0.38);
    this.chair(g, 0, 0.332);
    this.chair(g, 0.29, 0.238, 0.38);
  }
}
