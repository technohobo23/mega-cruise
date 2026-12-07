import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { GameSim } from '@/sim/GameSim';
import { DOCK_DAY_SECONDS, sampleDayNight, wrapHour } from '@/sim/DayNightCycle';
import { CRUISE_LENGTHS } from '@/sim/data/catalog';
import { PORT_CATALOG } from '@/sim/data/ports';
import type { CruiseLengthId, SimSnapshot } from '@/sim/types';
import { EnvironmentLighting } from '@/systems/EnvironmentLighting';

function simulation(length: CruiseLengthId = 'day_trip', stops = 1): GameSim {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 100000, reputation: 150,
    selectedCruiseLength: length, selectedRoute: PORT_CATALOG.slice(0, stops).map(port => port.id) });
  expect(sim.placeRoom('bunk', 0, 1, 0).ok).toBe(true);
  return sim;
}

function clearEvent(sim: GameSim): void {
  const event = sim.getSnapshot().activeEvent;
  if (event) sim.resolveEventChoice(event.def.choices.find(choice => sim.isChoiceAvailable(choice))!.id);
}

function advance(sim: GameSim, seconds: number): void {
  for (let i = 0; i < seconds * 4; i++) { clearEvent(sim); sim.tick(0.25); }
}

test('dock cycles through a full day without crew, obeys pause/speed, and saves its solar hour', () => {
  const sim = simulation();
  expect(sim.getSnapshot().timeOfDay).toBe(9);
  advance(sim, DOCK_DAY_SECONDS / 2);
  expect(sim.getSnapshot().timeOfDay).toBeCloseTo(21, 8);
  expect(sampleDayNight(sim.getSnapshot().timeOfDay).night).toBe(1);
  sim.setSpeed(0);
  advance(sim, 10);
  expect(sim.getSnapshot().timeOfDay).toBeCloseTo(21, 8);
  sim.setSpeed(2);
  advance(sim, DOCK_DAY_SECONDS / 4);
  expect(sim.getSnapshot().timeOfDay).toBeCloseTo(9, 8);
  const restored = simulation();
  restored.importSaveData(sim.exportSaveData());
  expect(restored.getSnapshot().timeOfDay).toBe(sim.getSnapshot().timeOfDay);
  for (const invalid of [NaN, Infinity, 'midnight', undefined]) {
    restored.importSaveData({ ...sim.exportSaveData(), timeOfDay: invalid });
    expect(restored.getSnapshot().timeOfDay).toBe(9);
  }
});

for (const length of ['day_trip', 'weekend', 'week_liner'] as const) {
  test(`${length} follows its advertised days and returns at sunset without an extra night`, () => {
    const sim = simulation(length);
    expect(sim.startVoyage().ok).toBe(true);
    expect(sim.getSnapshot().timeOfDay).toBe(8);
    let nights = 0, inNight = false, previousDay = 1;
    for (let i = 0; i < 900 && sim.getSnapshot().phase === 'sailing'; i++) {
      clearEvent(sim);
      sim.tick(0.25);
      const snap = sim.getSnapshot(), state = sampleDayNight(snap.timeOfDay);
      const night = state.night > 0.95;
      if (night && !inNight) nights++;
      inNight = night;
      expect(snap.cruiseDay).toBeGreaterThanOrEqual(previousDay);
      previousDay = snap.cruiseDay;
      if (length === 'day_trip') { expect(snap.timeOfDay).toBeGreaterThanOrEqual(8); expect(snap.timeOfDay).toBeLessThanOrEqual(18); }
    }
    expect(sim.getSnapshot().phase).toBe('docked');
    expect(nights).toBe(CRUISE_LENGTHS[length].days! - 1);
    expect(sim.getSnapshot().cruiseDay).toBe(CRUISE_LENGTHS[length].days);
    expect(sim.getSnapshot().timeOfDay).toBeCloseTo(18, 8);
    expect(sampleDayNight(sim.getSnapshot().timeOfDay).twilight).toBeCloseTo(1, 8);
    sim.returnToDrydock();
    expect(sim.getSnapshot().timeOfDay).toBeCloseTo(18, 8);
  });
}

test('a multi-stop voyage keeps one continuous solar clock at each port', () => {
  const sim = simulation('weekend', 2);
  expect(sim.startVoyage().ok).toBe(true);
  let previous = sim.getSnapshot(), crossedPort = false;
  for (let i = 0; i < 260 && sim.getSnapshot().phase === 'sailing'; i++) {
    clearEvent(sim); sim.tick(0.25);
    const snap = sim.getSnapshot();
    if (snap.currentLegIndex !== previous.currentLegIndex) {
      crossedPort = true;
      expect(wrapHour(snap.timeOfDay - previous.timeOfDay)).toBeLessThan(0.2);
    }
    previous = snap;
  }
  expect(crossedPort).toBe(true);
  expect(sim.getSnapshot().phase).toBe('docked');
  expect(sim.getSnapshot().timeOfDay).toBeCloseTo(18, 8);
});

test('perpetual cruises repeat day/night, and events and pause freeze the sun with the voyage', () => {
  const sim = simulation('perpetual');
  expect(sim.startVoyage().ok).toBe(true);
  sim.tick(0.25);
  const running = sim.getSnapshot().timeOfDay;
  sim.setSpeed(0); sim.tick(0.25);
  expect(sim.getSnapshot().timeOfDay).toBe(running);
  sim.setSpeed(2); sim.tick(0.25);
  expect(sim.getSnapshot().timeOfDay - running).toBeCloseTo(24 / 28 * 0.5, 8);
  sim.setSpeed(1);
  let eventChecked = false, nights = 0, inNight = false;
  for (let i = 0; i < 336; i++) {
    if (sim.getSnapshot().activeEvent) {
      const hour = sim.getSnapshot().timeOfDay;
      sim.tick(0.25);
      expect(sim.getSnapshot().timeOfDay).toBe(hour);
      eventChecked = true;
      clearEvent(sim);
    }
    sim.tick(0.25);
    const night = sampleDayNight(sim.getSnapshot().timeOfDay).night > 0.95;
    if (night && !inNight) nights++;
    inNight = night;
  }
  expect(sim.getSnapshot().phase).toBe('sailing');
  expect(nights).toBe(3);
  expect(eventChecked).toBe(true);
});

test('lighting, water direction, and night readability follow the same solar state for every phase', () => {
  const scene = new THREE.Scene(), lighting = new EnvironmentLighting(scene);
  try {
    for (const phase of ['drydock', 'sailing', 'docked'] as const) {
      const snap = { ...simulation().getSnapshot(), phase } as SimSnapshot;
      lighting.update(0, { ...snap, timeOfDay: 12 }, 30, -20);
      const sun = scene.getObjectByName('environment-sun') as THREE.DirectionalLight;
      const sky = scene.getObjectByName('environment-skylight') as THREE.HemisphereLight;
      const noon = sun.intensity;
      expect(noon).toBeGreaterThan(3);
      lighting.update(0, { ...snap, timeOfDay: 18 }, 30, -20);
      expect(sun.color.r).toBeGreaterThan(sun.color.b * 2);
      lighting.update(0, { ...snap, timeOfDay: 0 }, 30, -20);
      expect(sun.intensity).toBe(0);
      expect(sky.intensity).toBeGreaterThan(0.4);
      expect(sky.intensity).toBeLessThan(1);
      expect(scene.environmentIntensity).toBeLessThan(0.05);
      expect(lighting.state.night).toBe(1);
      expect(sun.position.clone().sub(sun.target.position).normalize().toArray())
        .toEqual(lighting.state.sunDirection.map(value => expect.closeTo(value, 8)));
    }
  } finally { lighting.dispose(); }
});
