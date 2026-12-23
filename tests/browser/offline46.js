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
  // Второй телефон того же руководителя: пишет на сервер, пока первый без связи.
  async function otherPhone(path, body) {
    const { page } = await openApp(SEED.manager.tg_id);
    const status = await page.evaluate(async ([p, b]) => (await fetch(p, {
      method: 'POST', body: JSON.stringify(b),
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': window.Telegram.WebApp.initData },
    })).status, [path, body]);
    expect(status === 200 || status === 201, 'второй телефон: ' + status);
  }
  const outbox = async (page) => {
    // после часов из задания снова открывается его шторка — закрываем
    await page.evaluate(() => { const b = document.querySelector('.sheet__backdrop'); if (b) b.click(); });
    await page.click(BAR);
    await page.waitForSelector('.sheet [data-testid="outbox-row"]');
    return text(page, '.sheet');
  };
  async function openEntry(page) {
    await tab(page, 'tasks');
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
    await page.waitForSelector('#hePeople .he-input');
  }
  const field = (who) => '#hePeople .he-input[data-user="' + SEED[who].id + '"]';
  const expired = (r) => r.fulfill({
    status: 401, headers: { 'X-Auth': 'expired' }, contentType: 'application/json',
    body: JSON.stringify({ detail: 'initData устарел' }),
  });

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
      const bodies = [];
      page.on('request', (r) => { if (r.url().endsWith('/day/person-hours')) bodies.push(r.postData()); });
      await page.context().setOffline(false);
      await fire(page, 'online');
      await barGone(page);
      expect(bodies.some((b) => b.includes('"seen_other":"0"')), 'что видел на других работах: ' + bodies);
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
      await page.route('**/day/hours', expired);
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

    // «Всем по» дошло позже: у кого часы поменяли с другого телефона — названы и не теряются.
    async off_note(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.context().setOffline(true);
      await allHours(page);
      await barShown(page);
      await otherPhone('/api/day/person-hours',
        { task_id: SEED.task_harvest, user_id: SEED.worker2.id, hours: '6' });
      await page.context().setOffline(false);
      await fire(page, 'online');
      await page.waitForFunction(() => document.getElementById('outboxBar').innerText
        .includes('Проверьте'), null, { timeout: 10000 });
      data.sheet = await outbox(page);
      expect(data.sheet.includes('Олег Иванов 6 ч'), 'кого пропустили: ' + data.sheet);
      await page.click('.sheet [data-outbox-seen]');
      await barGone(page);
    },

    // Без связи «не работал» и потом «всем по»: итог считает только тех, кому запишется.
    async off_not_worked_then_all(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openHours(page);
      await page.context().setOffline(true);
      await page.click(job + ' [data-testid="day-row"][data-user="' + SEED.worker3.id + '"]');
      await page.click('.sheet [data-testid="day-not-worked"]');
      await barShown(page);
      await allHours(page);
      await page.click(HOURS + ' [data-testid="day-hours-done"]');
      data.total = await text(page, DASH + ' [data-testid="day-hours-total"]');
      expect(data.total === '16 ч', 'итог без связи: ' + data.total);
      await page.context().setOffline(false);
      await fire(page, 'online');
      await barGone(page);
    },

    // «На склад» одним тапом: ответ потерян, вещь снова у человека — спрашиваем.
    async off_return_again(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
      const back = '#inventoryList [data-action="inv-return-all"]';
      await page.route('**/return', async (r) => { await r.fetch(); await r.abort('failed'); });
      await page.click(back);
      await page.waitForFunction(() => document.getElementById('toastRoot').innerText
        .includes('Ошибка сети'), null, { timeout: 8000 });
      await page.unroute('**/return');
      // ту же вещь выдали снова (с другого телефона) и опять забирают
      const items = await page.evaluate(async () => (await fetch('/api/inventory',
        { headers: { 'X-Telegram-Init-Data': window.Telegram.WebApp.initData } })).json());
      await otherPhone('/api/inventory/' + items[0].id + '/give', { user_ids: [SEED.worker.id], qty: 1 });
      await page.click(back);
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      await page.waitForFunction(() => !document.querySelector('[data-action="inv-return-all"]'),
        null, { timeout: 8000 });
      data.done = true;
    },

    // Часы из задания без связи: лежат в телефоне, а если человека тем временем записали
    // на другой работе — не удваиваются и видно почему.
    async off_entry_elsewhere(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openEntry(page);
      await page.context().setOffline(true);
      await page.fill(field('worker'), '5');
      await page.fill(field('worker3'), '7');
      await page.click('#heSave');
      await barShown(page);
      await otherPhone('/api/day/person-hours',
        { task_id: SEED.task_water, user_id: SEED.worker3.id, hours: '8' });
      await page.context().setOffline(false);
      await fire(page, 'online');
      await page.waitForFunction(() => document.getElementById('outboxBar').innerText
        .includes('Не записано'), null, { timeout: 10000 });
      data.sheet = await outbox(page);
      expect(data.sheet.includes('Иван Петров') && data.sheet.includes('на другой работе'),
        'почему не записано: ' + data.sheet);
    },

    // Вход устарел, пока на экране набрано: «Закрыть» сначала предупреждает.
    async off_close_typed() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openEntry(page);
      await page.fill(field('worker'), '5');
      await page.route('**/api/users/me', expired);
      await shown(page);
      await page.waitForSelector('#sessionBar', { state: 'visible', timeout: 5000 });
      await page.evaluate(() => { window.__tgConfirmAnswer = false; });
      await page.click('#sessionBar [data-action="app-close"]');
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      const calls = await page.evaluate(() => window.__tgCalls.map((c) => c.name));
      expect(!calls.includes('close'), 'закрылось, не спросив');
      expect(await page.inputValue(field('worker')) === '5', 'набранное стёрто');
    },

    // Склад: ответ потерян, позже такая же поставка — спрашиваем, а не глотаем.
    async off_move_again(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      const restock = async () => {
        await page.click('#inventoryList [data-testid="inv-card"] .inv-item__name');
        await page.click('.sheet [data-action="inv-restock"]');
        await page.waitForSelector('.sheet #invQtyOk');
        await page.click('.sheet #invQtyOk');
      };
      await page.route('**/restock', async (r) => { await r.fetch(); await r.abort('failed'); });
      await restock();
      await page.waitForFunction(() => document.getElementById('toastRoot').innerText
        .includes('Ошибка сети'), null, { timeout: 8000 });
      await page.unroute('**/restock');
      // повтор из той же шторки — тот же ключ, без вопроса
      await page.click('.sheet #invQtyOk');
      await page.waitForSelector('.sheet', { state: 'detached', timeout: 8000 });
      const asked = () => page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').length);
      expect(await asked() === 0, 'спросили на повторе из той же шторки');
      // потерянный ответ, шторку закрыли, позже такая же поставка
      await page.route('**/restock', async (r) => { await r.fetch(); await r.abort('failed'); });
      await restock();
      await page.waitForTimeout(500);
      await page.unroute('**/restock');
      await page.click('.sheet [data-action="close-sheet"]');
      await restock();
      await page.waitForSelector('.sheet', { state: 'detached', timeout: 8000 });
      data.asked = await asked();
      expect(data.asked === 1, 'вопроса нет: ' + data.asked);
    },

    // Старая очередь работника: устаревший вход не стирает часы.
    async off_worker_expired() {
      const { page } = await openApp(SEED.worker.tg_id);
      await page.evaluate(([task, day]) => localStorage.setItem('tc_offline_queue', JSON.stringify(
        [{ id: 'q1', payload: { task_id: task, work_date: day, hours: '3' } }])),
      [SEED.task_harvest, SEED.today]);
      const left = () => page.evaluate(() => JSON.parse(localStorage.getItem('tc_offline_queue') || '[]').length);
      await page.route('**/work-entries', expired);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#sessionBar', { state: 'visible', timeout: 8000 });
      expect(await left() === 1, 'часы работника стёрты');
      await page.unroute('**/work-entries');
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => localStorage.getItem('tc_offline_queue') === '[]', null, { timeout: 8000 });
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
      // связь есть, а сам день не загрузился — вчерашнее всё равно не под «Сегодня»
      await page.route('**/api/day', (r) => r.abort('failed'));
      await page.clock.setFixedTime(Date.now());
      await shown(page);
      await page.waitForSelector(DASH + ' [data-testid="day-old-data"]', { timeout: 8000 });
      await page.unroute('**/api/day');
      await page.context().setOffline(true);
      await shown(page);
      expect(await page.locator(DASH + ' [data-testid="day-job"]').count() === 0, 'вчерашнее на экране');
      expect(await page.isVisible('#bottomNav'), 'пропало нижнее меню');
      await page.context().setOffline(false);
      await shown(page);
      await page.waitForSelector(DASH + ' [data-testid="day-job"]', { timeout: 8000 });
      data.screens = await visibleScreens(page);
    },

    // Вернулись в приложение: список и экран задания обновились, а место на экране то же.
    async off_keep_place(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.setViewportSize({ width: 390, height: 260 });
      const back = async (name, url) => {
        await page.evaluate(() => window.scrollTo(0, 60));
        const before = await page.evaluate(() => window.scrollY);
        expect(before > 0, name + ': экран не прокручивается');
        const answer = page.waitForResponse((r) => r.url().includes(url), { timeout: 8000 });
        await shown(page);
        await answer;
        await page.waitForTimeout(400);
        data[name] = [before, await page.evaluate(() => window.scrollY)];
        expect(data[name][1] === before, name + ': место потеряно ' + data[name]);
      };
      await tab(page, 'tasks');
      await page.waitForSelector('#tasksList [data-task-id]');
      await back('tasks', '/api/tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"]', { position: { x: 20, y: 15 } });
      await page.waitForSelector('#matrixBody .matrix');
      await back('matrix', '/matrix');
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
