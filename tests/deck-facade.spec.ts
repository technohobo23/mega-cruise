import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { cornerArc, deckCorners } from '@/sim/DeckCorners';
import { deckEdgeRemainder, deckShellOffsetX, SLANTED_WINDOW_RAKE } from '@/sim/DeckLayout';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { conformDeckBoundary, conformDeckOutline } from '@/systems/DeckFacade';
import { isInsideDeckSurface } from '@/systems/DeckSurface';
import { shipOutline } from '@/systems/ShipHull';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';
import { ShipRenderer } from '@/systems/ShipRenderer';
import { deckOffsetX, ThreeAssets } from '@/systems/ThreeAssets';

for (const vessel of Object.values(VESSEL_CLASSES)) test(`${vessel.name}: decks retain their default round outline without facades`, () => {
  const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, Math.max(3, vessel.baseDecks), vessel.id);
  deck.clearAllWallsAndDoors();
  for (let z = 0; z < deck.getDeckCount(); z++) {
    const original = vessel.id === 'tiamat' ? tiamatDeckOutline(deck.getCoreWidth(), deck.getHeight(), z) : shipOutline(deck.getWidth(z), deck.getHeight(), z);
    expect(conformDeckOutline(deck, vessel.id, z, original)).toBe(original);
  }
});

for (const vessel of Object.values(VESSEL_CLASSES).filter(vessel => vessel.id !== 'tiamat'))
  test(`${vessel.name}: rear bulkheads preserve the authored rounded stern and even deck setbacks`, () => {
    const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, vessel.maxDecks, vessel.id);
    deck.clearAllWallsAndDoors();
    for (let z = 0; z < deck.getDeckCount(); z++) {
      for (let y = 1; y < deck.getHeight() - 1; y++)
        deck.addWall(0, y, 3, z, z === 0 ? 'slanted_tinted_glass' : 'window_wall');
    }
    const walls = deck.exportAllWalls(), sterns: number[] = [];
    for (let z = 0; z < deck.getDeckCount(); z++) {
      const original = shipOutline(deck.getWidth(z), deck.getHeight(), z);
      const fitted = conformDeckOutline(deck, vessel.id, z, original);
      const aft = Math.min(...fitted.getPoints(32).map(p => p.x));
      expect(aft, `Deck ${z + 1} keeps its rounded exterior apron`).toBeCloseTo(-1.85, 8);
      sterns.push(aft + deckShellOffsetX(z, vessel.id));
      if (z > 0) expect(sterns[z] - sterns[z - 1], `Deck ${z + 1} retains its half-square step`).toBeCloseTo(0.5, 8);
    }
    expect(deck.exportAllWalls()).toEqual(walls);
  });

for (const style of ['slanted_tinted_glass', 'slanted_solid'] as const) test(`${style}: the deck rim follows its own facade tops on both half-deck offsets`, () => {
  const deck = new DeckManager(10, 8, 3); deck.clearAllWallsAndDoors();
  for (const z of [0, 1, 2]) {
    const front = deck.getWidth(z) - 1;
    for (let y = 0; y < 8; y++) deck.addWall(front, y, 1, z, style);
    for (let x = 0; x <= front; x++) for (const [y, edge] of [[0, 0], [7, 2]] as const)
      deck.addWall(x, y, edge, z, style === 'slanted_solid' ? 'solid' : 'tinted_glass');
  }
  const before = deck.exportAllWalls();
  for (const z of [1, 2]) {
    const original = shipOutline(deck.getWidth(z), 8, z), fitted = conformDeckOutline(deck, 'coastal_bucket', z, original);
    expect(fitted).not.toBe(original);
    const points = fitted.getPoints().map(p => ({ x: p.x + deckShellOffsetX(z), y: -p.y }));
    const front = deck.getWidth(z) - 0.5 + deckShellOffsetX(z) - SLANTED_WINDOW_RAKE;
    const clearance = style === 'slanted_solid' ? 0.06 : 0.025;
    expect(Math.max(...points.map(p => p.x))).toBeLessThanOrEqual(front + clearance + 0.00001);
    const side = points.filter(p => p.x > 2 && p.x < front - 1.5);
    expect(Math.min(...side.map(p => p.y))).toBeGreaterThanOrEqual(-0.5 - clearance - 0.00001);
    if (style === 'slanted_tinted_glass') {
      const cx = front - 1, cy = 0.5;
      const corner = points.filter(p => p.x >= cx && p.y <= cy);
      expect(corner.length).toBeGreaterThan(8);
      expect(Math.max(...corner.map(p => Math.hypot(p.x - cx, p.y - cy)))).toBeLessThanOrEqual(1.02501);
    }
  }
  expect(deck.exportAllWalls()).toEqual(before);
  deck.clearAllWallsAndDoors();
  const round = shipOutline(deck.getWidth(1), 8, 1);
  expect(conformDeckOutline(deck, 'coastal_bucket', 1, round)).toBe(round);
});

test('an angled facade corner fills its floor to the walls; removing the walls restores the rounded floor', () => {
  const deck = new DeckManager(10, 6, 2); deck.clearAllWallsAndDoors(); deck.setActiveDeck(1);
  const front = deck.getWidth(1) - 1, edge = deckEdgeRemainder(1);
  const original = deckCorners(deck.getWidth(1), 6).flatMap(corner => cornerArc(corner).map(p => ({ x: p.x + edge, y: p.y })));
  original.sort((a, b) => Math.atan2(a.y - 2.5, a.x - front / 2 - edge) - Math.atan2(b.y - 2.5, b.x - front / 2 - edge));
  const point = { x: front + 0.45 + edge, y: -0.45 };
  expect(isInsideDeckSurface(point, original)).toBe(false);
  class GeometryAssets extends ThreeAssets {
    override label(): THREE.Sprite { return new THREE.Sprite(); }
    override surface<T extends THREE.Material>(key: string, create: () => T): T {
      return key.startsWith('deck/') ? super.surface<THREE.Material>(key, () => new THREE.MeshStandardMaterial()) as T : super.surface(key, create);
    }
  }
  const assets = new GeometryAssets(), renderer = new ShipRenderer(new THREE.Scene(), assets);
  const redraw = () => renderer.redraw(deck, { vesselClassId: 'coastal_bucket', rooms: [], phase: 'drydock' });
  const hits = () => {
    const floor = renderer.root.getObjectByName('deck-floor-1')!;
    floor.updateWorldMatrix(true, true);
    const origin = floor.localToWorld(new THREE.Vector3(point.x, 0.03, point.y));
    return new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0), 0, 0.05)
      .intersectObjects(floor.children.filter(child => child instanceof THREE.Mesh), false);
  };
  try {
    redraw(); expect(hits()).toHaveLength(0);
    deck.addWall(front, 0, 0, 1); deck.addWall(front, 0, 1, 1);
    const fitted = conformDeckBoundary(deck, 'coastal_bucket', 1, original, deckOffsetX(1));
    expect(isInsideDeckSurface(point, fitted)).toBe(true);
    renderer.redrawWalls(deck); expect(hits().length).toBeGreaterThan(0);
    deck.clearAllWallsAndDoors(); renderer.redrawWalls(deck); expect(hits()).toHaveLength(0);
  } finally { renderer.dispose(); assets.dispose(); }
});

test('a lower-deck facade does not indent the deck above it', () => {
  const deck = new DeckManager(10, 8, 2); deck.clearAllWallsAndDoors();
  for (let y = 0; y < deck.getHeight(); y++) deck.addWall(deck.getWidth(0) - 1, y, 1, 0, 'slanted_tinted_glass');
  const original = shipOutline(deck.getWidth(1), deck.getHeight(), 1);
  expect(conformDeckOutline(deck, 'coastal_bucket', 1, original)).toBe(original);
});

test('straight slanted glass returns make square deck corners without any adjoining side panels', () => {
  const deck = new DeckManager(10, 8, 3); deck.clearAllWallsAndDoors();
  for (const z of [0, 1, 2]) for (let y = 0; y < 8; y++)
    deck.addWall(deck.getWidth(z) - 1, y, 1, z, 'slanted_tinted_glass');
  const before = deck.exportAllWalls();
  for (const z of [1, 2]) {
    const original = shipOutline(deck.getWidth(z), 8, z);
    const fitted = conformDeckOutline(deck, 'coastal_bucket', z, original);
    const polygon = fitted.getPoints().map(p => ({ x: p.x, y: -p.y }));
    const front = deck.getWidth(z) - 0.5 - SLANTED_WINDOW_RAKE;
    expect(Math.max(...polygon.map(p => p.x))).toBeLessThanOrEqual(front + 0.02501);
    // These points are inside the real flat return and outside the old round rim.
    for (const y of [-0.49, 7.49]) {
      const point = { x: front - 0.03, y };
      expect(isInsideDeckSurface(point, original.getPoints().map(p => ({ x: p.x, y: -p.y })))).toBe(false);
      expect(isInsideDeckSurface(point, polygon)).toBe(true);
    }
    for (const y of [-0.525, 7.525]) {
      const edge = polygon.filter(p => Math.abs(p.y - y) < 0.00001);
      expect(edge.length).toBeGreaterThanOrEqual(2);
      expect(Math.max(...edge.map(p => p.x)) - Math.min(...edge.map(p => p.x))).toBeGreaterThan(0.4);
    }
  }
  expect(deck.exportAllWalls()).toEqual(before);
});
