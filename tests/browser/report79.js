// Доска #79: отчёт заказчику на испанском — из карточки и из «Отчётов», отправка тем же
// текстом, что на экране. Подключаются из scenarios.js; данные готовит pytest
// (tests/test_browser.py, раздел «Доска #79»).
'use strict';
const path = require('path');
const { openApp, text, norm, expect } = require('./harness');

const SHEET = '[data-testid="client-report"]';
const BODY = '[data-testid="cr-text"]';

module.exports = (SEED) => {
  // Картинки для просмотра глазами: SHOTS=<папка>
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
  };
  const shown = (page) => page.$eval(BODY, (e) => e.textContent);
  const enabled = (page) => page.waitForSelector('#crTg:not([disabled])');
  const calls = (page, name) => page.evaluate((n) => window.__tgCalls.filter((c) => c.name === n)
    .map((c) => c.args[0]), name);

  async function openFromCard(page) {
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamSegment [data-team-tab="clients"]');
    await page.click('#clientsList [data-client-id]');
    await page.click('[data-testid="client-report-open"]');
    await page.waitForSelector(BODY);
  }

  return {
    async r79_card(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openFromCard(page);
      await enabled(page);
      let body = await shown(page);
      for (const part of ['Informe de trabajo', 'Riego', 'Pyotr Sidorov 4 h', 'Oleg Ivanov 6 h', 'Total: 10 horas']) {
        expect(body.includes(part), 'нет «' + part + '»: ' + body);
      }
      expect(!/€|12,5|12\.5/.test(body), 'деньги в отчёте: ' + body);
      // непереведённое названо, подсказка стоит в поле
      data.sheet = norm(await text(page, SHEET));
      expect(data.sheet.includes('Нет перевода'), 'не сказано, что нет перевода: ' + data.sheet);
      await shot(page, 'r79-card');

      // правка названия меняет текст до отправки
      const field = page.locator(SHEET + ' label.form-field', { hasText: 'Ферма Солнечная' }).locator('input');
      await field.fill('Finca Solar');
      await field.press('Enter');
      await page.waitForFunction((s) => document.querySelector(s) &&
        document.querySelector(s).textContent.includes('Cliente: Finca Solar'), BODY);
      await enabled(page);
      body = await shown(page);

      // обе ссылки несут ровно показанный текст
      await page.click('#crTg');
      await page.click('#crWa');
      const tg = new URL((await calls(page, 'openTelegramLink'))[0]);
      expect(tg.host + tg.pathname === 't.me/share/url', 'Telegram: ' + tg);
      expect(tg.searchParams.get('url') + '\n' + tg.searchParams.get('text') === body, 'Telegram: другой текст');
      const wa = new URL((await calls(page, 'openLink'))[0]);
      expect(wa.host === 'wa.me' && wa.searchParams.get('text') === body, 'WhatsApp: другой текст');

      // период без часов: отправить нечего
      await page.click(SHEET + ' [data-cr-period="lastMonth"]');
      await page.waitForSelector(SHEET + ' .screen-message');
      for (const id of ['#crTg', '#crWa', '#crPdf']) expect(await page.isDisabled(id), id + ' нажимается');
      await page.click(SHEET + ' [data-cr-period="week"]');
      await page.waitForSelector(BODY);
      await enabled(page);

      // PDF: что уходит на сервер и что видно при отказе (сеть Telegram не трогаем)
      let sent = null;
      let fail = true;
      await page.route('**/reports/client-es/*/pdf', (r) => {
        sent = r.request().postDataJSON();
        return r.fulfill(fail
          ? { status: 502, contentType: 'application/json', body: '{"detail":"Файл не отправился."}' }
          : { status: 200, contentType: 'application/json', body: '{"ok":true}' });
      });
      await page.click('#crPdf');
      await page.waitForSelector('#crError:not([hidden])');
      expect((await text(page, '#crError')).includes('не отправился'), 'отказ не показан');
      fail = false;
      await page.click('#crPdf');
      await page.waitForSelector('text=PDF пришёл вам в чат');
      expect(sent && sent.seen && sent.start && sent.end, 'не то ушло: ' + JSON.stringify(sent));

      // «Закрыть» возвращает в карточку заказчика
      await page.click(SHEET + ' [data-action="close-sheet"]');
      await page.waitForSelector('[data-testid="client-report-open"]');
      // подсказка, с которой отчёт ушёл, запомнена: о ней не спрашивают снова
      await page.click('[data-testid="client-report-open"]');
      await page.waitForSelector(BODY);
      await enabled(page);
      expect(!norm(await text(page, SHEET)).includes('«Полив» по-испански'), 'спрашивает о названии снова');
    },

    // Связь пропала: набранное название не исчезает и сохраняется со второй попытки.
    async r79_offline() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openFromCard(page);
      await enabled(page);
      const field = page.locator(SHEET + ' label.form-field', { hasText: 'Ферма Солнечная' }).locator('input');
      const lost = /\/reports\/(es-names|client-es)/;
      await page.route(lost, (r) => r.abort());
      await field.fill('Finca Solar');
      await field.press('Enter');
      await page.waitForSelector('#crError:not([hidden])');
      await page.waitForFunction((s) => !document.querySelector(s), BODY);
      expect(await field.inputValue() === 'Finca Solar', 'набранное пропало');
      expect(await page.isDisabled('#crTg'), 'отправка без текста');
      await page.unroute(lost);
      await field.focus();
      await field.press('Enter');
      await page.waitForFunction((s) => document.querySelector(s) &&
        document.querySelector(s).textContent.includes('Cliente: Finca Solar'), BODY);
      await enabled(page);
    },

    async r79_reports(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await page.click('#screenMoney [data-action="open-reports"]');
      await page.click('#screenReports [data-reports-tab="summary"]');
      await page.waitForSelector('#repData [data-action="rep-client"]');
      const start = await page.inputValue('#repStart');
      const end = await page.inputValue('#repEnd');
      await page.click('#repData [data-action="rep-client"]');
      await page.waitForSelector(BODY);
      expect(await page.inputValue('#crStart') === start && await page.inputValue('#crEnd') === end,
        'не те даты, что в «Отчётах»');
      data.body = await shown(page);
      expect(data.body.includes('Total: 10 horas'), data.body);
      await page.click(SHEET + ' [data-cr-period="custom"]');
      await page.waitForSelector('#crDates:not([hidden])');
      await page.click(SHEET + ' [data-action="close-sheet"]');
      expect(await page.locator('#screenReports:not([hidden])').count() === 1, 'ушли из «Отчётов»');
    },

    // pytest ставит руководителю язык: на 320 и 390 px окно не шире экрана.
    async r79_narrow(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openFromCard(page);
      await enabled(page);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 700 });
        const over = await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' *, .sheet'))
          .filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > window.innerWidth + 1 || b.left < -1); })
          .map((e) => e.tagName + '.' + e.className), SHEET);
        data['over' + width] = over;
        expect(!over.length, width + ' px, за краем: ' + over);
        await shot(page, 'r79-' + SEED.lang + '-' + width);
      }
    },
  };
};
