import {SharpKbDriver, isSharpKbApp} from './sharpkb/driver';
import {SHARPKB_USAGE, SHARPKB_USAGE_PAGE, SHARPKB_VENDOR_ID} from './sharpkb/protocol';
import {HeError, type HeDriver, type HeVendor} from './types';
import {WraithDriver} from './wraith/driver';
import {WITMOD_USAGE, WITMOD_USAGE_PAGE, WRAITH_VENDOR_ID} from './wraith/protocol';

export * from './types';
export {WraithDriver} from './wraith/driver';
export {SharpKbDriver} from './sharpkb/driver';

/** A platform: how to recognise its HID interface and how to open a driver on it. */
export type HeDriverFactory = {
  vendor: HeVendor;
  /** Human name of the platform, e.g. "Wraith (WitMod)". */
  name: string;
  /** requestDevice filters for this platform. */
  filters: HIDDeviceFilter[];
  matches(device: HIDDevice): boolean;
  open(device: HIDDevice): Promise<HeDriver>;
};

const hasCollection = (device: HIDDevice, usagePage: number, usage: number) => device.collections.some((c) => c.usagePage === usagePage && c.usage === usage);

/**
 * Supported platforms. A new one (e.g. Gateron's) is one more entry here.
 * Wraith filters on the vendor id only: the PID does not tell the W75 from
 * the W60, the model string does, and unknown models are refused on open.
 */
export const HE_DRIVERS: HeDriverFactory[] = [
  {
    vendor: 'wraith',
    name: 'Wraith (WitMod)',
    filters: [{vendorId: WRAITH_VENDOR_ID, usagePage: WITMOD_USAGE_PAGE, usage: WITMOD_USAGE}],
    matches: (device) => device.vendorId === WRAITH_VENDOR_ID && hasCollection(device, WITMOD_USAGE_PAGE, WITMOD_USAGE),
    open: (device) => WraithDriver.open(device),
  },
  {
    vendor: 'sharpkb',
    name: 'Geonworks Venom (SharpKB)',
    // Only the application collection (0x61); the bootloader collection (0x62) is never requested.
    filters: [{vendorId: SHARPKB_VENDOR_ID, usagePage: SHARPKB_USAGE_PAGE, usage: SHARPKB_USAGE}],
    matches: isSharpKbApp,
    open: (device) => SharpKbDriver.open(device),
  },
];

/** Filters for `navigator.hid.requestDevice`. */
export const HE_FILTERS: HIDDeviceFilter[] = HE_DRIVERS.flatMap((d) => d.filters);

/** The platform that speaks to this HID interface, or null. */
export const detectDriver = (device: HIDDevice): HeDriverFactory | null => HE_DRIVERS.find((d) => d.matches(device)) ?? null;

/** Opens the matching driver; fails with an 'unsupported' HeError for anything else. */
export const openHeDriver = async (device: HIDDevice): Promise<HeDriver> => {
  const factory = detectDriver(device);
  if (!factory) throw new HeError('Bu cihaz desteklenen bir manyetik klavye değil.', 'unsupported');
  return factory.open(device);
};
