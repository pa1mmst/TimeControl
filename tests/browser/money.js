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
    expect(o.includes('90,00 €') && o.includes('поправки +30,00 €'), 'строка Олега: ' + o);
    expect(o.includes('6 ч'), 'часы Олега — только открытый период: ' + o);
    expect(total.includes('120,00 €'), 'итог с поправкой: ' + total);
    expect(total.includes('В том числе поправки к прошлым расчётам: +30,00 €'), 'нет пояснения: ' + total);
    expect(total.includes('Расчёт закрыт'), 'нет строки о прошлом расчёте: ' + total);
    // Закрытие забирает и поправку.
    await page.click('[data-action="pay-close"]');
    await page.waitForFunction(() => {
      const b = document.querySelector('#screenMoney .pay-summary__big');
      return b && b.textContent.trim().startsWith('0,00');
    }, null, { timeout: 6000 });
    const closed = norm(await text(page, '#screenMoney [data-testid="pay-closed"]'));
    data.closed = closed;
    expect(closed.includes('120,00 €'), 'строка о закрытии: ' + closed);
  },

  // Работник видит ту же сумму и пояснение про поправку на «Сегодня».
  async money_late_hours_worker(data) {
    const { page } = await openApp(SEED.worker2.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#todayPayCard [data-testid="pay-carried"]', { state: 'visible', timeout: 6000 });
    const card = norm(await text(page, '#todayPayCard'));
    data.card = card;
    expect(card.includes('90,00 €'), 'к выплате Олегу: ' + card);
    expect(card.includes('поправки к прошлым расчётам: +30,00 €'), 'пояснение: ' + card);
  },
});
