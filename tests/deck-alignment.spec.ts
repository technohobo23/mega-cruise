import { expect, test } from '@playwright/test';
import { DeckManager } from '@/core/DeckManager';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { deckOffsetX } from '@/systems/ThreeAssets';
import { deckColumnOffsetX, deckEdgeRemainder, deckShellOffsetX } from '@/sim/DeckLayout';
import { shipOutline } from '@/systems/ShipHull';
import { GridInteraction } from '@/systems/GridInteraction';
import * as THREE from 'three';

for (const vessel of Object.values(VESSEL_CLASSES)) {
  test(`${vessel.name}: deck squares and stair columns align above the gangway`, () => {
    for (let count = Math.max(2, vessel.baseDecks); count <= vessel.maxDecks; count++) {
      const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, count, vessel.id);
      const gangway = deck.getGangwayCell(0);
      const worldX = gangway.x + deckOffsetX(0, vessel.id);
      for (let z = 0; z < count; z++) {
        const cell = deck.getGangwayCell(z);
        expect(cell.x + deckOffsetX(z, vessel.id), `gangway column on Deck ${z + 1}`).toBeCloseTo(worldX, 10);
        expect(cell.y).toBe(gangway.y);
        // Both edges of every interior square lie on the same half-unit grid.
        for (let x = 1; x < deck.getWidth(z) - 1; x++) {
          expect((x + deckOffsetX(z, vessel.id)) % 1).toBe(0);
        }
        if (vessel.id !== 'tiamat' && z > 0) {
          const current = shipOutline(deck.getWidth(z), vessel.baseHeight, z).getPoints(48)
            .map(p => p.x + deckShellOffsetX(z, vessel.id));
          const previous = shipOutline(deck.getWidth(z - 1), vessel.baseHeight, z - 1).getPoints(48)
            .map(p => p.x + deckShellOffsetX(z - 1, vessel.id));
          expect(Math.min(...current) - Math.min(...previous), 'stern retains its half-square step').toBeCloseTo(0.5, 8);
          if (z > 1) expect(Math.max(...previous) - Math.max(...current), 'bow retains its half-square step').toBeCloseTo(0.5, 8);
          expect(deckEdgeRemainder(z, vessel.id)).toBe(z % 2 / 2);
          expect(deck.isBuildableCell(0, 2, z)).toBe(z % 2 === 0);
        }
      }
      const plan = deck.planStairPlacement('column', gangway.x, Math.floor(vessel.baseHeight / 2), 0)!;
      expect(plan).toHaveLength(count);
      for (const cell of plan) {
        expect(cell.x + deckOffsetX(cell.z, vessel.id), `stair column on Deck ${cell.z + 1}`).toBeCloseTo(worldX, 10);
      }
    }
  });
}

test('saved stairs reconnect once on aligned squares while partitions and rooms retain their cells', () => {
  const deck = new DeckManager(12, 8, 3, 'party_ferry');
  const stairs = [0, 1, 2].map(z => ({ x: 6 - z, y: 3, z, graphic: 'column' as const, rotation: 1 as const }));
  const walls = [{ x: 2, y: 2, edge: 0 as const, z: 1, style: 'glass' as const }];
  const doors = [{ x: 3, y: 2, edge: 0 as const, z: 1 }];
  deck.importAllWalls(12, 8, 3, walls, doors, stairs, false, 1, 2, 3);
  const aligned = stairs.map(cell => ({ ...cell, x: 6 - deckColumnOffsetX(cell.z, 'party_ferry') }));
  expect(deck.exportAllStairs()).toEqual(aligned);
  expect(deck.exportAllWalls()).toEqual(walls);
  expect(deck.exportAllDoors()).toEqual(doors);
  expect(deck.computeShipAccessConnectivity([]).stairsConnectAllDecks).toBe(true);
  deck.importAllWalls(12, 8, 3, walls, doors, deck.exportAllStairs());
  expect(deck.exportAllStairs()).toEqual(aligned);
  const bowStairs = stairs.map(cell => ({ ...cell, x: 13 - cell.z }));
  deck.importAllWalls(12, 8, 3, walls, doors, bowStairs, false, 1, 2, 3);
  expect(deck.exportAllStairs()).toHaveLength(3);
  expect(deck.exportAllStairs().map(cell => cell.x + deckColumnOffsetX(cell.z))).toEqual([12, 12, 12]);
  expect(deck.computeShipAccessConnectivity([]).stairsConnectAllDecks).toBe(true);
});

test('wall picking follows both half-width end strips and leaves interior bulkheads on the grid', () => {
  expect(GridInteraction.perimeterEdge(new THREE.Vector3(13, 0, 3), 13, 8, 0.5)).toMatchObject({ x: 12, y: 3, edge: 1 });
  expect(GridInteraction.perimeterEdge(new THREE.Vector3(0, 0, 3), 13, 8, 0.5)).toMatchObject({ x: 0, y: 3, edge: 3 });
  expect(GridInteraction.perimeterEdge(new THREE.Vector3(3.75, 0, -0.5), 13, 8, 0.5)).toMatchObject({ x: 3, y: 0, edge: 0 });
  expect(GridInteraction.perimeterEdge(new THREE.Vector3(3.5, 0, 3), 13, 8, 0.5)).toBeNull();
  expect(GridInteraction.perimeterEdge(new THREE.Vector3(14, 0, 3), 13, 8, 0.5)).toBeNull();
});
