import * as THREE from 'three';
import type { DeckManager } from '@/core/DeckManager';
import { sampleDayNight } from '@/sim/DayNightCycle';
import { bridgePlacement, hasForwardBridge } from '@/systems/BridgeLayout';
import { BRIDGE_WINDOW_SILL } from '@/systems/BridgeDimensions';
import { shipOutline } from '@/systems/ShipHull';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';

// Bearings are measured from the +X bow toward the +Z starboard side.
// USCG Rules 21/23: 112.5-degree sidelights, 225-degree mastheads, 135-degree sternlight.
const SECTORS = {
  port: { color: 0xff2638, center: -56.25, arc: 112.5 },
  starboard: { color: 0x24ff65, center: 56.25, arc: 112.5 },
  masthead: { color: 0xfff4df, center: 0, arc: 225 },
  stern: { color: 0xfff4df, center: 180, arc: 135 },
} as const;
type Sector = keyof typeof SECTORS;

/** Permanent vessel fittings, independent of editable decorative lights and saved layouts. */
export class NavigationLights {
  readonly root = new THREE.Group();
  private signature = '';
  private readonly night = { value: 0 };
  private readonly materials = new Map<string, THREE.ShaderMaterial>();

  constructor(parent: THREE.Group, private readonly assets: ThreeAssets) {
    this.root.name = 'ship-navigation-lights';
    this.root.userData.staticBatch = false;
    parent.add(this.root);
  }

  sync(deck: DeckManager): void {
    const vessel = deck.getVesselClass(), width = deck.getCoreWidth(), height = deck.getHeight();
    const decks = deck.getDeckCount(), top = decks - 1;
    const signature = `${vessel}:${width}:${height}:${decks}`;
    if (signature !== this.signature) {
      this.signature = signature;
      this.assets.clear(this.root);
      const bridge = bridgePlacement(vessel, width, height, decks);
      const tiamat = vessel === 'tiamat', forward = hasForwardBridge(vessel);
      // Seat the fittings in the solid window sill, following the swept Tiamat wing.
      const beam = tiamat ? height / 2 + 1.3 + 1.2 / 7 : forward ? (height + 1.05) / 2 : Math.max(1.7, height * 0.45) / 2;
      for (const side of [-1, 1] as const) {
        this.sidelight(side < 0 ? 'port' : 'starboard',
          bridge.x + (tiamat ? 0.1 : forward ? -0.3 : 0), bridge.y + BRIDGE_WINDOW_SILL / 2,
          bridge.z + side * beam, top, tiamat ? 0xf0f4f5 : 0xe4e4d5,
          tiamat ? -side * Math.atan(1 / 7) : 0);
      }

      // Move the original stern lamp into the starboard corner, inset from the rail.
      const outline = tiamat ? tiamatDeckOutline(width, height, 0) : shipOutline(deck.getWidth(0), height);
      const corner = outline.curves.find((curve): curve is THREE.QuadraticBezierCurve => curve instanceof THREE.QuadraticBezierCurve)!;
      const point = corner.getPoint(0.5), tangent = corner.getTangent(0.5);
      point.add(new THREE.Vector2(tangent.y, -tangent.x).multiplyScalar(0.45));
      this.fixture('stern', 'stern', point.x, deckElevation(0) + 0.38, -point.y, 0, deckElevation(0));

      // Clear the bridge radar.
      const mastY = bridge.y + (tiamat ? 4.2 : forward ? 3.1 : 2.05);
      this.fixture('masthead-forward', 'masthead', bridge.x + 0.48, mastY, bridge.z, top,
        bridge.y + (tiamat ? 1.15 : 0.74));
    }
    for (const fixture of this.root.children) fixture.visible = fixture.userData.deck <= deck.getActiveDeck();
  }

  /** Low-profile LED cassette: painted fairing, sealed bezel and a wraparound optical band. */
  private sidelight(sector: 'port' | 'starboard', x: number, y: number, z: number,
    deck: number, paint: number, sweep: number): void {
    const side = sector === 'port' ? -1 : 1;
    const group = new THREE.Group();
    group.name = `navigation-${sector}`;
    group.position.set(x, y, z);
    group.userData.deck = deck;
    group.userData.sector = sector;
    this.root.add(group);
    const housing = new THREE.Group();
    housing.name = 'navigation-integrated-housing';
    housing.rotation.y = sweep;
    group.add(housing);
    const panel = (name: string, px: number, py: number, pz: number,
      w: number, h: number, d: number, color: number, metalness = 0.15): THREE.Mesh => {
      const mesh = this.assets.box(housing, px, py, side * pz, w, h, d, color, metalness);
      mesh.name = name;
      return mesh;
    };
    panel('navigation-mounting-flange', 0, 0, -0.003, 0.61, 0.18, 0.032, paint);
    panel('navigation-weather-seal', 0, 0, 0.019, 0.555, 0.132, 0.034, 0x14252d);
    for (const lip of [-1, 1]) {
      panel('navigation-fairing-lip', 0, lip * 0.078, 0.024, 0.61, 0.024, 0.09, paint);
      panel('navigation-fairing-return', lip * 0.29, 0, 0.024, 0.03, 0.156, 0.09, paint);
      const screw = this.assets.cylinder(housing, lip * 0.269, 0, side * 0.04, 0.018, 0.009, 0xadb9ba, 0.75);
      screw.rotation.x = Math.PI / 2;
      screw.name = 'navigation-captive-fastener';
      panel('navigation-fastener-slot', lip * 0.269, 0, 0.046, 0.01, 0.003, 0.003, 0x33434a);
    }
    // Keep the housing batched while the directional lenses retain their own shader.
    this.assets.batch(housing);
    const geometry = this.assets.geometry(`navigation-integrated-lens:${sector}:${sweep}`, () => {
      const shape = new THREE.Shape();
      const point = (px: number, pz: number): [number, number] => [px, -side * pz];
      shape.moveTo(...point(-0.24, 0.022));
      shape.lineTo(...point(-0.24, 0.043));
      shape.quadraticCurveTo(...point(-0.24, 0.064), ...point(-0.219, 0.064));
      shape.lineTo(...point(0.14, 0.064));
      shape.quadraticCurveTo(...point(0.24, 0.064), ...point(0.24, -0.025));
      shape.lineTo(...point(0.24, -0.04));
      shape.lineTo(...point(0.19, -0.04));
      shape.quadraticCurveTo(...point(0.19, 0.022), ...point(0.14, 0.022));
      shape.closePath();
      const result = new THREE.ExtrudeGeometry(shape, { depth: 0.078, bevelEnabled: false, curveSegments: 16 });
      result.rotateX(-Math.PI / 2);
      result.translate(0, -0.039, 0);
      // Optical grooves run vertically around the side and forward return.
      const positions = result.getAttribute('position'), uv = result.getAttribute('uv');
      for (let i = 0; i < positions.count; i++) uv.setXY(i, (positions.getX(i) + side * positions.getZ(i) + 0.24) / 0.54,
        (positions.getY(i) + 0.039) / 0.078);
      // Bake only the mounting sweep so shader bearings remain aligned with the ship.
      result.rotateY(sweep);
      return result;
    });
    const lens = new THREE.Mesh(geometry, this.material(sector, false));
    lens.name = 'navigation-lens';
    group.add(lens);
    const halo = new THREE.Mesh(this.assets.geometry('navigation-integrated-halo', () => new THREE.PlaneGeometry(0.68, 0.32)), this.material(sector, true));
    halo.name = 'navigation-glow';
    halo.renderOrder = 2;
    group.add(halo);
  }

  private fixture(name: string, sector: Sector, x: number, y: number, z: number, deck: number, baseY: number): void {
    const group = new THREE.Group();
    group.name = `navigation-${name}`;
    group.position.set(x, y, z);
    group.userData.deck = deck;
    group.userData.sector = sector;
    this.root.add(group);
    const housing = new THREE.Group();
    group.add(housing);
    const radius = sector === 'masthead' ? 0.105 : 0.09;
    this.assets.cylinder(housing, 0, (baseY - y) / 2, 0, sector === 'masthead' ? 0.055 : 0.045, y - baseY, 0xdde4e2, 0.3);
    this.assets.cylinder(housing, 0, baseY - y + 0.015, 0, 0.19, 0.03, 0x33424b, 0.4);
    for (const capY of [-0.075, 0.075]) this.assets.cylinder(housing, 0, capY, 0, radius * 2.4, 0.035, 0x26343b, 0.3);
    this.assets.batch(housing);

    const { center, arc } = SECTORS[sector];
    const geometry = this.assets.geometry(`navigation-lens:${sector}`, () => new THREE.CylinderGeometry(
      radius, radius, 0.12, 24, 1, true,
      Math.PI / 2 - THREE.MathUtils.degToRad(center + arc / 2), THREE.MathUtils.degToRad(arc)));
    const lens = new THREE.Mesh(geometry, this.material(sector, false));
    lens.name = 'navigation-lens';
    group.add(lens);
    const halo = new THREE.Mesh(this.assets.geometry('navigation-halo', () => new THREE.PlaneGeometry(0.8, 0.8)), this.material(sector, true));
    halo.name = 'navigation-glow';
    // The vertex shader faces the camera. Its bounding sphere already encloses that rotation.
    halo.renderOrder = 2;
    group.add(halo);
  }

  private material(sector: Sector, glow: boolean): THREE.ShaderMaterial {
    const key = `${sector}:${glow}`;
    let material = this.materials.get(key);
    if (material) return material;
    const { color, center, arc } = SECTORS[sector];
    const bearing = THREE.MathUtils.degToRad(center);
    material = new THREE.ShaderMaterial({
      name: `navigation-${key}`, toneMapped: false, side: THREE.DoubleSide,
      transparent: glow, depthWrite: !glow, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { navigationNight: this.night, lightColor: { value: new THREE.Color(color) },
        sectorCenter: { value: new THREE.Vector2(Math.cos(bearing), Math.sin(bearing)) },
        sectorCutoff: { value: Math.cos(THREE.MathUtils.degToRad(arc / 2)) } },
      vertexShader: `
varying vec2 vUv;
varying vec3 vLightOrigin;
varying vec3 vForward;
varying vec3 vStarboard;
void main() {
  vUv = uv;
  vLightOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vForward = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
  vStarboard = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  ${glow ? 'gl_Position = projectionMatrix * (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0) + vec4(position.xy, 0.0, 0.0));'
    : 'gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);'}
}`,
      fragmentShader: `
uniform float navigationNight;
uniform vec3 lightColor;
uniform vec2 sectorCenter;
uniform float sectorCutoff;
varying vec2 vUv;
varying vec3 vLightOrigin;
varying vec3 vForward;
varying vec3 vStarboard;
void main() {
  vec3 toCamera = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - vLightOrigin;
  vec2 bearing = vec2(dot(toCamera, vForward), dot(toCamera, vStarboard));
  bearing /= max(length(bearing), 0.0001);
  if (dot(bearing, sectorCenter) < sectorCutoff - 0.0001) discard;
  ${glow ? `float falloff = pow(max(0.0, 1.0 - length(vUv * 2.0 - 1.0)), 2.5);
  gl_FragColor = vec4(lightColor, falloff * (0.06 + navigationNight * 0.8));`
    : sector === 'port' || sector === 'starboard' ? `
  float groove = smoothstep(0.04, 0.17, abs(fract(vUv.x * 16.0) - 0.5));
  float edge = smoothstep(0.0, 0.2, vUv.y) * smoothstep(0.0, 0.2, 1.0 - vUv.y);
  float optic = (0.68 + 0.32 * groove) * (0.72 + 0.28 * edge);
  gl_FragColor = vec4(lightColor * optic * (0.9 + navigationNight * 1.4), 1.0);`
    : 'gl_FragColor = vec4(lightColor * (0.9 + navigationNight * 1.4), 1.0);'}
  #include <colorspace_fragment>
}`,
    });
    this.materials.set(key, material);
    return material;
  }

  update(timeOfDay: number): void { this.night.value = sampleDayNight(timeOfDay).night; }

  dispose(): void {
    this.assets.clear(this.root);
    this.materials.forEach(material => material.dispose());
    this.materials.clear();
    this.root.removeFromParent();
  }
}
