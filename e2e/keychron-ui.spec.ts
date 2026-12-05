import {expect, test, type Page} from '@playwright/test';

type Firmware = {
  liveKey: (r: number, c: number) => {mode: number; act: number; sens: number; rls: number};
  activeProfile: number;
  profileBytes: (index: number, saved?: boolean) => number[];
  savedLpm: {backlit: number; idle: number};
  savedDebounce: {type: number; ms: number};
  savedSnapClicks: number[];
  currentReportRate: number;
  nkroEnabled: boolean;
  log: unknown[];
  setKeyTravel: (r: number, c: number, travel: number) => void;
};
type StudioWindow = Window & {__kcFirmware: Firmware; __studio: {getState: () => {selectedId: string; data: Record<string, {keychron?: {he?: {profiles: Record<number, {name: string}>}}}>}}};

const open = async (page: Page, query = '?e2e') => {
  await page.goto(`/${query}`);
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo Keychron K2 HE/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await page.getByRole('button', {name: 'Keychron', exact: true}).click();
  await expect(page.getByRole('heading', {name: /Manyetik tuşlar/})).toBeVisible();
};

// Runs a getter against the firmware model of the demo keyboard, inside the page.
const fw = <T,>(page: Page, fn: (f: Firmware) => T) => page.evaluate(`(${fn.toString()})(window.__kcFirmware)`) as Promise<T>;
const heKey = (page: Page, row: number, col: number) => page.getByRole('group', {name: 'Tuş ayarı seçimi'}).locator(`[data-row="${row}"][data-col="${col}"]`);
const fill = (page: Page, label: string, value: number) => page.getByLabel(label, {exact: true}).fill(String(value));

test('the Keychron pane only appears for Keychron boards', async ({page}) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  await expect(page.getByRole('button', {name: 'Keychron', exact: true})).toHaveCount(0);
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo Keychron K2 HE/}).click();
  await expect(page.getByRole('button', {name: 'Keychron', exact: true})).toBeVisible();
});

test('global actuation and Rapid Trigger reach the firmware and get saved', async ({page}) => {
  await open(page);
  // Debounce / Snap Click are not part of this board.
  await expect(page.getByRole('heading', {name: 'Debounce'})).toHaveCount(0);
  await expect(page.getByRole('heading', {name: /Snap Click/})).toHaveCount(0);
  await fill(page, 'Genel basış noktası', 12);
  await expect.poll(() => fw(page, (f) => f.liveKey(3, 5).act)).toBe(12);
  // Rapid Trigger sliders only exist in Rapid Trigger mode.
  await expect(page.getByLabel('Rapid Trigger basış hassasiyeti')).toHaveCount(0);
  await page.getByLabel('Genel çalışma biçimi').selectOption({label: 'Rapid Trigger'});
  await fill(page, 'Rapid Trigger basış hassasiyeti', 7);
  await fill(page, 'Rapid Trigger bırakış hassasiyeti', 9);
  await expect.poll(() => fw(page, (f) => f.liveKey(3, 5))).toEqual({mode: 2, act: 12, sens: 7, rls: 9});
  await expect(page.getByTestId('saving')).toBeVisible();
  await expect(page.getByTestId('saving')).toHaveCount(0, {timeout: 5000});
  expect(await fw(page, (f) => JSON.stringify(f.profileBytes(0, true)) === JSON.stringify(f.profileBytes(0)))).toBe(true);
});

test('per-key overrides are marked, applied to several keys and can be reset', async ({page}) => {
  await open(page);
  await heKey(page, 3, 1).click();
  await heKey(page, 3, 3).click();
  await expect(page.getByText('2 tuş seçili')).toBeVisible();
  await fill(page, 'Tuş basış noktası', 8);
  await page.getByRole('button', {name: 'Seçili tuşlara uygula'}).click();
  await expect.poll(() => fw(page, (f) => [f.liveKey(3, 1).act, f.liveKey(3, 3).act, f.liveKey(3, 2).act])).toEqual([8, 8, 20]);
  await expect(page.getByText('2 tuş genelden farklı')).toBeVisible();
  await page.getByRole('button', {name: 'Temizle'}).click();
  const marked = (r: number, c: number) => heKey(page, r, c).locator('[fill="var(--macro-soft)"]');
  await expect(marked(3, 1)).toHaveCount(1);
  await expect(marked(3, 3)).toHaveCount(1);
  await expect(marked(3, 2)).toHaveCount(0);

  // Reset one of them; the other stays.
  await heKey(page, 3, 1).click();
  await page.getByRole('button', {name: 'Genel ayara döndür'}).click();
  await expect.poll(() => fw(page, (f) => [f.liveKey(3, 1).act, f.liveKey(3, 3).act])).toEqual([20, 8]);
  await expect(page.getByText('1 tuş genelden farklı')).toBeVisible();
  await page.getByRole('button', {name: 'Hepsini seç'}).click();
  await page.getByRole('button', {name: 'Genel ayara döndür'}).click();
  await expect.poll(() => fw(page, (f) => f.liveKey(3, 3).act)).toBe(20);
  await expect(page.getByText('0 tuş genelden farklı')).toBeVisible();
});

test('switches and renames profiles', async ({page}) => {
  await open(page);
  await page.getByRole('button', {name: /^2\. Profil 2/}).click();
  await expect.poll(() => fw(page, (f) => f.activeProfile)).toBe(1);
  // Profile 2 starts in Rapid Trigger.
  await expect(page.getByLabel('Genel çalışma biçimi')).toHaveValue('2');
  const input = page.getByLabel('Profil adı');
  await input.fill('ç'.repeat(15));
  await expect(page.getByText(/en fazla 28 bayt/)).toBeVisible();
  await expect(page.getByRole('button', {name: 'Adı değiştir'})).toBeDisabled();
  await input.fill('Oyun');
  await page.getByRole('button', {name: 'Adı değiştir'}).click();
  await expect(page.getByRole('button', {name: '2. Oyun'})).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = (window as unknown as StudioWindow).__studio.getState();
        return s.data[s.selectedId].keychron?.he?.profiles[1].name;
      }),
    )
    .toBe('Oyun');
  await expect(page.getByTestId('saving')).toHaveCount(0, {timeout: 5000});
  // 'O' of "Oyun" is in the saved profile bytes.
  expect(await fw(page, (f) => f.profileBytes(1, true).includes(0x4f))).toBe(true);
  await page.getByRole('button', {name: /^1\. Profil 1/}).click();
  await expect.poll(() => fw(page, (f) => f.activeProfile)).toBe(0);
});

test('live depth shows key travel as bars and fill', async ({page}) => {
  await open(page);
  await fw(page, (f) => f.setKeyTravel(2, 5, 25));
  await heKey(page, 2, 5).click();
  await page.getByLabel('Canlı basınç', {exact: true}).click();
  const bar = page.getByTestId('depth-2,5');
  await expect(bar).toHaveAttribute('data-travel', '25');
  await expect(bar).toContainText('2,5 mm');
  await fw(page, (f) => f.setKeyTravel(2, 5, 10));
  await expect(bar).toHaveAttribute('data-travel', '10');
  // Turning it off stops polling: the firmware log stops growing.
  await page.getByLabel('Canlı basınç', {exact: true}).click();
  await page.waitForTimeout(300);
  const before = await fw(page, (f) => f.log.length);
  await page.waitForTimeout(500);
  expect(await fw(page, (f) => f.log.length)).toBe(before);
});

test('wireless sleep is saved', async ({page}) => {
  await open(page);
  await expect(page.getByLabel('Işığı kapatma süresi')).toHaveValue('600');
  await page.getByLabel('Uyku süresi').selectOption({label: '30 dk'});
  await page.getByLabel('Işığı kapatma süresi').selectOption({label: '30 sn'});
  await expect.poll(() => fw(page, (f) => f.savedLpm)).toEqual({backlit: 30, idle: 1800});
  // NKRO is adaptive on the real K2 HE build.
  await expect(page.getByRole('switch', {name: 'NKRO'})).toBeDisabled();
});

test('debounce, Snap Click, NKRO and report rate on the test variant', async ({page}) => {
  await open(page, '?e2e&kcextras');
  await page.getByLabel('Debounce türü').selectOption({label: 'Simetrik gecikmeli, tuş başına'});
  await fill(page, 'Debounce süresi', 12);
  await expect.poll(() => fw(page, (f) => f.savedDebounce)).toEqual({type: 2, ms: 12});

  await page.getByRole('switch', {name: 'NKRO'}).click();
  await expect.poll(() => fw(page, (f) => f.nkroEnabled)).toBe(false);
  await page.getByLabel('USB rapor hızı').selectOption({label: '500 Hz'});
  await expect.poll(() => fw(page, (f) => f.currentReportRate)).toBe(4);

  await page.getByRole('button', {name: 'Çift ekle'}).click();
  await page.getByRole('button', {name: /Çift 1, 1\. tuş/}).click();
  const picker = page.getByRole('group', {name: 'Snap Click tuş seçimi'});
  await picker.locator('[data-row="3"][data-col="1"]').click(); // A
  await page.getByRole('button', {name: /Çift 1, 2\. tuş/}).click();
  await picker.locator('[data-row="3"][data-col="3"]').click(); // D
  await expect.poll(() => fw(page, (f) => f.savedSnapClicks.slice(0, 3))).toEqual([1, 4, 7]);
  await page.getByLabel('Çift 1 türü').selectOption({label: 'Son basılan kazanır'});
  await expect.poll(() => fw(page, (f) => f.savedSnapClicks.slice(0, 3))).toEqual([2, 4, 7]);
  await page.getByRole('button', {name: 'Çift 1 sil'}).click();
  await expect.poll(() => fw(page, (f) => f.savedSnapClicks.slice(0, 3))).toEqual([0, 0, 0]);
});

test('fits a phone screen', async ({page}) => {
  await page.setViewportSize({width: 390, height: 800});
  await page.goto('/?e2e&kcextras');
  await page.getByRole('button', {name: 'Menü'}).click();
  await page.getByRole('button', {name: /Demo Keychron K2 HE/}).click();
  await page.getByRole('button', {name: 'Menü'}).click();
  await page.getByRole('button', {name: 'Keychron', exact: true}).click();
  await expect(page.getByRole('heading', {name: /Manyetik tuşlar/})).toBeVisible();
  await page.getByRole('button', {name: 'Çift ekle'}).click();
  await page.getByLabel('Canlı basınç', {exact: true}).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const wide = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('svg')).length);
  expect(wide).toBe(0);
});
