// Шаг 1 «Починка» (доска #10, разбор docs/ui-review-2026-12): поломки без смены экранов.
// Подключаются из scenarios.js. Сид — tests/browser/seed.py:
//   Пётр (worker) 4 ч и Олег (worker2) 6 ч на «Поливе» сегодня, аванс Петру 20 €,
//   Пётр, Олег и Иван назначены на «Сбор урожая — томаты», часов там нет.
'use strict';
const { openApp, text, norm, expect } = require('./harness');

async function waitVisible(page, sel, timeout) {
  await page.waitForSelector(sel, { state: 'visible', timeout: timeout || 6000 });
}

async function gotoTab(page, tab, screen) {
  await page.click('.bottom-nav__item[data-nav-target="' + tab + '"]');
  await page.waitForSelector(screen + ':not([hidden])', { timeout: 6000 });
}

// Фон шторки и фон кнопок/чипов в ней — разные цвета (п. 1: кнопки сливались со шторкой).
async function sheetVsControls(page) {
  return page.evaluate(() => {
    const bg = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).backgroundColor : null;
    };
    return { sheet: bg('.sheet'), chip: bg('.sheet .chip:not(.chip--on)') };
  });
}

module.exports = (SEED) => {
  async function workerPayCard(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await waitVisible(page, '#todayPayCard [data-testid="pay-period"]');
    const card = norm(await text(page, '#todayPayCard'));
    data.card = card;
    expect(card.includes('К выплате сейчас'), 'нет «К выплате сейчас»: ' + card);
    expect(!/за (январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)/i.test(card),
      'в подписи остался месяц: ' + card);
    const period = norm(await text(page, '#todayPayCard [data-testid="pay-period"]'));
    data.period = period;
    return period;
  }

  return {
  // П. 1: шторка «Записать часы» за человека: чипы 4…12 видны на фоне шторки (светлая и тёмная тема).
  async fix_sheet_contrast(data) {
    for (const scheme of ['light', 'dark']) {
      const { page } = await openApp(SEED.manager.tg_id, { colorScheme: scheme });
      await page.click('[data-testid="dash-row"][data-user="' + SEED.worker3.id + '"]');
      await waitVisible(page, '#whQuick');
      const c = await sheetVsControls(page);
      data[scheme] = c;
      expect(c.sheet && c.chip, scheme + ': нет шторки или чипа: ' + JSON.stringify(c));
      expect(c.sheet !== c.chip, scheme + ': фон чипа = фон шторки ' + c.sheet);
    }
  },

  // П. 2: аванс — поля оформлены, «Кому» без молчаливого выбора, без выбора — понятная ошибка.
  async fix_advance_form(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'money', '#screenMoney');
    await page.waitForSelector('#screenMoney [data-testid="pay-total"]', { timeout: 6000 });
    await page.click('[data-action="pay-advance-open"]');
    await waitVisible(page, '#advUser');
    const who = await page.inputValue('#advUser');
    data.who = who;
    expect(who === '', '«Кому» выбран по умолчанию: ' + who);
    const h = await page.$eval('#advAmount', (e) => e.getBoundingClientRect().height);
    data.amountHeight = h;
    expect(h >= 44, 'поле суммы без стилей формы, высота ' + h);
    // Руководитель тоже бывает работником (ответ владельца): он есть в списке «Кому».
    const names = await page.$$eval('#advUser option', (els) => els.map((e) => e.textContent));
    data.names = names;
    expect(names.includes(SEED.manager.name), 'руководителя нет в «Кому»: ' + names);
    await page.fill('#advAmount', '15');
    await page.click('[data-action="pay-advance"]');
    await waitVisible(page, '#advError');
    const err = norm(await text(page, '#advError'));
    data.err = err;
    expect(err === 'Выберите, кому аванс', 'ошибка без выбора «Кому»: ' + err);
  },

  // П. 8: «Всем одинаково» записывает только тем, у кого нет часов; уже записанные не трогает.
  // Пётр заранее записан на 5 ч (pytest), Олег и Иван — без часов. Базу проверяет pytest.
  async fix_same_for_all(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks', '#screenTasks');
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
    await waitVisible(page, '#hePeople .he-row');
    await page.check('#heSame');
    await waitVisible(page, '#heSameVal');
    await page.fill('#heSameVal', '8');
    await page.dispatchEvent('#heSameVal', 'input');
    const kept = await page.$$eval('#hePeople [data-kept="1"]', (els) => els.map((e) => e.textContent));
    data.kept = kept;
    expect(JSON.stringify(kept) === '["5"]', 'у Петра не видно его 5 ч: ' + JSON.stringify(kept));
    expect(await page.locator('#heReasonField').isHidden(), 'просит причину, хотя никого не правим');
    await page.click('#heSave');
    await page.waitForSelector('#screenHoursEntry', { state: 'hidden', timeout: 6000 });
  },

  // П. 8: если у всех уже есть часы — сохранить нечего, подсказка объясняет почему.
  async fix_same_for_all_done(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks', '#screenTasks');
    await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
    await waitVisible(page, '#hePeople .he-row');
    await page.check('#heSame');
    await waitVisible(page, '#heSameVal');
    const hint = norm(await text(page, '#heHint'));
    data.hint = hint;
    expect(await page.locator('#heSave').isDisabled(), 'кнопка «Сохранить» активна, хотя у всех есть часы');
    expect(hint.includes('У всех уже есть часы'), 'подсказка: ' + hint);
  },

  // П. 8: ввод с ячейки «Часы по дням» — на экране один человек; «Всем одинаково» не пишет
  // часы остальным (pytest заранее записал Петру 5 ч на «Сбор урожая»; Олег и Иван без часов).
  async fix_same_for_all_one_person(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks', '#screenTasks');
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"] .card-title');
    const cell = '#screenMatrix [data-mx-user="' + SEED.worker.id + '"][data-mx-date="' + SEED.today + '"]';
    await waitVisible(page, cell);
    await page.click(cell);
    await waitVisible(page, '#hePeople .he-row');
    const rows = await page.locator('#hePeople .he-row').count();
    data.rows = rows;
    expect(rows === 1, 'на экране не один человек: ' + rows);
    await page.check('#heSame');
    await waitVisible(page, '#heSameVal');
    const hint = norm(await text(page, '#heHint'));
    data.hint = hint;
    expect(await page.locator('#heSave').isDisabled(), '«Сохранить» активна: запишет часы тем, кого нет на экране');
    expect(hint.includes('У всех уже есть часы'), 'подсказка: ' + hint);
  },

  // П. 4: у работника подпись денег честная: «К выплате сейчас» + за какой период, без месяца.
  async fix_worker_pay_label(data) {
    const period = await workerPayCard(data);
    expect(period === 'Расчётов ещё не было: за всё время', 'период без расчётов: ' + period);
  },

  // То же после расчёта (pytest добавил расчёт по вчера): период — с последнего расчёта.
  async fix_worker_pay_label_after_close(data) {
    const period = await workerPayCard(data);
    expect(period.startsWith('С последнего расчёта: с '), 'период после расчёта: ' + period);
  },

  // П. 5 и 19: карточка человека — «Статус: Активен», а не «Роль: Активен»;
  // в списке «Люди» ставка тем же форматом, что и деньги.
  async fix_people_labels(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'money', '#screenMoney');
    await page.click('#screenMoney [data-testid="pay-row"][data-user="' + SEED.worker.id + '"]');
    await page.click('.sheet [data-action="pay-person-card"]');
    await waitVisible(page, '#userSummaryBody .card');
    const card = norm(await text(page, '#userSummaryBody .card'));
    data.card = card;
    expect(card.includes('Статус') && !card.includes('Роль'), 'карточка: ' + card);
    expect(/Расчётов ещё не было|С последнего расчёта/.test(await text(page, '#userSummaryBody')),
      'в карточке нет понятного периода');
    await gotoTab(page, 'manager-dash', '#screenManagerDash');
    await page.click('#btnManagerMenu3');
    await page.click('.sheet [data-action="open-team"]');
    await waitVisible(page, '#teamList [data-user-id="' + SEED.worker.id + '"]');
    const row = norm(await text(page, '#teamList [data-user-id="' + SEED.worker.id + '"]'));
    data.row = row;
    expect(row.includes('12,50 €/ч'), 'ставка в списке «Люди»: ' + row);
  },

  // П. 7: новое задание — «Выберите заказчика» вместо «Пока пусто»; поле локаций с подсказкой.
  async fix_new_task_client(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks', '#screenTasks');
    await page.click('[data-action="new-task"]');
    await waitVisible(page, '#newTaskForm');
    await page.waitForFunction(() => document.querySelectorAll('#ntClient option').length > 1);
    const sel = await page.$eval('#ntClient', (e) => e.options[e.selectedIndex].textContent);
    data.sel = sel;
    expect(sel === 'Выберите заказчика', 'первый вариант заказчика: ' + sel);
    await waitVisible(page, '#ntLocationsField');
    const loc = norm(await text(page, '#ntLocations'));
    data.loc = loc;
    expect(loc === 'Сначала выберите заказчика', 'поле локаций: ' + loc);
    await page.selectOption('#ntClient', { label: 'Ферма Солнечная' });
    await waitVisible(page, '#ntLocations [data-chip="location"]');
  },

  // П. 6: отказ проверки initData — понятный текст, без «initData».
  async fix_auth_error(data) {
    const { page } = await openApp(SEED.worker.tg_id, {
      beforeGoto: async (p) => {
        await p.route('**/api/users/me', (r) => r.fulfill({
          status: 401, contentType: 'application/json',
          body: JSON.stringify({ detail: 'Подпись initData не совпадает' }),
        }));
      },
    });
    await waitVisible(page, '#screenError');
    const msg = norm(await text(page, '#errorMessage'));
    data.msg = msg;
    expect(!/initData/.test(msg), 'технический текст на экране ошибки: ' + msg);
    expect(msg.startsWith('Не удалось войти'), 'текст ошибки входа: ' + msg);
  },
};
};
