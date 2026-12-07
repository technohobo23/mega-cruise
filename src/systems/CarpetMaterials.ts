import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';

const PALETTES = {
  promenade: [0x243c50, 0x315965, 0x548587, 0xbca373],
  lounge: [0x293c50, 0x3d606c, 0x70928e, 0xbba27b],
  casino: [0x42334e, 0x5e4864, 0x917688, 0xc2a06a],
  theater: [0x482e41, 0x6c4356, 0xa46e7c, 0xc0a077],
  cabin: [0x465c61, 0x587478, 0x88a09b, 0xb9ad8b],
} as const;

type CarpetStyle = keyof typeof PALETTES;
const SIZE = 512;
const TAU = Math.PI * 2;
const FAN_CENTERS = [[0.25, 0.62], [0.75, 0.12]] as const;
const wrap = (value: number): number => value - Math.floor(value + 0.5);
const coverage = (distance: number, width: number): number =>
  1 - THREE.MathUtils.smoothstep(distance, width - 1 / SIZE, width + 1 / SIZE);

/** Seamless marine ribbons and Art Deco fans, dyed into a matte woven pile. */
export function cruiseCarpet(assets: ThreeAssets, style: CarpetStyle): THREE.MeshStandardMaterial {
  return assets.surface(`carpet/${style}`, () => {
    // All colorways share one physical weave; artwork never becomes raised metal trim.
    const weave = assets.surface('carpet/weave', () => {
      const relief = new Uint8Array(SIZE * SIZE * 4), roughness = new Uint8Array(relief.length);
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const i = (y * SIZE + x) * 4;
        const hash = Math.imul(x + y * SIZE + 17, 1597334677) ^ Math.imul(y + 31, 3812015801);
        const noise = (hash >>> 0) / 4294967295 - 0.5;
        const yarn = Math.sin(x * Math.PI / 2) * Math.cos(y * Math.PI / 2);
        relief[i] = relief[i + 1] = relief[i + 2] = 132 + yarn * 23 + noise * 30;
        roughness[i] = roughness[i + 1] = roughness[i + 2] = 240 + yarn * 5 + noise * 12;
        relief[i + 3] = roughness[i + 3] = 255;
      }
      return new THREE.MeshStandardMaterial({
        bumpMap: assets.dataTexture(relief, SIZE), roughnessMap: assets.dataTexture(roughness, SIZE),
        bumpScale: 0.006, roughness: 1, metalness: 0, envMapIntensity: 0.25,
      });
    });
    const palette = PALETTES[style].map(hex => [hex >> 16, hex >> 8 & 255, hex & 255]);
    const color = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, i = (y * SIZE + x) * 4;
      // Integer periods join across both axes and every instanced floor tile.
      const wave = wrap(v - u - 0.13 * Math.sin(TAU * u));
      const ribbon = coverage(Math.abs(wave), 0.082);
      const inlay = coverage(Math.abs(wave - 0.11), 0.0045);
      const echo = coverage(Math.abs(wrap(wave + 0.23)), 0.009);
      let fan = 0;
      for (const [cx, cy] of FAN_CENTERS) {
        const dx = wrap(u - cx), dy = wrap(v - cy);
        const radius = Math.hypot(dx, dy);
        // Open semicircular shells, with fine rays gathered at the foot of each fan.
        if (dy < 0 && radius < 0.181) {
          const shells = Math.min(Math.abs(radius - 0.09), Math.abs(radius - 0.135), Math.abs(radius - 0.18));
          const rays = Math.abs(Math.sin((Math.atan2(dy, dx) + Math.PI) * 6)) * radius;
          fan = Math.max(fan, coverage(shells, 0.003), coverage(rays, 0.002) * 0.6);
        }
        const diamond = Math.abs(dx) + Math.abs(dy - 0.018);
        fan = Math.max(fan, coverage(Math.abs(diamond - 0.019), 0.003));
      }
      const gold = Math.max(inlay, fan * 0.78);
      const hash = Math.imul(x + y * SIZE + 17, 1597334677) ^ Math.imul(y + 31, 3812015801);
      const fleck = ((hash >>> 0) / 4294967295 - 0.5) * 13;
      const thread = Math.sin(x * Math.PI / 2) * Math.cos(y * Math.PI / 2) * 2;
      for (let channel = 0; channel < 3; channel++) {
        let value = THREE.MathUtils.lerp(palette[0][channel], palette[1][channel], ribbon);
        value = THREE.MathUtils.lerp(value, palette[2][channel], echo * 0.7);
        value = THREE.MathUtils.lerp(value, palette[3][channel], gold);
        color[i + channel] = Math.round(value + fleck + thread);
      }
      color[i + 3] = 255;
    }
    const material = weave.clone();
    material.map = assets.dataTexture(color, SIZE, true);
    return material;
  });
}
