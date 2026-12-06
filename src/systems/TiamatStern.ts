import * as THREE from 'three';
import { TIAMAT_CROSSWAY, TIAMAT_STERN, tiamatSternProfile } from '@/sim/DeckLayout';
import { deckElevation, deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { beachOverflowMaterial, beachSandMaterial, beachWaterMaterial, TIAMAT_POOL_WATER_Y } from '@/systems/TiamatBeachMaterials';

const WHITE = 0xf3f6f5;

function mesh(parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const result = new THREE.Mesh(geometry, material);
  result.userData.ownedGeometry = true;
  result.castShadow = !material.transparent;
  result.receiveShadow = true;
  parent.add(result);
  return result;
}

function glazing(assets: ThreeAssets): THREE.MeshStandardMaterial {
  return assets.surface('tiamat-stern-glass', () => new THREE.MeshPhysicalMaterial({
    color: 0x355865, metalness: 0.35, roughness: 0.19, transparent: true, opacity: 0.72,
    depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.8,
  }));
}

/** A vertical ribbon following the exact curved perimeter, with no new deck footprint. */
function curtain(parent: THREE.Group, points: THREE.Vector2[], bottom: number, top: number,
  material: THREE.Material): void {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  points.forEach((point, i) => {
    positions.push(point.x, bottom, -point.y, point.x, top, -point.y);
    uv.push(i, 0, i, 1);
    if (i > 0) { const a = (i - 1) * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  mesh(parent, geometry, material);
}

function balconies(parent: THREE.Group, assets: ThreeAssets, width: number, height: number, activeDeck: number): void {
  const assembly = new THREE.Group(); assembly.name = 'tiamat-stern-balconies'; parent.add(assembly);
  const white = assets.surface('tiamat-stern-porcelain', () => new THREE.MeshStandardMaterial({ color: WHITE, roughness: 0.3, side: THREE.DoubleSide }));
  for (let deck = 1; deck <= activeDeck; deck++) {
    const group = new THREE.Group();
    group.name = `tiamat-stern-balconies-${deck}`;
    group.position.x = deckOffsetX(deck, 'tiamat');
    assembly.add(group);
    const outline = tiamatDeckOutline(width, height, deck).getPoints(40);
    const stern = tiamatSternProfile(height, deck);
    const limit = stern.x + stern.radius;
    // Glass belongs only on the rounded backs, never along the straight wing sides.
    let run: THREE.Vector2[] = [];
    const finish = () => {
      if (run.length < 2) { run = []; return; }
      const elevation = deckElevation(deck);
      curtain(group, run, elevation - 0.58, elevation - 0.19, glazing(assets));
      curtain(group, run, elevation - 0.21, elevation - 0.13, white);
      curtain(group, run, elevation - 0.59, elevation - 0.55, white);
      const path = new THREE.CurvePath<THREE.Vector2>();
      for (let i = 1; i < run.length; i++) path.add(new THREE.LineCurve(run[i - 1], run[i]));
      for (const point of path.getSpacedPoints(Math.ceil(path.getLength() / 0.72))) {
        const upright = new THREE.Mesh(assets.geometry('tiamat-stern-divider', () => new THREE.BoxGeometry(1, 1, 1)), white);
        upright.position.set(point.x, elevation - 0.375, -point.y);
        upright.scale.set(0.025, 0.4, 0.025);
        group.add(upright);
      }
      run = [];
    };
    for (let i = 1; i < outline.length; i++) {
      let from = outline[i - 1].clone(), to = outline[i].clone();
      if (from.x > limit && to.x > limit) { finish(); continue; }
      if (from.x > limit) from.lerp(to, (from.x - limit) / (from.x - to.x));
      if (to.x > limit) to.lerp(from, (to.x - limit) / (to.x - from.x));
      if (from.distanceToSquared(to) < 1e-12) continue;
      if (run.length && run[run.length - 1].distanceToSquared(from) > 1e-8) finish();
      if (!run.length) run.push(from);
      run.push(to);
    }
    finish();
  }
  assets.batch(assembly);
  for (const child of [...assembly.children]) if (child instanceof THREE.Group) child.removeFromParent();
}

/** A broad ribbon set on the extended lower apron. */
function archGeometry(center: number, halfSpan: number, rise: number, band: number, depth: number): THREE.BufferGeometry {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const segments = 64;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments * Math.PI;
    for (const side of [-1, 1]) for (const inner of [0, 1]) {
      positions.push(-7.13 - TIAMAT_STERN.lowerApronRows - Math.sin(t) * 0.06 + Math.cos(t) ** 2 * 0.25 + side * depth / 2,
        deckElevation(TIAMAT_STERN.promenadeDeck) + 0.04 + Math.sin(t) * (rise - inner * band),
        center + Math.cos(t) * (halfSpan - inner * band));
      uv.push(i / segments, inner);
    }
    if (i) {
      const a = (i - 1) * 4, b = i * 4;
      for (const [j, k] of [[0, 1], [1, 3], [3, 2], [2, 0]]) indices.push(a + j, b + j, a + k, a + k, b + j, b + k);
    }
  }
  indices.push(0, 1, 2, 1, 3, 2);
  const end = segments * 4;
  indices.push(end, end + 2, end + 1, end + 1, end + 2, end + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function sternArch(parent: THREE.Group, assets: ThreeAssets, height: number): void {
  const group = new THREE.Group();
  group.name = 'tiamat-stern-arch'; parent.add(group);
  const center = (height - 1) / 2, span = height / 2 - 1.2;
  mesh(group, archGeometry(center, span, 3.8, 0.34, 0.34), assets.material(WHITE, 0.1, 0.3));
  const inset = mesh(group, archGeometry(center, span - 0.11, 3.69, 0.11, 0.015), assets.material(0x159bd4, 0.3, 0.25));
  inset.position.x = -0.18;
  assets.batch(group);
}

function roundedRect(x0: number, x1: number, z0: number, z1: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(x0 + radius, -z0); shape.lineTo(x1 - radius, -z0);
  shape.quadraticCurveTo(x1, -z0, x1, -z0 - radius); shape.lineTo(x1, -z1 + radius);
  shape.quadraticCurveTo(x1, -z1, x1 - radius, -z1); shape.lineTo(x0 + radius, -z1);
  shape.quadraticCurveTo(x0, -z1, x0, -z1 + radius); shape.lineTo(x0, -z0 - radius);
  shape.quadraticCurveTo(x0, -z0, x0 + radius, -z0); shape.closePath();
  return shape;
}

function slab(parent: THREE.Group, shape: THREE.Shape, elevation: number, thickness: number, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 16 });
  geometry.rotateX(-Math.PI / 2);
  const result = mesh(parent, geometry, material); result.position.y = elevation;
  return result;
}

function beachPool(center: number, half: number): THREE.Shape {
  const shape = new THREE.Shape(), turn = -3.9, radius = half - 0.2;
  shape.moveTo(-6.04, -(center - radius));
  shape.lineTo(turn, -(center - radius));
  shape.bezierCurveTo(turn + 0.72, -(center - radius), turn + 1.3, -(center - radius * 0.55), turn + 1.3, -center);
  shape.bezierCurveTo(turn + 1.3, -(center + radius * 0.55), turn + 0.72, -(center + radius), turn, -(center + radius));
  shape.lineTo(-6.04, -(center + radius)); shape.closePath();
  return shape;
}

/** One continuous sand bed, from dry beach to submerged floor, following the exact basin curves. */
function beachSurfaces(center: number, half: number, elevation: number, waterY: number): {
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

function poolTerrace(parent: THREE.Group, assets: ThreeAssets, height: number, deckFinish?: THREE.Material): void {
  const terrace = new THREE.Group(); terrace.name = 'tiamat-stern-pool-terrace'; parent.add(terrace);
  const center = (height - 1) / 2, half = height / 2 - TIAMAT_STERN.wingWidth;
  const z0 = center - half, z1 = center + half, elevation = deckElevation(TIAMAT_CROSSWAY.deck);
  // Straight landings extend all the way to both wing edges; there is no rounded gap at either joint.
  const footprint = roundedRect(TIAMAT_CROSSWAY.minX, TIAMAT_CROSSWAY.maxX, z0, z1, 0);
  const pool = beachPool(center, half);
  // Cut the basin out of both the deck finish and its supporting slab.
  footprint.holes.push(new THREE.Path(pool.getPoints(20).reverse()));
  slab(terrace, footprint, elevation - 0.22, 0.21, assets.material(WHITE, 0.1, 0.3));
  slab(terrace, footprint, elevation - 0.009, 0.012, deckFinish ?? assets.material(0xd6b78c));
  const basin = new THREE.Group(); basin.name = 'tiamat-stern-beach-pool'; terrace.add(basin);
  const waterY = TIAMAT_POOL_WATER_Y;
  const surfaces = beachSurfaces(center, half, elevation, waterY);
  const beach = mesh(basin, surfaces.sand, beachSandMaterial(assets, waterY));
  beach.name = 'tiamat-stern-sand-entry';
  const water = mesh(basin, surfaces.water, beachWaterMaterial(assets));
  water.name = 'tiamat-stern-beach-water'; water.renderOrder = 2;
  // The straight aft edge spills over a submerged lip; the curved sandy shore stays open.
  const wetEdge = [new THREE.Vector2(-3.9, -(z0 + 0.2)), new THREE.Vector2(-6.04, -(z0 + 0.2)),
    new THREE.Vector2(-6.04, -(z1 - 0.2)), new THREE.Vector2(-3.9, -(z1 - 0.2))];
  curtain(basin, wetEdge, elevation - 0.23, waterY - 0.006, glazing(assets));
  curtain(basin, [new THREE.Vector2(-6.065, -(z0 + 0.2)), new THREE.Vector2(-6.065, -(z1 - 0.2))],
    elevation - 0.205, waterY, beachOverflowMaterial(assets));
  assets.batch(basin);
  // Water must be excluded from its own scene captures, including after static batching.
  for (const child of basin.children) if (child instanceof THREE.Mesh
    && (child.material as THREE.Material).userData.oceanCapture === false) child.userData.oceanCapture = false;
  basin.userData.staticBatch = false;
  for (const x of [TIAMAT_CROSSWAY.minX + 0.05, TIAMAT_CROSSWAY.maxX - 0.05]) {
    assets.box(terrace, x, elevation + 0.33, center, 0.045, 0.04, half * 2, WHITE, 0.2);
    curtain(terrace, [new THREE.Vector2(x, -z0), new THREE.Vector2(x, -z1)], elevation + 0.04, elevation + 0.31, glazing(assets));
    for (let z = z0; z <= z1 + 0.01; z += 0.5) assets.box(terrace, x, elevation + 0.18, z, 0.025, 0.32, 0.025, WHITE);
  }
  for (const x of [-5.8, -2]) assets.box(terrace, x, elevation - 0.28, center, 0.15, 0.2, half * 2 + 0.05, WHITE);
  assets.batch(terrace);
}

/** Reference-inspired architecture retaining the existing construction coordinates. */
export function buildTiamatStern(parent: THREE.Group, assets: ThreeAssets, height: number, activeDeck: number, width = 70, deckFinish?: THREE.Material): THREE.Group {
  const assembly = new THREE.Group(); assembly.name = 'tiamat-stern'; parent.add(assembly);
  balconies(assembly, assets, width, height, activeDeck);
  if (activeDeck >= 7) sternArch(assembly, assets, height);
  if (activeDeck >= TIAMAT_CROSSWAY.deck) poolTerrace(assembly, assets, height, deckFinish);
  // Keep independently batched parts intact during enclosing hull batching.
  assembly.userData.staticBatch = false;
  return assembly;
}
