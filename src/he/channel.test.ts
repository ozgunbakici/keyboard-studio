import {describe, expect, it} from 'vitest';
import {FakeHidDevice, type HidResponder} from '@/emulator/fake-hid-device';
import {HeChannel} from './channel';

const make = (respond: HidResponder, options: {retries?: number; latencyMs?: number} = {}) => {
  const device = new FakeHidDevice({vendorId: 1, productId: 2, productName: 'test', collections: [{usagePage: 0xff00, usage: 1}], respond, latencyMs: options.latencyMs});
  const channel = new HeChannel(device.device, {reportId: 0, size: 8, timeoutMs: 30, retries: options.retries, forbidden: (r) => (r[0] === 0xee ? 'test' : null)});
  return {device, channel};
};

const echo: HidResponder = (reportId, data) => [{reportId, data}];
const byCmd = (cmd: number) => (r: Uint8Array) => r[0] === cmd;

describe('HeChannel', () => {
  it('pads requests and resolves with the matching reply', async () => {
    const {device, channel} = make(echo);
    await channel.open();
    const reply = await channel.request([5, 1], byCmd(5));
    expect(Array.from(reply!)).toEqual([5, 1, 0, 0, 0, 0, 0, 0]);
    expect(device.sent[0].data).toHaveLength(8);
  });

  it('keeps one request in flight, in order', async () => {
    const order: number[] = [];
    const {channel} = make((reportId, data) => {
      order.push(data[0]);
      return [{reportId, data}];
    }, {latencyMs: 5});
    await channel.open();
    const results = await Promise.all([1, 2, 3].map((c) => channel.request([c], byCmd(c))));
    expect(results.map((r) => r![0])).toEqual([1, 2, 3]);
    expect(order).toEqual([1, 2, 3]);
  });

  it('ignores replies that do not match and times out', async () => {
    const {channel} = make((reportId) => [{reportId, data: new Uint8Array([9])}]);
    await channel.open();
    await expect(channel.request([5], byCmd(5))).rejects.toMatchObject({code: 'timeout'});
    expect(await channel.request([5], byCmd(5), {optional: true})).toBeNull();
  });

  it('retries a request that got no reply', async () => {
    let calls = 0;
    const {channel} = make((reportId, data) => (++calls === 1 ? [] : [{reportId, data}]), {retries: 1});
    await channel.open();
    expect((await channel.request([7], byCmd(7)))![0]).toBe(7);
    expect(calls).toBe(2);
  });

  it('collects several replies, or what arrived within the settle time', async () => {
    const {channel} = make((reportId, data) => [1, 2, 3].map((n) => ({reportId, data: new Uint8Array([data[0], n])})));
    await channel.open();
    expect((await channel.exchange([4], {match: byCmd(4), count: 3})).map((r) => r[1])).toEqual([1, 2, 3]);
    expect((await channel.exchange([4], {match: byCmd(4), count: 5, settleMs: 5})).map((r) => r[1])).toEqual([1, 2, 3]);
  });

  it('refuses deny-listed and oversized requests without sending', async () => {
    const {device, channel} = make(echo);
    await channel.open();
    await expect(channel.send([0xee])).rejects.toMatchObject({code: 'forbidden'});
    await expect(channel.send(new Array(9).fill(1))).rejects.toMatchObject({code: 'invalid'});
    expect(device.sent).toHaveLength(0);
  });

  it('reports send failures and carries on', async () => {
    const {device, channel} = make(echo);
    await channel.open();
    device.failSend = new Error('USB gone');
    await expect(channel.request([1], byCmd(1))).rejects.toMatchObject({code: 'unknown', message: expect.stringContaining('USB gone')});
    device.failSend = null;
    expect(await channel.request([1], byCmd(1))).not.toBeNull();
  });

  it('hands every report to listeners and fails pending work on close', async () => {
    const {device, channel} = make(() => []);
    await channel.open();
    const seen: number[] = [];
    channel.onReport((r) => seen.push(r[0]));
    device.emit({reportId: 0, data: new Uint8Array([0x42])});
    device.emit({reportId: 3, data: new Uint8Array([0x43])});
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([0x42]);
    const pending = channel.request([1], byCmd(1));
    const queued = channel.request([2], byCmd(2));
    await channel.close();
    await expect(pending).rejects.toMatchObject({code: 'closed'});
    await expect(queued).rejects.toMatchObject({code: 'closed'});
    await expect(channel.send([1])).rejects.toMatchObject({code: 'closed'});
    expect(device.opened).toBe(false);
  });
});
