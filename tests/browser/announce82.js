// Доска #82: «Написать людям» и «как проехать» на языке человека. Переводы тест кладёт в кэш
// базы заранее (tests/test_browser.py), модель не спрашивается. SHOTS=папка — ещё и снимки.
'use strict';
const path = require('path');
const { BASE, openApp, text, expect } = require('./harness');

module.exports = (SEED) => {
  const id = (name) => '[data-testid="ann-' + name + '"]';
  const RU = 'Завтра в 7 у канала, возьмите перчатки.';
  const shots = process.env.SHOTS;
  const opts = () => (shots ? { launch: { args: ['--force-device-scale-factor=2'] } } : {});

  async function shot(page, name) {
    if (!shots) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, name + '.png') });
  }

  // Ничего не торчит вбок — и на узком телефоне.
  async function fits(page, what) {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 780 });
      const wide = await page.$eval('.sheet', (el) => el.scrollWidth - el.clientWidth);
      expect(wide <= 0, what + ': на ' + width + ' вылезает вбок на ' + wide);
    }
    await page.setViewportSize({ width: 390, height: 780 });
  }

  const scenarios = {
    async announce82_send() {
      const { page } = await openApp(SEED.manager.tg_id, opts());
      await page.waitForSelector('[data-testid="announce-open"]');
      await shot(page, '1-button');
      await page.click('[data-testid="announce-open"]');
      await page.waitForSelector(id('text'));
      await page.click(id('next'));
      expect(await text(page, id('error')) === 'Выберите, кому.', 'без «кому» не переспросили');
      await page.click(id('to') + '[data-value="job"]');
      expect(await page.locator(id('task')).count() >= 1, 'нет работ дня');
      await page.click(id('to') + '[data-value="person"]');
      expect(await page.locator(id('man')).count() >= 3, 'нет списка людей');
      await fits(page, 'выбор человека');
      await page.click(id('to') + '[data-value="all"]');
      await page.click(id('next'));
      expect(await text(page, id('error')) === 'Напишите, что передать.', 'пустой текст ушёл дальше');
      await page.fill(id('text'), RU);
      await shot(page, '2-write');
      await page.click(id('next'));
      await page.waitForSelector(id('send'));
      const groups = await page.locator(id('group')).evaluateAll((els) => els.map((e) => e.dataset.lang));
      expect(groups.join() === 'ru,uk,es', 'языки: ' + groups.join());
      expect((await text(page, id('group') + '[data-lang="es"]')).includes('Mañana a las 7'), 'нет перевода');
      expect((await text(page, id('no-telegram'))).includes('Fatima'), 'не показан человек без Telegram');
      expect(await page.locator(id('untranslated')).count() === 0, 'лишнее «перевода нет»');
      expect((await text(page, id('yours'))).includes(RU), 'не видно, что написали сами');
      await fits(page, 'проверка');
      await shot(page, '3-check');
      await page.click(id('back'));
      expect(await page.inputValue(id('text')) === RU, 'набранное потерялось');
      await page.click(id('next'));
      await page.click(id('send'));
      await page.waitForSelector('[data-testid="ann-sheet"]', { state: 'detached' });
    },

    // Сказали голосом: то же окно проверки, отправки без кнопки нет.
    async announce82_voice() {
      const { page } = await openApp(SEED.manager.tg_id, {
        beforeGoto: async (p, ctx) => {
          await ctx.route('**/api/command', (r) => r.fulfill({ status: 200, contentType: 'application/json',
            body: '{"on":true}' }));
          await ctx.route(/\/api\/command\/parse$/, async (r) => {
            const headers = Object.assign({}, r.request().headers());
            delete headers['content-length'];
            const res = await r.fetch({ url: BASE + '/api/command/check', method: 'POST', headers,
              postData: JSON.stringify({ text: 'объяви всем: ' + RU, key: 'a1b2c3d4e5f60718',
                draft: { commands: [{ type: 'announce', to: 'all', text: RU }], unknown: [] } }) });
            await r.fulfill({ response: res });
          });
        },
      });
      await page.click('[data-testid="cmd-open"]');
      await page.click('[data-testid="cmd-edit"]');
      await page.fill('[data-testid="cmd-text"]', 'x');
      await page.click('[data-cmd="text"]');
      await page.waitForSelector(id('send'));
      expect((await text(page, id('group') + '[data-lang="uk"]')).includes('Завтра о 7'), 'нет перевода');
    },

    // Ответ не дошёл, позже тот же текст из нового окна: спрашиваем, а не теряем молча.
    async announce82_again() {
      const { page } = await openApp(SEED.manager.tg_id);
      let lost = true;
      await page.route('**/api/messages/send', async (r) => {
        if (!lost) return r.continue();
        lost = false;
        await r.fetch(); // сервер получил и отправил
        await r.abort();
      });
      const compose = async () => {
        await page.click('[data-testid="announce-open"]');
        await page.click(id('to') + '[data-value="all"]');
        await page.fill(id('text'), RU);
        await page.click(id('next'));
        await page.click(id('send'));
      };
      await compose();
      await page.waitForSelector(id('send') + ':not([disabled])');
      await page.click('.sheet [data-action="close-sheet"]');
      await page.waitForSelector('[data-testid="ann-sheet"]', { state: 'detached' });
      await page.evaluate(() => { window.__tgConfirmAnswer = true; });
      await compose();
      await page.waitForSelector('[data-testid="ann-sheet"]', { state: 'detached' });
    },

    async announce82_worker() {
      const { page } = await openApp(SEED.worker.tg_id, opts());
      await page.waitForSelector('[data-testid="note-original"]');
      expect((await text(page, '#screenToday')).includes('La entrada está junto al canal'), 'пометка не переведена');
      const original = '[data-testid="note-original-text"]';
      expect(!await page.isVisible(original), 'оригинал открыт сразу');
      await page.click('[data-testid="note-original"]');
      expect((await text(page, original)).includes('Въезд со стороны канала'), 'нет оригинала');
      await shot(page, '5-worker');
      await page.click('[data-testid="note-original"]');
      expect(!await page.isVisible(original), 'оригинал не закрылся');
    },
  };
  return scenarios;
};
