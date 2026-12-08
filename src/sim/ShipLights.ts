import type { PlacementRotation } from '@/sim/types';

export type ShipLightStyle = 'neon_strip' | 'deck_lamp' | 'wall_light';
export interface ShipLightOptions { style: ShipLightStyle; color: string; intensity: number; mount?: 'deck' | 'underwater' }
export interface ShipLight extends ShipLightOptions { x: number; y: number; z: number; rotation: PlacementRotation }

export const SHIP_LIGHT_STYLES: { id: ShipLightStyle; name: string; detail: string }[] = [
  { id: 'neon_strip', name: 'LED Strip', detail: 'Continuous neon trim along a tile edge. R rotates the edge; click consecutive tiles to make a run.' },
  { id: 'deck_lamp', name: 'Deck Lamp', detail: 'A marine bollard with a glowing diffuser for promenades, pool decks and indoor walkways.' },
  { id: 'wall_light', name: 'Wall Light', detail: 'A shielded bulkhead light for inside or outside walls. R chooses the mounting wall.' },
];
export const SHIP_LIGHT_COLORS = [
  { name: 'Warm white', color: '#ffe6b3' }, { name: 'Ice white', color: '#d8f5ff' },
  { name: 'Neon blue', color: '#2448ff' }, { name: 'Cyan', color: '#00e5ff' },
  { name: 'Violet', color: '#9400ff' }, { name: 'Magenta', color: '#ff1493' },
  { name: 'Red', color: '#ff3030' }, { name: 'Amber', color: '#ffae00' },
  { name: 'Lime', color: '#65ff39' },
];

export function validShipLight(value: unknown): value is ShipLight {
  if (!value || typeof value !== 'object') return false;
  const light = value as ShipLight;
  return [light.x, light.y, light.z, light.rotation].every(Number.isInteger)
    && light.rotation >= 0 && light.rotation <= 3
    && SHIP_LIGHT_STYLES.some(style => style.id === light.style)
    && (light.mount === undefined || light.mount === 'deck' || light.mount === 'underwater')
    && typeof light.color === 'string' && /^#[0-9a-f]{6}$/i.test(light.color)
    && Number.isFinite(light.intensity) && light.intensity >= 0.25 && light.intensity <= 2;
}

export const shipLightKey = (light: Pick<ShipLight, 'x' | 'y' | 'z' | 'style' | 'rotation' | 'mount'>): string =>
  `${light.mount ?? 'deck'}:${light.z}:${light.x},${light.y}:${light.style}:${light.style === 'deck_lamp' ? 0 : light.rotation}`;
