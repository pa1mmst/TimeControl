// Доска #45: забытый вчерашний вечер одной кнопкой, экран задания
// (изменить, вернуть в активные), кого не поставило «Как вчера». Данные перед
// сценарием готовит pytest (tests/test_browser.py, раздел «Доска #45»).
'use strict';
const { openApp, text, norm, expect } = require('./harness');

const DASH = '#screenManagerDash';
const MX = '#screenMatrix';

async function toastHas(page, part) {
  await page.waitForFunction((p) => {
    const el = document.getElementById('toast');
    return el && el.innerText.includes(p);
  }, part, { timeout: 6000 });
}

async function openTask(page, taskId, segment) {
  await page.click('.bottom-nav__item[data-nav-target="tasks"]');
  if (segment) await page.click('#tasksSegment [data-tasks-seg="' + segment + '"]');
  await page.click('#tasksList [data-task-id="' + taskId + '"] .card-title');
  await page.waitForSelector(MX + ':not([hidden]) [data-action="edit-task"]');
}

module.exports = (SEED) => ({
  // pytest: вчера трое расставлены на «Сбор урожая», часов нет.
  async e45_yesterday_all(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-hours-y"]');
    const job = '#screenDayHours [data-testid="day-hours-job"][data-job="' + SEED.task_harvest + '"]';
    await page.waitForSelector(job);
    data.title = norm(await text(page, '#screenDayHours h2'));
    expect(data.title === 'Часы за вчера', 'заголовок: ' + data.title);
    await page.click(job + ' [data-testid="day-all-hours"]');
    await toastHas(page, 'Записано');
    await page.click('.sheet [data-testid="ask-no"]');
    await page.waitForSelector('.sheet', { state: 'detached' });
    await page.click('#screenDayHours [data-testid="day-hours-done"]');
    await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-yesterday"]');
    expect(await page.locator(DASH + ' [data-testid="day-hours-y"]').count() === 0, 'кнопка «за вчера» осталась');
  },

  // pytest: «Полив» завершён; «Пустая» — без людей и с началом в будущем.
  async e45_task_screen(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTask(page, SEED.task_empty);
    data.empty = norm(await text(page, '#matrixBody'));
    expect(data.empty.includes('На этом задании пока никого нет'), 'пустое задание: ' + data.empty);
    expect(await page.locator(MX + ' [data-action="mx-finish"]').count() === 1, 'нет «Завершить»');
    // Изменить: заказчик и поле.
    await page.click(MX + ' [data-action="edit-task"]');
    await page.waitForSelector('#teClient:not([disabled])');
    await page.selectOption('#teClient', { label: 'Другой заказчик' });
    await page.click('#teLocations .chip:has-text("Другое поле")');
    await page.fill('#teTitle', 'Пустая 2');
    await page.click('#taskEditForm [type="submit"]');
    await toastHas(page, 'Сохранено');
    await page.waitForFunction(() => document.getElementById('matrixBody').innerText.includes('Другое поле · Другой заказчик'));

    await openTask(page, SEED.task_water, 'done');
    data.note = norm(await text(page, MX + ' [data-testid="mx-done-note"]'));
    expect(data.note.startsWith('Завершено. Часы можно записать за дни до'), 'подсказка: ' + data.note);
    await page.click(MX + ' [data-action="reopen-task"]');
    await toastHas(page, 'Задание снова в активных');
    await page.waitForSelector(MX + ' [data-action="mx-finish"]');
  },

  // pytest: вчера трое на «Сборе урожая»; Иван с тех пор отключён.
  async e45_copy_skipped(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-copy"]');
    await page.waitForSelector('.sheet [data-testid="day-skipped"]');
    data.sheet = norm(await text(page, '.sheet'));
    expect(data.sheet.includes('Иван Петров') && data.sheet.includes('отключён(а)') &&
      data.sheet.includes('Остальные на местах: 2 человека'), 'шторка: ' + data.sheet);
  },
});
