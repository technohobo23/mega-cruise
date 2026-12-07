import * as THREE from 'three';
import type { FoodVenueId } from '@/sim/types';
import { ThreeAssets } from '@/systems/ThreeAssets';

const SIZE = 256;
const TAU = Math.PI * 2;
const fract = (n: number) => n - Math.floor(n);
const mod = (n: number, period: number) => (n % period + period) % period;

export const FOOD_FLOOR_STYLES: Record<FoodVenueId, string> = {
  hot_dog_stand: 'Red and ivory diner tiles',
  pizza_stand: 'Aged ivory and charcoal pizzeria tiles',
  sushi_bar: 'Natural bamboo boards',
  bar: 'Dark oak planks',
  hibachi: 'Charcoal slate pavers',
  steakhouse: 'Walnut parquet',
  mexican_restaurant: 'Terracotta with Talavera ceramic accents',
  italian_restaurant: 'Travertine with dark marble diamonds',
  thai_restaurant: 'Honey teak parquet',
  chinese_restaurant: 'Ivory octagons with jade marble insets',
};

/** Color, small tonal variation, surface height and roughness, all in texture space. */
type Finish = [number, number, number, number];

function wood(u: number, v: number, parquet: boolean, bamboo: boolean, dark: boolean): Finish {
  let across: number, along: number, board: number;
  if (parquet) {
    // Each square contains four real slats; alternating grain makes a basket-weave parquet.
    const bx = Math.floor(u * 2), by = Math.floor(v * 2);
    const turn = (bx + by) % 2 === 0;
    const x = fract((turn ? v : u) * 2), y = fract((turn ? u : v) * 2);
    across = x * 4; along = y; board = bx * 7 + by * 3 + Math.floor(across);
  } else {
    across = u * (bamboo ? 12 : 5);
    along = fract(v * 2 + (Math.floor(across) % 2) * 0.5);
    board = Math.floor(across) * 7 + Math.floor(v * 2 + (Math.floor(across) % 2) * 0.5);
  }
  const cross = fract(across);
  const joint = Math.min(cross, 1 - cross) < 0.018 || Math.min(along, 1 - along) < 0.008;
  if (joint) return [dark ? 0x2f251e : 0x756044, 0, 70, 0.9];
  const grain = Math.sin(cross * 51 + Math.sin(along * TAU) * 1.5)
    + Math.sin(cross * 127 + Math.sin(along * TAU * 2)) * 0.35;
  const tone = Math.sin(board * 12.3) * (bamboo ? 7 : 14);
  const color = bamboo ? 0xc8b48a : parquet ? (dark ? 0x755138 : 0xba8f58) : 0x6a4b33;
  const bambooNode = bamboo && Math.abs(along - 0.48) < 0.008 ? -13 : 0;
  return [color, tone + grain * 3 + bambooNode, 145 + grain * 4, dark ? 0.55 : 0.66];
}

function stone(u: number, v: number): number {
  // Integer periods and a periodic warp join across the instanced deck tile edges.
  return Math.sin(TAU * (u * 3 + v * 2) + Math.sin(v * TAU * 2) * 0.7) * 3
    + Math.sin(TAU * (u * 9 - v * 7)) * 1.5;
}

function finish(type: FoodVenueId, u: number, v: number): Finish {
  if (type === 'sushi_bar') return wood(u, v, false, true, false);
  if (type === 'bar') return wood(u, v, false, false, true);
  if (type === 'steakhouse') return wood(u, v, true, false, true);
  if (type === 'thai_restaurant') return wood(u, v, true, false, false);

  if (type === 'hibachi') {
    const row = Math.floor(v * 4), sx = u * 2 + (row % 2) * 0.5;
    const x = fract(sx), y = fract(v * 4);
    if (Math.min(x, 1 - x) < 0.012 || Math.min(y, 1 - y) < 0.023) return [0x282e2c, 0, 60, 0.97];
    const tone = Math.sin(Math.floor(sx) * 17 + row * 9) * 7;
    return [0x52534c, tone + stone(u, v), 139 + stone(u, v) * 2, 0.88];
  }

  const sx = u * 4, sy = v * 4;
  const ix = Math.floor(sx), iy = Math.floor(sy), x = fract(sx), y = fract(sy);
  const edge = Math.min(x, 1 - x, y, 1 - y);
  const corner = Math.min(x, 1 - x) + Math.min(y, 1 - y);

  if (type === 'mexican_restaurant') {
    if (edge < 0.025) return [0xbda785, stone(u, v), 65, 0.95];
    if ((ix + iy) % 4 === 0) {
      const dx = x - 0.5, dy = y - 0.5, radius = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const petal = Math.abs(radius - (0.19 + 0.065 * Math.cos(angle * 8))) < 0.035;
      const border = edge < 0.085 || Math.abs(radius - 0.35) < 0.018;
      const color = radius < 0.07 ? 0xc18b37 : petal || border ? 0x346b89 : 0xe1d5b7;
      return [color, stone(u, v) * 0.4, 151, 0.52];
    }
    return [0xb97c54, Math.sin(ix * 13 + iy * 7) * 10 + stone(u, v) * 2,
      140 + stone(u, v) * 2, 0.86];
  }

  if (type === 'italian_restaurant') {
    if (corner < 0.13) return [0x474940, stone(u, v), 148, 0.42];
    if (edge < 0.012) return [0xc0b496, 0, 95, 0.88];
    const vein = Math.pow(Math.abs(Math.sin(TAU * (u * 3 + v) + Math.sin(v * TAU) * 0.7)), 15);
    return [0xdaceaf, stone(u, v) - vein * 10 + Math.sin(ix * 7 + iy * 9) * 4, 146, 0.64];
  }

  if (type === 'chinese_restaurant') {
    // Cutting the four corners of every cream square forms jade diamonds between octagons.
    const cut = Math.abs(corner - 0.26) < 0.022;
    if (cut || (corner > 0.26 && edge < 0.014)) return [0xb8b899, 0, 85, 0.75];
    const jade = corner < 0.26;
    const vein = Math.pow(Math.abs(Math.sin(TAU * (u * 5 - v * 3) + Math.cos(v * TAU))), 14);
    return [jade ? 0x416d5b : 0xe3ddc2, stone(u, v) - vein * (jade ? 9 : 6), 148, jade ? 0.42 : 0.5];
  }

  // Casual counters keep diner and pizzeria ceramics, with different colors and diagonal setting.
  const diagonal = type === 'pizza_stand';
  const tx = diagonal ? mod((u + v) * 4, 8) : sx;
  const ty = diagonal ? mod((v - u) * 4, 8) : sy;
  const grout = Math.min(fract(tx), 1 - fract(tx), fract(ty), 1 - fract(ty)) < 0.02;
  if (grout) return [0xbeb6a0, 0, 85, 0.88];
  const alternate = (Math.floor(tx) + Math.floor(ty)) % 2;
  return [alternate ? diagonal ? 0x585c53 : 0xb75b49 : 0xe8ddc1, stone(u, v), 146, 0.64];
}

/** Seamless, material-specific finishes without repeated frames around individual deck cells. */
export function foodVenueFloor(assets: ThreeAssets, type: FoodVenueId): THREE.MeshStandardMaterial {
  return assets.surface(`deck/food/${type}`, () => {
    const colors = new Uint8Array(SIZE * SIZE * 4);
    const relief = new Uint8Array(colors.length), roughness = new Uint8Array(colors.length);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const [color, tone, height, rough] = finish(type, x / SIZE, y / SIZE);
      const i = (y * SIZE + x) * 4;
      const hash = Math.imul(x + y * SIZE + 17, 1597334677) ^ Math.imul(y + 31, 3812015801);
      const grain = ((hash >>> 0) / 4294967295 - 0.5) * 4;
      for (let c = 0; c < 3; c++) {
        colors[i + c] = THREE.MathUtils.clamp((color >> (16 - c * 8) & 255) + tone + grain, 0, 255);
        relief[i + c] = THREE.MathUtils.clamp(height + grain, 0, 255);
        roughness[i + c] = THREE.MathUtils.clamp(rough * 255 + grain, 0, 255);
      }
      colors[i + 3] = relief[i + 3] = roughness[i + 3] = 255;
    }
    const material = new THREE.MeshStandardMaterial({
      map: assets.dataTexture(colors, SIZE, true), bumpMap: assets.dataTexture(relief, SIZE),
      roughnessMap: assets.dataTexture(roughness, SIZE), bumpScale: 0.0015,
      roughness: 1, metalness: 0, envMapIntensity: 0.35,
    });
    material.userData.floorStyle = FOOD_FLOOR_STYLES[type];
    return material;
  });
}
