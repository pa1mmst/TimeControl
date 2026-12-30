// Доска #42: ввод часов и сумм. «7,5» — семь с половиной, непонятное не сохраняется,
// кнопки 4–12 ставят число выбранному, повтор после обрыва связи не задваивает.
'use strict';
const { openHoursScreen, openApp, text, norm, expect } = require('./harness');

module.exports = (SEED) => {
  const field = (who) => '#hePeople .he-input[data-user="' + SEED[who].id + '"]';

  async function openHarvest() {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="tasks"]');
    await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
    await page.waitForSelector(field('worker'), { timeout: 6000 });
    return page;
  }

  const toast = (page, re) => page.waitForFunction(
    (src) => new RegExp(src).test(document.getElementById('toastRoot').innerText), re, { timeout: 5000 });

  async function giveAdvance(page, amount) {
    await page.click('[data-action="pay-advance-open"]');
    await page.waitForSelector('#advUser', { timeout: 5000 });
    await page.selectOption('#advUser', String(SEED.worker2.id));
    await page.fill('#advAmount', amount);
    await page.click('.sheet [data-action="pay-advance"]');
  }

  const confirms = (page) => page.evaluate(() => window.__tgCalls
    .filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));

  // Ответ с номером nth «теряется»: сервер запрос выполнил, приложение видит обрыв связи.
  async function loseAnswer(page, url, nth) {
    let n = 0;
    await page.route(url, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      n += 1;
      if (![].concat(nth).includes(n)) return route.continue();
      await route.fetch();
      return route.abort();
    });
  }

  return {
    async input42_comma_all() {
      const page = await openHarvest();
      await page.check('#heSame');
      await page.fill('#heSameVal', '7,5');
      expect((await text(page, '#hePeople')).includes('7,5'), 'в строках: ' + await text(page, '#hePeople'));
      await page.click('#heSave');
      await toast(page, 'Часы сохранены');
    },

    async input42_unclear_hours() {
      const page = await openHarvest();
      await page.fill(field('worker'), '8:30');
      expect(await page.isDisabled('#heSave'), '«8:30» можно сохранить');
      const hint = await text(page, '#heHint');
      expect(hint.includes('Пётр Сидоров') && hint.includes('7,5'), 'что исправить: ' + hint);
      await page.check('#heSame');
      await page.fill('#heSameVal', '8:30');
      expect(await page.isDisabled('#heSave'), '«8:30» всем можно сохранить');
      expect((await text(page, '#heHint')).includes('7,5'), 'подсказка: ' + await text(page, '#heHint'));
    },

    // Как на телефоне: нажатие на кнопку увело курсор — число всё равно у выбранного.
    async input42_chips() {
      const page = await openHarvest();
      await page.click('#heQuick [data-quick="8"]');
      await toast(page, 'Сначала нажмите на поле');
      await page.click(field('worker2'));
      await page.click('#heQuick [data-quick="10"]');
      expect(await page.inputValue(field('worker2')) === '10', 'кнопка 10: ' + await page.inputValue(field('worker2')));
      expect(await page.inputValue(field('worker')) === '', 'число у чужого человека');
      await page.evaluate(() => document.activeElement.blur());
      await page.click('#heQuick [data-quick="6"]');
      expect(await page.inputValue(field('worker2')) === '6', 'после потери курсора: ' + await page.inputValue(field('worker2')));
    },

    // Связь пропала на втором человеке (его часы сервер записал): все три лежат в
    // телефоне, досылаются сами, второму — без второй записи (доска #46).
    async input42_partial() {
      const page = await openHarvest();
      await loseAnswer(page, '**/work-entries', 2);
      await page.fill(field('worker'), '5');
      await page.fill(field('worker2'), '6,5');
      await page.fill(field('worker3'), '7');
      await page.click('#heSave');
      await toast(page, 'Сохранено в телефоне');
      await page.waitForSelector('#outboxBar', { state: 'visible', timeout: 5000 });
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#outboxBar', { state: 'hidden', timeout: 8000 });
    },

    // Ответ на аванс потерялся — повтор не создаёт второй; следующий такой же — новый.
    async input42_advance_retry(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await loseAnswer(page, '**/api/payroll/advances', 1);
      await giveAdvance(page, '15,50');
      await page.waitForSelector('#advError:not([hidden])', { timeout: 5000 });
      await page.click('.sheet [data-action="pay-advance"]');
      await toast(page, 'уже был записан');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });
      expect((await confirms(page)).length === 0, 'повтор из той же формы — без вопроса');
      await giveAdvance(page, '15,50');
      await toast(page, 'Аванс выдан');
      data.done = true;
    },

    // Форму закрыли после обрыва и ввели то же самое: приложение спрашивает, ещё один
    // это аванс или тот же. «Нет» ничего не добавляет, «да» — добавляет.
    async input42_advance_again() {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      // 6-й — первая отправка 17 €, 8-й — уже подтверждённый второй аванс на 17 €.
      await loseAnswer(page, '**/api/payroll/advances', [1, 3, 6, 8]);
      for (const [amount, answer] of [['15,50', false], ['16', true]]) {
        await giveAdvance(page, amount);
        await page.waitForSelector('#advError:not([hidden])', { timeout: 5000 });
        await page.locator('.sheet__backdrop').click({ position: { x: 5, y: 5 } });
        await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });
        await page.evaluate((a) => { window.__tgConfirmAnswer = a; }, answer);
        await giveAdvance(page, amount);
        await toast(page, answer ? 'Аванс выдан' : 'уже был записан');
        await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });
      }
      // Ответ на подтверждённый второй аванс тоже потерялся: повторное нажатие в той же
      // форме — это повтор, а не повод спросить снова и записать третий.
      await giveAdvance(page, '17');
      await page.waitForSelector('#advError:not([hidden])', { timeout: 5000 });
      await page.locator('.sheet__backdrop').click({ position: { x: 5, y: 5 } });
      await giveAdvance(page, '17');
      await page.waitForSelector('#advError:not([hidden])', { timeout: 5000 });
      await page.click('.sheet [data-action="pay-advance"]');
      await toast(page, 'уже был записан');
      const asked = await confirms(page);
      expect(asked.length === 3 && asked[0].includes('Олег Иванов'), 'вопрос: ' + asked.join(' | '));
    },

    // Отказ сервера на экране часов: имя один раз, общая причина тоже один раз.
    async input42_hours_messages() {
      const page = await openHarvest();
      await page.fill(field('worker'), '21');
      await page.click('#heSave');
      await page.waitForSelector('#heError:not([hidden])', { timeout: 5000 });
      let error = await text(page, '#heError');
      expect(error.split('Пётр Сидоров').length === 2 && error.includes('24 ч'), 'предел: ' + error);
      const tomorrow = new Date(Date.parse(SEED.today + 'T12:00:00Z') + 24 * 3600e3).toISOString().slice(0, 10);
      await page.evaluate((d) => {
        const el = document.getElementById('heDate');
        el.value = d;
        el.dispatchEvent(new Event('change'));
      }, tomorrow);
      for (const who of ['worker', 'worker2', 'worker3']) await page.fill(field(who), '8');
      await page.click('#heSave');
      await page.waitForFunction(() => /будущий/.test(document.getElementById('heError').textContent),
        null, { timeout: 5000 });
      error = await text(page, '#heError');
      expect(error.split('будущий').length === 2 && error.includes('Олег Иванов'), 'дата: ' + error);
    },

    // «8:30» в поле «всем одинаково», ушли и вернулись: старое поле не мешает.
    async input42_reopen() {
      const page = await openHarvest();
      await page.check('#heSame');
      await page.fill('#heSameVal', '8:30');
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector(field('worker'), { timeout: 6000 });
      expect(await page.locator('#heSameVal').count() === 0, 'осталось поле «всем одинаково»');
      await page.fill(field('worker'), '7');
      expect(!(await page.isDisabled('#heSave')), 'сохранить нельзя: ' + await text(page, '#heHint'));
    },

    async input42_rate() {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#btnAddWorker');
      await page.fill('#twName', 'Новенький');
      await page.fill('#twRate', '12:50');
      await page.click('#twSubmit');
      await page.waitForSelector('#twError:not([hidden])', { timeout: 3000 });
      expect(norm(await text(page, '#twError')).includes('12,50'), 'что исправить: ' + await text(page, '#twError'));
      await page.fill('#twRate', '12,50');
      await page.click('#twSubmit');
      await toast(page, 'Новенький');
    },
  };
};
