import {expect, test, type Page} from '@playwright/test';

type Firmware = {
  unlocked: boolean;
  settings: Map<number, number>;
  tapDances: {onTap: number; onHold: number; onDoubleTap: number; onTapHold: number; tappingTerm: number}[];
  combos: {keys: number[]; output: number}[];
  keyOverrides: {trigger: number; replacement: number; layers: number; options: number}[];
  forbidden: number[][];
};

type StudioWindow = Window & {
  __vialFirmware: Firmware;
  __studio: {getState: () => {selectedId: string | null; data: Record<string, {macros: unknown[]}>}};
};

const openVialDemo = async (page: Page) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo Vial klavye/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await page.getByRole('button', {name: 'Vial', exact: true}).click();
};

/** Picks a keycode in the dialog opened by a keycode field. */
const pickKey = async (page: Page, field: RegExp, code: string) => {
  await page.getByRole('button', {name: field}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder(/Tuş ara/).fill(code);
  await dialog.locator(`button[title$="(${code})"]`).first().click();
  await expect(dialog).toHaveCount(0);
};

const fw = <T,>(page: Page, read: (f: Firmware) => T) => page.evaluate((src) => new Function('f', `return (${src})(f)`)((window as unknown as StudioWindow).__vialFirmware), read.toString());

test('Vial pane: unlock, edit entries and QMK settings, backup and restore macros, lock', async ({page}) => {
  await openVialDemo(page);

  // Locked: banner and unlock dialog (the demo holds the keys itself, ~2 s).
  await expect(page.getByText('Kilitli', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Kilidi aç'}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('progressbar')).toBeVisible();
  await expect(dialog.getByRole('group', {name: /basılı tutulacak tuşlar/})).toBeVisible();
  await expect(page.getByText('Kilitli değil')).toBeVisible({timeout: 15_000});
  expect(await fw(page, (f) => f.unlocked)).toBe(true);

  // Tap dance: open the first empty slot (TD 2) and give it a tap key and a term.
  await expect(page.getByRole('button', {name: 'TD(2)'})).toHaveCount(0);
  await page.getByRole('button', {name: /Boş slot aç/}).first().click();
  await pickKey(page, /^TD\(2\) dokunma/, 'KC_F5');
  await pickKey(page, /^TD\(2\) basılı tutma/, 'KC_F6');
  await page.getByLabel('TD(2) tapping term').fill('180');
  await page.getByRole('button', {name: 'Kaydet'}).and(page.locator(':enabled')).click();
  await expect.poll(() => fw(page, (f) => f.tapDances[2])).toEqual({onTap: 0x3e, onHold: 0x3f, onDoubleTap: 0, onTapHold: 0, tappingTerm: 180});

  // Combo: first empty slot is 3.
  await page.getByRole('button', {name: 'Boş kombo aç'}).click();
  await pickKey(page, /^Kombo 3 giriş 1/, 'KC_A');
  await pickKey(page, /^Kombo 3 giriş 2/, 'KC_S');
  await pickKey(page, /^Kombo 3 çıkış/, 'KC_Q');
  await page.getByRole('button', {name: 'Kaydet'}).and(page.locator(':enabled')).click();
  await expect.poll(() => fw(page, (f) => f.combos[3])).toEqual({keys: [0x04, 0x16, 0, 0], output: 0x14});

  // Key override 0 (Backspace -> Delete): new replacement, not active on layer 3.
  await page.getByRole('button', {name: 'Override 0', exact: true}).click();
  await pickKey(page, /^Override 0 yerine çıkan/, 'KC_F7');
  await page.getByRole('group', {name: 'Override 0 katmanları'}).getByLabel('3', {exact: true}).uncheck();
  await page.getByRole('button', {name: 'Kaydet'}).and(page.locator(':enabled')).click();
  await expect.poll(() => fw(page, (f) => [f.keyOverrides[0].replacement, f.keyOverrides[0].layers])).toEqual([0x40, 0xfff7]);

  // QMK settings: a number and two switches.
  await page.getByLabel('Tapping term', {exact: true}).fill('250');
  await page.getByLabel('Tapping term', {exact: true}).press('Enter');
  await expect.poll(() => fw(page, (f) => f.settings.get(7))).toBe(250);
  await page.getByRole('switch', {name: 'Permissive hold', exact: true}).click();
  await expect.poll(() => fw(page, (f) => f.settings.get(22))).toBe(1);
  await page.getByRole('switch', {name: 'N-tuş rollover (NKRO)'}).click();
  await expect.poll(() => fw(page, (f) => f.settings.get(21))).toBe(0x80);

  // Backup carries the Vial macros (Vial encoding) and restoring them round-trips.
  const macrosBefore = await page.evaluate(() => {
    const s = (window as unknown as StudioWindow).__studio.getState();
    return s.data[s.selectedId!].macros;
  });
  await page.getByRole('button', {name: 'Yedekler', exact: true}).click();
  await page.getByRole('button', {name: 'Yedek al', exact: true}).click();
  await expect(page.getByText('Yedek alındı.')).toBeVisible();
  const row = page.getByRole('listitem').filter({hasText: 'Elle alınan yedek'});
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'JSON olarak indir'}).click()]);
  const backup = JSON.parse(await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8'));
  expect(backup.vialProtocol).toBe(6);
  expect(backup.macros.expressions[0]).toContain('ad@gmail.com');
  expect(backup.macros.expressions[1]).toContain('git pull');
  await row.getByRole('button', {name: 'Geri yükle'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Geri yükle'}).click();
  await expect(page.getByText('Yedek geri yüklendi.')).toBeVisible();
  const macrosAfter = await page.evaluate(() => {
    const s = (window as unknown as StudioWindow).__studio.getState();
    return s.data[s.selectedId!].macros;
  });
  expect(macrosAfter).toEqual(macrosBefore);

  // Lock again.
  await page.getByRole('button', {name: 'Vial', exact: true}).click();
  await page.getByRole('button', {name: 'Kilitle'}).click();
  await expect(page.getByText('Kilitli', {exact: true})).toBeVisible();
  expect(await fw(page, (f) => f.unlocked)).toBe(false);
  expect(await fw(page, (f) => f.forbidden)).toEqual([]);
});

test('Vial pane fits a phone screen', async ({page}) => {
  await page.setViewportSize({width: 390, height: 800});
  await page.goto('/?e2e');
  await page.getByTitle('Menü', {exact: true}).click();
  await page.getByRole('button', {name: /Demo Vial klavye/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await page.getByTitle('Menü', {exact: true}).click();
  await page.getByRole('button', {name: 'Vial', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Kilidi aç'})).toBeVisible();
  await page.getByRole('button', {name: /Boş kombo aç/}).click();
  const width = await page.evaluate(() => ({scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth}));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
  const field = await page.getByRole('button', {name: /^Kombo 3 giriş 1/}).boundingBox();
  expect(field!.x + field!.width).toBeLessThanOrEqual(390);
});
