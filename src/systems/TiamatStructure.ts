import * as THREE from 'three';
import { appendBow, bowLength } from '@/systems/ShipHull';
import { TIAMAT_STERN } from '@/sim/VesselDecks';
import { tiamatSternProfile, tiamatSternRows } from '@/sim/DeckLayout';

/** Structural envelope only. Attractions and the upper-deck landmarks are added separately. */
export function tiamatDeckOutline(width: number, height: number, deck: number): THREE.Shape {
  const shape = new THREE.Shape();
  const top = -0.72, bottom = height - 0.28;
  // Extend the grid across the existing apron without moving or reshaping the hull.
  const shift = tiamatSternRows(deck);
  width += shift;
  const { x: stern, radius } = tiamatSternProfile(height, deck);
  shape.moveTo(stern + radius, -top);
  appendBow(shape, width, height, deck);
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
  return { minX: -TIAMAT_STERN.depth - TIAMAT_STERN.lowerApronRows, maxX: width + bowLength(height) };
}
