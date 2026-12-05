// Klavye Stüdyo – HID kaydedici (GPL-3.0-or-later). https://github.com/ozgunbakici/keyboard-studio/blob/main/docs/hid-kayit.md
// WebHID capture for a vendor keyboard configurator page (Chrome/Edge DevTools console).
// Paste BEFORE clicking the page's "Connect" button (pasting later also works: run hidCap.attach()).
// Logs every report in both directions. Nothing is sent anywhere: the log stays in this tab
// until you call hidCap.save('name'), which downloads a JSON file.
//
//   hidCap.mark('set all keys 2.0 -> 1.5 mm')   // label the next action
//   hidCap.save('wraith-actuation')              // download the log
//   hidCap.clear()                               // start a fresh log
(() => {
  if (window.hidCap) return console.warn('[hidCap] zaten kurulu');
  const t0 = performance.now();
  const log = [];
  const hex = (v) => {
    const u = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return Array.from(u, (b) => b.toString(16).padStart(2, '0')).join(' ');
  };
  const dev = (d) => `${d.vendorId.toString(16).padStart(4, '0')}:${d.productId.toString(16).padStart(4, '0')}`;
  const add = (e) => log.push({t: +(performance.now() - t0).toFixed(1), ...e});
  const listened = new WeakSet();
  const listen = (d) => {
    if (listened.has(d)) return;
    listened.add(d);
    d.addEventListener('inputreport', (ev) => add({dir: 'in', dev: dev(d), reportId: ev.reportId, len: ev.data.byteLength, hex: hex(ev.data)}));
  };
  const P = HIDDevice.prototype;
  const wrap = (name, fn) => { const orig = P[name]; P[name] = function (...a) { return fn.call(this, orig, ...a); }; };

  wrap('open', async function (orig) {
    const r = await orig.call(this);
    listen(this);
    add({dir: 'open', dev: dev(this), name: this.productName,
      collections: this.collections.map((c) => ({usagePage: c.usagePage, usage: c.usage,
        in: c.inputReports.map((x) => x.reportId), out: c.outputReports.map((x) => x.reportId), feat: c.featureReports.map((x) => x.reportId)}))});
    return r;
  });
  wrap('sendReport', function (orig, id, data) {
    add({dir: 'out', dev: dev(this), reportId: id, len: data.byteLength, hex: hex(data)});
    return orig.call(this, id, data);
  });
  wrap('sendFeatureReport', function (orig, id, data) {
    add({dir: 'feat-out', dev: dev(this), reportId: id, len: data.byteLength, hex: hex(data)});
    return orig.call(this, id, data);
  });
  wrap('receiveFeatureReport', async function (orig, id) {
    const r = await orig.call(this, id);
    add({dir: 'feat-in', dev: dev(this), reportId: id, len: r.byteLength, hex: hex(r)});
    return r;
  });
  const req = navigator.hid.requestDevice.bind(navigator.hid);
  navigator.hid.requestDevice = async (opts) => {
    add({dir: 'request', filters: opts && opts.filters});
    return req(opts);
  };

  window.hidCap = {
    log,
    attach: async () => (await navigator.hid.getDevices()).filter((d) => d.opened).forEach(listen),
    mark: (label) => { add({dir: 'mark', label}); console.log('[hidCap] işaret:', label); },
    clear: () => { log.length = 0; console.log('[hidCap] kayıt temizlendi'); },
    save: (name = 'hid-capture') => {
      const meta = {page: location.href, userAgent: navigator.userAgent, savedAt: new Date().toISOString()};
      const blob = new Blob([JSON.stringify({meta, log}, null, 1)], {type: 'application/json'});
      const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(blob), download: name + '.json'});
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  };
  hidCap.attach();
  console.log('[hidCap] kuruldu. Kullanım: hidCap.mark("ne yaptın"), hidCap.save("dosya-adı"), hidCap.clear().');
})();
