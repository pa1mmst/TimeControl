// Доска #11, шаг 2 «Деньги»: часы задним числом в закрытом расчёте идут в следующий.
// Подключаются из scenarios.js. Перед сценарием pytest закрыл расчёт по вчера
// (payouts Петру и Олегу за прошлые 30 дней) и задним числом записал Олегу 3 ч
// позавчера (10,00 €/ч = 30,00 €), которых в том расчёте не было.
'use strict';
const { openApp, workerTab, text, norm, openPerson, pickWeek, expect } = require('./harness');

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
    const debt = norm(await text(page, '#screenMoney [data-testid="pay-debt-total"]'));
    Object.assign(data, { debt });
    expect(o.includes('90 €') || debt.includes('30 €'), 'строка Олега: ' + o + ' | ' + debt);
    // Олег: 6 ч сегодня (60 €) + 30 € поправки = 90 €; Пётр 30 €; всего 120 €.
    // Позавчерашние 3 ч — в этой неделе или (в начале недели) в долге за прошлую; сумма та же.
    // «Всем выплачено» платит только эту неделю. Если поправка упала в прошлую,
    // у Олега есть «Выплатить всё».
    await openPerson(page, SEED.worker2.id);
    const all = '.sheet [data-action="pay-everything"]';
    if (await page.locator(all).count()) {
      expect(norm(await text(page, all)) === 'Выплатить всё (90 €)', 'весь долг: ' + await text(page, all));
      await page.click(all);
      await page.click('[data-testid="pay-give"]');
      await page.waitForFunction(() => !document.querySelector('.sheet') &&
        !document.querySelector('#payTable .skeleton'), null, { timeout: 6000 });
    } else {
      // поправка в этой неделе: весь долг Олега — это и есть неделя
      expect(o.includes('90 €'), 'строка Олега: ' + o);
      await page.click('.sheet [data-action="close-sheet"]');
    }
    await page.click('[data-action="pay-all"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-all-done"]', { timeout: 6000 });
  },

  // Часы неделю назад — прошлая неделя: у Олега долг за неё, в календаре — её строка.
  async money_week_step(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]';
    await page.waitForSelector(row, { timeout: 6000 });
    const label = () => text(page, '#screenMoney [data-testid="pay-period"]');
    const total = async () => norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    const thisWeek = await label();
    expect(thisWeek.startsWith('Эта неделя: '), 'подпись: ' + thisWeek);
    // Крупно — только эта неделя (30 + 60 €); долг за прошлую (20 €) — отдельной строкой.
    expect((await total()).includes('К выплате за эту неделю 90 €') || (await total()).includes('90 €'),
      'итог: ' + await total());
    const debt = norm(await text(page, '#screenMoney [data-testid="pay-debt-total"]'));
    expect(debt === 'За другие недели ещё не выплачено: 20 €', 'долг отдельно: ' + debt);
    expect(norm(await text(page, row)).includes('60 €'), 'Олег сейчас: ' + await text(page, row));
    await pickWeek(page, '#screenMoney', 1);
    const prevWeek = await label();
    data.labels = [thisWeek, prevWeek];
    expect(prevWeek.startsWith('Прошлая неделя: '), 'неделя не сменилась: ' + prevWeek);
    expect((await total()).includes('20 €'), 'итог прошлой: ' + await total());
    const prev = norm(await text(page, row));
    expect(prev.includes('20 €') && prev.includes('не выплачено'), 'Олег за прошлую: ' + prev);
    // «Выплатить» за прошлую неделю платит только её 20 €.
    await openPerson(page, SEED.worker2.id);
    // Доска #77: дни открываются нажатием на сумму.
    expect(await page.locator('.sheet [data-testid="week-facts"]').isHidden(), 'дни видны до нажатия');
    await page.click('.sheet [data-testid="week-sum"]');
    const facts = norm(await text(page, '.sheet [data-testid="week-facts"]'));
    expect(facts.includes('2 ч') && facts.includes('Заработано') && facts.includes('20 €'),
      'неделя человека: ' + facts);
    await page.click('.sheet [data-action="pay-one"]');
    expect((await page.inputValue('#payAmount')) === '20.00', 'сумма за прошлую неделю: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.waitForFunction((s) => {
      const el = document.querySelector(s);
      return el && el.textContent.includes('✓ выплачено');
    }, row, { timeout: 6000 });
    // Этой неделе ещё должны — окно человека осталось открытым (доска #66).
    await page.waitForSelector('.sheet [data-testid="week-person"]', { timeout: 6000 });
    const status = norm(await text(page, '.sheet [data-testid="pay-last"]'));
    expect(/^выплачено \d{1,2} [а-я]+$/.test(status), 'статус словами: ' + status);
    await page.click('.sheet [data-action="close-sheet"]');
    await pickWeek(page, '#screenMoney', -1);
    expect((await label()).startsWith('Эта неделя: '), 'не вернулись: ' + await label());
    expect(!(await page.locator('#screenMoney [data-testid="pay-debt-total"]').count()), 'долг остался');
    expect(norm(await text(page, row)).includes('60 €'), 'после выплаты за прошлую: ' + await text(page, row));
  },

  // Доска #32: из недели человека платят одну прошлую неделю, эта остаётся долгом.
  async money_pay_one_week(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
    expect(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      'горизонтальная прокрутка');
    await openPerson(page, SEED.worker2.id);
    const before = norm(await text(page, '.sheet'));
    data.before = before;
    expect(before.includes('За другие недели ещё не выплачено: 20 €') && before.includes('Выплатить всё (80 €)'),
      'неделя человека: ' + before);
    await page.click('.sheet [data-action="close-sheet"]');
    await pickWeek(page, '#screenMoney', 1);
    await openPerson(page, SEED.worker2.id);
    await page.click('.sheet [data-action="pay-one"]');
    expect((await page.inputValue('#payAmount')) === '20.00', 'сумма недели: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-all-done"]', { timeout: 6000 });
    // Этой неделе ещё должны — окно человека осталось открытым (доска #66).
    await page.click('.sheet [data-action="close-sheet"]');
    await pickWeek(page, '#screenMoney', -1);
    await openPerson(page, SEED.worker2.id);
    const after = norm(await text(page, '.sheet'));
    data.after = after;
    expect(!after.includes('За другие недели') && !after.includes('Выплатить всё') &&
      after.includes('60 €'), 'после выплаты за неделю: ' + after);
  },

  // «Всем выплачено» платит только показанную неделю: прошлая остаётся долгом.
  async money_mark_all_week(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-action="pay-all"]', { timeout: 6000 });
    await page.click('#screenMoney [data-action="pay-all"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-all-done"]', { timeout: 6000 });
    const body = norm(await text(page, '#payTable'));
    data.body = body;
    expect(body.includes('За другие недели ещё не выплачено: 20 €') && body.includes('не выплачено'),
      'прошлая неделя пропала: ' + body);
  },

  // «Выплатить всё»: весь долг одному, без привязки к неделе.
  async money_pay_everything(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
    await openPerson(page, SEED.worker2.id);
    await page.click('.sheet [data-action="pay-everything"]');
    expect((await page.inputValue('#payAmount')) === '80.00', 'весь долг: ' + await page.inputValue('#payAmount'));
    await page.click('[data-testid="pay-give"]');
    await page.waitForFunction(() => !document.querySelector('.sheet') &&
      !!document.querySelector('#screenMoney [data-testid="pay-row"]') &&
      !document.querySelector('#screenMoney [data-testid="pay-debt-total"]'), null, { timeout: 6000 });
  },

  // У работника: эта неделя крупно, весь долг отдельной рамкой, прошлая — в календаре.
  async money_week_worker(data) {
    const { page } = await openApp(SEED.worker2.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#todayPayCard [data-testid="pay-topay"]', { state: 'visible', timeout: 6000 });
    const card = norm(await text(page, '#todayPayCard'));
    data.card = card;
    const head = async () => norm(await text(page, '#todayPayCard [data-testid="pay-topay"]')).replace(/\s+/g, ' ');
    expect((await head()).startsWith('Эта неделя: ') && (await head()).includes('Вам должны за эту неделю 60 €') &&
      (await head()).includes('ещё не выплачено'), 'эта неделя: ' + await head());
    expect(norm(await text(page, '#todayPayCard [data-testid="pay-owed"]')).includes('80 €'), 'весь долг: ' + card);
    expect(norm(await text(page, '#todayPayCard [data-testid="calendar"]')).includes('вам должны'), 'календарь: ' + card);
    await pickWeek(page, '#todayPayCard', 1);
    expect((await head()).startsWith('Прошлая неделя: ') && (await head()).includes('20 €'),
      'прошлая неделя: ' + await head());
    expect(norm(await text(page, '#todayPayCard [data-testid="pay-owed"]')).includes('80 €'), 'весь долг изменился');
  },

  // Доска #77: прошлая неделя Олега (см. _week_of_days) — по нажатию на сумму дни, и строки
  // складываются в крупную сумму на всех трёх экранах, после части выплаты тоже. На 320 px.
  async money_days(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.setViewportSize({ width: 320, height: 700 });
    const euro = (s) => Math.round(parseFloat(s.replace(/[^0-9,]/g, '').replace(',', '.')) * 100);
    // Крупная сумма, дни и строки под ними; суммы — в копейках.
    const read = async (p, root) => {
      const facts = root + ' [data-testid="week-facts"]';
      expect(await p.locator(facts).isHidden(), 'дни видны до нажатия: ' + root);
      await p.click(root + ' [data-testid="week-sum"]');
      return shown(p, root);
    };
    const shown = async (p, root) => {
      const facts = root + ' [data-testid="week-facts"]';
      await p.waitForSelector(facts, { state: 'visible', timeout: 6000 });
      const wide = await p.evaluate(() => [document.documentElement].concat(
        Array.from(document.querySelectorAll('.week-facts__row')))
        .filter((e) => e.scrollWidth > (e === document.documentElement ? window.innerWidth : e.clientWidth))
        .map((e) => (e.textContent || '').slice(0, 80) + ' ' + e.scrollWidth + '>' + e.clientWidth));
      expect(!wide.length, 'не помещается на 320 px: ' + root + ' ' + wide.join(' | '));
      const sums = async (k) => (await p.$$eval(facts + ' [data-testid="pay-' + k + '"] b',
        (els) => els.map((e) => e.textContent))).map(euro);
      const big = euro(await text(p, root + ' [data-testid="week-sum"] .week-head__big'));
      const res = { big: big, text: norm(await text(p, facts)) };
      for (const k of ['day', 'earned', 'advances', 'given', 'left']) res[k] = await sums(k);
      const total = res.day.reduce((a, b) => a + b, 0);
      expect(total === res.earned[0], 'дни не дают «заработано»: ' + res.text);
      const rest = res.earned[0] - (res.advances[0] || 0) - (res.given[0] || 0);
      expect(rest === big, 'строки не дают крупную сумму ' + big + ': ' + res.text);
      if (res.left.length) expect(res.left[0] === big, 'остаток не равен крупной: ' + res.text);
      return res;
    };

    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
    expect(!(await page.locator('#screenMoney [data-testid="week-sum"]').count()),
      'общая сумма всех людей не раскрывается');
    await pickWeek(page, '#screenMoney', 1);
    await openPerson(page, SEED.worker2.id);
    const first = await read(page, '.sheet');
    data.first = first;
    expect(first.big === 22164 && first.day.join() === '9664,8000,7000,0', 'дни: ' + first.text);
    expect(first.text.includes('Сбор урожая — томаты 4 ч · Полив 3 ч · по 10 €/ч') &&
      first.text.includes('по 13,33 €/ч') && first.text.includes('без ставки') &&
      first.text.includes('28,25 ч') && first.text.includes('Осталось выплатить'), 'подписи: ' + first.text);
    // Часть отдали — окно человека перерисовано, дни остаются раскрытыми.
    await page.click('.sheet [data-action="pay-one"]');
    await page.fill('#payAmount', '40');
    await page.click('[data-testid="pay-give"]');
    await page.waitForSelector('.sheet [data-testid="pay-given"]', { state: 'visible', timeout: 6000 });
    const part = await shown(page, '.sheet');
    expect(part.big === 18164 && part.given[0] === 4000, 'после части: ' + part.text);
    // Свернуть тем же нажатием.
    await page.click('.sheet [data-testid="week-sum"]');
    expect(await page.locator('.sheet [data-testid="week-facts"]').isHidden(), 'дни не свернулись');

    await page.click('.sheet [data-action="pay-person"]');
    await page.waitForSelector('#userSummaryBody [data-testid="week-sum"]', { timeout: 6000 });
    const card = await read(page, '#userSummaryBody');
    expect(card.big === 18164 && card.day.join() === first.day.join(), 'карточка: ' + card.text);
    // Часы без ставки и аванс: крупная сумма — сам аванс, и список кончается на ней.
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 6000 });
    await openPerson(page, SEED.worker3.id);
    await page.click('.sheet [data-testid="week-sum"]');
    const unpriced = norm(await text(page, '.sheet [data-testid="week-facts"]')).replace(/\s+/g, ' ');
    expect(unpriced.includes('Заработано 3,5 ч 0 €') && unpriced.endsWith('Аванс 300 €') &&
      norm(await text(page, '.sheet .week-head__big')) === '300 €', 'без ставки и аванс: ' + unpriced);

    const worker = (await openApp(SEED.worker2.tg_id)).page;
    await worker.setViewportSize({ width: 320, height: 700 });
    await workerTab(worker, 'my-money');
    await worker.waitForSelector('#todayPayCard [data-testid="calendar"]', { timeout: 6000 });
    await pickWeek(worker, '#todayPayCard', 1);
    const mine = await read(worker, '#todayPayCard');
    expect(mine.big === 18164 && mine.text.includes('Уже получили') &&
      mine.text.includes('Осталось получить'), 'у работника: ' + mine.text);
    // Неделю выплатили целиком — список кончается на «Заработано».
    await page.click('.sheet [data-action="close-sheet"]');
    await openPerson(page, SEED.worker2.id);
    await page.click('.sheet [data-action="pay-one"]');
    await page.click('[data-testid="pay-give"]');
    await page.waitForFunction(() => {
      const el = document.querySelector('.sheet [data-testid="pay-last"]');
      return el && el.textContent.includes('выплачено');
    }, null, { timeout: 6000 });
    if (await page.locator('.sheet [data-testid="week-facts"]').isHidden()) {
      await page.click('.sheet [data-testid="week-sum"]');
    }
    const paid = norm(await text(page, '.sheet [data-testid="week-facts"]')).replace(/\s+/g, ' ');
    expect(paid.endsWith('Заработано 28,25 ч 246,64 €'), 'выплаченная неделя: ' + paid);
  },

  // Доска #77: первый день недели сменили после аванса — его остаток числится за новой
  // неделей, но из её дней не вычтен: ни строки «аванс», ни выдуманного долга.
  async money_days_switch(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#weekStart', { timeout: 6000 });
    await page.selectOption('#weekStart', '6');
    await page.waitForFunction(() => document.getElementById('weekStart') &&
      document.getElementById('weekStart').value === '6' && !document.querySelector('#payTable .skeleton'),
      null, { timeout: 6000 });
    // Неделя с прошлого воскресенья (если сегодня воскресенье — прошлая).
    if (new Date(SEED.today + 'T00:00:00Z').getUTCDay() === 0) await pickWeek(page, '#screenMoney', 1);
    await openPerson(page, SEED.worker3.id);
    await page.click('.sheet [data-testid="week-sum"]');
    const lines = norm(await text(page, '.sheet [data-testid="week-facts"]')).replace(/\s+/g, ' ');
    data.lines = lines;
    expect(norm(await text(page, '.sheet .week-head__big')) === '88 €' &&
      lines.endsWith('Заработано 8 ч 88 €'), 'после смены начала недели: ' + lines);
  },

  // Доска #72: у Олега аванс 450 € при заработке 60 € — везде «выплачено», аванс строкой ниже.
  async money_advance_paid(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.setViewportSize({ width: 320, height: 700 });
    const fits = async (p, where) => expect(await p.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth), 'горизонтальная прокрутка: ' + where);
    const check = async (p, sel, where) => {
      const s = norm(await text(p, sel));
      data[where] = s;
      expect(s.includes('из них авансом 60 €') && s.includes('Аванс 450 €: на 390 € больше') &&
        !s.includes('Закрыто авансом') && !s.includes('взято авансом'), where + ': ' + s);
      await fits(p, where);
      return s;
    };
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]';
    await page.waitForSelector(row, { timeout: 6000 });
    // Итог недели: 60 € Олега, 50 € Петра и 150 € Ивану без часов — всё это авансы.
    const total = norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    expect(total.includes('260 €') && total.includes('из них авансом 260 €'), 'итог: ' + total);
    expect((await check(page, row, 'строка')).includes('✓ выплачено'), 'нет «выплачено» в строке');
    await openPerson(page, SEED.worker2.id);
    const win = await check(page, '.sheet', 'окно');
    expect(win.includes('Выплачено за эту неделю') && win.includes('Всё выплачено') &&
      win.includes('выдано вперёд 390 €'), 'окно: ' + win);
    await page.click('.sheet [data-action="pay-person"]');
    await page.waitForSelector('#screenUserSummary [data-testid="summary-owed"]', { timeout: 6000 });
    const card = await check(page, '#userSummaryBody', 'карточка');
    expect(card.includes('Всё выплачено') && !card.includes('-390'), 'карточка: ' + card);
    // Окно аванса: долг не с минусом, но видно, сколько уже выдано вперёд.
    await page.click('[data-action="person-advance"]');
    await page.waitForSelector('.sheet [data-testid="person-ahead"]', { timeout: 6000 });
    const adv = norm(await text(page, '.sheet'));
    expect(adv.includes('Всё выплачено') && adv.includes('выдано вперёд 390 €'), 'окно аванса: ' + adv);

    const w = await openApp(SEED.worker2.tg_id);
    await w.page.setViewportSize({ width: 320, height: 700 });
    await workerTab(w.page, 'my-money');
    await w.page.waitForSelector('#todayPayCard [data-testid="pay-topay"]', { state: 'visible', timeout: 6000 });
    const mine = await check(w.page, '#todayPayCard', 'мои деньги');
    expect(mine.includes('Всё выплачено') && mine.includes('✓ выплачено'), 'мои деньги: ' + mine);
  },

  // Работник видит ту же сумму и пояснение про поправку на «Сегодня».
  async money_late_hours_worker(data) {
    const { page } = await openApp(SEED.worker2.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#todayPayCard [data-testid="pay-topay"]', { state: 'visible', timeout: 6000 });
    // Доска #75: рамка с общим долгом есть, только когда в ней не та же сумма, что крупно сверху.
    const top = norm(await text(page, '#todayPayCard [data-testid="pay-topay"]'));
    const box = '#todayPayCard [data-testid="pay-owed"]';
    const owed = await page.locator(box).count() ? norm(await text(page, box)) : top;
    data.card = [top, owed];
    expect(owed.includes('90 €'), 'к выплате Олегу: ' + owed);
    if (owed !== top) expect(!top.includes('90 €'), 'долг повторён рамкой: ' + top + ' | ' + owed);
  },
});
