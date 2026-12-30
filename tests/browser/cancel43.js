// Доска #43: отмена выплат и авансов, «что отдали», поиск по имени в «Деньгах»,
// «К выплате» в отчёте.
'use strict';
const { openApp, workerTab, text, norm, openPerson, openCard, expect } = require('./harness');

module.exports = (SEED) => {
  const row = (who) => '#screenMoney [data-testid="pay-row"][data-user="' + SEED[who].id + '"]';
  const contains = (page, sel, part) => page.waitForFunction(([s, p]) => {
    const el = document.querySelector(s);
    return !!el && el.innerText.replace(/[\u00a0\u202f\u2009]/g, ' ').includes(p);
  }, [sel, part], { timeout: 6000 });
  const confirms = (page) => page.evaluate(() => window.__tgCalls
    .filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));

  async function money(page) {
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
  }

  return {
    // Выплатили не тому → «Что отдали» → «Отменить» → долг вернулся, запись зачёркнута.
    async cancel43_payout() {
      const { page } = await openApp(SEED.manager.tg_id);
      await money(page);
      await openPerson(page, SEED.worker2.id);
      await page.click('.sheet [data-action="pay-one"]');
      await page.click('.sheet [data-testid="pay-give"]');
      await contains(page, row('worker2'), '✓ выплачено');

      await page.click('[data-action="given-open"]');
      const list = '.sheet [data-testid="given-list"]';
      await contains(page, list, 'Олег Иванов');
      const first = norm(await text(page, list + ' [data-testid="given-row"]'));
      expect(first.includes('Олег Иванов') && first.includes('60 €'), 'строка: ' + first);

      // «Отменить» только внутри открытой выплаты (доска #75); «Нет» ничего не отменяет
      expect(await page.locator(list + ' [data-action="given-cancel"]').count() === 0, '«Отменить» в списке');
      const entry = '.sheet [data-testid="given-entry"]';
      const cancel = entry + ' [data-action="given-cancel"]';
      await page.evaluate(() => { window.__tgConfirmAnswer = false; });
      await page.click(list + ' [data-kind="payout"]');
      await page.click(cancel);
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      // кнопка снова активна — значит, ответ «Нет» уже получен
      await page.waitForSelector(cancel + ':not([disabled])');
      await page.click('.sheet .sheet__exit');
      await page.waitForSelector(list + ' [data-kind="payout"]');
      expect(await page.locator(list + ' .given--off').count() === 0, 'отменили без согласия');

      await page.evaluate(() => { window.__tgConfirmAnswer = true; });
      await page.click(list + ' [data-kind="payout"]');
      await page.click(cancel);
      await contains(page, list, 'отменено');
      const asked = (await confirms(page)).pop().replace(/[\u00a0\u202f]/g, ' ');
      expect(asked.includes('Олег Иванов') && asked.includes('60 €'), 'вопрос: ' + asked);
      expect((await text(page, list)).includes('Анна Руководитель'), 'не видно, кто отменил');
      expect(await page.locator(list + ' [data-kind="payout"]').count() === 0,
        'у отменённой осталась кнопка');
      await contains(page, row('worker2'), '60 €');
      await page.waitForFunction((s) => !document.querySelector(s).innerText.includes('✓'), row('worker2'));

      // работник видит, что отдавали и что отменено
      const w = await openApp(SEED.worker2.tg_id);
      await workerTab(w.page, 'my-money');
      await contains(w.page, '[data-testid="my-payments"]', 'отменено');
      const mine = norm(await text(w.page, '[data-testid="my-payments"]'));
      expect(mine.includes('60 €') && !mine.includes('Анна'), 'у работника: ' + mine);
    },

    // Нажатие на имя — карточка человека; там аванс отменяется, долг растёт.
    async cancel43_advance_card() {
      const { page } = await openApp(SEED.manager.tg_id);
      await money(page);
      await openCard(page, SEED.worker.id);
      const owed = '#userSummaryBody [data-testid="summary-owed"]';
      await contains(page, owed, '30 €');
      const given = '#userSummaryBody [data-testid="person-given"]';
      await contains(page, given, 'аванс');
      await page.click(given + ' [data-kind="advance"]');
      await page.click('.sheet [data-testid="given-entry"] [data-action="given-cancel"]');
      await contains(page, owed, '50 €');
      await contains(page, given, 'отменено');
      // «назад» — в «Деньги», и там та же сумма
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.waitForSelector('#screenMoney:not([hidden])', { timeout: 6000 });
      await contains(page, row('worker'), '50 €');

      // из «остальных» в карточку и назад — тот же раскрытый список
      await page.click('#screenMoney .pay-rest > summary');
      await page.click('#screenMoney .pay-rest [data-testid="pay-row"]');
      await page.click('.sheet [data-action="pay-person"]');
      await page.waitForSelector('#screenUserSummary:not([hidden])', { timeout: 6000 });
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.waitForSelector('#screenMoney .pay-rest[open]', { timeout: 6000 });
    },

    // Поиск по имени: видны только подходящие, курсор остаётся в поле.
    async cancel43_search() {
      const { page } = await openApp(SEED.manager.tg_id);
      await money(page);
      await page.waitForSelector('#paySearch:not([hidden])', { timeout: 6000 });
      await page.type('#paySearch', 'олег');
      await page.waitForSelector(row('worker2') + ':visible', { timeout: 6000 });
      expect(!(await page.locator(row('worker')).isVisible()), 'чужая строка не спрятана');
      // совпадение среди «остальных» раскрывается само
      await page.fill('#paySearch', 'запасной 3');
      await contains(page, '#screenMoney .pay-rest', 'Запасной 3');
      await page.fill('#paySearch', 'нетакого');
      expect(await page.locator('[data-testid="pay-none"]').isVisible(), 'нет «Ничего не найдено»');
      await page.fill('#paySearch', '');
      expect(await page.locator(row('worker')).isVisible(), 'после очистки строка не вернулась');
    },

    // «Отчёты → Выплаты»: отданное не висит как «К выплате».
    async cancel43_report() {
      const { page } = await openApp(SEED.manager.tg_id);
      await money(page);
      await openPerson(page, SEED.worker2.id);
      await page.click('.sheet [data-action="pay-one"]');
      await page.click('.sheet [data-testid="pay-give"]');
      await contains(page, row('worker2'), '✓ выплачено');
      await page.click('[data-action="open-reports"]');
      await contains(page, '#payData', 'Олег Иванов');
      // Доска #75: у человека одна строка, остальное по нажатию.
      const item = page.locator('#payData [data-testid="rep-pay"]', { hasText: 'Олег Иванов' });
      expect(await item.locator('.week-facts').isHidden(), 'строка отчёта раскрыта без нажатия');
      await item.locator('[data-action="fold"]').click();
      const card = norm(await item.innerText()).replace(/\s+/g, ' ');
      expect(/Выплачено 60 €/.test(card) && /К выплате сейчас 0 €/.test(card),
        'отчёт: ' + card);
    },
  };
};
