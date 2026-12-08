import * as THREE from 'three';
import type { DeckManager } from '@/core/DeckManager';
import { hullProfilePoint, shipOutline, UNDERWATER_LIGHT_PROFILE } from '@/systems/ShipHull';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';

export interface HullLightMount { x: number; y: number; normalX: number; normalY: number }

/** Use the same contour and profile as the rendered hull. */
export function underwaterLightContour(deck: DeckManager): THREE.Vector2[] {
  const width = deck.getWidth(0), height = deck.getHeight(), vessel = deck.getVesselClass();
  const outline = vessel === 'tiamat' ? tiamatDeckOutline(width, height, 0) : shipOutline(width, height);
  const points = outline.getPoints(48)
    .map(p => hullProfilePoint(p, width, height, UNDERWATER_LIGHT_PROFILE));
  if (points[0].distanceToSquared(points[points.length - 1]) < 1e-10) points.pop();
  return points;
}

/** Only perimeter tiles can carry underwater lights; their fixtures snap onto the actual shell. */
export function nearestHullLightMount(contour: THREE.Vector2[], x: number, y: number): HullLightMount | null {
  const point = new THREE.Vector2(x, y);
  let distance = 0.8 ** 2, mount: HullLightMount | null = null;
  const clockwise = THREE.ShapeUtils.isClockWise(contour);
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], edge = contour[(i + 1) % contour.length].clone().sub(a);
    if (edge.lengthSq() < 1e-12) continue;
    const t = THREE.MathUtils.clamp(point.clone().sub(a).dot(edge) / edge.lengthSq(), 0, 1);
    const closest = a.clone().addScaledVector(edge, t), d = closest.distanceToSquared(point);
    if (d > distance) continue;
    const normal = new THREE.Vector2(edge.y, -edge.x).normalize().multiplyScalar(clockwise ? -1 : 1);
    distance = d; mount = { x: closest.x, y: closest.y, normalX: normal.x, normalY: normal.y };
  }
  return mount;
}
