// Доска #50: отчёты по людям и полям, «кто что менял», длинная таблица задания,
// удаление инвентаря на руках, узкий экран. Данные готовит pytest
// (tests/test_browser.py, раздел «Доска #50»).
'use strict';
const { openApp, text, norm, expect, openTopic } = require('./harness');

const MX = '#screenMatrix';
const REP = '#screenReports';

async function openTask(page, taskId) {
  await page.click('.bottom-nav__item[data-nav-target="tasks"]');
  await page.click('#tasksList [data-task-id="' + taskId + '"] .card-title');
  await page.waitForSelector(MX + ':not([hidden]) table.matrix');
}

async function openReports(page) {
  await page.click('.bottom-nav__item[data-nav-target="money"]');
  await page.click('#screenMoney [data-action="open-reports"]');
  await page.click('#screenReports [data-reports-tab="summary"]');
  await page.waitForSelector('#repData .stat');
}

const back = (page) => page.evaluate(() => window.__tgPress('BackButton'));

module.exports = (SEED) => ({
  // pytest: у «Сбора урожая» два поля и 3 ч Ивана сегодня.
  async r50_reports(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTask(page, SEED.task_water);
    await page.click(MX + ' [data-action="mx-finish"]');
    await page.waitForSelector('#screenTasks:not([hidden])');
    await openReports(page);
    data.summary = norm(await text(page, '#repData'));
    expect(data.summary.includes('Поле 1 (север), Поле 2'), 'нет строки на два поля: ' + data.summary);
    expect(data.summary.includes('несколько полей'), 'не сказано, что полей несколько: ' + data.summary);

    await page.click('#repData [data-action="rep-person"][data-user="' + SEED.worker.id + '"]');
    await page.waitForSelector('[data-testid="rep-person"] .row-line');
    data.person = norm(await text(page, '[data-testid="rep-person"]'));
    expect(data.person.includes('Поле 2') && data.person.includes('4 ч'), 'дни человека: ' + data.person);
    // «назад» Telegram закрывает шторку и оставляет отчёт
    await back(page);
    await page.waitForFunction(() => !document.querySelector('[data-testid="rep-person"]'));
    expect(await page.locator(REP + ':not([hidden])').count() === 1, '«назад» увёл из отчётов');

    await page.click(REP + ' [data-reports-tab="changes"]');
    await page.waitForSelector('[data-testid="changes"] .change__what');
    data.changes = norm(await text(page, '[data-testid="changes"]'));
    expect(data.changes.includes('Полив') && data.changes.includes('Анна Руководитель'),
      'в журнале нет завершения работы: ' + data.changes);
  },

  // pytest: у Петра на «Поливе» часы за 40 прошлых дней и за сегодня.
  async r50_matrix_long(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTask(page, SEED.task_water);
    const heads = () => page.locator(MX + ' table.matrix thead th').count();
    expect(await heads() === 32, 'дней в таблице: ' + (await heads() - 1));
    const cell = '#matrixBody td[data-mx-user="' + SEED.worker.id + '"][data-mx-date="' + SEED.today + '"]';
    // открывается с последних дней: сегодняшняя ячейка видна без прокрутки
    const seen = await page.evaluate((c) => {
      const td = document.querySelector(c).getBoundingClientRect();
      return td.right <= window.innerWidth && td.left >= 0;
    }, cell);
    expect(seen, 'сегодняшний день за краем');
    // закреплённые имена поверх дней: точки пустых ячеек сквозь них не видны
    const through = await page.evaluate(() => {
      const wrap = document.querySelector('#matrixBody .matrix-wrap').getBoundingClientRect();
      return Array.from(document.querySelectorAll('#matrixBody tbody th')).some((th) => {
        const b = th.getBoundingClientRect();
        for (let x = Math.max(b.left, wrap.left) + 2; x < b.right - 2; x += 3) {
          if (document.elementFromPoint(x, b.top + b.height / 2) !== th) return true;
        }
        return false;
      });
    });
    expect(!through, 'ячейки видны поверх имён');
    await page.click(MX + ' [data-action="mx-earlier"]');
    expect(await heads() === 42, 'после «Раньше»: ' + (await heads() - 1));
    expect(await page.locator(MX + ' [data-action="mx-earlier"]').count() === 0, '«Раньше» осталась');

    await page.click(cell);
    const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
    await page.waitForSelector(inp);
    await page.fill(inp, '0');
    await page.dispatchEvent(inp, 'input');
    await page.waitForSelector('#heReasonField:not([hidden])');
    await page.fill('#heReason', 'Не выходил');
    await page.dispatchEvent('#heReason', 'input');
    await page.click('#heSave');
    await page.waitForFunction((c) => {
      const el = document.querySelector(c);
      return el && ['0', '·'].includes(el.innerText.trim());
    }, cell, { timeout: 6000 });
  },

  // pytest: в сиде секатор на руках у Петра, на складе пусто.
  async r50_inventory_held_delete(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamSegment [data-team-tab="inventory"]');
    await page.click('#inventoryList [data-testid="inv-card"] .inv-counts');
    await openTopic(page, 'item.who');
    await page.click('[data-testid="item-sheet"] [data-action="inv-delete"]');
    await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
    data.question = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm')[0].args[0]);
    expect(data.question.includes('Пётр Сидоров'), 'не сказано, у кого: ' + data.question);
    await page.waitForSelector('[data-testid="item-sheet"] [data-action="inv-take-all"]',
      { state: 'detached', timeout: 6000 });
    await page.click('[data-testid="item-sheet"] [data-action="inv-delete"]');
    await page.waitForSelector('#inventoryList [data-testid="inv-card"]', { state: 'detached', timeout: 6000 });
  },

  // Вещь забрали с другого телефона: после отказа шторка перечитывается.
  async r50_inventory_taken_elsewhere() {
    const open = async () => {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await page.waitForSelector('#inventoryList [data-action="inv-view"]');
      return page;
    };
    const first = await open();
    await first.click('#inventoryList [data-testid="inv-card"] .inv-counts');
    await openTopic(first, 'item.who');
    await first.waitForSelector('[data-testid="item-sheet"] [data-action="inv-take-all"]');
    const second = await open();
    await second.click('#inventoryList [data-action="inv-view"][data-view="people"]');
    await second.click('#inventoryList [data-action="inv-return-all"]');
    await second.waitForFunction(() => /на складе/i.test(document.getElementById('inventoryList').innerText));
    await first.click('[data-testid="item-sheet"] [data-action="inv-delete"]');
    await first.waitForSelector('[data-testid="item-sheet"] [data-action="inv-take-all"]',
      { state: 'detached', timeout: 6000 });
  },

  // Узкий телефон: пометка «уже записано» не выходит за край.
  async r50_narrow(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.setViewportSize({ width: 320, height: 640 });
    await openTask(page, SEED.task_water);
    await page.click(MX + ' [data-action="mx-enter-hours"]');
    await page.waitForSelector('#hePeople .he-row .badge');
    data.box = await page.evaluate(() => ({
      right: Math.max(...Array.from(document.querySelectorAll('#hePeople .he-row *'))
        .map((e) => e.getBoundingClientRect().right)),
      width: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      text: document.querySelector('#hePeople .he-row .badge').innerText,
    }));
    expect(data.box.right <= data.box.width && data.box.scroll <= data.box.width,
      'за краем: ' + JSON.stringify(data.box));
  },
});
