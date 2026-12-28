// Доска #62: «всем выплачено» вверху «Денег», при поиске её нет, «Отмена» / «Закрыть» в окнах.
// Подключаются из scenarios.js; данные перед сценарием готовит pytest (tests/test_browser.py).
'use strict';
const path = require('path');
const { openApp, text, norm, expect } = require('./harness');

const MONEY = '#screenMoney';
const ALL = MONEY + ' [data-action="pay-all"]';
const DONE = MONEY + ' [data-testid="pay-all-done"]';
const DASH = '#screenManagerDash';

module.exports = (SEED) => {
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
  };
  const flat = async (page, sel) => (await text(page, sel)).replace(/\s+/g, ' ');
  const count = (page, sel) => page.locator(sel).count();
  const loaded = (page) => page.waitForFunction(() => !document.querySelector('#payTable .skeleton') &&
    !!document.querySelector('#payTable [data-testid="week-nav"]'), null, { timeout: 6000 });
  async function openMoney(tgId, opts) {
    const app = await openApp(tgId, opts);
    await app.page.click('.bottom-nav__item[data-nav-target="money"]');
    await loaded(app.page);
    return app;
  }
  const week = async (page, dir) => {
    const before = await text(page, MONEY + ' [data-testid="pay-period"]');
    await page.click(MONEY + ' [data-testid="week-' + dir + '"]');
    await page.waitForFunction((b) => {
      const el = document.querySelector('#screenMoney [data-testid="pay-period"]');
      return el && el.innerText.trim() !== b;
    }, before, { timeout: 6000 });
    await loaded(page);
  };
  // Окно открыто: в нём одна кнопка выхода с этой подписью, и она закрывает окно.
  async function leaves(page, what, label) {
    const out = '#sheetRoot [data-action="close-sheet"]';
    await page.waitForSelector(out, { state: 'visible', timeout: 6000 }).catch(() => {
      expect(false, what + ': нет кнопки «' + label + '»');
    });
    expect(await count(page, out) === 1, what + ': кнопок выхода ' + await count(page, out));
    expect(await text(page, out) === label, what + ': подпись «' + await text(page, out) + '»');
    await page.click(out);
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached', timeout: 3000 });
  }

  return {
    // Кнопка «всем» видна сразу, при поиске её нет, после отметки вместо неё — подпись.
    async m62_top(data) {
      const { page } = await openMoney(SEED.manager.tg_id);
      expect(await count(page, ALL) === 1, 'кнопок «всем»: ' + await count(page, ALL));
      data.label = await flat(page, ALL);
      expect(/^Отметить: всем выплачено за \d.*\(90,00 €\)$/.test(data.label), 'подпись: ' + data.label);
      const at = await page.evaluate(([b, r]) => ({
        scroll: window.scrollY,
        button: document.querySelector(b).getBoundingClientRect(),
        row: document.querySelector(r).getBoundingClientRect().top,
        nav: document.getElementById('bottomNav').getBoundingClientRect().top,
      }), [ALL, MONEY + ' [data-testid="pay-row"]']);
      expect(at.scroll === 0 && at.button.bottom <= at.nav, 'кнопка не на виду: ' + JSON.stringify(at));
      expect(at.button.bottom <= at.row, 'кнопка не над списком: ' + JSON.stringify(at));
      expect(!(await count(page, DONE)), 'отметка до выплаты');
      await shot(page, '1-button');

      const search = MONEY + ' [data-testid="pay-search"]';
      await page.fill(search, 'Олег');
      expect(!(await page.isVisible(ALL)), 'при поиске кнопка «всем» видна');
      await shot(page, '2-search');
      await page.fill(search, 'никого такого');
      expect(!(await page.isVisible(ALL)), 'при поиске без совпадений кнопка «всем» видна');
      // пробелы — это не поиск: список весь, кнопка на месте
      await page.fill(search, '  ');
      expect(await page.isVisible(ALL), 'пробелы в поиске спрятали кнопку');
      // набранное переживает перерисовку «Денег» — кнопка остаётся спрятанной
      await page.fill(search, 'Олег');
      await page.selectOption(MONEY + ' [data-testid="week-start"]', '0');
      await page.waitForSelector('#toast:has-text("Начало недели сохранено")', { timeout: 6000 });
      await loaded(page);
      expect(!(await page.isVisible(ALL)), 'после перерисовки с поиском кнопка «всем» видна');
      await page.fill(search, '');
      expect(await page.isVisible(ALL), 'поиск стёрли, а кнопки нет');

      await page.click(ALL);
      await page.waitForSelector(DONE, { timeout: 6000 });
      const asked = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));
      expect(asked.length === 1 && asked[0].includes('2 чел.') && norm(asked[0]).includes('90,00 €'),
        'вопрос перед отметкой: ' + JSON.stringify(asked));
      expect(await flat(page, DONE) === 'За эту неделю всем выплачено', 'отметка: ' + await flat(page, DONE));
      expect(!(await count(page, ALL)), 'кнопка осталась рядом с отметкой');
      await shot(page, '3-done');
    },

    // pytest: Ивану 2 ч по 0 € и расстановка сегодня без часов; часы были две недели назад,
    // на прошлой неделе — никого.
    async m62_mark(data) {
      const { page } = await openMoney(SEED.manager.tg_id);
      await page.click(ALL);
      await page.waitForSelector(DONE, { timeout: 6000 });
      data.done = await flat(page, DONE);
      expect(data.done.startsWith('За эту неделю всем выплачено'), 'отметка: ' + data.done);
      expect(data.done.includes('Часы за эту неделю записаны не всем'), 'не сказано о часах: ' + data.done);
      expect(data.done.includes('без ставки'), 'не сказано о часах без ставки: ' + data.done);
      await shot(page, '4-done-notes');

      await week(page, 'prev');
      expect(!(await count(page, DONE)) && !(await count(page, ALL)), 'неделя без заработка: отметка или кнопка');

      await week(page, 'prev');
      data.old = await flat(page, ALL);
      expect(/всем выплачено за \d.*\(20,00 €\)$/.test(data.old), 'старая неделя: ' + data.old);
      await page.click(ALL);
      await page.waitForSelector(DONE, { timeout: 6000 });
      data.oldDone = await flat(page, DONE);
      expect(/^За \d.* всем выплачено$/.test(data.oldDone), 'отметка старой недели: ' + data.oldDone);
    },

    // pytest: прошлую неделю посчитали старым расчётом, но деньги не отмечены отданными.
    async m62_not_given(data) {
      const { page } = await openMoney(SEED.manager.tg_id);
      await week(page, 'prev');
      data.body = await flat(page, '#payTable');
      expect(data.body.includes('рассчитано'), 'нет расчёта на прошлой неделе: ' + data.body);
      expect(!(await count(page, DONE)), 'неотданные деньги названы выплаченными');
    },

    // pytest: прошлая неделя по статусу «выплачена», но часть посчитана и не отдана.
    async m62_old_calc_not_given(data) {
      const { page } = await openMoney(SEED.manager.tg_id);
      await week(page, 'prev');
      data.body = await flat(page, '#payTable');
      expect(data.body.includes('выплачено') && !data.body.includes('рассчитано'), 'неделя: ' + data.body);
      expect(!(await count(page, ALL)) && !(await count(page, DONE)), 'неотданные деньги названы выплаченными');
    },

    async m62_sheets_money() {
      const { page } = await openMoney(SEED.manager.tg_id);
      await page.click(MONEY + ' [data-action="pay-advance-open"]');
      await page.waitForSelector('#sheetRoot #advUser');
      await shot(page, '5-advance');
      await leaves(page, 'аванс', 'Отмена');
      await page.click(MONEY + ' [data-action="pay-one"]');
      await leaves(page, 'выплата одному', 'Отмена');
      await page.click(MONEY + ' [data-action="given-open"]');
      await leaves(page, '«Что отдали»', 'Закрыть');
      // аванс из карточки человека
      await page.click(MONEY + ' [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]');
      await page.click('#screenUserSummary [data-action="person-advance"]');
      await leaves(page, 'аванс из карточки', 'Отмена');
      // окна карточки: отчёт по человеку и выдача инвентаря
      await page.click('#screenUserSummary [data-action="person-give"]');
      await leaves(page, 'выдать из карточки', 'Отмена');

      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#btnAddWorker');
      await leaves(page, 'добавить человека', 'Отмена');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.click('#btnAddClient');
      await leaves(page, 'добавить заказчика', 'Отмена');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await page.click('#btnAddItem');
      await leaves(page, 'добавить предмет', 'Отмена');

      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
      await page.click('#screenMatrix [data-action="edit-task"]');
      await leaves(page, 'редактировать задание', 'Отмена');
    },

    // pytest: трое на двух полях, ещё Семён нигде.
    async m62_sheets_day() {
      const { page } = await openApp(SEED.manager.tg_id, {
        // снимок с воздуха — не из интернета
        beforeGoto: (p, ctx) => ctx.route('https://www.ign.es/**', (r) => r.fulfill({ status: 204, body: '' })),
      });
      await page.click(DASH + ' [data-action="day-add-one"]');
      await leaves(page, 'добавить на работу', 'Отмена');
      await page.click(DASH + ' [data-action="day-person"]');
      await page.waitForSelector('#sheetRoot [data-testid="day-chips"]');
      await leaves(page, 'часы человеку', 'Отмена');
      await page.click(DASH + ' [data-testid="day-hours"]');
      await page.waitForSelector('#sheetRoot [data-testid="day-split"]');
      await shot(page, '6-split');
      await leaves(page, 'часы по полям', 'Отмена');

      await page.click(DASH + ' [data-testid="day-assign"]');
      await page.click('#screenDayNew [data-testid="day-field-new"]');
      await leaves(page, 'новое поле', 'Отмена');
      // Поле уже сохранено (нажали на карту) — «Отмена» ничего бы не отменила: «Закрыть».
      await page.click('#screenDayNew [data-testid="day-field-new"]');
      await page.fill('#nfName', 'Участок за мостом');
      await page.click('.sheet [data-nf-client]:has-text("Ферма Солнечная")');
      await page.click('.sheet [data-nf="map"]');
      await page.waitForSelector('#fmapMap.leaflet-container', { timeout: 6000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('#fmapMap', { state: 'detached', timeout: 6000 });
      await leaves(page, 'новое поле после сохранения', 'Закрыть');
    },
  };
};
