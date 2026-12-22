// Доска #11, шаг 2 «Деньги»: часы задним числом в закрытом расчёте идут в следующий.
// Подключаются из scenarios.js. Перед сценарием pytest закрыл расчёт по вчера
// (payouts Петру и Олегу за прошлые 30 дней) и задним числом записал Олегу 3 ч
// позавчера (10,00 €/ч = 30,00 €), которых в том расчёте не было.
'use strict';
const { openApp, workerTab, text, norm, expect } = require('./harness');

module.exports = (SEED) => ({
  async money_late_hours(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]';
    await page.waitForSelector(row, { timeout: 6000 });
    const o = norm(await text(page, row));
    const total = norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    Object.assign(data, { o, total });
    // Олег: 6 ч сегодня (60,00 €) + 30,00 € поправки = 90,00 €; Пётр 30,00 €; всего 120,00 €.
    // Позавчерашние 3 ч — в этой неделе или (в начале недели) в долге за прошлую; сумма та же.
    expect(o.includes('90,00 €'), 'строка Олега: ' + o);
    expect(total.includes('120,00 €'), 'итог с поправкой: ' + total);
    // «Отметить всем» платит только эту неделю. Если поправка упала в прошлую,
    // у Олега есть «Выплатить всё».
    const all = '#screenMoney [data-action="pay-everything"][data-user="' + SEED.worker2.id + '"]';
    if (await page.locator(all).count()) {
      await page.click(all);
      await page.click('[data-testid="pay-give"]');
      await page.waitForFunction((s) => !document.querySelector(s) && !document.querySelector('#payTable .skeleton'),
        all, { timeout: 6000 });
    }
    await page.click('[data-action="pay-all"]');
    await page.waitForFunction(() => {
      const b = document.querySelector('#screenMoney .pay-summary__big');
      return b && b.textContent.trim().startsWith('0,00');
    }, null, { timeout: 6000 });
  },

  // Часы неделю назад — прошлая неделя: у Олега долг за неё, стрелка назад показывает её саму.
  async money_week_step(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]';
    await page.waitForSelector(row, { timeout: 6000 });
    const label = () => text(page, '#screenMoney [data-testid="pay-period"]');
    const ready = () => page.waitForFunction(() => !document.querySelector('#payTable .skeleton'),
      null, { timeout: 5000 });
    const thisWeek = await label();
    const now = norm(await text(page, row));
    // 6 ч сегодня (60,00 €) + 2 ч прошлой недели (20,00 €): к выплате 80,00 €, из них долг 20,00 €.
    expect(now.includes('80,00 €') && now.includes('долг за прошлые недели 20,00 €'), 'Олег сейчас: ' + now);
    expect(norm(await text(page, '#screenMoney [data-testid="pay-total"]')).includes('110,00 €'),
      'итог с долгом: ' + norm(await text(page, '#screenMoney [data-testid="pay-total"]')));
    await page.click('#screenMoney [data-testid="week-prev"]');
    await ready();
    const prevWeek = await label();
    data.labels = [thisWeek, prevWeek];
    expect(prevWeek !== thisWeek, 'неделя не сменилась: ' + prevWeek);
    // На прошлой неделе видна только она, хотя долг есть и в этой.
    const oleg = '#screenMoney .pay-item:has([data-user="' + SEED.worker2.id + '"])';
    expect(await page.locator(oleg + ' [data-testid="pay-week-row"]').count() === 1, 'на прошлой не одна неделя');
    const prev = norm(await text(page, row));
    expect(prev.includes('2 ч') && prev.includes('20,00 €') && !prev.includes('80,00 €'), 'Олег за прошлую: ' + prev);
    expect(!(await page.locator('#screenMoney [data-testid="week-next"]').isDisabled()), 'нет стрелки вперёд');
    // «Выплатить» за прошлую неделю платит только её 20,00 €.
    await page.click('#screenMoney [data-action="pay-one"][data-user="' + SEED.worker2.id + '"]');
    await page.waitForSelector('[data-testid="pay-give"]', { timeout: 5000 });
    expect((await page.inputValue('#payAmount')) === '20.00', 'сумма за прошлую неделю: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.waitForFunction((s) => {
      const el = document.querySelector(s);
      return el && /выплачено \d\d\.\d\d/.test(el.textContent);
    }, row, { timeout: 6000 });
    await page.click('#screenMoney [data-testid="week-next"]');
    await ready();
    const after = norm(await text(page, row));
    expect(after.includes('60,00 €') && !after.includes('долг'), 'после выплаты за прошлую: ' + after);
  },

  // Доска #32: из списка платят одну прошлую неделю в два нажатия, эта остаётся долгом.
  async money_pay_one_week(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const item = '#screenMoney .pay-item:has([data-user="' + SEED.worker2.id + '"])';
    const weeks = item + ' [data-testid="pay-week-row"]';
    await page.waitForSelector(weeks, { timeout: 6000 });
    const before = norm(await text(page, item));
    data.before = before;
    expect(await page.locator(weeks).count() === 2, 'не две недели с долгом: ' + before);
    expect(before.includes('20,00 € · ожидает') && before.includes('60,00 € · ожидает') &&
      before.includes('Выплатить всё (80,00 €)'), 'строки недель: ' + before);
    expect(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      'горизонтальная прокрутка');
    await page.locator(weeks).first().locator('[data-action="pay-one"]').click();
    expect((await page.inputValue('#payAmount')) === '20.00', 'сумма недели: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.locator(item + ' [data-action="pay-everything"]').waitFor({ state: 'detached', timeout: 6000 });
    // Пока таблица перечитывается, на месте списка заглушка: ждём новую строку.
    await page.waitForSelector(weeks, { timeout: 6000 });
    const after = norm(await text(page, item));
    data.after = after;
    expect(await page.locator(weeks).count() === 1 && after.includes('60,00 € · ожидает') &&
      !after.includes('20,00 €'), 'после выплаты за неделю: ' + after);
  },

  // «Отметить всем» платит только показанную неделю: прошлая остаётся долгом.
  async money_mark_all_week(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-action="pay-all"]', { timeout: 6000 });
    await page.click('#screenMoney [data-action="pay-all"]');
    await page.waitForFunction(() => {
      const b = document.querySelector('#screenMoney .pay-summary__big');
      return b && b.textContent.trim().startsWith('20,00');
    }, null, { timeout: 6000 });
    const body = norm(await text(page, '#payTable'));
    data.body = body;
    expect(body.includes('20,00 € · ожидает'), 'прошлая неделя пропала: ' + body);
  },

  // «Выплатить всё»: весь долг одному, без привязки к неделе.
  async money_pay_everything(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const all = '#screenMoney [data-action="pay-everything"][data-user="' + SEED.worker2.id + '"]';
    await page.waitForSelector(all, { timeout: 6000 });
    await page.click(all);
    expect((await page.inputValue('#payAmount')) === '80.00', 'весь долг: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.locator(all).waitFor({ state: 'detached', timeout: 6000 });
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
  },

  // У работника: эта неделя, долг за прошлую и список прошлых недель со статусом.
  async money_week_worker(data) {
    const { page } = await openApp(SEED.worker2.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#todayPayCard [data-testid="pay-debt"]', { state: 'visible', timeout: 6000 });
    const card = norm(await text(page, '#todayPayCard'));
    data.card = card;
    expect(/Неделя \d/.test(card) && card.includes('Эта неделя'), 'подпись недели: ' + card);
    expect(norm(await text(page, '#todayPayCard [data-testid="pay-debt"]')).includes('20,00 €'), 'долг: ' + card);
    expect(norm(await text(page, '#todayPayCard [data-testid="pay-topay"]')).includes('80,00 €'), 'к выплате: ' + card);
    const hist = norm(await text(page, '#todayPayCard [data-testid="pay-history"]'));
    expect(hist.includes('ожидает') && hist.includes('20,00 €'), 'прошлые недели: ' + hist);
    await page.click('#todayPayCard [data-testid="week-prev"]');
    await page.waitForFunction(() => !document.querySelector('#todayPayCard [data-testid="pay-debt"]'),
      null, { timeout: 5000 });
    const prev = norm(await text(page, '#todayPayCard [data-testid="pay-topay"]'));
    expect(prev.includes('20,00 €'), 'за прошлую неделю: ' + prev);
  },

  // Работник видит ту же сумму и пояснение про поправку на «Сегодня».
  async money_late_hours_worker(data) {
    const { page } = await openApp(SEED.worker2.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#todayPayCard [data-testid="pay-topay"]', { state: 'visible', timeout: 6000 });
    const card = norm(await text(page, '#todayPayCard [data-testid="pay-topay"]'));
    data.card = card;
    expect(card.includes('90,00 €'), 'к выплате Олегу: ' + card);
  },
});
