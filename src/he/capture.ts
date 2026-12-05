/**
 * Helpers for traffic recorded with public/tools/hid-capture.js
 * (docs/hid-kayit.md): turn a capture into request/reply exchanges for
 * decoder tests, or into a responder that answers a driver from the
 * recording.
 */

export type HidCaptureEntry = {
  t: number;
  dir: 'out' | 'in' | 'open' | 'mark' | 'request' | 'feat-out' | 'feat-in' | (string & {});
  dev?: string;
  reportId?: number;
  len?: number;
  hex?: string;
  label?: string;
};

export type HidCapture = {meta?: Record<string, unknown>; log: HidCaptureEntry[]};

export type CaptureExchange = {
  /** Last `hidCap.mark()` label before the request. */
  mark?: string;
  dev?: string;
  reportId: number;
  out: Uint8Array;
  /** Input reports that arrived before the next request. */
  replies: Uint8Array[];
};

export const parseHex = (hex: string) => new Uint8Array(hex.trim() ? hex.trim().split(/\s+/).map((b) => parseInt(b, 16)) : []);

export const toHex = (bytes: ArrayLike<number>) => Array.from(bytes as ArrayLike<number>, (b) => b.toString(16).padStart(2, '0')).join(' ');

/**
 * Pairs every output report with the input reports that follow it until the
 * next output report. Input reports before the first request (or for another
 * device) are dropped; unsolicited reports (live depth) land on the request
 * they followed.
 */
export const captureExchanges = (capture: HidCapture, options: {dev?: string} = {}): CaptureExchange[] => {
  const exchanges: CaptureExchange[] = [];
  let mark: string | undefined;
  for (const entry of capture.log) {
    if (options.dev && entry.dev && entry.dev !== options.dev) continue;
    if (entry.dir === 'mark') mark = entry.label;
    else if (entry.dir === 'out' && entry.hex !== undefined) {
      exchanges.push({mark, dev: entry.dev, reportId: entry.reportId ?? 0, out: parseHex(entry.hex), replies: []});
    } else if (entry.dir === 'in' && entry.hex !== undefined && exchanges.length) {
      exchanges[exchanges.length - 1].replies.push(parseHex(entry.hex));
    }
  }
  return exchanges;
};

export type CaptureResponder = (reportId: number, data: Uint8Array) => {reportId: number; data: Uint8Array}[];

/**
 * Answers each request with the replies recorded for the same bytes (first
 * unused match, then the last one again). Unknown requests get no reply.
 * Plug it into FakeHidDevice to run a driver against a recording.
 */
export const captureResponder = (capture: HidCapture, options: {dev?: string} = {}): CaptureResponder => {
  const exchanges = captureExchanges(capture, options);
  const used = new Set<number>();
  const same = (a: Uint8Array, b: Uint8Array) => {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return false;
    return true;
  };
  return (reportId, data) => {
    const candidates = exchanges.map((e, i) => [e, i] as const).filter(([e]) => e.reportId === reportId && same(e.out, data));
    const pick = candidates.find(([, i]) => !used.has(i)) ?? candidates[candidates.length - 1];
    if (!pick) return [];
    used.add(pick[1]);
    return pick[0].replies.map((reply) => ({reportId, data: reply}));
  };
};
