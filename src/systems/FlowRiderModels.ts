import * as THREE from 'three';
import { PlacementRotation } from '@/sim/types';
import { ThreeAssets } from '@/systems/ThreeAssets';
import { ChangingRoomModels } from '@/systems/ChangingRoomModels';
import { FLOW_BOOTHS, FLOW_DECK, FLOW_METRES, flowHeight, flowTransform } from '@/systems/FlowRiderLayout';

/** A shallow sheet-wave machine, with the blue padded sides and dry surrounds in the reference. */
export class FlowRiderModels {
  constructor(private readonly a: ThreeAssets) {}

  buildZone(parent: THREE.Group, cells: readonly { x: number; y: number }[], rotation: PlacementRotation): void {
    if (!cells.length) return;
    const t = flowTransform({ cells: [...cells], rotation }), root = new THREE.Group();
    root.name = 'flowrider'; root.position.set(t.x, 0, t.z); root.rotation.y = t.angle;
    root.userData.waveMetres = [9.75, 16.25];
    parent.add(root); this.build(root);
  }

  build(root: THREE.Group): void {
    const a = this.a, blue = 0x087fce, navy = 0x09559b, cream = 0xe5dbbf;
    const box = (name: string, x: number, y: number, z: number, w: number, h: number, d: number, color: number, metal = 0) => {
      const mesh = a.box(root, x, y, z, w, h, d, color, metal); mesh.name = name; return mesh;
    };
    box('flowrider-platform', 0, 0.06, 0, 4.8, 0.08, 6.8, cream);
    // Board rack and two real private cubicles share the passenger changing system.
    const changing = new ChangingRoomModels(a);
    FLOW_BOOTHS.forEach((x, i) => changing.build(root, x, -2.88, 0.62, 0.40, 0.67, FLOW_DECK, i));
    box('board-rack', 2.04, 0.38, -1.95, 0.08, 0.56, 0.60, 0x75583b);
    for (let i = 0; i < 4; i++) {
      const board = new THREE.Mesh(flowBoardGeometry(a, i % 2 === 0 ? 'surf' : 'bodyboard'), a.material([0xffc653, 0xf36f59, 0x9cde64, 0xffffff][i]));
      board.position.set(2.02, 0.43, -2.19 + i * 0.16); board.rotation.set(0, 0, -0.16); board.rotateX(Math.PI / 2);
      board.name = 'flowrider-racked-board'; root.add(board);
    }
    const width = 9.75 * FLOW_METRES, length = 16.25 * FLOW_METRES;
    // Continuous curved blue bed; the exact same height function supports riders and boards.
    const bed = a.geometry('flowrider/bed', () => {
      const g = new THREE.PlaneGeometry(width, length, 28, 100), p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = -p.getY(i);
        p.setXYZ(i, x, flowHeight(z), z);
      }
      g.computeVertexNormals(); return g;
    });
    const liner = new THREE.Mesh(bed, a.material(blue, 0, 0.33)); liner.name = 'flowrider-blue-wave-bed'; liner.receiveShadow = true; root.add(liner);
    const water = new THREE.Mesh(bed, this.water()); water.position.y = 0.012; water.name = 'flowrider-flowing-sheet'; water.receiveShadow = true; root.add(water);
    const sideGeometry = a.geometry('flowrider/padded-wall', () => {
      const shape = new THREE.Shape(); shape.moveTo(-length / 2, FLOW_DECK); shape.lineTo(length / 2, FLOW_DECK);
      for (let i = 0; i <= 100; i++) {
        const z = -length / 2 + i * length / 100;
        shape.lineTo(-z, flowHeight(z) + 0.29);
      }
      shape.closePath();
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.17, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, steps: 1 });
      g.rotateY(Math.PI / 2); return g;
    });
    const capGeometry = a.geometry('flowrider/side-cap', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(
      Array.from({ length: 41 }, (_, i) => { const z = -length / 2 + i * length / 40; return new THREE.Vector3(0, flowHeight(z) + 0.29, z); })), 100, 0.045, 8, false));
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(sideGeometry, a.material(blue, 0, 0.40)); wall.name = 'flowrider-padded-side';
      wall.position.x = side * (width / 2 + 0.085) - 0.085; wall.castShadow = wall.receiveShadow = true; root.add(wall);
      const cap = new THREE.Mesh(capGeometry, a.material(navy, 0, 0.36)); cap.name = 'flowrider-side-cap';
      cap.position.x = side * (width / 2 + 0.085); cap.castShadow = true; root.add(cap);
      // Rail height is .34 units, approximately a 1.06 m safety rail.
      for (let z = -2.7; z <= 3.2; z += 0.48) {
        a.cylinder(root, side * 2.30, FLOW_DECK + 0.17, z, 0.022, 0.34, 0xb9c5ca, 0.7);
      }
      for (const y of [0.24, 0.44]) box('flowrider-safety-rail', side * 2.30, y, 0.20, 0.022, 0.022, 5.95, 0xb9c5ca, 0.7);
      for (let i = 0; i < 4; i++) box('flowrider-drain', side * 1.88, FLOW_DECK + 0.006, -0.4 + i * 0.75, 0.22, 0.008, 0.065, 0x52666c);
    }
    box('flowrider-rear-catch-pad', 0, 0.55, 2.84, 3.40, 0.90, 0.28, blue);
    box('flowrider-rear-rail', 0, 1.26, 2.96, 4.6, 0.025, 0.025, 0xb9c5ca, 0.7);
    for (let x = -2.3; x <= 2.31; x += 0.46) a.cylinder(root, x, 0.68, 2.96, 0.022, 1.16, 0xb9c5ca, 0.7);
    // Jet grille at the low end, raised recovery steps alongside the uphill catch area.
    box('flowrider-jet-grille', 0, 0.178, -2.40, 2.96, 0.015, 0.18, navy);
    for (let x = -1.42; x < 1.43; x += 0.075) box('flowrider-jet-slot', x, 0.19, -2.40, 0.016, 0.009, 0.16, 0x9cdcec);
    for (let i = 0; i < 6; i++) box('flowrider-recovery-step', 1.96, FLOW_DECK + (i + 1) * 0.07, 1.3 + i * 0.20, 0.40, 0.14 * (i + 1), 0.20, cream);
    // A low timber operator canopy and a readable sign rather than oversized furniture.
    box('flowrider-control-desk', -1.95, 0.28, 2.1, 0.30, 0.36, 0.55, 0xa57342);
    for (const z of [1.74, 2.48]) box('flowrider-canopy-post', -2.15, 0.62, z, 0.025, 1.04, 0.025, 0x8c633a);
    box('flowrider-canopy', -1.98, 1.15, 2.10, 0.62, 0.045, 0.93, 0xe8bc69);
    if (typeof document !== 'undefined') {
      const sign = a.label('FLOWRIDER', '#ffffff', 1.45); sign.name = 'flowrider-sign'; sign.position.set(0, 1.21, 2.83); root.add(sign);
    }
  }

  private water(): THREE.MeshStandardMaterial {
    const time = this.a.visualTime;
    return this.a.surface('flowrider/water', () => {
      const m = new THREE.MeshPhysicalMaterial({ color: 0x23bce5, roughness: 0.19, clearcoat: 1, metalness: 0.05, side: THREE.DoubleSide });
      m.userData.waterslideTime = time;
      m.onBeforeCompile = shader => {
        shader.uniforms.uFlowTime = time;
        shader.vertexShader = `varying vec2 vFlowUv;\n${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlowUv = uv;');
        shader.fragmentShader = `uniform float uFlowTime; varying vec2 vFlowUv;
          float flowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float flowNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(flowHash(i), flowHash(i + vec2(1,0)), f.x), mix(flowHash(i + vec2(0,1)), flowHash(i + vec2(1,1)), f.x), f.y);
          }
          ${shader.fragmentShader}`
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec2 flow = vec2(vFlowUv.x * 27.0, vFlowUv.y * 11.0 + uFlowTime * 3.4);
            float coarse = flowNoise(flow * vec2(0.34, 0.65));
            float fine = flowNoise(flow * 2.7 + coarse * 1.8);
            float threads = flowNoise(flow * vec2(3.2, 0.43) + coarse);
            float crest = 1.0 - smoothstep(0.10, 0.54, vFlowUv.y);
            float edge = smoothstep(0.36, 0.5, abs(vFlowUv.x - 0.5));
            float froth = smoothstep(0.43 - crest * 0.13, 0.70, coarse * 0.30 + fine * 0.44 + threads * 0.26);
            diffuseColor.rgb = mix(diffuseColor.rgb * (0.72 + 0.25 * threads), vec3(0.91, 0.98, 1.0), min(0.97, froth * (0.65 + crest * 0.35) + edge * fine * 0.26));`)
          .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
            normal = normalize(normal + vec3((threads - 0.5) * 0.07, (fine - 0.5) * 0.07, 0.0));
            nonPerturbedNormal = normal;`);
      };
      m.customProgramCacheKey = () => 'flowrider-sheet-v1'; return m;
    });
  }
}

/** Actual short flowboards (.45 m wide), and wider rounded bodyboards (1.1 m long). */
export function flowBoardGeometry(a: ThreeAssets, mode: 'surf' | 'bodyboard'): THREE.BufferGeometry {
  return a.geometry(`flowrider/board/${mode}`, () => {
    const shape = new THREE.Shape(), halfW = mode === 'surf' ? 0.077 : 0.092, halfL = mode === 'surf' ? 0.24 : 0.18;
    shape.moveTo(-halfW * 0.65, -halfL);
    shape.bezierCurveTo(-halfW * 1.2, -halfL * 0.4, -halfW * 1.2, halfL * 0.7, 0, halfL);
    shape.bezierCurveTo(halfW * 1.2, halfL * 0.7, halfW * 1.2, -halfL * 0.4, halfW * 0.65, -halfL);
    shape.lineTo(-halfW * 0.65, -halfL);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.017, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.004, bevelSegments: 2, steps: 1 });
    geometry.rotateX(-Math.PI / 2); return geometry;
  });
}
