import * as THREE from 'three';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';
import { TIAMAT_CROSSWAY } from '@/sim/DeckLayout';
import { oceanFragmentShader, poolOceanVertexShader } from '@/systems/OceanSurface';

export const TIAMAT_POOL_WATER_Y = deckElevation(TIAMAT_CROSSWAY.deck) - 0.037;

/** Mipmapped grains provide sand detail without adding particles or draw calls. */
export function beachSandMaterial(assets: ThreeAssets, waterY: number): THREE.MeshStandardMaterial {
  return assets.surface(waterY === TIAMAT_POOL_WATER_Y ? 'tiamat-beach-sand' : `beach/sand/${waterY.toFixed(4)}`, () => {
    const size = 256, color = new Uint8Array(size * size * 4), relief = new Uint8Array(color.length);
    let seed = 2142;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4, grain = random(), fleck = random();
      // Periodic wind ripples tile without a seam; the finer noise supplies individual grains.
      const ripple = Math.sin(y / size * Math.PI * 16 + Math.sin(x / size * Math.PI * 4) * 0.5);
      const variation = (grain - 0.5) * 30 + ripple * 3 + (fleck > 0.985 ? 28 : fleck < 0.025 ? -30 : 0);
      color.set([219 + variation, 195 + variation, 148 + variation * 0.8, 255], i);
      const height = 128 + (grain - 0.5) * 100 + ripple * 20;
      relief.set([height, height, height, 255], i);
    }
    const map = assets.dataTexture(color, size, true), bumpMap = assets.dataTexture(relief, size);
    map.repeat.set(2, 2); bumpMap.repeat.copy(map.repeat);
    const material = new THREE.MeshStandardMaterial({
      map, bumpMap, bumpScale: 0.012, roughness: 0.98, side: THREE.DoubleSide,
    });
    material.userData.waterslideTime = assets.visualTime;
    material.userData.waterline = waterY;
    material.onBeforeCompile = shader => {
      shader.uniforms.uBeachWaterY = { value: waterY };
      shader.uniforms.uAquaticNight = assets.nightGlow;
      shader.vertexShader = `varying float vSandHeight;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvSandHeight = (modelMatrix * vec4(position, 1.0)).y;');
      shader.fragmentShader = `uniform float uBeachWaterY, uAquaticNight; varying float vSandHeight;\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', `#include <color_fragment>
          float damp = 1.0 - smoothstep(uBeachWaterY + 0.005, uBeachWaterY + 0.048, vSandHeight);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.66, 0.60), damp * 0.65);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.98, 0.68, damp);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float poolSubmerged = 1.0 - smoothstep(uBeachWaterY - 0.02, uBeachWaterY + 0.005, vSandHeight);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.055, 0.065, 0.075) * uAquaticNight * poolSubmerged;`);
    };
    material.customProgramCacheKey = () => 'tiamat-beach-sand-v3';
    return material;
  });
}

/** An ocean shader preset; the ocean renderer binds its existing FFT and pool-height captures. */
export function beachWaterMaterial(assets: ThreeAssets, waterline?: number): THREE.ShaderMaterial {
  return assets.surface(waterline === undefined ? 'tiamat-beach-water' : `pool/water/${waterline.toFixed(4)}`, () => {
    const uniforms: Record<string, THREE.IUniform> = {
      uDisplacement0: { value: null }, uDisplacement1: { value: null }, uDisplacement2: { value: null },
      uSlope0: { value: null }, uSlope1: { value: null }, uSlope2: { value: null },
      uReflection: { value: null }, uReflectionMatrix: { value: new THREE.Matrix4() },
      uSceneColor: { value: null }, uSceneDepth: { value: null },
      uInverseProjection: { value: new THREE.Matrix4() }, uResolution: { value: new THREE.Vector2(1, 1) },
      uSky: { value: null }, uSunDirection: { value: new THREE.Vector3(-8, 24, 12).normalize() },
      uDaylight: { value: 1 }, uAquaticNight: assets.nightGlow,
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: poolOceanVertexShader, fragmentShader: oceanFragmentShader, uniforms,
      defines: { POOL_WATER: 1 }, side: THREE.DoubleSide, transparent: true, depthWrite: true,
    });
    material.userData.ocean = { sharedSpectrum: true, waterline: waterline ?? TIAMAT_POOL_WATER_Y };
    material.userData.waterslideTime = assets.visualTime;
    material.userData.oceanCapture = false;
    material.userData.renderOrder = 2;
    return material;
  });
}

/** A thin moving sheet over the aft lip makes the infinity edge visible from below. */
export function beachOverflowMaterial(assets: ThreeAssets): THREE.MeshStandardMaterial {
  return assets.surface('tiamat-beach-overflow', () => {
    const material = new THREE.MeshPhysicalMaterial({ color: 0x64cfca, roughness: 0.15,
      clearcoat: 1, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
    material.userData.renderOrder = 3;
    material.userData.oceanCapture = false;
    material.userData.waterslideTime = assets.visualTime;
    material.onBeforeCompile = shader => {
      shader.uniforms.uBeachTime = assets.visualTime;
      shader.uniforms.uAquaticNight = assets.nightGlow;
      shader.vertexShader = `varying vec2 vOverflow;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvOverflow = uv;');
      shader.fragmentShader = `uniform float uBeachTime, uAquaticNight; varying vec2 vOverflow;\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', `#include <color_fragment>
          float streak = pow(0.5 + 0.5 * sin(vOverflow.x * 190.0 + sin(vOverflow.x * 39.0) * 2.0 - uBeachTime * 0.8), 8.0);
          float fall = 0.65 + 0.35 * sin(vOverflow.y * 28.0 + uBeachTime * 2.5);
          diffuseColor.rgb += vec3(0.22, 0.30, 0.28) * streak * fall;
          diffuseColor.a *= smoothstep(0.0, 0.22, vOverflow.y) * (0.55 + streak * 0.45);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * 0.045 * uAquaticNight;`);
    };
    material.customProgramCacheKey = () => 'tiamat-beach-overflow-v3';
    return material;
  });
}
