import {expect, test} from '@playwright/test';

type StudioWindow = Window & {
  __studio: {getState: () => {selectedId: string | null; sessions: Record<string, {vendorId: number; productId: number; status: string}>; data: Record<string, {name: string; keychron?: Record<string, unknown>}>}};
};

test('opens the Keychron K2 HE demo and detects its Keychron features', async ({page}) => {
  await page.goto('/?e2e');
  await page.getByRole('button', {name: 'Ayarlar', exact: true}).click();
  await page.getByRole('button', {name: /Demo Keychron K2 HE/}).click();
  await expect(page.locator('[data-key-id]').first()).toBeVisible();
  // The K2 HE uses an 84-key ANSI layout.
  await expect(page.locator('[data-key-id]')).toHaveCount(84);
  // Once a Keychron demo is open its button goes away, while the plain demo can still be opened.
  await expect(page.getByRole('button', {name: /Demo Keychron K2 HE/})).toHaveCount(0);
  await expect(page.getByRole('button', {name: /Demo klavyeyi aç/})).toBeVisible();

  const keychron = await page.waitForFunction(() => {
    const state = (window as unknown as StudioWindow).__studio.getState();
    const k = state.selectedId ? state.data[state.selectedId]?.keychron : undefined;
    return k && k.loading === false ? JSON.parse(JSON.stringify(k)) : null;
  });
  const k = await keychron.jsonValue();
  expect(k.features).toMatchObject({protocolVersion: 2, analog: true, analogVersion: 4, wirelessLpm: true, nkro: true, debounce: false, snapClick: false});
  expect(k.he.info).toMatchObject({current: 0, count: 3, profileSize: 860});
  expect(k.he.profiles['0'].global).toMatchObject({mode: 1, actuation: 20, sensitivity: 4});
  expect(k.wirelessLpm).toEqual({backlightOffSeconds: 600, idleSleepSeconds: 7200});

  const session = await page.evaluate(() => {
    const state = (window as unknown as StudioWindow).__studio.getState();
    return state.sessions[state.selectedId!];
  });
  expect(session).toMatchObject({vendorId: 0x3434, productId: 0x0e20, status: 'ready'});
});
