// Доска #65: «Завершённые» — дата и поле на карточке, новые сверху, поиск, порции; работу без
// часов можно удалить. Подключаются из scenarios.js; данные готовит pytest
// (tests/test_browser.py, раздел «Доска #65»).
'use strict';
const path = require('path');
const { openHoursScreen, openApp, text, norm, expect } = require('./harness');

module.exports = (SEED) => {
  const CARD = '#tasksList .card';
  const DELETE = '[data-testid="task-delete"]';
  const calls = (page, name) => page.evaluate((n) => window.__tgCalls.filter((c) => c.name === n)
    .map((c) => c.args[0]), name);
  // Картинки для просмотра глазами: SHOTS=<папка>
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
  };

  async function openTasks(page, seg) {
    await page.click('.bottom-nav__item[data-nav-target="tasks"]');
    if (seg) await page.click('#tasksSegment [data-tasks-seg="' + seg + '"]');
    await page.waitForSelector(CARD);
  }
  async function openJob(page, id) {
    await page.click('#tasksList [data-task-id="' + id + '"]');
    await page.waitForSelector('#matrixBody [data-action="edit-task"]');
  }
  const count = (page) => page.locator(CARD).count();
  const toast = async (page, part) => {
    await page.waitForFunction((p) => document.body.innerText.includes(p), part);
  };

  return {
    // pytest: 35 завершённых работ, «Участок 1» — самая новая; на «Участке 2» есть часы.
    async j65_finished() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      await page.click('#tasksSegment [data-tasks-seg="done"]');
      await page.waitForSelector(CARD + ' .card-when');
      expect(await count(page) === 30, 'сразу не 30 карточек: ' + await count(page));
      const first = norm(await page.locator(CARD).first().innerText());
      expect(first.startsWith('Участок 1\nСбор винограда'), 'поле и название: ' + first);
      const year = SEED.today.slice(0, 4);
      expect(new RegExp('Часов нет · создана \\d+ [а-я]+ ' + year).test(first), 'нет даты без часов: ' + first);
      const second = norm(await page.locator(CARD).nth(1).innerText());
      expect(/\d+( [а-я]+( \d{4})?)? – \d+ [а-я]+ \d{4}/.test(second) && !second.includes('Часов нет'),
        'даты работы: месяц словом и год: ' + second);
      expect(/[1-9]\d* человек/.test(second) && !second.includes('Пётр'), 'вместо имён — число людей: ' + second);
      await shot(page, 'j65-finished');

      await page.click('[data-testid="tasks-more"]');
      await page.waitForFunction(() => document.querySelectorAll('#tasksList .card').length === 35);
      expect(await page.locator('[data-testid="tasks-more"]').count() === 0, 'показывать больше нечего');

      // из работы назад — на то же место и с теми же 35
      await page.evaluate(() => document.querySelectorAll('#tasksList .card')[33].scrollIntoView({ block: 'center' }));
      const y = await page.evaluate(() => window.scrollY);
      expect(y > 1000, 'список не прокручен: ' + y);
      await page.locator(CARD).nth(33).click();
      await page.waitForSelector('#matrixBody [data-action="edit-task"]');
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.waitForFunction((was) => document.querySelectorAll('#tasksList .card').length === 35 &&
        Math.abs(window.scrollY - was) < 5, y);

      await page.fill('[data-testid="tasks-search"]', 'участок 17');
      await page.waitForFunction(() => document.querySelectorAll('#tasksList .card').length === 1);
      await page.fill('[data-testid="tasks-search"]', 'такого нет');
      await page.waitForFunction(() => document.querySelector('#tasksList').innerText.includes('Ничего не найдено'));
      expect(await page.isVisible('[data-testid="tasks-search"]'), 'поиск пропал вместе с результатами');
      // стирают набранное: поле не пропадает из-под пальцев, пока идёт ответ
      await page.fill('[data-testid="tasks-search"]', 'участок 17');
      await page.waitForFunction(() => document.querySelectorAll('#tasksList .card').length === 1);
      await page.route('**/api/tasks/finished*', (r) => setTimeout(() => r.continue().catch(() => {}), 1500));
      await page.fill('[data-testid="tasks-search"]', '');
      await page.waitForTimeout(600);
      expect(await page.isVisible('[data-testid="tasks-search"]'), 'поле поиска пропало, пока стирали');
      expect(!(await text(page, '#tasksList')).includes('Работ нет'), 'пока идёт ответ, сказано «нет»');
      await page.waitForFunction(() => document.querySelectorAll('#tasksList .card').length === 30);
      await page.unroute('**/api/tasks/finished*');
      await page.fill('[data-testid="tasks-search"]', 'солнечная виноград');
      await page.waitForFunction(() => document.querySelectorAll('#tasksList .card').length === 30);

      await page.click('#tasksSegment [data-tasks-seg="active"]');
      await page.waitForSelector(CARD + ' [data-action="enter-hours"]');
      expect(!(await page.isVisible('[data-testid="tasks-search"]')), 'поиск остался на «Активных»');
    },

    // pytest: у «Сбора урожая» нет ни одной записи часов, у «Полива» есть.
    async j65_delete() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      await openJob(page, SEED.task_water);
      expect(await page.locator(DELETE).count() === 0, 'есть часы, а «Удалить» есть');
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await page.waitForSelector(CARD);
      await openJob(page, SEED.task_harvest);
      await page.waitForSelector(DELETE);
      await shot(page, 'j65-delete');

      await page.evaluate(() => { window.__tgConfirmAnswer = false; });
      await page.click(DELETE);
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      const asked = norm((await calls(page, 'showConfirm'))[0]);
      expect(asked === 'Удалить работу «Сбор урожая — томаты»?\nПоле: Поле 1 (север)\nТуда назначено: 3 человека',
        'вопрос: ' + asked);

      await page.evaluate(() => { window.__tgConfirmAnswer = true; });
      await page.waitForSelector(DELETE + ':not([disabled])');
      await page.click(DELETE);
      await toast(page, 'Работа удалена');
      await page.waitForSelector('#screenTasks:not([hidden]) [data-task-id="' + SEED.task_water + '"]');
      await page.waitForFunction((id) => !document.querySelector('#tasksList [data-task-id="' + id + '"]'),
        SEED.task_harvest);
    },

    // Доска #75: на работе сегодня есть люди — «Записать часы» открывает окошко «Часы за
    // сегодня», и из окна работы тоже.
    async j75_hours_placed() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      const split = '.sheet [data-testid="day-split"]';
      await page.click('#tasksList [data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
      await page.waitForSelector(split);
      // по людям — прежний экран; «назад» — окно работы, из него снова окошко
      await page.click('.sheet [data-testid="split-by-people"]');
      await page.waitForSelector('#screenHoursEntry:not([hidden]) #hePeople .he-row');
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.click('#sheetRoot [data-action="enter-hours"]');
      await page.waitForSelector(split);
      await page.click('.sheet [data-testid="split-save"]');
      await toast(page, 'Записано: 3 человека');
    },

    // Никто сегодня не назначен — прежний экран «Часы за работу», и из окна работы тоже.
    async j75_hours_nobody() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      const screen = '#screenHoursEntry:not([hidden]) #hePeople .he-row';
      await page.click('#tasksList [data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
      await page.waitForSelector(screen);
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.click('#sheetRoot [data-action="enter-hours"]');
      await page.waitForSelector(screen);
      expect(await page.locator('.sheet').count() === 0, 'открылось окошко без людей');
    },

    // Из окна работы (после «Записать часы» и «назад») тоже удаляется.
    async j65_sheet() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      await openHoursScreen(page, '#tasksList [data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
      await page.waitForSelector('#screenHoursEntry:not([hidden]) #hePeople .he-row');
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.click('#sheetRoot ' + DELETE);
      await toast(page, 'Работа удалена');
      await page.waitForFunction((id) => !document.querySelector('#sheetRoot .sheet') &&
        !document.querySelector('#tasksList [data-task-id="' + id + '"]'), SEED.task_harvest);
    },

    // Часы на эту работу ждут отправки в этом телефоне — удалить нельзя.
    async j65_unsent() {
      const { page } = await openApp(SEED.manager.tg_id, {
        beforeGoto: async (p) => {
          await p.route('**/api/day/person-hours', (r) => r.abort());
          await p.addInitScript((item) => {
            if (!localStorage.getItem('tc_outbox')) localStorage.setItem('tc_outbox', JSON.stringify([item]));
          }, {
            id: 'w65', uid: SEED.manager.id, kind: 'person', label: { who: 'Пётр', h: 8, job: 'Сбор' },
            body: { task_id: SEED.task_harvest, user_id: SEED.worker.id, hours: '8',
              work_date: SEED.today, seen: null },
          });
        },
      });
      await openTasks(page);
      await openJob(page, SEED.task_harvest);
      await page.click(DELETE);
      await toast(page, 'ещё в телефоне');
      expect((await calls(page, 'showConfirm')).length === 0, 'спросил об удалении');
    },

    // Удалили с другого телефона, пока работа открыта: понятная фраза и назад в список.
    async j65_gone() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openTasks(page);
      await openJob(page, SEED.task_harvest);
      const other = await openApp(SEED.manager.tg_id);
      await openTasks(other.page);
      await openJob(other.page, SEED.task_harvest);
      await other.page.click(DELETE);
      await toast(other.page, 'Работа удалена');

      await page.click(DELETE);
      await toast(page, 'Эту работу удалили');
      await page.waitForSelector('#screenTasks:not([hidden]) [data-task-id="' + SEED.task_water + '"]');
    },
  };
};
