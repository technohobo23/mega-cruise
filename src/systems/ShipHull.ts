import * as THREE from 'three';

/** Tiamat's rounded foredeck, stepping back on the higher decks. */
export const bowLength = (height: number, deck = 0): number =>
  Math.max(7.4, height * 0.65) * (deck === 0 ? 1 : deck < 4 ? 0.72 : deck < 8 ? 0.4 : 0.16);
export const HULL_WATERLINE_Y = -0.17;
export const HULL_KEEL_Y = -1.05;
export const HULL_BILGE_Y = -0.84;
export const HULL_BILGE_BEAM = 0.76;
/** A shared hull ring keeps submerged fixtures flush with the antifouling shell. */
export const UNDERWATER_LIGHT_PROFILE = { y: -0.61, beam: 0.91, bow: 0.55, stern: 0.16 };

export function hullProfilePoint(p: THREE.Vector2, width: number, height: number,
  profile: { beam: number; bow: number; stern: number }): THREE.Vector2 {
  const bowT = THREE.MathUtils.clamp((p.x - (width - 0.4)) / (bowLength(height) + 0.4), 0, 1);
  const sternT = THREE.MathUtils.clamp((0.4 - p.x) / 2.25, 0, 1);
  const center = (height - 1) / 2;
  return new THREE.Vector2(p.x - profile.bow * bowT + profile.stern * sternT,
    center + (-p.y - center) * profile.beam);
}

/** The shared bow profile runs from the port side around the rounded stem to starboard. */
export function appendBow(shape: THREE.Shape, width: number, height: number, deck = 0): void {
  const top = -0.72, bottom = height - 0.28, center = (height - 1) / 2;
  const foredeck = bowLength(height, deck);
  shape.lineTo(width - 0.4, -top);
  shape.bezierCurveTo(width + foredeck * 0.35, -top, width + foredeck, -center + height * 0.18, width + foredeck, -center);
  shape.bezierCurveTo(width + foredeck, -center - height * 0.18, width + foredeck * 0.35, -bottom, width - 0.4, -bottom);
}

/** Rounded accommodation fronts above the original exposed foredeck. */
export function shipOutline(width: number, height: number, deck = 0): THREE.Shape {
  const shape = new THREE.Shape();
  const top = -0.72, bottom = height - 0.28, center = (height - 1) / 2;
  shape.moveTo(-0.6, -top);
  if (deck === 0) {
    appendBow(shape, width, height);
  } else {
    // One reserved tile supplies the curve; the extra .22 is the existing side overhang.
    const front = width - 0.5, radiusX = 1, radiusY = 1.22;
    shape.lineTo(front - radiusX, -top);
    shape.absellipse(front - radiusX, -top - radiusY, radiusX, radiusY, Math.PI / 2, 0, true, 0);
    shape.lineTo(front, -bottom + radiusY);
    shape.absellipse(front - radiusX, -bottom + radiusY, radiusX, radiusY, 0, -Math.PI / 2, true, 0);
  }
  shape.lineTo(-0.6, -bottom);
  shape.quadraticCurveTo(-1.85, -bottom, -1.85, -center);
  shape.quadraticCurveTo(-1.85, -top, -0.6, -top);
  return shape;
}

/** Closed underwater body with rounded bilges, a flat keel, and a raked bow stem. */
export function underwaterHullGeometry(width: number, height: number, outline = shipOutline(width, height), outlineOffsetX = 0): THREE.BufferGeometry {
  const contour = outline.getPoints(48).map(p => new THREE.Vector2(p.x + outlineOffsetX, p.y));
  if (contour[0].distanceTo(contour[contour.length - 1]) < 0.0001) contour.pop();
  if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
  const profiles = [
    { y: HULL_WATERLINE_Y, beam: 1, bow: 0, stern: 0 },
    { y: -0.34, beam: 0.98, bow: 0.14, stern: 0.05 },
    UNDERWATER_LIGHT_PROFILE,
    { y: HULL_BILGE_Y, beam: HULL_BILGE_BEAM, bow: 1.05, stern: 0.32 },
    { y: HULL_KEEL_Y, beam: 0.42, bow: 1.55, stern: 0.55 },
  ];
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const rings: THREE.Vector2[][] = [];
  for (const profile of profiles) {
    const ring = contour.map((p) => {
      const { x, y: z } = hullProfilePoint(p, width, height, profile);
      positions.push(x, profile.y, z);
      uv.push(x, z);
      return new THREE.Vector2(x, z);
    });
    rings.push(ring);
  }
  const count = contour.length;
  // The shape's XY convention becomes clockwise in world XZ after conversion.
  for (let ring = 0; ring < profiles.length - 1; ring++) {
    for (let i = 0; i < count; i++) {
      const a = ring * count + i, b = ring * count + (i + 1) % count;
      const c = b + count, d = a + count;
      indices.push(a, c, b, a, d, c);
    }
  }
  for (const ring of [0, profiles.length - 1]) {
    const points = rings[ring];
    for (const triangle of THREE.ShapeUtils.triangulateShape(points, [])) {
      const [a, b, c] = triangle;
      const cross = (points[b].x - points[a].x) * (points[c].y - points[a].y) -
        (points[b].y - points[a].y) * (points[c].x - points[a].x);
      const flip = ring === 0 ? cross > 0 : cross < 0;
      indices.push(ring * count + a, ring * count + (flip ? c : b), ring * count + (flip ? b : c));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Thin side/stern walls with an open bow: there is no opaque backing behind glazing. */
export function cabinWallOutline(width: number, height: number): THREE.Shape {
  const shape = new THREE.Shape();
  const front = width - 1.5, top = -0.5, bottom = height - 0.5, center = (height - 1) / 2;
  const thickness = 0.12;
  shape.moveTo(front, -top);
  shape.lineTo(-0.6, -top);
  shape.quadraticCurveTo(-1.85, -top, -1.85, -center);
  shape.quadraticCurveTo(-1.85, -bottom, -0.6, -bottom);
  shape.lineTo(front, -bottom);
  shape.lineTo(front, -bottom + thickness);
  shape.lineTo(-0.6, -bottom + thickness);
  shape.quadraticCurveTo(-1.85 + thickness, -bottom + thickness, -1.85 + thickness, -center);
  shape.quadraticCurveTo(-1.85 + thickness, -top - thickness, -0.6, -top - thickness);
  shape.lineTo(front, -top - thickness);
  shape.closePath();
  return shape;
}
