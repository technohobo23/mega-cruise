import { expect, test } from '@playwright/test';
import { GameSim } from '@/sim/GameSim';

function tiamatSave() {
  const sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  return { ...sim.exportSaveData(), vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12, deckCount: 12,
    funds: 54321, reputation: 100, voyageNumber: 8,
    rooms: [{ id: 'saved-cabin', code: 'CABIN', typeId: 'bunk', x: 10, y: 4, z: 0,
      cells: [{ x: 10, y: 4 }, { x: 11, y: 4 }], cleanliness: 87, broken: false }] };
}

test('a saved active Tiamat loads without a missing tradeInValue lookup and retains its layout and money', () => {
  const save = tiamatSave(), sim = new GameSim({ onResizeFootprint: () => {}, onAddDeck: () => {} });
  expect(sim.importSaveData(save)).toBe(true);
  const snap = sim.getSnapshot();
  expect(snap).toMatchObject({ vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12, deckCount: 12, funds: 54321 });
  expect(snap.rooms).toEqual(save.rooms);
  expect(Number.isFinite(sim.getNetEquity())).toBe(true);
});

test('localhost opens an existing Tiamat save instead of showing the generic graphics warning', async ({ page }) => {
  await page.addInitScript(save => {
    if (sessionStorage.getItem('startup-tiamat-seeded')) return;
    localStorage.setItem('mega_cruise_save_v2', JSON.stringify({ sim: save, walls: [], doors: [], stairs: [], bowGlazingVersion: 1, deckGrowthVersion: 1 }));
    sessionStorage.setItem('startup-tiamat-seeded', 'yes');
  }, tiamatSave());
  await page.goto('/');
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('.viewport-error[role="alert"]')).toHaveCount(0);
  await expect(page.locator('#left-rail')).toContainText('Tiamat Class');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mega_cruise_save_v2')!).sim);
  expect(saved).toMatchObject({ vesselClassId: 'tiamat', hullWidth: 70, hullHeight: 12, deckCount: 12 });
  expect(saved.rooms).toEqual(tiamatSave().rooms);
});

test('a denied WebGL context reports the actual error without prescribing browser settings', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === 'webgl2') return null;
      return Reflect.apply(original, this, [type, ...args]);
    } as typeof original;
  });
  await page.goto('/');
  await expect(page.locator('.viewport-error[role="alert"]')).toContainText('The game could not start.');
  await expect(page.locator('[data-boot-error]')).toContainText('Error creating WebGL context');
  await expect(page.locator('.viewport-error[role="alert"]')).not.toContainText(/enable hardware acceleration/i);
  await expect(page.getByRole('button', { name: 'Reload game' })).toBeVisible();
});

test('an ordinary startup exception is identified accurately and reload recovers without clearing saved data', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('startup-error-injected')) return;
    sessionStorage.setItem('startup-error-injected', 'yes');
    localStorage.setItem('startup-saved-data-probe', 'preserve');
    const original = Element.prototype.replaceChildren;
    Element.prototype.replaceChildren = function(...nodes: (Node | string)[]) {
      if (this.id === 'game-container') throw new Error('The viewport could not initialize.');
      return original.apply(this, nodes);
    };
  });
  await page.goto('/');
  await expect(page.locator('[data-boot-error]')).toHaveText('The viewport could not initialize.');
  await expect(page.locator('.viewport-error[role="alert"]')).not.toContainText(/hardware acceleration/i);
  await page.getByRole('button', { name: 'Reload game' }).click();
  await expect(page.locator('canvas[data-renderer="three"]')).toBeVisible();
  await expect(page.locator('.viewport-error[role="alert"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('startup-saved-data-probe'))).toBe('preserve');
});
