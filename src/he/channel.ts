import {HeError} from './types';

export type HeChannelOptions = {
  /** WebHID report id: 1 on WitMod boards, 0 (no id) on SharpKB. */
  reportId: number;
  /** Payload size without the report id. */
  size: number;
  timeoutMs: number;
  /** Resends a request whose reply did not come (SharpKB's own page retries once). */
  retries?: number;
  /** Returns a reason when a request must never reach the board (deny-list). */
  forbidden: (request: ArrayLike<number>) => string | null;
};

export type HeExchange = {
  /** Which input report answers this request; without it the request is sent and not answered. */
  match?: (reply: Uint8Array) => boolean;
  /** Replies to collect (default 1). */
  count?: number;
  timeoutMs?: number;
  /** Resolve with what arrived (possibly nothing) instead of failing on timeout. */
  optional?: boolean;
  /** Once the first reply is in, wait at most this long for the rest. */
  settleMs?: number;
  retries?: number;
};

type Item = HeExchange & {
  request: Uint8Array;
  resolve: (replies: Uint8Array[]) => void;
  reject: (error: Error) => void;
};

type Pending = Item & {replies: Uint8Array[]; timer: ReturnType<typeof setTimeout> | undefined; attemptsLeft: number};

const hex = (bytes: ArrayLike<number>, n = 8) =>
  Array.from(Array.prototype.slice.call(bytes, 0, n) as number[], (b) => b.toString(16).padStart(2, '0')).join(' ');

/**
 * One request in flight at a time over a WebHID device, like the vendors'
 * own pages. Every outgoing report passes the driver's deny-list first.
 * Every input report is also handed to `onReport` listeners (live depth).
 */
export class HeChannel {
  private queue: Item[] = [];
  private pending: Pending | null = null;
  private listeners = new Set<(report: Uint8Array) => void>();
  private closed = false;
  private readonly onInput = (event: HIDInputReportEvent) => {
    if (event.reportId !== this.options.reportId) return;
    const view = event.data;
    const report = new Uint8Array(Math.max(this.options.size, view.byteLength));
    report.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    this.handleReport(report);
  };

  constructor(
    readonly device: HIDDevice,
    readonly options: HeChannelOptions,
  ) {}

  async open() {
    if (!this.device.opened) await this.device.open();
    this.device.addEventListener('inputreport', this.onInput);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.device.removeEventListener('inputreport', this.onInput);
    const error = new HeError('Bağlantı kapatıldı.', 'closed');
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(error);
      this.pending = null;
    }
    this.queue.splice(0).forEach((item) => item.reject(error));
    this.listeners.clear();
    if (this.device.opened) await this.device.close().catch(() => undefined);
  }

  get isClosed() {
    return this.closed;
  }

  /** Requests waiting or in flight. */
  get load() {
    return this.queue.length + (this.pending ? 1 : 0);
  }

  onReport(handler: (report: Uint8Array) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  /** Sends `request` (zero padded) and resolves with the matching replies. */
  exchange(request: ArrayLike<number>, options: HeExchange = {}): Promise<Uint8Array[]> {
    if (this.closed) return Promise.reject(new HeError('Bağlantı kapalı.', 'closed'));
    if (request.length > this.options.size) return Promise.reject(new HeError(`Komut çok uzun: ${request.length} bayt.`, 'invalid'));
    const reason = this.options.forbidden(request);
    if (reason) return Promise.reject(new HeError(`Bu komut güvenlik nedeniyle gönderilmez (${reason}).`, 'forbidden'));
    const bytes = new Uint8Array(this.options.size);
    bytes.set(Array.from(request));
    return new Promise((resolve, reject) => {
      this.queue.push({...options, request: bytes, resolve, reject});
      this.pump();
    });
  }

  /** First matching reply; null only for `optional` requests that got none. */
  async request(request: ArrayLike<number>, match: (reply: Uint8Array) => boolean, options: Omit<HeExchange, 'match' | 'count'> = {}): Promise<Uint8Array | null> {
    const replies = await this.exchange(request, {...options, match});
    return replies[0] ?? null;
  }

  /** Sends without waiting for a reply (still queued behind earlier requests). */
  async send(request: ArrayLike<number>): Promise<void> {
    await this.exchange(request);
  }

  private pump() {
    if (this.pending || this.queue.length === 0 || this.closed) return;
    const item = this.queue.shift()!;
    const pending: Pending = {
      ...item,
      replies: [],
      timer: item.match ? this.startTimer(item.timeoutMs) : undefined,
      attemptsLeft: item.retries ?? this.options.retries ?? 0,
    };
    this.pending = pending;
    this.transmit(item.request).then(
      () => {
        // Without a matcher the request is done once WebHID took the report.
        if (!item.match && this.pending === pending) this.finish(pending);
      },
      (error: unknown) => {
        if (this.pending !== pending) return;
        clearTimeout(pending.timer);
        this.pending = null;
        pending.reject(this.wrapSendError(error));
        this.pump();
      },
    );
  }

  private transmit(request: Uint8Array) {
    return this.device.sendReport(this.options.reportId, request as Uint8Array<ArrayBuffer>);
  }

  private wrapSendError(error: unknown) {
    if (error instanceof HeError) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new HeError(`Klavyeye gönderilemedi: ${message}`, this.closed ? 'closed' : 'unknown');
  }

  private startTimer(timeoutMs?: number) {
    return setTimeout(() => this.onTimeout(), timeoutMs ?? this.options.timeoutMs);
  }

  private onTimeout() {
    const pending = this.pending;
    if (!pending) return;
    if (pending.replies.length > 0 || pending.optional) {
      this.finish(pending);
      return;
    }
    if (pending.attemptsLeft > 0) {
      pending.attemptsLeft--;
      pending.timer = this.startTimer(pending.timeoutMs);
      this.transmit(pending.request).catch(() => undefined);
      return;
    }
    this.pending = null;
    pending.reject(new HeError(`Klavye yanıt vermedi (komut ${hex(pending.request, 6)}).`, 'timeout'));
    this.pump();
  }

  private finish(pending: Pending) {
    clearTimeout(pending.timer);
    this.pending = null;
    pending.resolve(pending.replies);
    this.pump();
  }

  private handleReport(report: Uint8Array) {
    const pending = this.pending;
    if (pending?.match && pending.match(report)) {
      pending.replies.push(report);
      if (pending.replies.length >= (pending.count ?? 1)) {
        this.finish(pending);
      } else if (pending.settleMs !== undefined) {
        clearTimeout(pending.timer);
        pending.timer = setTimeout(() => this.onTimeout(), pending.settleMs);
      }
    }
    this.listeners.forEach((listener) => listener(report));
  }
}
