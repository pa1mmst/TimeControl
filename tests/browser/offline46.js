// Доска #46: часы не теряются без связи и при долго открытом приложении.
// Подключаются из scenarios.js; данные перед сценарием готовит pytest
// (tests/test_browser.py, раздел «Доска #46»).
'use strict';
const { openApp, visibleScreens, text, expect } = require('./harness');

const DASH = '#screenManagerDash';
const HOURS = '#screenDayHours';
const BAR = '#outboxBar';

module.exports = (SEED) => {
  const job = HOURS + ' [data-testid="day-hours-job"][data-job="' + SEED.task_harvest + '"]';
  const tab = (page, name) => page.click('.bottom-nav__item[data-nav-target="' + name + '"]');
  const fire = (page, name) => page.evaluate((n) => window.dispatchEvent(new Event(n)), name);
  const shown = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const barGone = (page) => page.waitForSelector(BAR, { state: 'hidden', timeout: 10000 });
  const barShown = (page) => page.waitForSelector(BAR, { state: 'visible', timeout: 10000 });
  const loaded = (page) => page.waitForFunction(() => {
    const l = document.getElementById('screenLoading');
    return l && l.hidden;
  }, null, { timeout: 10000 });
  const noNetwork = (page) => page.route('**/*', (r) =>
    (r.request().resourceType() === 'fetch' ? r.abort('failed') : r.continue()));

  async function openHours(page) {
    await page.click(DASH + ' [data-testid="day-hours"]');
    await page.waitForSelector(job);
  }
  const allHours = (page) => page.click(job + ' [data-testid="day-all-hours"]');

  return {
    // Без связи: «всем по 8» и Ивану 6 — лежат в телефоне, видно «не отправлено»,
    // нижнее меню на месте; сеть вернулась — ушли сами.
    async off_day_hours(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.context().setOffline(true);
      await allHours(page);
      await barShown(page);
      data.toast = await text(page, '#toast');
      expect(data.toast.includes('Сохранено в телефоне'), 'тост: ' + data.toast);
      await page.click(job + ' [data-testid="day-row"][data-user="' + SEED.worker3.id + '"]');
      await page.click('.sheet [data-dh="6"]');
      await page.waitForFunction((s) => document.querySelector(s).innerText.includes('2'), BAR);
      data.rows = await text(page, job);
      expect((data.rows.match(/не отправлено/g) || []).length === 3, 'нет отметок: ' + data.rows);
      await page.click(HOURS + ' [data-testid="day-hours-done"]');
      data.total = await text(page, DASH + ' [data-testid="day-hours-total"]');
      expect(data.total === '22 ч', 'итог без связи: ' + data.total);
      // Другая вкладка без связи: сообщение о сбое, меню на месте, назад — тот же день.
      await tab(page, 'money');
      await page.waitForSelector('#screenError:not([hidden])', { timeout: 8000 });
      expect(await page.isVisible('#bottomNav'), 'пропало нижнее меню');
      await tab(page, 'manager-dash');
      await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-job"]', { timeout: 8000 });
      expect(await text(page, DASH + ' [data-testid="day-hours-total"]') === '22 ч', 'день без связи не тот');
      await page.context().setOffline(false);
      await fire(page, 'online');
      await barGone(page);
      data.sent = await text(page, '#toast');
      expect(data.sent.includes('Отправлено: 2'), 'тост после отправки: ' + data.sent);
      await page.waitForFunction((s) => !document.querySelector(s).innerText.includes('не отправлено'), DASH);
    },

    // Сервер записал, а ответ не дошёл: повтор не создаёт вторую запись.
    async off_lost_response() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.route('**/day/hours', async (r) => { await r.fetch(); await r.abort('failed'); });
      await allHours(page);
      await barShown(page); // полоска появляется, когда ответ так и не пришёл
      await page.unroute('**/day/hours');
      await fire(page, 'online');
      await barGone(page);
    },

    // Приложение закрыли, не дождавшись связи: уходит при следующем открытии.
    async off_reload() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await noNetwork(page);
      await allHours(page);
      await barShown(page);
      await page.unroute('**/*');
      await page.reload({ waitUntil: 'load' });
      await loaded(page);
      await barGone(page);
      await page.waitForSelector(DASH + ' [data-testid="day-hours-total"]');
      expect(await text(page, DASH + ' [data-testid="day-hours-total"]') === '24 ч', 'после открытия не 24 ч');
    },

    // Вход устарел: простые слова и кнопка «Закрыть», часы не пропадают.
    async off_expired(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.route('**/day/hours', (r) => r.fulfill({
        status: 401, headers: { 'X-Auth': 'expired' }, contentType: 'application/json',
        body: JSON.stringify({ detail: 'initData устарел' }),
      }));
      await allHours(page);
      await page.waitForSelector('#sessionBar', { state: 'visible', timeout: 5000 });
      data.banner = await text(page, '#sessionBar');
      data.toast = await text(page, '#toast');
      expect(data.banner.includes('Закройте приложение'), 'плашка: ' + data.banner);
      expect(data.toast.includes('Закройте приложение'), 'тост: ' + data.toast);
      await barShown(page);
      await page.click('#sessionBar [data-action="app-close"]');
      const calls = await page.evaluate(() => window.__tgCalls.map((c) => c.name));
      expect(calls.includes('close'), 'приложение не закрывается: ' + calls);
      await page.unroute('**/day/hours');
      await page.reload({ waitUntil: 'load' });
      await loaded(page);
      await barGone(page);
    },

    // Новая работа: ответ потерян → набранное на месте даже после переоткрытия,
    // повтор не создаёт вторую, после создания форма пустая.
    async off_new_task(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const openForm = async () => {
        await tab(page, 'tasks');
        await page.click('#screenTasks [data-action="new-task"]');
        await page.waitForSelector('#ntClient option:nth-child(2)', { state: 'attached' });
      };
      const chip = '#ntWorkers [data-chip="worker"][data-id="' + SEED.worker.id + '"]';
      await openForm();
      await page.fill('#ntTitle', 'Обрезка винограда');
      await page.selectOption('#ntClient', { label: 'Ферма Солнечная' });
      await page.click(chip);
      await page.route('**/tasks', async (r) => {
        if (r.request().method() !== 'POST') return r.continue();
        await r.fetch();
        return r.abort('failed');
      });
      await page.click('#ntSubmit');
      await page.waitForSelector('#ntError', { state: 'visible', timeout: 8000 });
      expect(await page.inputValue('#ntTitle') === 'Обрезка винограда', 'набранное пропало');
      await page.unroute('**/tasks');
      await page.reload({ waitUntil: 'load' });
      await loaded(page);
      await openForm();
      await page.waitForFunction((s) => document.querySelector(s).classList.contains('chip--on'), chip);
      expect(await page.inputValue('#ntTitle') === 'Обрезка винограда', 'после переоткрытия форма пустая');
      await page.click('#ntSubmit');
      await page.waitForSelector('#screenNewTask', { state: 'hidden', timeout: 8000 });
      await openForm();
      data.title = await page.inputValue('#ntTitle');
      expect(data.title === '', 'форма не пустая: ' + data.title);
      expect(await page.locator('#screenNewTask .chip--on').count() === 0, 'люди остались отмечены');
    },

    // Открыто со вчера: вернулись без связи — вчерашнее не под «Сегодня»; со связью — свежее.
    async off_stale_manager(data) {
      const { page } = await openApp(SEED.manager.tg_id, {
        beforeGoto: (p) => p.clock.setFixedTime(Date.now() - 26 * 3600e3),
      });
      await page.waitForSelector(DASH + ' [data-testid="day-job"]');
      await page.context().setOffline(true);
      await page.clock.setFixedTime(Date.now());
      await shown(page);
      await page.waitForSelector(DASH + ' [data-testid="day-old-data"]', { timeout: 8000 });
      expect(await page.locator(DASH + ' [data-testid="day-job"]').count() === 0, 'вчерашнее на экране');
      expect(await page.isVisible('#bottomNav'), 'пропало нижнее меню');
      await page.context().setOffline(false);
      await shown(page);
      await page.waitForSelector(DASH + ' [data-testid="day-job"]', { timeout: 8000 });
      data.screens = await visibleScreens(page);
    },

    async off_stale_worker(data) {
      const { page } = await openApp(SEED.worker.tg_id, {
        beforeGoto: (p) => p.clock.setFixedTime(Date.now() - 26 * 3600e3),
      });
      data.before = await text(page, '#todayBody');
      expect(data.before.includes('Полив'), 'нет работ: ' + data.before);
      await page.context().setOffline(true);
      await page.clock.setFixedTime(Date.now());
      await shown(page);
      await page.waitForFunction(() => document.getElementById('todayBody').innerText
        .includes('вчерашние данные'), null, { timeout: 8000 });
      data.offline = await text(page, '#todayBody');
      expect(!data.offline.includes('Полив'), 'вчерашнее на экране: ' + data.offline);
      await page.context().setOffline(false);
      await shown(page);
      await page.waitForFunction(() => document.getElementById('todayBody').innerText
        .includes('Полив'), null, { timeout: 8000 });
    },
  };
};
