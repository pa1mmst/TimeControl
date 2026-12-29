// Доска #76: зелёная заливка — только у главной кнопки и открытой вкладки внизу; выбранное —
// светло-зелёное; остальное, что нажимается, белое в рамке. Подключается из scenarios.js, запускается из tests/test_browser.py.
'use strict';
const { openApp, expect } = require('./harness');

// Всё, что залито зелёным (в том числе бледным), на видимом экране.
const greens = (page) => page.evaluate(() => Array.from(document.querySelectorAll('body *')).filter((e) => {
  if (!e.getClientRects().length) return false;
  const [r, g, b, a] = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number);
  return a !== 0 && g > r + 12 && g > b + 8;
}).map((e) => e.className + ': ' + e.innerText.trim().slice(0, 40)));

// Выбранное: язык, часть экрана, кнопка выбора, неделя.
const SELECTED = /lang-switch__btn is-active|segment__btn is-active|chip--on|cal__row--on/;
// Наименьший контраст текста внутри выбранного с его фоном.
const selected = (page, sel) => page.$$eval(sel, (els) => {
  const rgb = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = (c) => c.slice(0, 3).map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.background = 'var(--sel)';
  const want = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return els.filter((e) => e.getClientRects().length).map((e) => {
    const own = getComputedStyle(e).backgroundColor;
    const low = Math.min(...[e, ...e.querySelectorAll('*')].map((x) => {
      const cs = getComputedStyle(x);
      const bg = rgb(cs.backgroundColor);
      return ratio(rgb(cs.color), bg[3] === 0 ? rgb(own) : bg);
    }));
    return { text: e.innerText.trim().slice(0, 30), ok: own === want, low: Math.round(low * 10) / 10 };
  });
});

module.exports = (SEED) => {
  async function check(page, where, data) {
    const found = await greens(page);
    data[where] = found;
    const rest = found.filter((x) => !SELECTED.test(x));
    // у работника «Открыть карту» — по одной на работу
    expect(rest.every((x) => /btn--primary|wk-map|bottom-nav__item is-active/.test(x)) &&
      rest.filter((x) => /btn--primary/.test(x)).length <= 1 &&
      rest.filter((x) => /bottom-nav__item/.test(x)).length === 1,
      where + ': зелёное не только у главной кнопки, вкладки и выбранного: ' + JSON.stringify(found));
  }
  // Выбранное: ровно одно, светло-зелёное, текст читается.
  async function chosen(page, where, sel, data) {
    await page.waitForTimeout(400); // цвет меняется плавно
    const got = await selected(page, sel);
    data[where + ' ' + sel] = got;
    expect(got.length === 1 && got[0].ok && got[0].low >= 4.5,
      where + ': выбранное не светло-зелёное или плохо читается ' + sel + ' ' + JSON.stringify(got));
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
    await chosen(page, 'Сегодня', '.lang-switch__btn.is-active', data);
    await edges(page, 'Сегодня', '[data-testid="day-assign"], [data-testid="day-job"] .fold__head');
    await tab('tasks', '#tasksList [data-task-id]');
    await check(page, 'Задания', data);
    await edges(page, 'Задания', '#tasksList [data-task-id]');
    await chosen(page, 'Задания', '[data-tasks-seg].is-active', data);
    await page.click('[data-tasks-seg="done"]');
    await chosen(page, 'Завершённые', '[data-tasks-seg].is-active', data);
    await tab('money', '#payTable .pay-person');
    await check(page, 'Деньги', data);
    await chosen(page, 'Деньги', '.cal__row--on', data);
    // та же неделя, если бы она была «не выплачено» и «выплачено»
    for (const kind of ['warn', 'ok']) {
      await page.$eval('.cal__row--on .cal__money', (e, k) => { e.className = 'cal__money cal__money--' + k; }, kind);
      await chosen(page, 'Деньги, ' + kind, '.cal__row--on', data);
    }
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
    await chosen(worker.page, 'экран работника', '.lang-switch__btn.is-active', data);
  }

  return {
    async look76_light(data) { await look(data, 'light'); },
    async look76_dark(data) { await look(data, 'dark'); },
    // Тёмный Telegram на iPhone: его серый виден на чёрном, но не на выбранной неделе.
    async look76_hint(data) {
      const themeParams = { bg_color: '#000000', text_color: '#ffffff', secondary_bg_color: '#1c1c1d', hint_color: '#98989f' };
      const { page } = await openApp(SEED.manager.tg_id, { colorScheme: 'dark', themeParams });
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await page.waitForSelector('#payTable .pay-person');
      await page.$eval('.cal__row--on .cal__money', (e) => { e.className = 'cal__money cal__money--ok'; });
      await chosen(page, 'Деньги', '.cal__row--on', data);
    }
  };
};
