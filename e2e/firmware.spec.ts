import {expect, test, type Page} from '@playwright/test';
import {installFakeUsb} from '../src/firmware/dfu-simulator';

const openPane = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Firmware', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Firmware yükle'})).toBeVisible();
};

test('opens from the sidebar and lists the built-in firmware', async ({page}) => {
  await openPane(page);
  await expect(page.getByRole('radio', {name: /fare tuşları açık/})).toBeVisible();
  await expect(page.getByRole('radio', {name: /WT60-H1 VIA, standart/})).toBeVisible();
  await expect(page.getByRole('radio', {name: /Mac’te Alt\/Cmd otomatik/})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Yükleyiciye bağlan'})).toBeEnabled();
});

test('explains missing WebUSB support and disables flashing', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'usb', {get: () => undefined, configurable: true});
  });
  await openPane(page);
  await expect(page.getByText('Bu tarayıcı WebUSB’yi desteklemiyor.')).toBeVisible();
  await expect(page.getByRole('button', {name: 'Yükleyiciye bağlan'})).toBeDisabled();
});

test('the mouse keys notice opens the firmware pane', async ({page}) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo klavyeyi aç/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  // Make the demo board look like a stock WT60-H1.
  await page.evaluate(() => {
    const studio = (window as unknown as {__studio: {getState: () => {selectedId: string}; setState: (fn: (s: any) => any) => void}}).__studio;
    const id = studio.getState().selectedId;
    studio.setState((s) => ({sessions: {...s.sessions, [id]: {...s.sessions[id], vendorProductId: 0x65820024, firmwareVersion: 1}}}));
  });
  await page.locator('[data-row="2"][data-col="1"]').first().click();
  await page.getByRole('tab', {name: 'Fare'}).click();
  await page.getByRole('note').getByRole('button', {name: 'Firmware’i yükle'}).click();
  await expect(page.getByRole('heading', {name: 'Firmware yükle'})).toBeVisible();
});

// Full flashing runs against a simulated Atmel DFU bootloader (src/firmware/dfu-simulator.ts).
type FakeDfu = {erases: number; started: boolean; log: string[]; readFlash: (start: number, length: number) => number[]};
const fakeDfu = (page: Page) => page.evaluate(() => {
  const dfu = (window as unknown as {__fakeDfu: FakeDfu}).__fakeDfu;
  return {erases: dfu.erases, started: dfu.started, writes: dfu.log.filter((l) => l.startsWith('write')).length, start: dfu.readFlash(0, 16)};
});

test('flashes the built-in firmware to the bootloader and verifies it', async ({page}) => {
  await page.addInitScript(installFakeUsb, {delayMs: 1});
  await openPane(page);
  await page.getByRole('radio', {name: /fare tuşları açık/}).click();
  await page.getByRole('button', {name: 'Yükleyiciye bağlan'}).click();
  await expect(page.getByText(/yükleyici sürümü 0x/)).toBeVisible();
  await page.getByRole('button', {name: 'Firmware’i yükle'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Firmware’i yükle'}).click();
  await expect(page.getByText('Yüklendi; klavye yeniden başlıyor.')).toBeVisible({timeout: 20_000});

  const state = await fakeDfu(page);
  expect(state.erases).toBe(1);
  expect(state.started).toBe(true);
  expect(state.writes).toBeGreaterThan(0);
  // Same bytes as the first record of the hex file (the AVR vector table), not erased flash.
  expect(state.start.slice(0, 8)).toEqual([0xa2, 0xc2, 0x00, 0x00, 0xd8, 0xc2, 0x00, 0x00]);
});

test('flashes the OS-detection firmware and verifies it', async ({page}) => {
  await page.addInitScript(installFakeUsb, {delayMs: 1});
  await openPane(page);
  await page.getByRole('radio', {name: /Mac’te Alt\/Cmd otomatik/}).click();
  await page.getByRole('button', {name: 'Yükleyiciye bağlan'}).click();
  await expect(page.getByText(/yükleyici sürümü 0x/)).toBeVisible();
  await page.getByRole('button', {name: 'Firmware’i yükle'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Firmware’i yükle'}).click();
  await expect(page.getByText('Yüklendi; klavye yeniden başlıyor.')).toBeVisible({timeout: 20_000});
  const state = await fakeDfu(page);
  expect(state.erases).toBe(1);
  expect(state.started).toBe(true);
  expect(state.start.slice(0, 4)).toEqual([0xa2, 0xc2, 0x00, 0x00]);
});

test('refuses a chip that is not an ATmega32u4 without erasing it', async ({page}) => {
  await page.addInitScript(installFakeUsb, {signature: [0x1e, 0x95, 0x8a]});
  await openPane(page);
  await page.getByRole('radio', {name: /fare tuşları açık/}).click();
  await page.getByRole('button', {name: 'Yükleyiciye bağlan'}).click();
  await page.getByRole('button', {name: 'Firmware’i yükle'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Firmware’i yükle'}).click();
  await expect(page.getByRole('alert').filter({hasText: 'imza'})).toBeVisible();
  expect((await fakeDfu(page)).erases).toBe(0);
});
