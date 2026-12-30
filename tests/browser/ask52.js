// Доска #52: «Работу закончили?» после записи часов и «Закрыть?» на «Сегодня».
// Подключаются из scenarios.js; данные перед сценарием готовит pytest
// (tests/test_browser.py, раздел «Доска #52»).
'use strict';
const { openHoursScreen, openApp, text, norm, expect } = require('./harness');

const DASH = '#screenManagerDash';
const HOURS = '#screenDayHours';
const SHEET = '.sheet [data-testid="ask-sheet"]';

module.exports = (SEED) => {
  const job = (id) => HOURS + ' [data-testid="day-hours-job"][data-job="' + id + '"]';
  const card = (id) => DASH + ' [data-testid="ask-card"][data-task="' + id + '"]';
  const sheets = (page) => page.locator(SHEET).count();
  const gone = (page) => page.waitForSelector(SHEET, { state: 'detached', timeout: 6000 });
  const asked = (page) => page.waitForSelector(SHEET, { timeout: 6000 });
  // Дождаться, что приложение ничего не спрашивает: запрос успел бы уйти и вернуться.
  const quiet = async (page, why) => {
    await page.waitForTimeout(700);
    expect(await sheets(page) === 0, 'лишний вопрос: ' + why);
  };
  async function openHours(page) {
    await page.click(DASH + ' [data-testid="day-hours"]');
    await page.waitForSelector(job(SEED.task_harvest));
  }
  async function writeAll(page, id) {
    await page.click(job(id) + ' [data-testid="day-all-hours"]');
    await page.waitForFunction((s) => {
      const rows = document.querySelectorAll(s + ' [data-testid="day-row"]');
      return rows.length && Array.from(rows).every((r) => !r.querySelector('.pill--empty'));
    }, job(id), { timeout: 6000 });
  }
  // Несколько работ за день — окошко; hours: работа -> часы (0 — не писать).
  async function writeSplit(page, hours) {
    await page.click(DASH + ' [data-testid="day-hours"]');
    await page.waitForSelector('.sheet [data-testid="day-split"]');
    for (const id of Object.keys(hours)) {
      const row = '.sheet [data-testid="split-field"][data-job="' + id + '"]';
      for (let i = 0; i < 2 * (8 - hours[id]); i++) await page.click(row + ' [data-delta="-0.5"]');
    }
    await page.click('.sheet [data-testid="split-save"]');
  }

  return {
    // pytest: все трое на «Сборе урожая», часов нет. Одна работа — один вопрос, «Да» в одно касание.
    // Связь медленная: «Готово» нажимают раньше, чем «Сегодня» перечиталось.
    async a52_one_yes(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.route('**/api/users/me', async (r) => {
        await new Promise((k) => setTimeout(k, 400));
        await r.continue();
      });
      await openHours(page);
      await writeAll(page, SEED.task_harvest);
      await asked(page);
      data.sheet = norm(await text(page, SHEET));
      expect(data.sheet.startsWith('Поле закончили?') && data.sheet.includes('Сбор урожая') &&
        data.sheet.includes('Часы уже записаны.'), 'вопрос: ' + data.sheet);
      await page.click(SHEET + ' [data-testid="ask-yes"]');
      await gone(page);
      await page.click(HOURS + ' [data-testid="day-hours-done"]');
      await page.waitForSelector(DASH + ':not([hidden])');
      await quiet(page, 'после «Да» и «Готово»');
      expect(await page.locator(DASH + ' [data-testid="day-people"]').count() === 0,
        'на законченную работу ещё ставят людей');
    },

    // pytest: трое на трёх работах, все часы — одним окошком. Вопрос один, с галочками.
    async a52_three(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await writeSplit(page, {});
      await asked(page);
      const ticks = await page.$$eval(SHEET + ' [data-testid="ask-tick"]', (els) => els.map((e) => e.innerText));
      data.ticks = ticks;
      expect(ticks.length === 3, 'галочек: ' + ticks.length);
      expect(await page.isDisabled(SHEET + ' [data-testid="ask-yes"]'), '«Да» без галочек');
      await page.click(SHEET + ' [data-ask-tick="' + SEED.task_water + '"]');
      data.yes = norm(await text(page, SHEET + ' [data-testid="ask-yes"]'));
      expect(data.yes === 'Да, закончили: 1', 'кнопка: ' + data.yes);
      await page.click(SHEET + ' [data-testid="ask-yes"]');
      await gone(page);
    },

    // pytest: трое на трёх работах. Были только на одной (на двух — 0 ч): спрашиваем о ней
    // одной; закрыли без ответа — ничего не меняется.
    async a52_leave(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await writeSplit(page, { [SEED.task_water]: 0, [SEED.task_third]: 0 });
      await asked(page);
      data.sheet = norm(await text(page, SHEET));
      expect(data.sheet.includes('Сбор урожая') && !data.sheet.includes('Обрезка'), 'вопрос: ' + data.sheet);
      await page.mouse.click(10, 10); // мимо шторки
      await gone(page);
    },

    // pytest: все трое на «Сборе урожая». Часы записали одному, ушли кнопкой «назад»
    // Telegram и ответили «Нет».
    async a52_back_no(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.click(job(SEED.task_harvest) + ' [data-testid="day-row"][data-user="' + SEED.worker.id + '"]');
      await page.click('.sheet [data-dh="8"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
      await quiet(page, 'часы не у всех');
      await page.evaluate(() => window.__tgPress('BackButton'));
      await asked(page);
      await page.click(SHEET + ' [data-testid="ask-no"]');
      await gone(page);
      data.ok = true;
    },

    // pytest: часы вчера уже есть. Исправить вчерашние — не повод спрашивать.
    async a52_fix_yesterday(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const row = DASH + ' [data-testid="day-yesterday"] [data-user="' + SEED.worker2.id + '"]';
      await page.click(row);
      await page.fill('.sheet #dhOther', '7,5');
      await page.click('.sheet #dhOtherSave');
      await page.waitForFunction((s) => document.querySelector(s).innerText.includes('7,5'), row);
      await quiet(page, 'правка вчерашних часов');
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await quiet(page, 'ушли после правки вчерашних');
      data.ok = true;
    },

    // pytest: все трое на «Сборе урожая». Часы по одному на «Сегодня» — вопрос после последнего.
    async a52_one_by_one(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const row = (who) => DASH + ' [data-testid="day-job"][data-job="' + SEED.task_harvest +
        '"] [data-user="' + SEED[who].id + '"]';
      for (const who of ['worker', 'worker2', 'worker3']) {
        expect(await sheets(page) === 0, 'вопрос раньше времени: ' + who);
        await page.click(row(who));
        await page.click('.sheet [data-dh="8"]');
        await page.waitForFunction((s) => !document.querySelector(s + ' .pill--empty'), row(who));
      }
      await asked(page);
      data.sheet = norm(await text(page, SHEET));
    },

    // Экран «Часы за работу»: сохранили — вопрос поверх шторки задания.
    async a52_hours_entry(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-input');
      await page.fill('#hePeople .he-input[data-user="' + SEED.worker.id + '"]', '6');
      await page.click('#heSave');
      await asked(page);
      await page.click(SHEET + ' [data-testid="ask-yes"]');
      await gone(page);
      await page.waitForFunction((id) =>
        !document.querySelector('#tasksList [data-task-id="' + id + '"]'), SEED.task_harvest);
      data.ok = true;
    },

    // Ответ на «закончили?» идёт долго, а с экрана уже ушли: вопрос не теряется.
    async a52_slow_answer(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.route('**/day/ask-finished', async (r) => {
        await new Promise((done) => setTimeout(done, 1500));
        await r.continue();
      });
      await openHours(page);
      await writeAll(page, SEED.task_harvest);
      await page.click(HOURS + ' [data-testid="day-hours-done"]');
      await asked(page);
      expect(await page.isVisible(DASH), 'вопрос не на «Сегодня»');
      data.ok = true;
    },

    // То же из «Часы за работу»: «назад» уже вернуло на «Задания» — там и спрашиваем,
    // на «Сегодня» не перекидывает.
    async a52_slow_entry(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.route('**/day/ask-finished', async (r) => {
        await new Promise((done) => setTimeout(done, 1500));
        await r.continue();
      });
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-input');
      await page.fill('#hePeople .he-input[data-user="' + SEED.worker.id + '"]', '6');
      await page.click('#heSave');
      await page.waitForSelector('#screenTasks:not([hidden])');
      expect(await page.locator('.sheet').count() === 0, 'шторка задания открылась раньше вопроса');
      await asked(page);
      expect(await page.isVisible('#screenTasks'), 'перекинуло с «Заданий»');
      await page.click(SHEET + ' [data-testid="ask-no"]');
      // «Нет» — возвращается шторка задания, как после обычного сохранения.
      await page.waitForSelector('.sheet [data-action="finish-task"]');
      data.ok = true;
    },

    // pytest: у Олега уже 20 ч на другой работе. Записались не все, «назад» — вопрос о
    // записанном, и шторка задания его не закрывает.
    async a52_partial(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-input');
      await page.fill('#hePeople .he-input[data-user="' + SEED.worker.id + '"]', '6');
      await page.fill('#hePeople .he-input[data-user="' + SEED.worker2.id + '"]', '8');
      await page.click('#heSave');
      await page.waitForSelector('#heError:not([hidden])');
      // ответ медленнее экрана: шторка задания не должна открыться раньше вопроса
      await page.route('**/api/day/ask-finished', (r) => setTimeout(() => r.continue().catch(() => {}), 1200));
      await page.evaluate(() => window.__tgPress('BackButton'));
      await asked(page);
      await page.waitForTimeout(1000);
      expect(await sheets(page) === 1, 'вопрос закрыла другая шторка');
      data.ok = true;
    },

    // «Да» не дошло: шторка остаётся, кнопки снова нажимаются, повтор завершает.
    async a52_yes_fails(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await writeAll(page, SEED.task_harvest);
      await asked(page);
      await page.route('**/api/tasks/*', (r) => r.abort('failed'));
      await page.click(SHEET + ' [data-testid="ask-yes"]');
      await page.waitForFunction((s) => !document.querySelector(s + ' [data-testid="ask-yes"]').disabled &&
        !document.body.classList.contains('day-busy'), SHEET);
      await page.unroute('**/api/tasks/*');
      await page.click(SHEET + ' [data-testid="ask-yes"]');
      await gone(page);
      data.ok = true;
    },

    // Без связи часы ложатся в телефон, вопроса нет — ни сразу, ни после отправки.
    async a52_offline(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.context().setOffline(true);
      await page.click(job(SEED.task_harvest) + ' [data-testid="day-all-hours"]');
      await page.waitForSelector('#outboxBar', { state: 'visible' });
      await quiet(page, 'без связи');
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#outboxBar', { state: 'hidden', timeout: 10000 });
      await page.click(HOURS + ' [data-testid="day-hours-done"]');
      await quiet(page, 'после отправки из очереди');
      data.ok = true;
    },

    // pytest: на «Поливе» и третьей работе никого не было. Карточки: «Нет» и «Да».
    async a52_cards(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.waitForSelector(card(SEED.task_water));
      data.card = norm(await text(page, card(SEED.task_water)));
      // Вопросов бывает несколько: их кнопки не залиты, главная на экране одна (доска #76).
      expect(await page.locator('[data-testid="ask-card"] .btn--primary').count() === 0, 'в вопросе залитая кнопка');
      expect(data.card.startsWith('Полив, Поле 2 · Ферма Солнечная: никого не было 9 дней. Закрыть?'),
        'карточка: ' + data.card);
      // Ничего не спрятано: пока не ответили, работа в активных заданиях.
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await page.waitForSelector('#tasksList [data-task-id]');
      const jobs = await page.$$eval('#tasksList [data-task-id]', (els) =>
        els.map((e) => Number(e.getAttribute('data-task-id'))));
      expect(jobs.indexOf(SEED.task_water) !== -1 && jobs.indexOf(SEED.task_third) !== -1,
        'активные задания: ' + jobs);
      await page.click('.bottom-nav__item[data-nav-target="manager-dash"]');
      await page.click(card(SEED.task_water) + ' [data-testid="day-close-no"]');
      await page.waitForSelector(card(SEED.task_water), { state: 'detached' });
      await page.click(card(SEED.task_third) + ' [data-testid="day-close-yes"]');
      await page.waitForSelector(card(SEED.task_third), { state: 'detached' });
    },
  };
};
