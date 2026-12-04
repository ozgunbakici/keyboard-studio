import {expect, test, type Page} from '@playwright/test';

const openPane = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Firmware', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Firmware yükle'})).toBeVisible();
};

test('opens from the sidebar and lists the built-in firmware', async ({page}) => {
  await openPane(page);
  await expect(page.getByRole('radio', {name: /Fare tuşları açık/})).toBeVisible();
  await expect(page.getByRole('radio', {name: /Standart \(fare tuşları kapalı\)/})).toBeVisible();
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
