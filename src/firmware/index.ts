// In-browser firmware flashing (Atmel DFU bootloaders over WebUSB).
export {FirmwareError, type FirmwareErrorCode} from './errors';
export {parseIntelHex} from './intel-hex';
export {
  builtinFirmware,
  loadBuiltinFirmware,
  loadFirmwareFile,
  sha256Hex,
  type BuiltinFirmware,
  type FirmwareImage,
} from './image';
export {
  AtmelDfu,
  DFU_PRODUCT_ID,
  DFU_VENDOR_ID,
  atmega32u4,
  flashFirmware,
  planBlocks,
  requestDfuDevice,
  webUsbSupported,
  type ChipInfo,
  type FlashOptions,
  type FlashProgress,
  type FlashStep,
} from './atmel-dfu';
