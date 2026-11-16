'use strict';
// Общий хелпер браузерных e2e-сценариев: подписанный initData + стаб Telegram.
const crypto = require('crypto');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8210';
const TG_ID = parseInt(process.env.E2E_TG_ID || '555000111', 10);
const BOT_TOKEN = process.env.E2E_BOT_TOKEN || '';

function signedInitData(tgId) {
  const pairs = [
    ['auth_date', String(Math.floor(Date.now() / 1000))],
    ['query_id', 'AAF' + Math.random().toString(36).slice(2, 10)],
    ['user', JSON.stringify({ id: tgId, first_name: 'Test', language_code: 'ru' })],
  ];
  const dcs = pairs.map(([k, v]) => k + '=' + v).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  return pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') + '&hash=' + hash;
}

function telegramStub(tgId) {
  const initData = signedInitData(tgId);
  return `(() => {
    const data = {
      initData: ${JSON.stringify(initData)},
      initDataUnsafe: { user: { id: ${tgId}, first_name: 'Test', language_code: 'ru' } },
      themeParams: {}, colorScheme: 'light', viewportHeight: 780, viewportStableHeight: 780,
      isExpanded: true, platform: 'web', version: '7.0'
    };
    function mk() { const f = function () { return px; }; const px = new Proxy(f, { get(t, p) { if (p === 'then') return undefined; return px; }, apply() { return px; } }); return px; }
    const wa = new Proxy(data, { get(t, p) { if (typeof p === 'string' && p in t) return t[p]; return mk(); } });
    window.Telegram = { WebApp: wa };
  })();`;
}

async function newPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await ctx.route('**/telegram-web-app.js', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* blocked */' }));
  await ctx.addInitScript(telegramStub(TG_ID));
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  return page;
}

function fail(msg) {
  console.error('FAIL: ' + msg);
  process.exitCode = 1;
}

function ok(msg) {
  console.log('OK: ' + msg);
}

module.exports = { BASE, TG_ID, newPage, fail, ok };
