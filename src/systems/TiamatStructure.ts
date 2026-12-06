import * as THREE from 'three';
import { appendBow, bowLength } from '@/systems/ShipHull';
import { TIAMAT_STERN } from '@/sim/VesselDecks';
import { SLANTED_WINDOW_RAKE, tiamatSternProfile } from '@/sim/DeckLayout';

/** Structural envelope only. Attractions and the upper-deck landmarks are added separately. */
export function tiamatDeckOutline(width: number, height: number, deck: number): THREE.Shape {
  const shape = new THREE.Shape();
  const top = -0.72, bottom = height - 0.28;
  // Shared grid width stays fixed; the visual apron overhangs aft of x=0.
  const originalStern = -TIAMAT_STERN.depth + deck * (TIAMAT_STERN.setback + SLANTED_WINDOW_RAKE)
    - (deck < TIAMAT_STERN.canyonStartDeck ? TIAMAT_STERN.lowerApronRows : 0);
  const { radius } = tiamatSternProfile(height, deck);
  const stern = originalStern;
  shape.moveTo(stern + radius, -top);
  appendBow(shape, width, height, deck);
  shape.lineTo(stern + radius, -bottom);
  shape.quadraticCurveTo(stern, -bottom, stern, -bottom + radius);
  if (deck >= TIAMAT_STERN.canyonStartDeck) {
    const innerTop = TIAMAT_STERN.wingWidth - 0.5;
    const innerBottom = height - TIAMAT_STERN.wingWidth - 0.5;
    const end = TIAMAT_STERN.canyonLength - 0.5;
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
  return { minX: -TIAMAT_STERN.depth - TIAMAT_STERN.lowerApronRows, maxX: width + bowLength(height) };
}
