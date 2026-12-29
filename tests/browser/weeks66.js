// Доска #66: у человека видны все неотданные недели, у каждой своя кнопка «Выплачено» —
// и в окне из «Денег», и в его карточке. Подключаются из scenarios.js. Перед сценарием
// pytest записал Олегу 3 ч две недели назад (30 €) и 2 ч неделю назад (20 €); за эту
// неделю у него 6 ч (60 €).
'use strict';
const path = require('path');
const { openApp, text, norm, openPerson, openCard, pickWeek, expect } = require('./harness');

module.exports = (SEED) => {
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
  };
  const flat = async (page, sel) => norm(await text(page, sel)).replace(/\s+/g, ' ');
  const count = (page, sel) => page.locator(sel).count();
  const daysAgo = (n) => {
    const d = new Date(SEED.today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const monday = (iso) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  };
  const THIS = monday(SEED.today);
  const PREV = monday(daysAgo(7));
  const OLD = monday(daysAgo(14));

  async function openMoney() {
    const app = await openApp(SEED.manager.tg_id);
    await app.page.click('.bottom-nav__item[data-nav-target="money"]');
    await app.page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
    return app;
  }
  const payBtn = (root, week) => root + ' [data-action="pay-one"][data-week="' + week + '"]';
  // Кнопки выплат в root: по одной на неделю и «Выплатить всё».
  const weeksOf = (page, root) => page.locator(root + ' [data-action="pay-one"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-week')).sort());
  const everything = (root) => root + ' [data-action="pay-everything"]';
  const fits = async (page, what) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('[data-action="pay-one"]'))
      .filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > window.innerWidth + 1).length);
    const scroll = await page.evaluate(() => Array.from(document.querySelectorAll('.sheet, html'))
      .some((e) => e.scrollWidth > e.clientWidth));
    expect(!bad && !scroll, what + ': не помещается на узком экране');
    await shot(page, what);
    await page.locator('[data-action="pay-everything"]').last().scrollIntoViewIfNeeded();
    await shot(page, what + '-list');
    await page.setViewportSize({ width: 390, height: 780 });
  };

  // Нажали «Выплачено» у недели: короткий вопрос с именем, неделей и суммой.
  async function ask(page, root, week, sum) {
    await page.click(payBtn(root, week));
    await page.waitForSelector('#payAmount', { timeout: 6000 });
    const q = await flat(page, '.sheet');
    expect(q.includes('Олег Иванов') && /недел/.test(q) && q.includes(sum + ' €'), 'вопрос: ' + q);
    expect((await page.inputValue('#payAmount')) === sum + '.00', 'сумма в вопросе: ' + q);
  }

  return {
    async m66_window(data) {
      const { page } = await openMoney();
      const win = '.sheet';
      await openPerson(page, SEED.worker2.id);
      data.first = await flat(page, win);
      expect(JSON.stringify(await weeksOf(page, win)) === JSON.stringify([OLD, PREV, THIS]),
        'кнопки недель: ' + await weeksOf(page, win));
      const rows = await page.locator(win + ' [data-testid="pay-due-week"]').allInnerTexts();
      expect(rows.length === 2 && norm(rows[0]).includes('30 €') && norm(rows[1]).includes('20 €') &&
        rows.every((r) => /\d{1,2}.*[а-я]{3,}/.test(r) && r.includes('Выплачено')), 'недели: ' + rows);
      expect((await flat(page, everything(win))) === 'Выплатить всё (110 €)', 'всё: ' + data.first);
      await fits(page, 'm66-window');

      // Отдали часть самой старой: окно остаётся, у недели остаток и кнопка, место в окне то же.
      await page.setViewportSize({ width: 320, height: 480 });
      await page.locator(payBtn(win, OLD)).scrollIntoViewIfNeeded();
      const at = await page.evaluate(() => document.querySelector('.sheet').scrollTop);
      await ask(page, win, OLD, '30');
      await page.fill('#payAmount', '10');
      await page.click('[data-testid="pay-give"]');
      await page.waitForSelector('[data-testid="week-person"]', { timeout: 6000 });
      const now = await page.evaluate(() => document.querySelector('.sheet').scrollTop);
      expect(at > 0 && Math.abs(now - at) < 2, 'окно прыгнуло: было ' + at + ', стало ' + now);
      expect((await flat(page, win + ' [data-testid="pay-due-week"]')).includes('20 €'), 'остаток недели');
      await page.setViewportSize({ width: 390, height: 780 });
      await ask(page, win, OLD, '20');
      await page.click('[data-testid="pay-give"]');
      await page.waitForSelector('[data-testid="week-person"]', { timeout: 6000 });
      expect(JSON.stringify(await weeksOf(page, win)) === JSON.stringify([PREV, THIS]),
        'после старой: ' + await weeksOf(page, win));
      expect((await flat(page, everything(win))) === 'Выплатить всё (80 €)', 'всё после старой');

      // Ушли из окна, пока сервер отвечал, — оно не открывается само.
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route('**/api/payroll/pay', async (route) => { await held; await route.continue(); });
      await ask(page, win, THIS, '60');
      await page.click('[data-testid="pay-give"]');
      expect(await page.locator('.sheet .sheet__exit').isDisabled(), '«Отмена» нажимается, пока идёт запрос');
      await page.evaluate(() => window.__tgPress('BackButton'));
      release();
      await page.waitForFunction((s) => {
        const el = document.querySelector(s);
        return el && el.textContent.includes('✓ выплачено');
      }, '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]', { timeout: 6000 });
      expect(!(await count(page, '.sheet')), 'окно открылось само');
      await page.unroute('**/api/payroll/pay');

      // Осталась одна неделя — одна кнопка, «Выплатить всё» не нужно.
      await openPerson(page, SEED.worker2.id);
      expect(JSON.stringify(await weeksOf(page, win)) === JSON.stringify([PREV]),
        'одна неделя: ' + await weeksOf(page, win));
      expect(!(await count(page, everything(win))), 'лишнее «Выплатить всё»');
      await ask(page, win, PREV, '20');
      await page.click('[data-testid="pay-give"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 6000 });
    },

    async m66_card(data) {
      const { page } = await openMoney();
      const card = '#userSummaryBody';
      await openCard(page, SEED.worker2.id);
      data.first = await flat(page, card);
      expect(JSON.stringify(await weeksOf(page, card)) === JSON.stringify([OLD, PREV, THIS]),
        'кнопки недель в карточке: ' + await weeksOf(page, card));
      expect((await flat(page, everything(card))) === 'Выплатить всё (110 €)', 'всё: ' + data.first);

      // Прошлая неделя в календаре — кнопка прямо под её суммой, в списке остальные.
      // Пока неделя не пришла, кнопки прежней не нажимаются.
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route('**/summary?week=*', async (route) => { await held; await route.continue(); });
      await page.click(card + ' [data-testid="cal-week"][data-week="' + PREV + '"]');
      expect((await page.getAttribute(card, 'aria-busy')) === 'true' &&
        await page.locator(payBtn(card, THIS)).first()
          .evaluate((b) => getComputedStyle(b).pointerEvents) === 'none',
        'кнопки прежней недели нажимаются');
      release();
      await page.waitForFunction((s) => !document.querySelector(s).hasAttribute('aria-busy'), card);
      await page.unroute('**/summary?week=*');
      await page.waitForSelector(card + ' [data-testid="pay-due-week"] ' +
        '[data-week="' + THIS + '"]', { timeout: 6000 });
      expect(await count(page, card + ' [data-testid="pay-due-week"] [data-week="' + PREV + '"]') === 0 &&
        await count(page, payBtn(card, PREV)) === 1, 'кнопка выбранной недели');
      await fits(page, 'm66-card');
      await ask(page, card, PREV, '20');
      await page.click('[data-testid="pay-give"]');
      await page.waitForFunction(() => {
        const el = document.querySelector('#userSummaryBody [data-testid="summary-owed"]');
        return !document.querySelector('.sheet') && el && /90\s€/.test(el.textContent);
      }, null, { timeout: 6000 });
      expect((await flat(page, card + ' [data-testid="summary-week"]')).includes('Выплачено за эту неделю'),
        'неделя не отмечена');
      expect(JSON.stringify(await weeksOf(page, card)) === JSON.stringify([OLD, THIS]),
        'после прошлой: ' + await weeksOf(page, card));

      await ask(page, card, OLD, '30');
      await page.click('[data-testid="pay-give"]');
      await page.waitForFunction((s) => !document.querySelector('.sheet') && !document.querySelector(s),
        payBtn(card, OLD), { timeout: 6000 });
      expect(JSON.stringify(await weeksOf(page, card)) === JSON.stringify([THIS]) &&
        !(await count(page, everything(card))), 'одна неделя — одна кнопка');
    },
  };
};
