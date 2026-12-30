// Браузерные сценарии. Запуск: node tests/browser/scenarios.js <имя>
// Окружение: BASE_URL, BOT_TOKEN, SEED (JSON из tests/browser/seed.py).
// Обычно запускаются через pytest: BROWSER_TESTS=1 pytest tests/test_browser.py
'use strict';
const { openHoursScreen, openApp, workerTab, visibleScreens, text, norm, expect, run, openPerson, openCard } = require('./harness');

const SEED = JSON.parse(process.env.SEED || '{}');

const scenarios = {
  // Работник открывает приложение: виден экран «Сегодня», без JS-ошибок.
  async smoke_worker(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const screens = await visibleScreens(page);
    data.screens = screens;
    expect(screens.includes('screenToday'), 'работник: не виден screenToday, видно ' + screens);
    const body = await text(page, '#screenToday');
    expect(body.includes('Сбор урожая'), 'работник: нет задания «Сбор урожая» на «Сегодня»');
  },

  // Руководитель: «Сегодня», затем вкладки «Задания» и «Деньги», без JS-ошибок.
  async smoke_manager(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    let screens = await visibleScreens(page);
    expect(screens.includes('screenManagerDash'), 'руководитель: не виден screenManagerDash, видно ' + screens);
    for (const [tab, screen] of [['tasks', 'screenTasks'], ['money', 'screenMoney']]) {
      await page.click('.bottom-nav__item[data-nav-target="' + tab + '"]');
      await page.waitForTimeout(700);
      screens = await visibleScreens(page);
      expect(screens.includes(screen), 'вкладка ' + tab + ': не виден ' + screen + ', видно ' + screens);
    }
    data.ok = true;
  },

  /* ---------- Доска #27: приложение работника — четыре вкладки внизу ---------- */

  // Та же нижняя панель, что у руководителя; вводить нечего: ни кнопок записи часов,
  // ни коллег, ни горизонтальной прокрутки на 390 px.
  async worker_tabs(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const tabs = await page.$$eval('#bottomNav .bottom-nav__item:not([hidden])',
      (els) => els.map((e) => e.innerText.trim()));
    data.tabs = tabs;
    expect(tabs.join('|') === 'Сегодня|Часы|Деньги|Инвентарь', 'вкладки: ' + tabs);
    const pages = [
      ['today', '#screenToday', 'Сегодня', '[data-testid="offline-none"], .wk-job'],
      ['my-hours', '#screenMyHours', 'Мои часы', '[data-testid="history-row"]'],
      ['my-money', '#screenMyMoney', 'Мои деньги', '[data-testid="pay-topay"]'],
      ['my-items', '#screenMyItems', 'У меня на руках', '.wk-card'],
    ];
    for (const [tab, screen, title, ready] of pages) {
      await workerTab(page, tab);
      await page.waitForSelector(screen + ' ' + ready.split(', ').pop(), { timeout: 6000 });
      expect((await visibleScreens(page)).length === 1, tab + ': видно несколько экранов');
      expect((await text(page, screen + ' h2')) === title, tab + ': заголовок ' + await text(page, screen + ' h2'));
      expect(await page.locator('.bottom-nav__item[data-nav-target="' + tab + '"].is-active').count() === 1,
        tab + ': вкладка не подсвечена');
      const body = await text(page, screen);
      expect(!/С вами|Записать часы|Олег|Иван/.test(body), tab + ': лишнее ' + body.slice(0, 600));
      expect(await page.locator(screen + ' button:not([data-lang]):not(.cal__row):not(.cal__nav):not(.week-sum):visible').count() === 0,
        tab + ': есть кнопки, кроме языка');
      expect(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
        tab + ': горизонтальная прокрутка');
    }
  },

  // Поле со ссылкой и адресом: крупная кнопка «Открыть карту» открывает ссылку руководителя
  // средствами Telegram. Адрес и заказчика работник не видит (доска #55).
  async worker_map(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const body = await text(page, '#screenToday');
    expect(body.includes('Поле 1 (север)'), 'нет поля: ' + body.slice(0, 500));
    expect(!body.includes('Camino') && !body.includes('Ферма Солнечная'), 'лишнее: ' + body.slice(0, 500));
    await page.locator('#screenToday [data-action="open-map"]').first().click();
    const links = await page.evaluate(() => window.__tgCalls.filter((x) => x.name === 'openLink'));
    data.links = links;
    expect(links.length === 1 && links[0].args[0] === 'https://maps.app.goo.gl/x1',
      'карта открылась не так: ' + JSON.stringify(links));
  },

  // «Выплачено» после расчёта: с вопросом («нет» ничего не меняет), потом работник
  // видит «выплачено» на своём экране.
  async manager_mark_paid(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-unpaid-row"]';
    await page.waitForSelector(row, { timeout: 6000 });
    const before = await text(page, row);
    data.before = before;
    expect(before.includes('Пётр Сидоров') && norm(before).includes('120 €'), 'строка: ' + before);
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click(row + ' [data-action="pay-mark"]');
    await page.waitForTimeout(500);
    expect(await page.locator(row).count() === 1, 'после «нет» строка пропала');
    await page.evaluate(() => { window.__tgConfirmAnswer = true; });
    await page.click(row + ' [data-action="pay-mark"]');
    await page.waitForFunction((s) => !document.querySelector(s), row, { timeout: 6000 });
    const worker = (await openApp(SEED.worker.tg_id)).page;
    await workerTab(worker, 'my-money');
    await worker.waitForSelector('[data-testid="pay-last"]', { timeout: 6000 });
    const last = await text(worker, '[data-testid="pay-last"]');
    data.last = last;
    expect(/выплачено \d{1,2} [а-я]+/.test(last), 'у работника: ' + last);
  },

  // Руководитель расставил день без этого человека, часов за сегодня нет.
  async worker_no_work(data) {
    const { page } = await openApp(SEED.worker3.tg_id);
    const none = await text(page, '#screenToday [data-testid="no-work"]');
    data.none = none;
    expect(none === 'Сегодня работы нет', 'ждали «Сегодня работы нет»: ' + none);
    await workerTab(page, 'my-hours');
    await page.waitForSelector('#myHours .wk-card', { timeout: 6000 });
    expect((await text(page, '#myHours')).includes('Часов пока нет'), 'нет «Часов пока нет»');
    await workerTab(page, 'my-items');
    await page.waitForSelector('#myItems .wk-card', { timeout: 6000 });
    expect((await text(page, '#myItems')).includes('Инвентаря на руках нет'), 'нет строки про инвентарь');
  },

  // Доска #63: на сегодня никого не назначали — старых работ под «Сегодня» нет; назначили —
  // поле появляется, когда приложение открывают снова, без перезапуска.
  async worker_not_placed(data) {
    const { page } = await openApp(SEED.worker3.tg_id);
    data.none = await text(page, '#screenToday [data-testid="no-work"]');
    expect(data.none === 'На сегодня вас ещё не назначили', 'ждали «ещё не назначили»: ' + data.none);
    const manager = (await openApp(SEED.manager.tg_id)).page;
    const status = await manager.evaluate(async (body) => (await fetch('/api/day/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': window.Telegram.WebApp.initData },
      body: JSON.stringify(body),
    })).status, { work_date: SEED.today, task_id: SEED.task_harvest, user_ids: [SEED.worker3.id] });
    expect(status === 200, 'назначить не вышло: ' + status);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => document.querySelector('#todayBody').innerText.includes('Поле 1 (север)'),
      null, { timeout: 6000 });
  },

  // Доска #30: руководитель записал 8 ч на «Сборе урожая» (pytest) — на «Сегодня» у работы
  // строка «Записано сегодня: 8 ч», у «Полива» (4 ч из сида) — своя; на «Часы» строки за сегодня.
  async worker_today_hours(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.waitForSelector('#screenToday [data-testid="today-hours"]', { timeout: 6000 });
    const cards = await page.$$eval('#screenToday .wk-card', (els) => els.map((e) => e.innerText));
    data.cards = cards;
    const card = (title) => norm(cards.find((c) => c.includes(title)) || '');
    expect(card('Сбор урожая').includes('Записано сегодня') && card('Сбор урожая').includes('8 ч'),
      'нет «Записано сегодня 8 ч» у «Сбора урожая»: ' + card('Сбор урожая'));
    expect(card('Полив').includes('4 ч'), 'нет 4 ч у «Полива»: ' + card('Полив'));
    await workerTab(page, 'my-hours');
    await page.waitForSelector('#myHours [data-testid="history-row"]', { timeout: 6000 });
    const hist = norm(await text(page, '#myHours'));
    data.hist = hist;
    expect(hist.includes('8 ч') && hist.includes('4 ч'), 'на «Часы» нет сегодняшних 8 ч и 4 ч: ' + hist);
  },

  // «Было 8 ч, стало 6 ч» и «Показать раньше» (pytest добавил записи за прошлые дни).
  async worker_changed_hours(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await workerTab(page, 'my-hours');
    await page.waitForSelector('#myHours [data-testid="history-row"]', { timeout: 6000 });
    const changed = await text(page, '#myHours [data-testid="hours-changed"]');
    data.changed = changed;
    expect(changed === 'Руководитель изменил: было 8 ч, стало 4 ч', 'подпись правки: ' + changed);
    const rows = page.locator('#myHours [data-testid="history-row"]');
    expect(await rows.count() === 5, 'сразу ждали 5 строк, есть ' + await rows.count());
    await page.click('#myHours [data-action="more-hours"]');
    expect(await rows.count() === 8, 'после «Показать раньше» ждали 8 строк, есть ' + await rows.count());
    expect(await page.locator('#myHours [data-action="more-hours"]').count() === 0,
      'кнопка «Показать раньше» осталась');
  },

  // П. 7: у работника деньги с валютой и запятой: «30,00 €» (50,00 заработано − 20,00 аванс).
  async worker_money_format(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#screenMyMoney [data-testid="pay-topay"]', { timeout: 6000 });
    const body = await text(page, '#screenMyMoney');
    data.body = body.slice(0, 600);
    expect(norm(body).includes('30 €'), 'в «Моих деньгах» нет «30 €»');
    expect(!/\d\.\d\d(?!\d)/.test(body), 'в «Моих деньгах» есть число вида 0.00');
  },

  // П. 8: свои вещи — на своей вкладке, с количеством; экран руководителя не открывается.
  async worker_inventory(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await workerTab(page, 'my-items');
    await page.waitForSelector('#myItems [data-testid="my-item"]', { timeout: 6000 });
    const inv = await text(page, '#myItems');
    data.inv = inv;
    expect(inv.includes('Секатор №3') && inv.includes('1 шт.'), 'в «У меня на руках»: ' + inv);
    expect(!(await visibleScreens(page)).includes('screenTeam'), 'у работника открылся screenTeam');
  },

  // П. 9: сбой сети при запуске — отдельный экран ошибки с «Повторить», не экран «Вход».
  async network_error_retry(data) {
    let fail = true;
    const { page } = await openApp(SEED.worker.tg_id, {
      beforeGoto: async (pg) => {
        await pg.route('**/api/**', (r) => (fail ? r.abort('failed') : r.continue()));
      },
    });
    let screens = await visibleScreens(page);
    data.before = screens;
    expect(screens.includes('screenError'), 'при сбое сети не виден screenError, видно ' + screens);
    expect(!screens.includes('screenLogin'), 'при сбое сети показан screenLogin');
    fail = false;
    await page.click('#btnRetry');
    await page.waitForFunction(() => {
      const s = document.getElementById('screenToday');
      return s && !s.hidden;
    }, null, { timeout: 8000 }).catch(() => {});
    screens = await visibleScreens(page);
    data.after = screens;
    expect(screens.includes('screenToday'), 'после «Повторить» не виден screenToday, видно ' + screens);
    expect(!screens.includes('screenError'), 'после «Повторить» остался screenError');
  },

  /* ---------- «Деньги руководителя»: список людей, должны сейчас (доска #11, шаг 2) ---------- */

  // Сид: Пётр 4 ч, 50,00 €, аванс 20,00 €, должны 30,00 €; Олег 6 ч, 60,00 €, должны 60,00 €.
  // По умолчанию «С последнего расчёта» (расчётов не было — за всё время), итог 90,00 €.
  async manager_money_table(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 5000 });
    const p = await text(page, '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]');
    const o = await text(page, '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker2.id + '"]');
    const total = norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    const period = await text(page, '#screenMoney [data-testid="pay-period"]');
    Object.assign(data, { p, o, total, period });
    // В списке — только имя и сумма за эту неделю; подробности по нажатию.
    expect(norm(p).replace(/\s+/g, ' ') === 'Пётр Сидоров 30 € ›', 'строка Петра: ' + p);
    expect(norm(o).replace(/\s+/g, ' ') === 'Олег Иванов 60 € ›', 'строка Олега: ' + o);
    expect(total.includes('К выплате за эту неделю') && total.includes('90 €'), 'итог: ' + total);
    expect(period.startsWith('Эта неделя: '), 'экран открылся не на этой неделе: ' + period);
    expect(await page.locator('#screenMoney [data-testid="cal-next"]').count() === 0,
      'в будущий месяц листать можно');
    // Раньше этой недели записей нет — нажимается только она.
    expect(await page.locator('#screenMoney [data-testid="cal-week"]').count() === 1, 'не только эта неделя');
    // Без часов и долга (Иван, сама Анна) — свёрнуты в «Остальные».
    const rest = norm(await text(page, '#screenMoney .pay-rest summary'));
    data.rest = rest;
    expect(rest === 'Остальные: 2', 'свёрнутый список: ' + rest);
    const allBtn = norm(await text(page, '#screenMoney [data-action="pay-all"]'));
    expect(allBtn === 'Отметить: всем выплачено', 'кнопка «всем»: ' + allBtn);
    await openPerson(page, SEED.worker.id);
    await page.click('.sheet [data-testid="week-sum"]'); // дни и итоги (доска #77)
    const week = norm(await text(page, '.sheet')).replace(/\s+/g, ' ');
    for (const s of ['Заработано 4 ч 50 €', 'Аванс − 20 €', 'Осталось выплатить 30 €', 'ещё не выплачено']) {
      expect(week.includes(s), 'неделя Петра без «' + s + '»: ' + week);
    }
    expect(norm(await text(page, '.sheet [data-action="pay-one"]')) === 'Выплачено', 'кнопка недели: ' + week);
    await page.click('.sheet [data-action="close-sheet"]');
    // Ширина телефона: ни имя, ни суммы не вылезают за экран.
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow <= 0, 'горизонтальная прокрутка на 390 px: ' + overflow);
    // ☰ больше нет (доска #11, шаг 6): «Отчёты» — одна кнопка внизу «Деньги», не в шапке экрана.
    expect(await page.locator('#screenMoney .screen-header [data-action="open-reports"]').count() === 0,
      '«Отчёты» в шапке экрана «Деньги»');
    // Доска #75: «Отчёты» — в ряду из трёх кнопок над списком людей.
    expect(await page.locator('#screenMoney .money-actions > [data-action="open-reports"]:visible').count() === 1,
      'на «Деньгах» нет кнопки «Отчёты»');
  },

  // Нажатие на имя — карточка человека; аванс из неё: человек уже выбран, кнопка с суммой.
  async manager_advance(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]';
    await page.waitForSelector(row, { timeout: 5000 });
    await openCard(page, SEED.worker.id);
    await page.waitForFunction(() => {
      const el = document.querySelector('#userSummaryBody [data-testid="summary-owed"]');
      return el && /30\s€/.test(el.textContent);
    }, null, { timeout: 5000 });
    const card = norm(await text(page, '#userSummaryBody'));
    data.card = card;
    // Доска #75: имя человека — в заголовке карточки.
    const who = norm(await text(page, '#screenUserSummary h2'));
    expect(who === 'Пётр Сидоров' && card.includes('Должны сейчас'), 'карточка: ' + who + ' ' + card);
    expect(card.includes('12,50 €/ч'), 'в карточке нет ставки: ' + card);
    await page.click('#userSummaryBody [data-action="person-advance"]');
    await page.fill('#advAmount', '15');
    const date = await page.inputValue('#advDate');
    expect(date === SEED.today, 'дата аванса по умолчанию не сегодня: ' + date);
    const btn = norm(await text(page, '.sheet [data-action="pay-advance"]'));
    expect(btn === 'Выдать аванс 15 €', 'кнопка аванса: ' + btn);
    await page.click('.sheet [data-action="pay-advance"]');
    // карточка сразу показывает новый долг, в «Деньгах» после «назад» — то же
    await page.waitForFunction(() => {
      const el = document.querySelector('#userSummaryBody [data-testid="summary-owed"]');
      return el && /15\s€/.test(el.textContent);
    }, null, { timeout: 5000 });
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForFunction((sel) => {
      const el = document.querySelector(sel);
      return el && /15\s€/.test(el.textContent);
    }, row, { timeout: 5000 });
    await openPerson(page, SEED.worker.id);
    await page.click('.sheet [data-testid="week-sum"]');
    const p = norm(await text(page, '.sheet')).replace(/\s+/g, ' ');
    data.p = p;
    expect(p.includes('Аванс − 35 €'), 'после аванса у Петра авансы не 35 €: ' + p);
    expect(p.includes('К выплате за эту неделю 15 €'), 'после аванса Петру должны не 15 €: ' + p);
  },

  // «Отметить всем: 90,00 €»: подтверждение с числом людей и суммой; после него
  // никому ничего не должны, кнопок выплаты нет.
  async manager_close(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-action="pay-all"]', { timeout: 5000 });
    await page.click('[data-action="pay-all"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-all-done"]', { timeout: 5000 });
    const calls = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    data.calls = calls;
    expect(calls.length === 1, 'не было ровно одного showConfirm: ' + JSON.stringify(calls));
    const msg = norm(calls[0].args[0]);
    expect(msg.includes('90 €') && msg.includes('Эта неделя: '), 'в подтверждении нет суммы и недели: ' + msg);
    expect(/\b2\b/.test(msg), 'в подтверждении нет числа людей 2: ' + msg);
    const total = norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    data.total = total;
    const big = norm(await text(page, '#screenMoney .week-head__big'));
    // Крупно — всё заработанное за неделю: 90 € отдали сейчас и 20 € раньше авансом (доска #72).
    expect(total.includes('Выплачено за эту неделю') && big === '110 €' && total.includes('из них авансом 20 €'),
      'итог после выплаты: ' + total);
    expect(await page.locator('#screenMoney [data-action="pay-all"]').count() === 0,
      'после выплаты осталась кнопка');
    expect(await page.locator('#screenMoney [data-testid="pay-unpaid"]').count() === 0,
      'выплаченное показано как «не выплачено»');
    const body = norm(await text(page, '[data-testid="pay-list"]'));
    expect((body.match(/✓ выплачено/g) || []).length === 2, 'у людей нет статуса «выплачено»: ' + body);
    await openPerson(page, SEED.worker.id);
    expect(/выплачено \d{1,2} [а-я]+/.test(await text(page, '.sheet [data-testid="pay-last"]')), 'нет даты выплаты');
    expect(await page.locator('.sheet [data-action="pay-one"], .sheet [data-action="pay-everything"]').count() === 0,
      'после выплаты остались кнопки');
  },

  // «Выплатить» одному часть суммы: остаток остаётся долгом, работник видит
  // «выплачено» и сколько ещё должны.
  async manager_pay_part(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-row"]', { timeout: 5000 });
    await openPerson(page, SEED.worker.id);
    await page.click('.sheet [data-action="pay-one"]');
    expect((await page.inputValue('#payAmount')) === '30.00', 'сумма не вписана');
    await page.fill('#payAmount', '40');
    await page.click('[data-testid="pay-give"]');
    expect(norm(await text(page, '#payError')).includes('не больше 30 €'), 'нет отказа на лишнее');
    await page.fill('#payAmount', '10');
    expect(norm(await text(page, '[data-testid="pay-give"]')) === 'Выплачено 10 €', 'кнопка без суммы');
    expect(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      'горизонтальная прокрутка');
    await page.click('[data-testid="pay-give"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]';
    await page.waitForFunction((s) => {
      const el = document.querySelector(s);
      return el && /20\s€/.test(el.textContent);
    }, row, { timeout: 6000 });
    const worker = (await openApp(SEED.worker.tg_id)).page;
    await workerTab(worker, 'my-money');
    await worker.waitForSelector('[data-testid="pay-last"]', { timeout: 6000 });
    await worker.click('#todayPayCard [data-testid="week-sum"]');
    const card = norm(await text(worker, '#todayPayCard')).replace(/\s+/g, ' ');
    data.card = card;
    expect(card.includes('Вам должны за эту неделю 20 €') && card.includes('Уже получили − 10 €'),
      'остаток у работника: ' + card);
    expect((await text(worker, '#todayPayCard [data-testid="pay-period"]')).startsWith('Эта неделя: '),
      'нет подписи недели: ' + card);
  },

  // П. 6: «Отчёты» открываются с «Деньги» руководителя (☰ больше нет), экран называется
  // не «Деньги», а вкладка «Деньги» внизу остаётся подсвеченной.
  async manager_reports_menu(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.click('#screenMoney [data-action="open-reports"]');
    await page.waitForTimeout(800);
    const screens = await visibleScreens(page);
    data.screens = screens;
    expect(screens.includes('screenReports'), 'с «Деньги» не открылся screenReports');
    const title = await text(page, '#screenReports h2');
    data.title = title;
    expect(title && title !== 'Деньги', 'экран отчётов называется «' + title + '»');
    const active = await page.getAttribute('.bottom-nav__item.is-active', 'data-nav-target');
    expect(active === 'money', 'на отчётах подсвечена вкладка ' + active);
  },

  /* ---------- Доска #33: «сегодня» — по зоне хозяйства, а не телефона ---------- */

  // Телефон руководителя в Киеве: там уже 00:30 следующего дня, а в Мадриде ещё 23:30.
  // Все даты «сегодня» — мадридские; часы сохраняются на этот день (БД проверяет pytest).
  async manager_phone_other_zone(data) {
    const noon = new Date(SEED.today + 'T12:00:00Z');
    const madridOffset = Number(new Intl.DateTimeFormat('en-GB',
      { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }).format(noon)) - 12;
    const lateEvening = Date.parse(SEED.today + 'T23:30:00Z') - madridOffset * 3600e3;
    const { page } = await openApp(SEED.manager.tg_id, {
      timezoneId: 'Europe/Kyiv',
      beforeGoto: (p) => p.clock.setFixedTime(lateEvening),
    });
    const phoneDay = await page.evaluate(() => new Date().getDate());
    data.phoneDay = phoneDay;
    const day = Number(SEED.today.slice(8));
    expect(phoneDay !== day, 'проверка пустая: на телефоне тот же день ' + phoneDay);

    const header = await text(page, '#screenManagerDash [data-screen-date]');
    expect(new RegExp('(^|\\D)' + day + '(\\D|$)').test(header), 'под «Сегодня» не тот день: ' + header);

    const tab = (name) => page.click('.bottom-nav__item[data-nav-target="' + name + '"]');
    const openHarvest = async () => {
      await tab('tasks');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-input[data-user="' + SEED.worker.id + '"]', { timeout: 6000 });
    };
    await openHarvest();
    expect(await page.inputValue('#heDate') === SEED.today, 'день ввода часов: ' + await page.inputValue('#heDate'));
    expect((await text(page, '#heDateBtn')).startsWith('Сегодня'), 'кнопка даты: ' + await text(page, '#heDateBtn'));
    const input = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
    await page.fill(input, '3');
    await page.dispatchEvent(input, 'input');
    await page.click('#heSave');
    await page.waitForFunction(() => /Часы сохранены/.test(document.getElementById('toastRoot').innerText),
      null, { timeout: 5000 });
    // доска #52: сегодняшние часы — спрашивает, закончили ли
    await page.click('.sheet [data-testid="ask-no"]');
    await page.click('.sheet [data-action="close-sheet"]');

    await tab('money');
    await page.click('[data-action="pay-advance-open"]');
    await page.waitForSelector('#advDate', { state: 'visible', timeout: 6000 });
    expect(await page.inputValue('#advDate') === SEED.today, 'дата аванса: ' + await page.inputValue('#advDate'));
    await page.locator('.sheet__backdrop').click({ position: { x: 5, y: 5 } });
    await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });

    // Приложение открыто через полночь в Мадриде — «сегодня» уже следующий день,
    // а не тот, что прислал сервер при запуске.
    await page.clock.setFixedTime(lateEvening + 3600e3);
    await openHarvest();
    const next = new Date(noon.getTime() + 24 * 3600e3).toISOString().slice(0, 10);
    expect(await page.inputValue('#heDate') === next, 'после полуночи: ' + await page.inputValue('#heDate'));
    await tab('manager-dash');
    const nextHeader = await text(page, '#screenManagerDash [data-screen-date]');
    expect(new RegExp('(^|\\D)' + Number(next.slice(8)) + '(\\D|$)').test(nextHeader),
      'после полуночи под «Сегодня»: ' + nextHeader);
  },
};

// Сценарии этапа 1 ТЗ — в отдельном файле.
Object.assign(scenarios, require('./stage1')(SEED));
// Этап 2 ТЗ: сеть безопасности перед рефакторингом (обход экранов, офлайн, языки).
Object.assign(scenarios, require('./sweep')(SEED));
// Доска #10, шаг 1 «Починка»: поломки из разбора docs/ui-review-2026-12.
Object.assign(scenarios, require('./fixes')(SEED));
// Доска #11, шаг 2 «Деньги»: поправки задним числом.
Object.assign(scenarios, require('./money')(SEED));
// Доска #16: день руководителя — утро, вечер, вчера.
Object.assign(scenarios, require('./day')(SEED));
// Доска #19: «Люди» · Заказчики · Инвентарь — одно касание до карточки, «у кого что».
Object.assign(scenarios, require('./team19')(SEED));
Object.assign(scenarios, require('./invite24')(SEED));
// Доска #42: ввод часов и сумм.
Object.assign(scenarios, require('./input42')(SEED));
Object.assign(scenarios, require('./cancel43')(SEED));
Object.assign(scenarios, require('./rate44')(SEED));
Object.assign(scenarios, require('./ended')(SEED));
Object.assign(scenarios, require('./offline46')(SEED));
// Доска #50: отчёты, «кто что менял», мелочи экранов.
Object.assign(scenarios, require('./reports50')(SEED));
// Доска #52: «Работу закончили?».
Object.assign(scenarios, require('./ask52')(SEED));
Object.assign(scenarios, require('./field55')(SEED));
// Доска #57: назначить одним экраном, несколько полей за день.
Object.assign(scenarios, require('./field57')(SEED));
// Доска #79: отчёт заказчику на испанском.
Object.assign(scenarios, require('./report79')(SEED));
// Доска #61: забытые часы.
Object.assign(scenarios, require('./forgot61')(SEED));

// Доска #62: «всем выплачено» вверху «Денег» и «Отмена» в окнах.
Object.assign(scenarios, require('./money62')(SEED));
// Доска #64: поля в карточке заказчика
Object.assign(scenarios, require('./fields64')(SEED));
// Доска #65: «Завершённые» и удаление ошибочной работы.
Object.assign(scenarios, require('./jobs65')(SEED));
// доска #66: у каждой неотданной недели своя кнопка
Object.assign(scenarios, require('./weeks66')(SEED));
// Доска #73: темы на экранах, где их несколько.
Object.assign(scenarios, require('./topics73')(SEED));
// Доска #76: зелёная только главная кнопка.
Object.assign(scenarios, require('./look76')(SEED));
// Доска #78: команды голосом
Object.assign(scenarios, require('./cmd78')(SEED));
// Доска #81: вопросы и удаление голосом
Object.assign(scenarios, require('./ask81')(SEED));
// Доска #82: объявления
Object.assign(scenarios, require('./announce82')(SEED));

const name = process.argv[2];
if (!scenarios[name]) {
  console.log(JSON.stringify({ ok: false, error: 'нет сценария ' + name + '; есть: ' + Object.keys(scenarios).join(', ') }));
  process.exit(2);
}
run((data) => scenarios[name](data));

