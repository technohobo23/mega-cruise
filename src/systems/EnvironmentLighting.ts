import * as THREE from 'three';
import { SimSnapshot } from '@/sim/types';
import { DayNightState, sampleDayNight } from '@/sim/DayNightCycle';

/** The simulation's solar clock drives the ship and the repair yard together. */
export class EnvironmentLighting {
  private readonly root = new THREE.Group();
  private readonly sky = new THREE.HemisphereLight(0xd8eff4, 0x87968b, 2.1);
  private readonly sun = new THREE.DirectionalLight(0xffedcf, 3.2);
  private readonly fill = new THREE.DirectionalLight(0xbbdfe8, 0.8);
  state: DayNightState = sampleDayNight(9);
  private readonly daySky = new THREE.Color(0xd8eff4);
  private readonly nightSky = new THREE.Color(0x819bcf);
  private readonly sunsetSky = new THREE.Color(0xffb48c);
  private readonly daySun = new THREE.Color(0xffedcf);
  private readonly sunsetSun = new THREE.Color(0xff8747);
  private readonly dayGround = new THREE.Color(0x87968b);
  private readonly nightGround = new THREE.Color(0x38465c);
  private readonly dayFill = new THREE.Color(0xbbdfe8);
  private readonly nightFill = new THREE.Color(0x8daee8);
  private shadowSize = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.root.name = 'environment-lighting';
    this.sun.name = 'environment-sun';
    this.sky.name = 'environment-skylight';
    this.fill.name = 'environment-fill';
    this.sun.position.set(-8, 24, 12);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.far = 600;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.bias = -0.0002;
    this.fill.position.set(12, 10, -10);
    this.root.add(this.sky, this.sun, this.sun.target, this.fill, this.fill.target);
    scene.add(this.root);
  }

  update(_dt: number, snap: SimSnapshot, shipX = 0, shipZ = 0): void {
    this.state = sampleDayNight(snap.timeOfDay);
    const { daylight, twilight, sunDirection } = this.state;
    const centerX = shipX + snap.hullWidth / 2, centerZ = shipZ + (snap.hullHeight - 1) / 2;
    const targetY = snap.deckCount * 0.55;
    const distance = Math.max(60, snap.hullWidth * 2);
    this.sun.target.position.set(centerX, targetY, centerZ);
    this.sun.position.set(...sunDirection).multiplyScalar(distance).add(this.sun.target.position);
    this.fill.position.set(centerX + 12, targetY + 20, centerZ - 10);
    this.fill.target.position.copy(this.sun.target.position);
    this.sky.intensity = THREE.MathUtils.lerp(0.55, 2.1, daylight);
    this.sun.intensity = 3.2 * THREE.MathUtils.smoothstep(sunDirection[1], -0.04, 0.45);
    this.fill.intensity = THREE.MathUtils.lerp(0.42, 0.8, daylight);
    this.sky.color.copy(this.nightSky).lerp(this.daySky, daylight).lerp(this.sunsetSky, twilight * 0.5);
    this.sky.groundColor.copy(this.nightGround).lerp(this.dayGround, daylight);
    this.sun.color.copy(this.daySun).lerp(this.sunsetSun, twilight);
    this.fill.color.copy(this.nightFill).lerp(this.dayFill, daylight);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.035, 0.16, daylight);
    this.scene.userData.dayNight = this.state;
    const size = Math.max(28, snap.hullWidth + 12, snap.hullHeight + 14);
    if (size !== this.shadowSize) {
      this.shadowSize = size;
      const camera = this.sun.shadow.camera;
      camera.left = camera.bottom = -size;
      camera.right = camera.top = size;
      camera.updateProjectionMatrix();
    }
  }

  dispose(): void {
    this.sun.shadow.dispose();
    this.root.removeFromParent();
  }
}
