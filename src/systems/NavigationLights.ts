import * as THREE from 'three';
import type { DeckManager } from '@/core/DeckManager';
import { sampleDayNight } from '@/sim/DayNightCycle';
import { deckShellOffsetX, TIAMAT_STACKS, TIAMAT_STERN } from '@/sim/DeckLayout';
import { bridgePlacement, hasForwardBridge } from '@/systems/BridgeLayout';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';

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
      const beam = tiamat ? height / 2 + 1.43 : forward ? height / 2 + 0.69 : Math.max(1.7, height * 0.45) / 2 + 0.08;
      const sideY = bridge.y + (tiamat ? 0.83 : forward ? 0.8 : 0.63);
      for (const side of [-1, 1] as const) {
        this.fixture(side < 0 ? 'port' : 'starboard', side < 0 ? 'port' : 'starboard',
          bridge.x + (tiamat ? 0.4 : forward ? 0.05 : 0.31), sideY, bridge.z + side * beam, top, sideY - 0.18);
      }

      // The stern lamp sits on the intact lower transom, including Tiamat's open upper stern.
      const sternX = tiamat ? -TIAMAT_STERN.depth - TIAMAT_STERN.lowerApronRows - 0.06 : -1.9;
      this.fixture('stern', 'stern', sternX, deckElevation(0) + 0.38, bridge.z, 0, deckElevation(0));

      // Clear the bridge radar; the aft light on liners is higher than the forward light.
      const mastY = bridge.y + (tiamat ? 4.2 : forward ? 3.1 : 2.05);
      this.fixture('masthead-forward', 'masthead', bridge.x + 0.48, mastY, bridge.z, top,
        bridge.y + (tiamat ? 1.15 : 0.74));
      if (tiamat || forward) {
        const aftX = tiamat ? TIAMAT_STACKS.centerX : deckShellOffsetX(top, vessel) + width * 0.24;
        this.fixture('masthead-aft', 'masthead', aftX, mastY + 1.25, bridge.z, top,
          deckElevation(top) + (tiamat ? 0.5 : 0));
      }
    }
    for (const fixture of this.root.children) fixture.visible = fixture.userData.deck <= deck.getActiveDeck();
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
