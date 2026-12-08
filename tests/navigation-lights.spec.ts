import { expect, test } from '@playwright/test';
import * as THREE from 'three';
import { DeckManager } from '@/core/DeckManager';
import { ACHIEVEMENT_CATALOG } from '@/sim/data/achievements';
import { VESSEL_CLASSES } from '@/sim/data/vessels';
import { GameSim } from '@/sim/GameSim';
import { NavigationLights } from '@/systems/NavigationLights';
import { buildForwardBridge, hasForwardBridge } from '@/systems/ForwardBridge';
import { buildSternBridge } from '@/systems/SternBridge';
import { buildTiamatBridge } from '@/systems/TiamatBridge';
import { BRIDGE_WINDOW_SILL } from '@/systems/BridgeDimensions';
import { RAIL_POST_THICKNESS } from '@/systems/RailingDimensions';
import { shipOutline } from '@/systems/ShipHull';
import { deckElevation, ThreeAssets } from '@/systems/ThreeAssets';
import { tiamatDeckOutline } from '@/systems/TiamatStructure';

function expectSternCornerClearance(lights: NavigationLights, deck: DeckManager): void {
  const stern = lights.root.getObjectByName('navigation-stern')!;
  expect(lights.root.getObjectByName('navigation-masthead-aft')).toBeUndefined();
  lights.root.updateMatrixWorld(true);
  const housing = new THREE.Box3().setFromObject(stern.children[0]);
  expect(housing.min.y).toBeCloseTo(deckElevation(0));
  expect(housing.max.y - deckElevation(0)).toBeCloseTo(0.4725);
  expect(stern.position.x).toBeLessThan(0);
  expect(stern.position.z).toBeGreaterThan(deck.getHeight() * 0.7);
  expect(stern.userData.deck).toBe(0);
  expect(stern.userData.sector).toBe('stern');
  const lens = stern.getObjectByName('navigation-lens') as THREE.Mesh<THREE.CylinderGeometry>;
  expect(lens.geometry.parameters.radiusTop).toBe(0.09);
  expect(lens.geometry.parameters.height).toBe(0.12);
  const outline = deck.getVesselClass() === 'tiamat'
    ? tiamatDeckOutline(deck.getWidth(0), deck.getHeight(), 0) : shipOutline(deck.getWidth(0), deck.getHeight());
  const perimeter = outline.getPoints(64).map(p => new THREE.Vector3(p.x, 0, -p.y));
  const center = stern.position.clone().setY(0), size = housing.getSize(new THREE.Vector3());
  const radius = Math.hypot(size.x, size.z) / 2;
  const clearance = Math.min(...perimeter.slice(1).map((point, i) => new THREE.Line3(perimeter[i], point)
    .closestPointToPoint(center, true, new THREE.Vector3()).distanceTo(center))) - radius - RAIL_POST_THICKNESS / 2;
  expect(clearance).toBeGreaterThan(0.25);
  const surface = new THREE.Mesh(new THREE.ShapeGeometry(outline), new THREE.MeshBasicMaterial());
  try {
    for (const x of [housing.min.x, housing.max.x]) for (const z of [housing.min.z, housing.max.z]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, -z, 1), new THREE.Vector3(0, 0, -1));
      expect(ray.intersectObject(surface).length).toBeGreaterThan(0);
    }
  } finally { surface.geometry.dispose(); surface.material.dispose(); }
}

test('all vessel sizes retain mounted navigation lights through upgrades and deck cutaways', () => {
  const assets = new ThreeAssets();
  try {
    for (const vessel of Object.values(VESSEL_CLASSES)) {
      const parent = new THREE.Group(), lights = new NavigationLights(parent, assets);
      const deck = new DeckManager(vessel.baseWidth, vessel.baseHeight, vessel.baseDecks, vessel.id);
      deck.setActiveDeck(vessel.baseDecks - 1);
      lights.sync(deck);
      const count = 4;
      expect(lights.root.children).toHaveLength(count);
      expect(lights.root.children.every(light => light.visible)).toBe(true);
      const port = lights.root.getObjectByName('navigation-port')!, starboard = lights.root.getObjectByName('navigation-starboard')!;
      expect(port.position.z).toBeLessThan(starboard.position.z);
      expect((port.position.z + starboard.position.z) / 2).toBe((vessel.baseHeight - 1) / 2);
      const mast = lights.root.getObjectByName('navigation-masthead-forward')!;
      expect(mast.position.y).toBeGreaterThan(port.position.y);
      expectSternCornerClearance(lights, deck);
      lights.update(0);
      const lens = port.getObjectByName('navigation-lens') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
      expect(lens.material.uniforms.navigationNight.value).toBe(1);
      lights.update(12);
      expect(lens.material.uniforms.navigationNight.value).toBe(0);
      lights.sync(deck);
      expect(lights.root.children).toHaveLength(count);
      deck.setActiveDeck(0); lights.sync(deck);
      if (vessel.baseDecks > 1) expect(lights.root.children.filter(light => light.visible).map(light => light.name))
        .toEqual(['navigation-stern']);
      // Upgrade the complete footprint without editing or duplicating permanent fittings.
      const upgraded = new DeckManager(vessel.maxWidth, vessel.maxHeight, vessel.maxDecks, vessel.id);
      upgraded.setActiveDeck(vessel.maxDecks - 1); lights.sync(upgraded);
      expect(lights.root.children).toHaveLength(count);
      expect(lights.root.getObjectByName('navigation-port')!.position.y).toBeGreaterThanOrEqual(port.position.y);
      expect(lights.root.children.every(light => light.visible)).toBe(true);
      expectSternCornerClearance(lights, upgraded);
      let disposed = 0;
      lens.material.addEventListener('dispose', () => disposed++);
      lights.dispose();
      expect(disposed).toBe(1);
      expect(parent.children).toHaveLength(0);
    }
  } finally { assets.dispose(); }
});

type NavigationWindow = Window & {
  __THREE_DEVTOOLS__?: EventTarget;
  __navigationProbe?: { scene: THREE.Scene; renderer: THREE.WebGLRenderer; camera: THREE.OrthographicCamera };
};

test('integrated sidelights sit flush in the painted bridge sill at base and maximum footprints', () => {
  const assets = new ThreeAssets();
  try {
    for (const vessel of Object.values(VESSEL_CLASSES)) for (const maximum of [false, true]) {
      const width = maximum ? vessel.maxWidth : vessel.baseWidth;
      const height = maximum ? vessel.maxHeight : vessel.baseHeight;
      const decks = maximum ? vessel.maxDecks : vessel.baseDecks;
      const parent = new THREE.Group(), lights = new NavigationLights(parent, assets);
      const bridge = vessel.id === 'tiamat' ? buildTiamatBridge(parent, assets, width, height, decks)
        : hasForwardBridge(vessel.id) ? buildForwardBridge(parent, assets, width, height, decks)
        : buildSternBridge(parent, assets, height, decks);
      const deck = new DeckManager(width, height, decks, vessel.id);
      deck.setActiveDeck(decks - 1); lights.sync(deck); parent.updateMatrixWorld(true);
      for (const sector of ['port', 'starboard'] as const) {
        const fixture = lights.root.getObjectByName(`navigation-${sector}`)!;
        const housing = fixture.getObjectByName('navigation-integrated-housing')!;
        const bounds = new THREE.Box3().setFromObject(housing);
        expect(bounds.min.y, vessel.id).toBeGreaterThan(bridge.position.y);
        expect(bounds.max.y, vessel.id).toBeLessThan(bridge.position.y + BRIDGE_WINDOW_SILL);
        const outward = new THREE.Vector3(0, 0, sector === 'port' ? -1 : 1).applyQuaternion(housing.quaternion);
        // Check both ends and heights against the actual bulkhead, including swept wings.
        for (const x of [-0.22, 0.22]) for (const y of [-0.075, 0.075]) {
          const point = new THREE.Vector3(x, y, 0).applyQuaternion(housing.quaternion).add(fixture.position);
          const ray = new THREE.Raycaster(point.addScaledVector(outward, 0.5), outward.clone().negate());
          const hit = ray.intersectObject(bridge, true)[0];
          expect(hit, `${vessel.id} ${sector}`).toBeDefined();
          expect(hit.distance, `${vessel.id} ${sector}`).toBeCloseTo(0.5, 3);
          expect(((hit.object as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex())
            .toBe(vessel.id === 'tiamat' ? 0xf0f4f5 : 0xe4e4d5);
        }
      }
      lights.dispose(); assets.clear(parent);
    }
  } finally { assets.dispose(); }
});

test('active and berthed boats render the correct directional colors at night, survive switching and reload', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon')) errors.push(message.text()); });
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  sim.importSaveData({ ...sim.exportSaveData(), funds: 2_000_000, reputation: 150, voyageNumber: 8,
    completedMilestones: sim.getSnapshot().milestones.map(m => m.id), unlockedAchievements: ACHIEVEMENT_CATALOG.map(a => a.id) });
  for (const vessel of ['party_ferry', 'resort_liner', 'mega_leviathan', 'tiamat'] as const) expect(sim.purchaseVessel(vessel).ok).toBe(true);
  sim.importSaveData({ ...sim.exportSaveData(), timeOfDay: 0 });
  await page.addInitScript(data => {
    if (!sessionStorage.getItem('navigation-seeded')) {
      localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: data, walls: [], doors: [], stairs: [], activeDeck: 11, bowGlazingVersion: 1 }));
      sessionStorage.setItem('navigation-seeded', 'yes');
    }
    const scope = window as NavigationWindow;
    scope.__THREE_DEVTOOLS__ = new EventTarget();
    scope.__THREE_DEVTOOLS__.addEventListener('observe', event => {
      const renderer = (event as CustomEvent).detail as THREE.WebGLRenderer;
      if (typeof renderer.render !== 'function') return;
      const render = renderer.render;
      renderer.render = function(scene, camera) {
        if (scene.getObjectByName('ocean-surface') && this.getRenderTarget() === null)
          scope.__navigationProbe = { scene: scene as THREE.Scene, renderer, camera: camera as THREE.OrthographicCamera };
        return render.call(this, scene, camera);
      };
    });
  }, sim.exportSaveData());
  await page.goto('/');
  await page.waitForFunction(() => !!(window as NavigationWindow).__navigationProbe);
  await page.keyboard.press('Space');
  const fleet = () => page.evaluate(() => (window as NavigationWindow).__navigationProbe!.scene.children.filter(ship => ship.userData.shipId).map(ship => ({
    id: ship.userData.shipId as string,
    lights: ship.getObjectByName('ship-navigation-lights')!.children.filter(light => light.visible).map(light => light.name).sort(),
  })).sort((a, b) => a.id.localeCompare(b.id)));
  const small = ['navigation-masthead-forward', 'navigation-port', 'navigation-starboard', 'navigation-stern'].sort();
  await expect.poll(fleet).toEqual([1, 2, 3, 4, 5].map(i => ({ id: `ship-${i}`, lights: small })));

  // Test real shader output, including both edges of each sector and a rotated vessel.
  const pixels = await page.evaluate(() => {
    const { scene, renderer, camera } = (window as NavigationWindow).__navigationProbe!;
    const ship = scene.getObjectByName('ship-renderer')!, lights = ship.getObjectByName('ship-navigation-lights')!;
    const visibility = new Map<THREE.Object3D, boolean>();
    for (const object of [...scene.children, ...ship.children, ...lights.children]) { visibility.set(object, object.visible); object.visible = false; }
    ship.visible = lights.visible = true;
    const background = scene.background;
    const clearColor = (lights.getObjectByName('navigation-lens') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>)
      .material.uniforms.lightColor.value.clone() as THREE.Color;
    renderer.getClearColor(clearColor);
    const clearAlpha = renderer.getClearAlpha(), rotation = ship.rotation.y;
    scene.background = null; renderer.setClearColor('#000000', 1);
    const gl = renderer.getContext(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    const samples: { light: string; bearing: number; rotation: number; pixel: number[] }[] = [];
    const reviewCamera = camera.clone();
    reviewCamera.left = -0.3; reviewCamera.right = 0.3; reviewCamera.top = 0.1875; reviewCamera.bottom = -0.1875;
    reviewCamera.zoom = 1; reviewCamera.updateProjectionMatrix();
    const bearings: Record<string, number[]> = { port: [-113.5, -111.5, -90, -1, 1, 90, 180],
      starboard: [-90, -1, 1, 90, 111.5, 113.5, 180], 'masthead-forward': [-113.5, -111.5, 0, 111.5, 113.5, 180],
      stern: [0, 111.5, 113.5, 180, 246.5, 248.5] };
    try {
      for (const turn of [0, 1.1]) {
        ship.rotation.y = turn; scene.updateMatrixWorld(true);
        for (const [name, angles] of Object.entries(bearings)) {
          const fixture = lights.getObjectByName(`navigation-${name}`)!;
          fixture.visible = true;
          // Read only the emissive lens and halo, excluding the unlit fixture housing.
          fixture.children[0].visible = false;
          const center = fixture.getWorldPosition(ship.position.clone());
          for (const bearing of angles) {
            const angle = bearing * Math.PI / 180;
            const eye = ship.localToWorld(fixture.position.clone().add(ship.position.clone().set(Math.cos(angle) * 10, 0.4, Math.sin(angle) * 10)));
            reviewCamera.position.copy(eye); reviewCamera.lookAt(center); reviewCamera.updateMatrixWorld(true);
            renderer.render(scene, reviewCamera);
            const pixel = new Uint8Array(4);
            gl.readPixels(Math.floor(width / 2), Math.floor(height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            samples.push({ light: name, bearing, rotation: turn, pixel: [...pixel] });
          }
          fixture.children[0].visible = true; fixture.visible = false;
        }
      }
    } finally {
      ship.rotation.y = rotation; scene.background = background; renderer.setClearColor(clearColor, clearAlpha);
      visibility.forEach((visible, object) => { object.visible = visible; });
      renderer.render(scene, camera);
    }
    return samples;
  });
  for (const sample of pixels) {
    const { light, bearing, pixel } = sample;
    const on = light === 'port' ? bearing >= -112.5 && bearing <= 0 : light === 'starboard' ? bearing >= 0 && bearing <= 112.5
      : light === 'stern' ? bearing >= 112.5 && bearing <= 247.5 : Math.abs(bearing) <= 112.5;
    if (!on) expect(Math.max(...pixel.slice(0, 3)), JSON.stringify(sample)).toBeLessThan(5);
    else if (light === 'port') expect(pixel[0] - pixel[1], JSON.stringify(sample)).toBeGreaterThan(80);
    else if (light === 'starboard') expect(pixel[1] - pixel[0], JSON.stringify(sample)).toBeGreaterThan(80);
    else expect(Math.min(...pixel.slice(0, 3)), JSON.stringify(sample)).toBeGreaterThan(150);
  }
  await page.locator('[data-select-ship="ship-2"]').click();
  await page.locator('[data-mm-deck="1"]').click();
  await expect.poll(async () => (await fleet()).find(ship => ship.id === 'ship-2')?.lights).toEqual(small);
  await page.keyboard.press('q');
  await expect.poll(async () => (await fleet()).find(ship => ship.id === 'ship-2')?.lights).toEqual(['navigation-stern']);
  await page.keyboard.press('e');
  await expect.poll(async () => (await fleet()).find(ship => ship.id === 'ship-2')?.lights).toEqual(small);
  await page.reload();
  await page.waitForFunction(() => !!(window as NavigationWindow).__navigationProbe);
  await page.locator('[data-mm-deck="1"]').click();
  await expect.poll(async () => (await fleet()).find(ship => ship.id === 'ship-2')?.lights).toEqual(small);
  await page.screenshot({ path: '.tmp/navigation-lights-fleet.png' });
  await page.addStyleTag({ content: 'body *{visibility:hidden!important} #game-container,#game-container canvas{visibility:visible!important}' });
  for (const id of ['ship-1', 'ship-3', 'ship-5']) {
    await page.evaluate(id => {
      const { scene, renderer, camera } = (window as NavigationWindow).__navigationProbe!;
      const ship = scene.children.find(object => object.userData.shipId === id)!;
      const mast = ship.getObjectByName('navigation-masthead-forward')!;
      const center = mast.getWorldPosition(ship.position.clone()); center.y -= 1.6;
      camera.position.set(center.x + 6, center.y + 3, center.z - 9); camera.lookAt(center);
      camera.left = -7; camera.right = 7; camera.top = 4.375; camera.bottom = -4.375; camera.zoom = 1;
      camera.updateProjectionMatrix(); renderer.render(scene, camera);
    }, id);
    await page.screenshot({ path: `.tmp/navigation-lights-${id}.png` });
  }
  expect(errors).toEqual([]);
});
