import * as THREE from 'three';
import type { ShipLight } from '@/sim/ShipLights';

const RADIUS = 4.2;
const RESOLUTION = 6;

/** A cached world-space scattering field keeps the ocean shader cost independent of lamp count. */
export class UnderwaterLightField {
  private texture = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  private signature = '';
  readonly uniforms = {
    uUnderwaterLightField: { value: this.texture },
    uUnderwaterLightBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
  };

  sync(scene: THREE.Scene): void {
    const lights: { x: number; z: number; nx: number; nz: number; color: string; intensity: number }[] = [];
    const position = new THREE.Vector3(), normal = new THREE.Vector3();
    scene.traverseVisible(object => {
      if (object.name !== 'ship-lights') return;
      object.updateWorldMatrix(true, true);
      for (const fixture of object.children) {
        const light = fixture.userData.light as ShipLight;
        if (!fixture.visible || light?.mount !== 'underwater') continue;
        position.setFromMatrixPosition(fixture.matrixWorld);
        normal.set(0, 0, 1).transformDirection(fixture.matrixWorld);
        lights.push({ x: position.x, z: position.z, nx: normal.x, nz: normal.z, color: light.color, intensity: light.intensity });
      }
    });
    const signature = JSON.stringify(lights);
    if (signature === this.signature) return;
    this.signature = signature;
    const minX = lights.length ? Math.floor(Math.min(...lights.map(light => light.x)) - RADIUS) : 0;
    const minZ = lights.length ? Math.floor(Math.min(...lights.map(light => light.z)) - RADIUS) : 0;
    const spanX = lights.length ? Math.ceil(Math.max(...lights.map(light => light.x)) + RADIUS) - minX : 1;
    const spanZ = lights.length ? Math.ceil(Math.max(...lights.map(light => light.z)) + RADIUS) - minZ : 1;
    const width = lights.length ? Math.min(1024, spanX * RESOLUTION) : 1;
    const height = lights.length ? Math.min(1024, spanZ * RESOLUTION) : 1;
    const data = new Float32Array(width * height * 4);
    for (const light of lights) {
      const color = new THREE.Color(light.color);
      const x0 = Math.max(0, Math.floor((light.x - RADIUS - minX) / spanX * width));
      const x1 = Math.min(width, Math.ceil((light.x + RADIUS - minX) / spanX * width));
      const z0 = Math.max(0, Math.floor((light.z - RADIUS - minZ) / spanZ * height));
      const z1 = Math.min(height, Math.ceil((light.z + RADIUS - minZ) / spanZ * height));
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        const dx = minX + (x + 0.5) / width * spanX - light.x;
        const dz = minZ + (z + 0.5) / height * spanZ - light.z;
        const distance = Math.hypot(dx, dz);
        // Broad scattering fades into open water; the hull blocks light travelling inward.
        const outward = THREE.MathUtils.smoothstep(dx * light.nx + dz * light.nz, -0.2, 0.3);
        const power = Math.exp(-distance * distance / 3.2) * (1 - THREE.MathUtils.smoothstep(distance, 3.2, RADIUS))
          * outward * light.intensity * 0.9;
        const index = (z * width + x) * 4;
        data[index] += color.r * power;
        data[index + 1] += color.g * power;
        data[index + 2] += color.b * power;
      }
    }
    this.texture.dispose();
    this.texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    this.texture.name = 'underwater-light-scattering';
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.uniforms.uUnderwaterLightField.value = this.texture;
    this.uniforms.uUnderwaterLightBounds.value.set(minX, minZ, spanX, spanZ);
  }

  dispose(): void { this.texture.dispose(); }
}
