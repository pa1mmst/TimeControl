// Экран записи и «Записать?» на выдуманных данных serve.py; звук — файл WAV вместо микрофона.
//   BASE_URL=http://127.0.0.1:8781 BOT_TOKEN=12345:browser-test-token node docs/plans/78/button/screens.js <куда> <фраза.wav>
'use strict';
const path = require('path');
const { BASE, openApp } = require(path.resolve('tests/browser/harness'));
const out = path.resolve(process.argv[2]);
const MAND = 1; // работа «Мандарины» и люди — по порядку из ../trial2/run.py
const [TARAS, RACHID, BUCKETS] = [4, 15, 3];
const draft = { commands: [{ type: 'hours', everyone: true, except: [TARAS], job: MAND, hours: 8 },
  { type: 'hours', people: [TARAS], job: MAND, hours: 0 }, { type: 'write_off', item: BUCKETS, qty: 1, person: RACHID }], unknown: [] };

(async () => {
  const { browser, page } = await openApp('555000111', {
    launch: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' + path.resolve(process.argv[3])] },
    beforeGoto: async (p, ctx) => {
      await ctx.grantPermissions(['microphone']);
      await ctx.route('**/api/command', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"on":true}' }));
      await ctx.route('**/api/command/listen', async (r) => {
        const headers = Object.assign({}, r.request().headers(), { 'content-type': 'application/json' });
        delete headers['content-length'];
        await r.fulfill({ response: await r.fetch({ url: BASE + '/api/command/check', method: 'POST', headers,
          postData: JSON.stringify({ text: 'Всем на мандаринах по восемь, Тарас не вышел, Рашид сломал ведро',
            key: 'a1b2c3d4e5f60718', answers: {}, skip: [], draft }) }) });
      });
    } });
  await page.click('#screenManagerDash [data-lang="ru"]');
  await page.waitForTimeout(700);
  await page.click('[data-testid="cmd-open"]');
  await page.addStyleTag({ content: '.cmd-open, .hints { display: none !important; }' }); // прежняя кнопка
  await page.waitForSelector('[data-testid="cmd-stop"]:not([disabled])');
  await page.waitForTimeout(2600);
  await page.screenshot({ path: path.join(out, 'speak.png') });
  await page.click('[data-testid="cmd-stop"]');
  await page.waitForSelector('[data-testid="cmd-yes"]');
  await page.setViewportSize({ width: 390, height: 1300 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'hours.png') });
  await browser.close();
})();
