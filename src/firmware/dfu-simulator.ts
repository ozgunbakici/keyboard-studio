// Fake Atmel DFU bootloader (ATmega32U4, 03EB:2FF4) behind a WebUSB-like
// USBDevice, for unit tests and Playwright.
//
// installFakeUsb must stay fully self-contained (no imports, no module-level
// references, no classes) because Playwright serialises it with
// page.addInitScript(installFakeUsb, options).

export type FakeDfuOptions = {
  /** Signature bytes returned for (01,30), (01,31), (01,60). Default 1E 95 87. */
  signature?: number[];
  bootloaderVersion?: number;
  productName?: string;
  /** GETSTATUS polls answered with errNOTDONE/dfuDNBUSY after an erase command. */
  eraseBusyPolls?: number;
  /** Write blocks that contain this address stall. */
  writeStallAt?: number;
  /** The first N block reads stall during UPLOAD. */
  flakyReads?: number;
  /** The byte at this address is stored wrong (bit 0 flipped). */
  corruptAt?: number;
  /** The final zero-length DNLOAD of "start app" rejects like a real reset does. Default true. */
  resetError?: boolean;
  /** requestDevice rejects with NotFoundError, as if the user closed the picker. */
  cancel?: boolean;
  /** open() rejects with SecurityError (e.g. missing WinUSB driver). */
  denyAccess?: boolean;
  /** Delay per USB transfer in ms. */
  delayMs?: number;
  /** Install on navigator.usb and window.__fakeDfu. Default true. */
  install?: boolean;
};

export type FakeDfuController = {
  device: USBDevice;
  /** 32 KB flash; the application area starts erased (0xFF). */
  flash: Uint8Array;
  /** Human-readable command log, e.g. "erase", "write 0x0000-0x03ff". */
  log: string[];
  erases: number;
  started: boolean;
  requests: number;
  readFlash: (start: number, length: number) => number[];
};

declare global {
  interface Window {
    __fakeDfu?: FakeDfuController;
  }
}

export function installFakeUsb(options: FakeDfuOptions = {}): FakeDfuController {
  const FLASH_SIZE = 0x8000;
  const APP_END = 0x7000;
  const STATUS_OK = 0x00;
  const ERR_WRITE = 0x03;
  const ERR_ADDRESS = 0x08;
  const ERR_NOTDONE = 0x09;
  const ERR_STALLEDPKT = 0x0f;
  const S_IDLE = 2;
  const S_DNBUSY = 4;
  const S_DNIDLE = 5;
  const S_UPIDLE = 9;
  const S_ERROR = 10;

  const signature = options.signature || [0x1e, 0x95, 0x87];
  const flash = new Uint8Array(FLASH_SIZE).fill(0xff);
  let opened = false;
  let claimed = false;
  let configured = false;
  let connected = true;
  let status = STATUS_OK;
  let state = S_IDLE;
  let busyPolls = 0;
  let pendingErase = false;
  let pendingUpload: Uint8Array | null = null;
  let isBlockRead = false;
  let startRequested = false;
  let flakyReads = options.flakyReads || 0;

  const hex4 = (n: number) => '0x' + n.toString(16).padStart(4, '0');
  const domError = (name: string, message: string) => new DOMException(message, name);
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const fail = (code: number) => {
    status = code;
    state = S_ERROR;
  };

  const controller: FakeDfuController = {
    device: null as unknown as USBDevice,
    flash,
    log: [],
    erases: 0,
    started: false,
    requests: 0,
    readFlash: (start, length) => Array.from(flash.subarray(start, start + length)),
  };

  const ready = async (setup: USBControlTransferParameters) => {
    if (options.delayMs) await wait(options.delayMs);
    if (!connected) throw domError('NotFoundError', 'The device was disconnected.');
    if (!opened || !claimed) throw domError('InvalidStateError', 'The device must be opened and the interface claimed.');
    return setup.requestType === 'class' && setup.recipient === 'interface' && setup.index === 0;
  };

  const finishErase = () => {
    flash.fill(0xff, 0, APP_END);
    pendingErase = false;
    controller.erases++;
    controller.log.push('erase');
    status = STATUS_OK;
    state = S_IDLE;
  };

  // Handles a DNLOAD payload; returns false to stall.
  const download = (data: Uint8Array): boolean => {
    if (state === S_ERROR || busyPolls > 0) return false;
    pendingUpload = null;
    isBlockRead = false;
    if (data.length === 0) {
      if (startRequested) {
        controller.started = true;
        controller.log.push('start');
        connected = false;
        opened = false;
        claimed = false;
      }
      state = S_IDLE;
      return true;
    }
    const cmd = data[0];
    if (cmd === 0x04 && data[1] === 0x00 && data[2] === 0xff) {
      pendingErase = true;
      busyPolls = options.eraseBusyPolls || 0;
      state = busyPolls > 0 ? S_DNBUSY : S_DNIDLE;
      if (busyPolls === 0) finishErase();
      return true;
    }
    if (cmd === 0x04 && data[1] === 0x03 && data[2] === 0x00) {
      startRequested = true;
      state = S_DNIDLE;
      return true;
    }
    if (cmd === 0x05) {
      let value: number | undefined;
      if (data[1] === 0x00 && data[2] === 0x00) value = options.bootloaderVersion || 0;
      else if (data[1] === 0x01 && data[2] === 0x30) value = signature[0];
      else if (data[1] === 0x01 && data[2] === 0x31) value = signature[1];
      else if (data[1] === 0x01 && data[2] === 0x60) value = signature[2];
      if (value === undefined) {
        fail(ERR_STALLEDPKT);
        return false;
      }
      controller.log.push('config ' + data[1].toString(16).padStart(2, '0') + ' ' + data[2].toString(16).padStart(2, '0'));
      pendingUpload = new Uint8Array([value & 0xff]);
      state = S_DNIDLE;
      return true;
    }
    if (cmd === 0x06 && data[1] === 0x03 && data[2] === 0x00) {
      if (data[3] !== 0) {
        fail(ERR_ADDRESS);
        return false;
      }
      controller.log.push('select ' + data[3]);
      state = S_DNIDLE;
      return true;
    }
    if (cmd === 0x03 && data.length >= 6 && data[1] === 0x00) {
      const start = (data[2] << 8) | data[3];
      const end = (data[4] << 8) | data[5];
      if (end < start || end >= FLASH_SIZE || end - start + 1 > 1024) {
        fail(ERR_ADDRESS);
        return false;
      }
      controller.log.push('read ' + hex4(start) + '-' + hex4(end));
      pendingUpload = flash.slice(start, end + 1);
      isBlockRead = true;
      state = S_DNIDLE;
      return true;
    }
    if (cmd === 0x01 && data.length >= 32 + 16 && data[1] === 0x00) {
      const start = (data[2] << 8) | data[3];
      const end = (data[4] << 8) | data[5];
      const length = end - start + 1;
      if (end < start || length > 1024 || data.length !== 32 + length + 16) {
        fail(ERR_STALLEDPKT);
        return false;
      }
      const suffix = data.subarray(32 + length);
      if (suffix[4] !== 16 || suffix[5] !== 0x44 || suffix[6] !== 0x46 || suffix[7] !== 0x55) {
        fail(ERR_STALLEDPKT);
        return false;
      }
      if (end >= APP_END) {
        fail(ERR_ADDRESS);
        return false;
      }
      if (options.writeStallAt !== undefined && options.writeStallAt >= start && options.writeStallAt <= end) {
        fail(ERR_WRITE);
        return false;
      }
      for (let i = 0; i < length; i++) {
        const address = start + i;
        // Programming can only clear bits, like real flash.
        let value = flash[address] & data[32 + i];
        if (address === options.corruptAt) value ^= 0x01;
        flash[address] = value;
      }
      controller.log.push('write ' + hex4(start) + '-' + hex4(end));
      state = S_DNIDLE;
      return true;
    }
    fail(ERR_STALLEDPKT);
    return false;
  };

  const toBytes = (data?: BufferSource): Uint8Array => {
    if (!data) return new Uint8Array(0);
    if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
    return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  };

  const result = (bytes: Uint8Array | null): USBInTransferResult =>
    bytes ? {status: 'ok', data: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)} : {status: 'stall'};

  const device = {
    vendorId: 0x03eb,
    productId: 0x2ff4,
    productName: options.productName || 'ATm32U4DFU',
    manufacturerName: 'ATMEL',
    serialNumber: '1.0.0',
    get opened() {
      return opened;
    },
    get configuration() {
      return configured ? {configurationValue: 1} : null;
    },
    async open() {
      if (!connected) throw domError('NotFoundError', 'The device was disconnected.');
      if (options.denyAccess) throw domError('SecurityError', 'Access denied.');
      opened = true;
    },
    async close() {
      if (!connected) throw domError('NotFoundError', 'The device was disconnected.');
      opened = false;
      claimed = false;
    },
    async selectConfiguration(value: number) {
      if (!opened) throw domError('InvalidStateError', 'The device must be opened first.');
      if (value !== 1) throw domError('NotFoundError', 'The configuration value provided is not supported by the device.');
      configured = true;
    },
    async claimInterface(number: number) {
      if (!opened || !configured) throw domError('InvalidStateError', 'The device must be opened and configured first.');
      if (number !== 0) throw domError('NotFoundError', 'The interface number provided is not supported by the device.');
      claimed = true;
    },
    async releaseInterface() {
      if (!connected) throw domError('NotFoundError', 'The device was disconnected.');
      claimed = false;
    },
    async controlTransferOut(setup: USBControlTransferParameters, data?: BufferSource): Promise<USBOutTransferResult> {
      if (!(await ready(setup))) return {status: 'stall', bytesWritten: 0};
      const bytes = toBytes(data);
      if (setup.request === 1) {
        const wasStart = startRequested && bytes.length === 0;
        const ok = download(bytes);
        if (wasStart && options.resetError !== false) throw domError('NetworkError', 'A transfer error has occurred.');
        return ok ? {status: 'ok', bytesWritten: bytes.length} : {status: 'stall', bytesWritten: 0};
      }
      if (setup.request === 4) {
        // CLRSTATUS
        status = STATUS_OK;
        state = S_IDLE;
        busyPolls = 0;
        pendingUpload = null;
        return {status: 'ok', bytesWritten: 0};
      }
      if (setup.request === 6) {
        // ABORT
        if (state !== S_ERROR) state = S_IDLE;
        pendingUpload = null;
        return {status: 'ok', bytesWritten: 0};
      }
      return {status: 'stall', bytesWritten: 0};
    },
    async controlTransferIn(setup: USBControlTransferParameters, length: number): Promise<USBInTransferResult> {
      if (!(await ready(setup))) return {status: 'stall'};
      if (setup.request === 3) {
        // GETSTATUS
        if (busyPolls > 0) {
          busyPolls--;
          return result(new Uint8Array([ERR_NOTDONE, 100, 0, 0, S_DNBUSY, 0]).subarray(0, length));
        }
        if (pendingErase) finishErase();
        return result(new Uint8Array([status, 0, 0, 0, state, 0]).subarray(0, length));
      }
      if (setup.request === 5) {
        // GETSTATE
        return result(new Uint8Array([state]).subarray(0, length));
      }
      if (setup.request === 2) {
        // UPLOAD
        if (!pendingUpload || state === S_ERROR) {
          fail(ERR_STALLEDPKT);
          return result(null);
        }
        if (isBlockRead && flakyReads > 0) {
          flakyReads--;
          pendingUpload = null;
          fail(ERR_STALLEDPKT);
          return result(null);
        }
        const bytes = pendingUpload.slice(0, length);
        pendingUpload = null;
        isBlockRead = false;
        state = S_UPIDLE;
        return result(bytes);
      }
      return result(null);
    },
  };

  controller.device = device as unknown as USBDevice;

  if (options.install !== false) {
    const usb = {
      async requestDevice(request: USBDeviceRequestOptions) {
        controller.requests++;
        if (options.cancel) throw domError('NotFoundError', 'No device selected.');
        const matches = request.filters.some(
          (f) => (f.vendorId === undefined || f.vendorId === device.vendorId) && (f.productId === undefined || f.productId === device.productId),
        );
        if (!matches) throw domError('NotFoundError', 'No device selected.');
        return controller.device;
      },
      async getDevices() {
        return connected ? [controller.device] : [];
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    };
    Object.defineProperty(navigator, 'usb', {value: usb, configurable: true});
    window.__fakeDfu = controller;
  }

  return controller;
}

/** Creates a simulated DFU device without touching navigator (unit tests). */
export const createFakeDfuDevice = (options: FakeDfuOptions = {}): FakeDfuController =>
  installFakeUsb({...options, install: false});
