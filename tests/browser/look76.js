// Доска #76: зелёная заливка — только у главной кнопки экрана; остальное, что нажимается,
// белое в рамке. Подключается из scenarios.js, запускается из tests/test_browser.py.
'use strict';
const { openApp, expect } = require('./harness');

// Всё, что залито зелёным (в том числе бледным), на видимом экране.
const greens = (page) => page.evaluate(() => Array.from(document.querySelectorAll('body *')).filter((e) => {
  if (!e.getClientRects().length) return false;
  const [r, g, b, a] = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number);
  return a !== 0 && g > r + 12 && g > b + 8;
}).map((e) => e.className + ': ' + e.innerText.trim().slice(0, 40)));

module.exports = (SEED) => {
  async function check(page, where, data) {
    const found = await greens(page);
    data[where] = found;
    // у работника «Открыть карту» — по одной на работу
    expect(found.every((x) => /btn--primary|wk-map/.test(x)) && found.filter((x) => !/wk-map/.test(x)).length <= 1,
      where + ': зелёное не только у главной кнопки: ' + JSON.stringify(found));
  }
  // У того, что нажимается, есть своя рамка.
  async function edges(page, where, sel) {
    const bare = await page.$$eval(sel, (els) => els.filter((e) => e.getClientRects().length)
      .map((e) => getComputedStyle(e).boxShadow));
    expect(bare.length && bare.every((x) => x !== 'none'), where + ': нет рамки у ' + sel + ' ' + bare);
  }

  async function look(data, colorScheme) {
    const { page } = await openApp(SEED.manager.tg_id, { colorScheme });
    const tab = async (name, ready) => {
      await page.click('.bottom-nav__item[data-nav-target="' + name + '"]');
      await page.waitForSelector(ready);
    };
    await page.waitForSelector('#screenManagerDash [data-testid="day-job"]');
    await check(page, 'Сегодня', data);
    await edges(page, 'Сегодня', '[data-testid="day-assign"], [data-testid="day-job"] .fold__head');
    await tab('tasks', '#tasksList [data-task-id]');
    await check(page, 'Задания', data);
    await edges(page, 'Задания', '#tasksList [data-task-id]');
    await tab('money', '#payTable .pay-person');
    await check(page, 'Деньги', data);
    await edges(page, 'Деньги', 'button.cal__row, #payTable .pay-person');
    await tab('team', '#teamList [data-user-id]');
    await check(page, 'Люди', data);
    await edges(page, 'Люди', '#teamList [data-user-id]');
    await page.click('#teamList [data-user-id="' + SEED.worker.id + '"]');
    await page.waitForSelector('#userSummaryBody [data-topic="card.money"]');
    await check(page, 'карточка человека', data);
    const worker = await openApp(SEED.worker.tg_id, { colorScheme });
    await worker.page.waitForSelector('#screenToday:not([hidden]) .wk-card');
    await check(worker.page, 'экран работника', data);
  }

  return {
    async look76_light(data) { await look(data, 'light'); },
    async look76_dark(data) { await look(data, 'dark'); }
  };
};
