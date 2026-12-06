import * as THREE from 'three';
import { bowLength } from '@/systems/ShipHull';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';
import { TIAMAT_STERN } from '@/sim/VesselDecks';
import { tiamatSternProfile, tiamatSternRows } from '@/sim/DeckLayout';

/** Structural envelope only. Attractions and the upper-deck landmarks are added separately. */
export function tiamatDeckOutline(width: number, height: number, deck: number): THREE.Shape {
  const shape = new THREE.Shape();
  const top = -0.72, bottom = height - 0.28, center = (height - 1) / 2;
  // Extend the grid across the existing apron without moving or reshaping the hull.
  const shift = tiamatSternRows(deck);
  width += shift;
  const { x: stern, radius } = tiamatSternProfile(height, deck);
  const foredeck = bowLength(height) * (deck === 0 ? 1 : deck < 4 ? 0.72 : deck < 8 ? 0.4 : 0.16);
  shape.moveTo(stern + radius, -top);
  shape.lineTo(width - 0.4, -top);
  shape.bezierCurveTo(width + foredeck * 0.35, -top, width + foredeck, -center + height * 0.18, width + foredeck, -center);
  shape.bezierCurveTo(width + foredeck, -center - height * 0.18, width + foredeck * 0.35, -bottom, width - 0.4, -bottom);
  shape.lineTo(stern + radius, -bottom);
  shape.quadraticCurveTo(stern, -bottom, stern, -bottom + radius);
  if (deck >= TIAMAT_STERN.canyonStartDeck) {
    const innerTop = TIAMAT_STERN.wingWidth - 0.5;
    const innerBottom = height - TIAMAT_STERN.wingWidth - 0.5;
    const end = TIAMAT_STERN.canyonLength + shift - 0.5;
    // An open U-shaped perimeter, rather than a hole covered by another deck plate.
    shape.lineTo(stern, -innerBottom - radius);
    shape.quadraticCurveTo(stern, -innerBottom, stern + radius, -innerBottom);
    shape.lineTo(end, -innerBottom);
    shape.lineTo(end, -innerTop);
    shape.lineTo(stern + radius, -innerTop);
    shape.quadraticCurveTo(stern, -innerTop, stern, -innerTop + radius);
  }
  shape.lineTo(stern, -top - radius);
  shape.quadraticCurveTo(stern, -top, stern + radius, -top);
  shape.closePath();
  return shape;
}

export function tiamatHullBounds(width: number, height: number) {
  return { minX: -7.4, maxX: width + bowLength(height) };
}

/** The structural stern arch and high connecting deck frame the open aft promenade. */
export function buildTiamatStern(parent: THREE.Group, assets: ThreeAssets, height: number, activeDeck: number): void {
  const base = deckElevation(TIAMAT_STERN.promenadeDeck);
  if (activeDeck < TIAMAT_STERN.promenadeDeck) return;
  const center = (height - 1) / 2;
  if (activeDeck >= 6) {
    const points = Array.from({ length: 33 }, (_, i) => {
      const t = i / 32 * Math.PI;
      return new THREE.Vector3(-6.65, base + Math.sin(t) * 2.65 + 0.06, center + Math.cos(t) * 2.45);
    });
    for (const [radius, color, offset] of [[0.19, 0xf0f4f5, 0], [0.065, 0x40b9d1, -0.2]]) {
      const curve = new THREE.CatmullRomCurve3(points.map(p => p.clone().add(new THREE.Vector3(offset, 0, 0))));
      const arch = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, radius, 8, false), assets.material(color, 0.15));
      arch.userData.ownedGeometry = true;
      arch.castShadow = arch.receiveShadow = true;
      parent.add(arch);
    }
  }
  if (activeDeck >= 9) {
    // Reserve the suspended aft platform for a later Hideaway-style component.
    assets.box(parent, -4.9, deckElevation(9) - 0.1, center, 2.1, 0.2, height - 4.2, 0xf0f4f5);
    assets.box(parent, -4.9, deckElevation(9) + 0.006, center, 1.95, 0.012, height - 4.3, 0xd6b78c);
    for (const x of [-5.95, -3.85]) {
      assets.box(parent, x, deckElevation(9) + 0.35, center, 0.04, 0.04, height - 4.2, 0xf0f4f5);
      for (let z = 1.6; z < height - 1.6; z += 0.65) assets.box(parent, x, deckElevation(9) + 0.18, z, 0.035, 0.35, 0.035, 0xf0f4f5);
    }
  }
}
