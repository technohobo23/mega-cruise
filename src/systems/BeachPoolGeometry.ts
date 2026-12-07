import * as THREE from 'three';

/** The authored Tiamat shoreline, shared by the fixed and placeable beach pools. */
export function beachPoolShape(center: number, half: number): THREE.Shape {
  const shape = new THREE.Shape(), turn = -3.9, radius = half - 0.2;
  shape.moveTo(-6.04, -(center - radius));
  shape.lineTo(turn, -(center - radius));
  shape.bezierCurveTo(turn + 0.72, -(center - radius), turn + 1.3, -(center - radius * 0.55), turn + 1.3, -center);
  shape.bezierCurveTo(turn + 1.3, -(center + radius * 0.55), turn + 0.72, -(center + radius), turn, -(center + radius));
  shape.lineTo(-6.04, -(center + radius)); shape.closePath();
  return shape;
}

/** Continuous dry-to-wet sand and densely sampled water with the original Tiamat depths and UVs. */
export function beachSurfaces(center: number, half: number, elevation: number, waterY: number): {
  sand: THREE.BufferGeometry; water: THREE.BufferGeometry;
} {
  const radius = half - 0.2;
  const shore = [
    new THREE.CubicBezierCurve(new THREE.Vector2(-3.9, center - radius), new THREE.Vector2(-3.18, center - radius),
      new THREE.Vector2(-2.6, center - radius * 0.55), new THREE.Vector2(-2.6, center)),
    new THREE.CubicBezierCurve(new THREE.Vector2(-2.6, center), new THREE.Vector2(-2.6, center + radius * 0.55),
      new THREE.Vector2(-3.18, center + radius), new THREE.Vector2(-3.9, center + radius)),
  ];
  const positions: number[] = [], waterPositions: number[] = [], uv: number[] = [], depths: number[] = [], indices: number[] = [];
  const rows = 64, columns = 40;
  for (let row = 0; row <= rows; row++) {
    const edge = row <= rows / 2 ? shore[0].getPoint(row / (rows / 2)) : shore[1].getPoint((row - rows / 2) / (rows / 2));
    for (let column = 0; column <= columns; column++) {
      const x = THREE.MathUtils.lerp(-6.04, edge.x, column / columns);
      const slope = THREE.MathUtils.smoothstep(edge.x - x, 0, 1.6);
      const height = elevation + 0.014 - slope * 0.24
        + Math.sin(x * 44 + Math.sin(edge.y * 11)) * 0.0015 * Math.sin(slope * Math.PI);
      positions.push(x, height, edge.y);
      waterPositions.push(x, waterY, edge.y);
      uv.push(x, edge.y); depths.push(waterY - height);
      if (row < rows && column < columns) {
        const a = row * (columns + 1) + column, b = a + columns + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const sand = new THREE.BufferGeometry(), water = new THREE.BufferGeometry();
  for (const [geometry, vertices] of [[sand, positions], [water, waterPositions]] as const) {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices); geometry.computeVertexNormals();
  }
  water.setAttribute('beachDepth', new THREE.Float32BufferAttribute(depths, 1));
  water.userData.batchAttributes = ['beachDepth'];
  return { sand, water };
}
