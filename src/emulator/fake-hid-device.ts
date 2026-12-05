/**
 * A stand-in for a WebHID HIDDevice, driven by a firmware model (or a
 * recorded capture), so the magnetic-keyboard drivers can run end to end in
 * tests and in the demo without hardware.
 */

export type HidReport = {reportId: number; data: Uint8Array};

/** Answers one output report with zero or more input reports. */
export type HidResponder = (reportId: number, data: Uint8Array) => HidReport[] | void;

export type FakeHidConfig = {
  vendorId: number;
  productId: number;
  productName: string;
  collections: {usagePage: number; usage: number; inputReports?: number[]; outputReports?: number[]}[];
  respond: HidResponder;
  /** Delay before replies are delivered (ms); 0 = next microtask. */
  latencyMs?: number;
};

type Listener = (event: HIDInputReportEvent) => void;

export class FakeHidDevice {
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  readonly collections: HIDCollectionInfo[];
  opened = false;
  oninputreport: ((event: HIDInputReportEvent) => void) | null = null;
  /** Every output report, in order (data without report id). */
  readonly sent: HidReport[] = [];
  /** When set, sendReport rejects with this error. */
  failSend: Error | null = null;
  private listeners = new Set<Listener>();

  constructor(readonly config: FakeHidConfig) {
    this.vendorId = config.vendorId;
    this.productId = config.productId;
    this.productName = config.productName;
    this.collections = config.collections.map(
      (c) =>
        ({
          usagePage: c.usagePage,
          usage: c.usage,
          type: 1,
          children: [],
          inputReports: (c.inputReports ?? [0]).map((reportId) => ({reportId, items: []})),
          outputReports: (c.outputReports ?? [0]).map((reportId) => ({reportId, items: []})),
          featureReports: [],
        }) as unknown as HIDCollectionInfo,
    );
  }

  /** The same object typed as the DOM interface the drivers take. */
  get device(): HIDDevice {
    return this as unknown as HIDDevice;
  }

  async open() {
    this.opened = true;
  }

  async close() {
    this.opened = false;
  }

  async forget() {
    this.opened = false;
  }

  async sendReport(reportId: number, data: BufferSource) {
    if (!this.opened) throw new DOMException('The device must be opened first.', 'InvalidStateError');
    if (this.failSend) throw this.failSend;
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    this.sent.push({reportId, data: bytes});
    const replies = this.config.respond(reportId, bytes) ?? [];
    for (const reply of replies) this.deliver(reply);
  }

  async sendFeatureReport(): Promise<void> {
    throw new DOMException('Feature reports are not modelled.', 'NotSupportedError');
  }

  async receiveFeatureReport(): Promise<DataView> {
    throw new DOMException('Feature reports are not modelled.', 'NotSupportedError');
  }

  /** Sends an unsolicited input report (e.g. live depth). */
  emit(report: HidReport) {
    this.deliver(report);
  }

  private deliver(report: HidReport) {
    const fire = () => {
      if (!this.opened) return;
      const data = new Uint8Array(report.data);
      const event = {reportId: report.reportId, data: new DataView(data.buffer), device: this.device, type: 'inputreport'} as unknown as HIDInputReportEvent;
      this.listeners.forEach((listener) => listener(event));
      this.oninputreport?.(event);
    };
    const latency = this.config.latencyMs ?? 0;
    if (latency > 0) setTimeout(fire, latency);
    else queueMicrotask(fire);
  }

  addEventListener(type: string, listener: Listener) {
    if (type === 'inputreport') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: Listener) {
    if (type === 'inputreport') this.listeners.delete(listener);
  }

  dispatchEvent() {
    return true;
  }
}

export const padReport = (bytes: ArrayLike<number>, size: number) => {
  const out = new Uint8Array(size);
  out.set(Array.from(bytes).slice(0, size));
  return out;
};
