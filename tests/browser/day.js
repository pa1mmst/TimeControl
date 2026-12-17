// Доска #16: день руководителя — утром расставить людей, вечером записать часы,
// на «Сегодня» видно сегодня и вчера. Подключаются из scenarios.js; данные перед
// сценарием готовит pytest (tests/test_browser.py, раздел «Доска #16»).
'use strict';
const { openApp, visibleScreens, text, norm, expect } = require('./harness');

const DASH = '#screenManagerDash';

async function rows(page, sel) {
  return page.$$eval(sel + ' [data-testid="day-row"]', (els) =>
    els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
}

async function waitText(page, sel, part, timeout) {
  await page.waitForFunction(([s, p]) => {
    const el = document.querySelector(s);
    return el && el.innerText.replace(/\s+/g, ' ').includes(p);
  }, [sel, part], { timeout: timeout || 6000 });
}

module.exports = (SEED) => ({
  // Утро: работа не назначена. Одна большая кнопка «Назначить работу», «как вчера» —
  // маленькая ссылка; ниже вчера у кого сколько. Назначить: работа → «Все 3 человека» → «Назначить».
  // pytest: сегодня часов нет, вчера Пётр и Олег по 8 ч, Иван 7 ч на «Сборе урожая».
  async day_morning_assign(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const empty = norm(await text(page, DASH + ' [data-testid="day-empty"]'));
    data.empty = empty;
    expect(empty.includes('На сегодня работа ещё не назначена'), 'нет пустого утра: ' + empty);
    const big = await page.$eval(DASH + ' [data-testid="day-assign"]', (e) => e.getBoundingClientRect().height);
    const link = await page.$eval(DASH + ' [data-testid="day-copy"]', (e) => ({
      h: e.getBoundingClientRect().height, fs: parseFloat(getComputedStyle(e).fontSize), t: e.innerText,
    }));
    Object.assign(data, { big, link });
    expect(big >= 56, 'главная кнопка ниже 56 px: ' + big);
    expect(link.t.trim() === 'Как вчера (3 человека)' && link.fs < 16, '«Как вчера» не маленькая ссылка: ' + JSON.stringify(link));
    const yest = await rows(page, DASH + ' [data-testid="day-yesterday"]');
    data.yest = yest;
    expect(JSON.stringify(yest) === JSON.stringify([
      'Иван Петров Сбор урожая — томаты 7 ч', 'Олег Иванов Сбор урожая — томаты 8 ч',
      'Пётр Сидоров Сбор урожая — томаты 8 ч']), 'вчера: ' + JSON.stringify(yest));
    const ysum = norm(await text(page, DASH + ' [data-testid="day-y-sum"]'));
    data.ysum = ysum;
    expect(ysum.endsWith('3 человека · 23 ч'), 'итог вчера: ' + ysum);

    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.waitForSelector('#screenDayJob:not([hidden]) [data-testid="day-pick-job"]');
    const jobs = await page.$$eval('#screenDayJob [data-testid="day-pick-job"]', (els) =>
      els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    data.jobs = jobs;
    expect(jobs[0].startsWith('Сбор урожая') && jobs[0].includes('Вчера: 3 человека'), 'работы: ' + JSON.stringify(jobs));
    await page.click('#screenDayJob [data-testid="day-pick-job"][data-task="' + SEED.task_harvest + '"]');
    await page.waitForSelector('#screenDayPeople:not([hidden]) [data-testid="day-all"]');
    // Вчерашние люди уже отмечены — «Все 3 человека» включено.
    let btn = norm(await text(page, '#screenDayPeople [data-testid="day-assign-ok"]'));
    expect(btn === 'Назначить: 3 человека', 'кнопка с вчерашними: ' + btn);
    await page.click('#screenDayPeople [data-testid="day-all"]');
    btn = norm(await text(page, '#screenDayPeople [data-testid="day-assign-ok"]'));
    expect(btn === 'Отметьте людей' &&
      await page.isDisabled('#screenDayPeople [data-testid="day-assign-ok"]'), 'после «Все» выкл: ' + btn);
    const all = norm(await text(page, '#screenDayPeople [data-testid="day-all"]'));
    data.all = all;
    expect(all === 'Все 3 человека', 'галочка «все»: ' + all);
    await page.click('#screenDayPeople [data-testid="day-all"]');
    // Кнопка «Назначить» видна без прокрутки над нижними вкладками.
    const box = await page.$eval('#screenDayPeople [data-testid="day-assign-ok"]', (e) => {
      const r = e.getBoundingClientRect();
      const nav = document.getElementById('bottomNav').getBoundingClientRect();
      return { bottom: r.bottom, navTop: nav.top, vh: innerHeight };
    });
    data.box = box;
    expect(box.bottom <= box.navTop && box.bottom <= box.vh, 'кнопка «Назначить» не на виду: ' + JSON.stringify(box));
    await page.click('#screenDayPeople [data-testid="day-assign-ok"]');
    await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-job"]', { timeout: 6000 });
    const toastText = norm(await text(page, '#toast'));
    const atWork = norm(await text(page, DASH + ' [data-testid="day-at-work"]'));
    const today = await rows(page, DASH + ' [data-testid="day-job"]');
    Object.assign(data, { toastText, atWork, today });
    expect(toastText === '3 человека на «Сбор урожая — томаты»', 'тост: ' + toastText);
    expect(atWork === '3 из 3', 'на работе: ' + atWork);
    expect(today.length === 3 && today.every((r) => r.endsWith('нет часов')), 'сегодня: ' + JSON.stringify(today));
    const main = norm(await text(page, DASH + ' [data-testid="day-hours"]'));
    expect(main === 'Записать часы за сегодня', 'следующий шаг: ' + main);
  },

  // «Как вчера» — одно нажатие. pytest проверяет расстановку в базе.
  async day_like_yesterday(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-copy"]');
    await page.waitForSelector(DASH + ' [data-testid="day-job"]', { timeout: 6000 });
    const toastText = norm(await text(page, '#toast'));
    data.toastText = toastText;
    expect(toastText === 'Все на тех же местах, что вчера: 3 человека', 'тост: ' + toastText);
    expect(await page.locator(DASH + ' [data-testid="day-copy"]').count() === 0, 'ссылка «как вчера» осталась');
  },

  // Вечер: «Записать всем по 8 ч» одной кнопкой, Ивану 6 ч одним нажатием.
  // pytest: сегодня все трое расставлены на «Сбор урожая», часов нет.
  async day_evening_hours(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-hours"]');
    const job = '#screenDayHours [data-testid="day-hours-job"][data-job="' + SEED.task_harvest + '"]';
    await page.waitForSelector(job);
    // Шаг ±0,5: + и − возвращают 8.
    await page.click(job + ' [data-action="day-plus"]');
    expect(norm(await text(page, job + ' [data-testid="day-common"]')) === '8,5 ч', 'плюс не 8,5');
    await page.click(job + ' [data-action="day-minus"]');
    const allBtn = norm(await text(page, job + ' [data-testid="day-all-hours"]'));
    expect(allBtn === 'Записать всем по 8 ч', 'кнопка: ' + allBtn);
    await page.click(job + ' [data-testid="day-all-hours"]');
    await waitText(page, '#toast', 'Записано');
    data.toast1 = norm(await text(page, '#toast'));
    expect(data.toast1 === 'Записано: 3 человека по 8 ч', 'тост: ' + data.toast1);
    let r = await rows(page, job);
    expect(r.every((x) => x.endsWith('8 ч')), 'после «всем»: ' + JSON.stringify(r));
    // Иван: меньше — одно нажатие на него и на «6».
    await page.click(job + ' [data-testid="day-row"][data-user="' + SEED.worker3.id + '"]');
    await page.waitForSelector('.sheet [data-testid="day-chips"]');
    const sheet = norm(await text(page, '.sheet'));
    data.sheet = sheet;
    expect(sheet.startsWith('Иван Петров') && sheet.includes('Сбор урожая'), 'шторка: ' + sheet);
    await page.click('.sheet [data-dh="6"]');
    await waitText(page, job + ' [data-user="' + SEED.worker3.id + '"]', '6 ч');
    const diff = await page.$eval(job + ' [data-user="' + SEED.worker3.id + '"] .pill', (e) => e.className);
    expect(diff.includes('pill--diff'), 'у Ивана не выделено: ' + diff);
    // У всех есть часы: кнопка меняет всех — другим словом и только после подтверждения.
    const again2 = norm(await text(page, job + ' [data-testid="day-all-hours"]'));
    data.again2 = again2;
    expect(again2 === 'Поставить всем по 8 ч', 'кнопка, когда у всех есть часы: ' + again2);
    await page.click('#screenDayHours [data-testid="day-hours-done"]');
    await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-summary"]');
    const total = norm(await text(page, DASH + ' [data-testid="day-hours-total"]'));
    const again = norm(await text(page, DASH + ' [data-testid="day-hours"]'));
    Object.assign(data, { total, again });
    expect(total === '22 ч', 'итог: ' + total);
    expect(again === 'Изменить часы за сегодня', 'кнопка после записи: ' + again);
    r = await rows(page, DASH + ' [data-testid="day-job"]');
    data.rows = r;
    expect(r.includes('Иван Петров 6 ч'), 'на «Сегодня»: ' + JSON.stringify(r));
  },

  // Поправить вчера: нажать на человека во «Вчера», другое число часов.
  async day_fix_yesterday(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const row = DASH + ' [data-testid="day-yesterday"] [data-user="' + SEED.worker2.id + '"]';
    await page.click(row);
    await page.waitForSelector('.sheet #dhOther');
    await page.fill('.sheet #dhOther', '7,5');
    await page.click('.sheet #dhOtherSave');
    await waitText(page, row, '7,5 ч');
    data.row = norm(await text(page, row));
    data.toast = norm(await text(page, '#toast'));
    expect(data.toast === 'Олег Иванов: 7,5 ч', 'тост: ' + data.toast);
  },

  // «Не работал(а)»: человек уходит с работы в «Не на работе»; оттуда — на другую работу.
  async day_not_worked(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const job = DASH + ' [data-testid="day-job"][data-job="' + SEED.task_harvest + '"]';
    await page.click(job + ' [data-user="' + SEED.worker3.id + '"]');
    await page.click('.sheet [data-testid="day-not-worked"]');
    await page.waitForSelector(DASH + ' [data-testid="day-off"]', { timeout: 6000 });
    const off = norm(await text(page, DASH + ' [data-testid="day-off"]'));
    const atWork = norm(await text(page, DASH + ' [data-testid="day-at-work"]'));
    Object.assign(data, { off, atWork });
    expect(off.includes('Не на работе:') && off.includes('Иван Петров'), 'не на работе: ' + off);
    expect(atWork === '2 из 3', 'на работе: ' + atWork);
    await page.click(DASH + ' [data-action="day-add-one"][data-user="' + SEED.worker3.id + '"]');
    await page.click('.sheet [data-dj="' + SEED.task_water + '"]');
    await page.waitForSelector(DASH + ' [data-testid="day-job"][data-job="' + SEED.task_water + '"]', { timeout: 6000 });
    data.water = await rows(page, DASH + ' [data-testid="day-job"][data-job="' + SEED.task_water + '"]');
    expect(JSON.stringify(data.water) === '["Иван Петров нет часов"]', 'на «Поливе»: ' + JSON.stringify(data.water));
    expect(await page.locator(DASH + ' [data-testid="day-off"]').count() === 0, '«Не на работе» осталось');
  },

  // «＋ Новая работа»: форма без людей → сразу «Кто едет?» с новой работой. Назад — Telegram.
  async day_new_job(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.click('#screenDayJob [data-testid="day-new-job"]');
    await page.waitForSelector('#screenNewTask:not([hidden])');
    expect(await page.isHidden('#ntWorkersField'), 'в форме новой работы есть «Люди»');
    expect(await page.isHidden('#ntDateStartField'), 'в форме новой работы можно выбрать другой день');
    await page.fill('#ntTitle', 'Обрезка винограда');
    await page.selectOption('#ntClient', { label: 'Ферма Солнечная' });
    await page.click('#ntSubmit');
    await page.waitForSelector('#screenDayPeople:not([hidden]) [data-testid="day-all"]', { timeout: 6000 });
    const step = norm(await text(page, '#screenDayPeople .day-step'));
    data.step = step;
    expect(step.includes('Обрезка винограда'), 'шаг 2 не про новую работу: ' + step);
    await page.click('#screenDayPeople [data-testid="day-check"][data-user="' + SEED.worker.id + '"]');
    await page.click('#screenDayPeople [data-testid="day-assign-ok"]');
    await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-job"]', { timeout: 6000 });
    const cards = await page.$$eval(DASH + ' [data-testid="day-job"] .card-title', (els) => els.map((e) => e.innerText));
    data.cards = cards;
    expect(cards.includes('Обрезка винограда'), 'нет новой работы на «Сегодня»: ' + cards);
    // Назад из «Кто едет?» ведёт к «Какая работа?», а не в форму.
    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.click('#screenDayJob [data-testid="day-pick-job"][data-task="' + SEED.task_water + '"]');
    await page.waitForSelector('#screenDayPeople:not([hidden])');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForTimeout(300);
    data.back = await visibleScreens(page);
    expect(data.back.includes('screenDayJob'), 'назад из «Кто едет?»: ' + data.back);
  },

  // Испанский: те же экраны без русских слов (кроме имён из данных).
  async day_lang_es(data) {
    const { page } = await openApp(SEED.manager.tg_id, { lang: 'es' });
    await page.click(DASH + ' [data-lang="es"]');
    await waitText(page, DASH, 'Asignar trabajo');
    const t1 = norm(await text(page, DASH));
    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.click('#screenDayJob [data-testid="day-pick-job"][data-task="' + SEED.task_harvest + '"]');
    await page.waitForSelector('#screenDayPeople:not([hidden])');
    const t2 = norm(await text(page, '#screenDayPeople'));
    Object.assign(data, { t1, t2 });
    const strip = (s) => s.replace(/Иван Петров|Олег Иванов|Пётр Сидоров|Анна Руководитель|Сбор урожая — томаты|Полив|Поле 1 \(север\)|Поле 2|Ферма Солнечная/g, '');
    expect(!/[а-яё]/i.test(strip(t1)), 'русские слова на «Hoy»: ' + strip(t1));
    expect(!/[а-яё]/i.test(strip(t2)), 'русские слова на «¿Quién va?»: ' + strip(t2));
    expect(t1.includes('Como ayer (3 personas)'), '«como ayer»: ' + t1);
    expect(t2.includes('Todos: 3 personas'), '«todos»: ' + t2);
  },
});
