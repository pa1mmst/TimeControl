// Браузерные сценарии. Запуск: node tests/browser/scenarios.js <имя>
// Окружение: BASE_URL, BOT_TOKEN, SEED (JSON из tests/browser/seed.py).
// Обычно запускаются через pytest: BROWSER_TESTS=1 pytest tests/test_browser.py
'use strict';
const { openApp, visibleScreens, text, norm, expect, run } = require('./harness');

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

  // Работник записывает 8 ч на «Сбор урожая»: после сохранения карточка в состоянии «записано».
  // Запись в базе проверяет pytest.
  async worker_record_hours(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const btn = page.locator('[data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
    expect(await btn.count() === 1, 'нет кнопки записи часов для задания ' + SEED.task_harvest);
    await btn.click();
    await page.click('#whQuick [data-wh="8"]');
    await page.click('#whSave');
    await page.waitForTimeout(1200);
    const body = await text(page, '#screenToday');
    data.today = body.slice(0, 400);
    expect(await page.locator('[data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]').count() === 0,
      'после сохранения кнопка «Записать часы» осталась');
    expect(/8/.test(body), 'после сохранения на экране нет «8»');
  },

  /* ---------- Этап 0, срез «мелкие поломки» (ТЗ п. 1, 2, 7, 8, 9) ---------- */

  // П. 1: после записи у работника нет кнопки «Редактировать» (бэкенд её всё равно запрещает).
  // Вместо неё — плашка [data-testid="today-done"] «✓ Записано 8 ч» и подсказка,
  // что исправить может руководитель.
  async worker_recorded_card(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.click('[data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
    await page.click('#whQuick [data-wh="8"]');
    await page.click('#whSave');
    await page.waitForTimeout(1200);
    expect(await page.locator('#screenToday [data-action="fix-hours"]').count() === 0,
      'у работника осталась кнопка fix-hours');
    const done = page.locator('#screenToday [data-testid="today-done"]');
    expect(await done.count() >= 1, 'нет плашки [data-testid="today-done"]');
    const doneText = norm(await done.first().innerText());
    data.done = doneText;
    expect(/8 ч/.test(doneText), 'на плашке нет «8 ч»: ' + doneText);
    const body = await text(page, '#screenToday');
    expect(/руководител/i.test(body), 'нет подсказки, что исправить может руководитель');
  },

  // П. 7: у работника деньги с валютой и запятой: «30,00 €» (50,00 заработано − 20,00 аванс).
  async worker_money_format(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const body = await text(page, '#screenToday');
    data.body = body.slice(0, 600);
    expect(body.includes('30,00 €'), 'на «Сегодня» работника нет «30,00 €»');
    expect(!/\d\.\d\d(?!\d)/.test(body), 'на «Сегодня» работника есть число вида 0.00');
  },

  // П. 8: «Мой инвентарь» с «Сегодня» работника — свой список в шторке, экран руководителя
  // не открывается, после закрытия шторки работник на «Сегодня».
  async worker_inventory(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.click('#workerMore [data-action="open-inventory"]');
    await page.waitForTimeout(800);
    const screens = await visibleScreens(page);
    data.screens = screens;
    expect(!screens.includes('screenTeam'), 'у работника открылся screenTeam');
    const inv = await text(page, '[data-testid="my-inventory"]');
    data.inv = inv;
    expect(inv.includes('Секатор №3'), 'в [data-testid="my-inventory"] нет «Секатор №3»');
    await page.click('[data-testid="my-inventory"] [data-action="close-sheet"]');
    await page.waitForTimeout(500);
    expect((await visibleScreens(page)).includes('screenToday'), 'после закрытия не виден screenToday');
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
    for (const s of ['Пётр Сидоров', '4 ч', '50,00 €', '20,00 €', '30,00 €']) {
      expect(p.includes(s), 'строка Петра без «' + s + '»: ' + p);
    }
    for (const s of ['Олег Иванов', '6 ч', '60,00 €']) {
      expect(o.includes(s), 'строка Олега без «' + s + '»: ' + o);
    }
    expect(total.includes('К выплате всем') && total.includes('90,00 €'), 'итог: ' + total);
    expect(total.includes('10 ч') && total.includes('110,00 €') && total.includes('20,00 €'),
      'под итогом нет часов, заработка и авансов: ' + total);
    expect(period.includes('Расчётов ещё не было'), 'период до первого расчёта: ' + period);
    expect(await page.locator('#screenMoney [data-period="since"].is-active').count() === 1,
      'по умолчанию не «С последнего расчёта»');
    for (const sel of ['[data-period="month"]', '[data-period="custom"]']) {
      expect(await page.locator('#screenMoney ' + sel).count() === 1, 'нет кнопки периода ' + sel);
    }
    // Без часов и долга (Иван, сама Анна) — свёрнуты в «Остальные».
    const rest = norm(await text(page, '#screenMoney .pay-rest summary'));
    data.rest = rest;
    expect(rest === 'Остальные: 2', 'свёрнутый список: ' + rest);
    const closeBtn = norm(await text(page, '#screenMoney [data-action="pay-close"]'));
    expect(closeBtn.includes('90,00 €'), 'кнопка закрытия без суммы: ' + closeBtn);
    // Ширина телефона: ни имя, ни суммы не вылезают за экран.
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow <= 0, 'горизонтальная прокрутка на 390 px: ' + overflow);
    // ☰ больше нет (доска #11, шаг 6): «Отчёты» — одна кнопка внизу «Деньги», не в шапке экрана.
    expect(await page.locator('#screenMoney .screen-header [data-action="open-reports"]').count() === 0,
      '«Отчёты» в шапке экрана «Деньги»');
    expect(await page.locator('#screenMoney #moneyBody > [data-action="open-reports"]:visible').count() === 1,
      'внизу «Деньги» нет кнопки «Отчёты»');
  },

  // Аванс из карточки человека: человек уже выбран, видно «Должны сейчас», кнопка с суммой.
  async manager_advance(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    const row = '#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]';
    await page.waitForSelector(row, { timeout: 5000 });
    await page.click(row);
    await page.waitForFunction(() => {
      const el = document.querySelector('.sheet [data-testid="person-owed"]');
      return el && /30,00/.test(el.textContent);
    }, null, { timeout: 5000 });
    const sheet = norm(await text(page, '.sheet'));
    data.sheet = sheet;
    expect(sheet.includes('Пётр Сидоров') && sheet.includes('Должны сейчас'), 'карточка: ' + sheet);
    expect(sheet.includes('12,50 €/ч'), 'в карточке нет ставки: ' + sheet);
    await page.fill('#advAmount', '15');
    const date = await page.inputValue('#advDate');
    expect(date === SEED.today, 'дата аванса по умолчанию не сегодня: ' + date);
    const btn = norm(await text(page, '.sheet [data-action="pay-advance"]'));
    expect(btn === 'Выдать аванс 15,00 €', 'кнопка аванса: ' + btn);
    await page.click('.sheet [data-action="pay-advance"]');
    await page.waitForFunction((sel) => {
      const el = document.querySelector(sel);
      return el && /35,00/.test(el.textContent);
    }, row, { timeout: 5000 });
    const p = await text(page, row);
    data.p = p;
    expect(p.includes('35,00 €'), 'после аванса у Петра авансы не 35,00 €: ' + p);
    expect(p.includes('15,00 €'), 'после аванса Петру должны не 15,00 €: ' + p);
  },

  // «Закрыть расчёт на 90,00 €…»: подтверждение с датой, числом людей и суммой;
  // после закрытия 0 и строка «Расчёт закрыт … · 90,00 €», кнопки закрытия нет.
  async manager_close(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#screenMoney [data-action="pay-close"]', { timeout: 5000 });
    await page.click('[data-action="pay-close"]');
    await page.waitForSelector('#screenMoney [data-testid="pay-closed"]', { timeout: 5000 });
    const calls = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    data.calls = calls;
    expect(calls.length === 1, 'не было ровно одного showConfirm: ' + JSON.stringify(calls));
    const msg = norm(calls[0].args[0]);
    expect(msg.includes('90,00 €'), 'в подтверждении нет суммы 90,00 €: ' + msg);
    expect(/\b2\b/.test(msg), 'в подтверждении нет числа людей 2: ' + msg);
    expect(msg.includes('следующий расчёт'), 'в подтверждении не сказано про задним числом: ' + msg);
    const total = norm(await text(page, '#screenMoney [data-testid="pay-total"]'));
    data.total = total;
    const big = norm(await text(page, '#screenMoney .pay-summary__big'));
    expect(big === '0,00 €', 'итог после закрытия: ' + big);
    expect(total.includes('Расчёт закрыт') && total.includes('90,00 €'), 'нет строки о закрытии: ' + total);
    expect(await page.locator('#screenMoney [data-action="pay-close"]').count() === 0,
      'после закрытия осталась кнопка «Закрыть расчёт»');
    const body = norm(await text(page, '#payTable'));
    expect(body.includes('Сейчас никому ничего не должны'), 'после закрытия: ' + body);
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

const name = process.argv[2];
if (!scenarios[name]) {
  console.log(JSON.stringify({ ok: false, error: 'нет сценария ' + name + '; есть: ' + Object.keys(scenarios).join(', ') }));
  process.exit(2);
}
run((data) => scenarios[name](data));

