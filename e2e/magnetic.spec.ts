import {expect, test, type Page} from '@playwright/test';

// Emulator models are read inside the page (window.__heFirmware, only with ?e2e).
type Fw = Record<string, any>;
const fw = <T,>(page: Page, fn: (f: Fw) => T) => page.evaluate(`(${fn.toString()})(window.__heFirmware)`) as Promise<T>;

const open = async (page: Page, demo: 'Demo Wraith W75' | 'Demo Venom 60 HE') => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Manyetik klavye', exact: true}).click();
  await page.getByRole('button', {name: demo}).click();
  await expect(page.getByTestId('he-model')).toBeVisible();
};
const keyCap = (page: Page, label: string) => page.getByRole('group', {name: 'Tuş ayarı seçimi'}).getByRole('button', {name: label, exact: true});
const fill = (page: Page, label: string, value: number) => page.getByLabel(label, {exact: true}).fill(String(value));

test('renders without a connection', async ({page}) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Manyetik klavye', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Manyetik klavye', level: 2})).toBeVisible();
  await expect(page.getByText('Deneysel')).toBeVisible();
  await expect(page.getByRole('link', {name: /HID kaydı/})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Klavyeyi bağla'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Demo Wraith W75'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Demo Venom 60 HE'})).toBeVisible();
});

test('Wraith demo: global and per-key settings, live depth, disconnect', async ({page}) => {
  await open(page, 'Demo Wraith W75');
  await expect(page.getByTestId('he-model')).toContainText('Wraith');
  // No onboard profiles on this board.
  await expect(page.getByRole('group', {name: 'Profiller'})).toHaveCount(0);

  await fill(page, 'Genel basış noktası', 1.5);
  await expect.poll(() => fw(page, (f) => [...f.profile.keys.values()].every((k: any) => k.travel === 150))).toBe(true);
  await page.getByRole('switch', {name: 'Genel Rapid Trigger'}).click();
  await expect.poll(() => fw(page, (f) => [...f.profile.keys.values()].every((k: any) => k.mode !== 0))).toBe(true);
  await fill(page, 'Genel basış hassasiyeti', 0.4);
  await expect.poll(() => fw(page, (f) => [...f.profile.keys.values()].every((k: any) => k.press === 40))).toBe(true);

  // Per-key: two keys.
  await keyCap(page, 'Q').click();
  await keyCap(page, 'W').click();
  await expect(page.getByTestId('key-editor')).toContainText('2 tuş seçili');
  await fill(page, 'Tuş basış noktası', 2.5);
  await page.getByRole('button', {name: 'Seçili tuşlara uygula'}).click();
  await expect.poll(() => fw(page, (f) => [...f.profile.keys.values()].filter((k: any) => k.travel === 250).length)).toBe(2);
  await page.getByRole('button', {name: 'Temizle'}).click();
  // Keys that differ from the common value are tinted.
  await expect(page.locator('[data-key-id] rect[fill="var(--macro-soft)"], [data-key-id] path[fill="var(--macro-soft)"]')).toHaveCount(2);
  await expect(page.getByText('2 tuş ortak ayardan farklı')).toBeVisible();

  // Live depth.
  await keyCap(page, 'Q').click();
  await page.getByRole('switch', {name: 'Canlı basınç'}).click();
  await expect(page.getByTestId('depth-list')).toBeVisible();
  await expect.poll(() => fw(page, (f) => !!f.streaming)).toBe(true);
  const id = await fw(page, (f) => [...f.streaming][0] as number);
  await fw(page, (f) => f.press([...f.streaming][0], 150));
  await expect(page.getByTestId(`depth-${id}`)).toContainText('1,50');
  await page.getByRole('switch', {name: 'Canlı basınç'}).click();
  await expect.poll(() => fw(page, (f) => f.streaming === null)).toBe(true);

  await page.getByRole('button', {name: 'Bağlantıyı kes'}).click();
  await expect(page.getByRole('button', {name: 'Klavyeyi bağla'})).toBeVisible();
  expect(await fw(page, (f) => f.forbidden.length)).toBe(0);
});

test('Venom demo: sensitivity, profile switch, live depth', async ({page}) => {
  await open(page, 'Demo Venom 60 HE');
  await expect(page.getByTestId('he-model')).toContainText('Venom');
  await fill(page, 'Genel basış noktası', 2.5);
  await expect.poll(() => fw(page, (f) => f.table(0x90).slice(0, 5).join())).toBe('50,50,50,50,50');
  await page.getByRole('switch', {name: 'Genel Rapid Trigger'}).click();
  await expect(page.getByLabel('Genel basış hassasiyeti', {exact: true})).toBeVisible();

  await page.getByRole('group', {name: 'Profiller'}).getByRole('button', {name: 'Profil 2'}).click();
  await expect(page.getByRole('button', {name: 'Profil 2'})).toHaveAttribute('aria-pressed', 'true');
  expect(await fw(page, (f) => f.currentProfile)).toBe(1);
  // Profile 2 still has the default actuation (1.5 mm).
  await expect(page.getByLabel('Genel basış noktası', {exact: true})).toHaveValue('1.5');

  await keyCap(page, 'A').click();
  await page.getByRole('switch', {name: 'Canlı basınç'}).click();
  await fw(page, (f) => {
    f.depth.fill(40);
  });
  await expect(page.getByTestId('depth-list').locator('[data-depth]').first()).toContainText('2,00', {timeout: 5000});
  await page.getByRole('button', {name: 'Bağlantıyı kes'}).click();
  await expect(page.getByRole('button', {name: 'Demo Venom 60 HE'})).toBeVisible();
});

test('works at phone width', async ({page}) => {
  await page.setViewportSize({width: 390, height: 800});
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Menü'}).click();
  await page.getByRole('button', {name: 'Manyetik klavye', exact: true}).click();
  await page.getByRole('button', {name: 'Demo Wraith W75'}).click();
  await expect(page.getByTestId('he-model')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('Gateron GT60 Pro demo: global continuous Rapid Trigger, read-only profile', async ({page}) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Manyetik klavye', exact: true}).click();
  await page.getByRole('button', {name: /Demo Gateron GT60 Pro/}).click();
  await expect(page.getByText(/GT60/).first()).toBeVisible();
  await page.getByRole('switch', {name: 'Genel Rapid Trigger'}).click();
  await expect(page.getByRole('switch', {name: 'Genel sürekli Rapid Trigger'})).toBeVisible();
  await page.locator('[data-key-id]').first().click();
  await expect(page.getByRole('switch', {name: 'Tuş Rapid Trigger'})).toBeVisible();
  await expect(page.getByRole('switch', {name: 'Tuş sürekli Rapid Trigger'})).toHaveCount(0);
});
