// Доска #16: день руководителя — утром расставить людей, вечером записать часы,
// на «Сегодня» видно сегодня и вчера. Подключаются из scenarios.js; данные перед
// сценарием готовит pytest (tests/test_browser.py, раздел «Доска #16»).
'use strict';
const { openApp, text, norm, expect, openJob } = require('./harness');

const DASH = '#screenManagerDash';

async function rows(page, sel) {
  return page.$$eval(sel + ' [data-testid="day-row"]', (els) =>
    els.map((e) => Array.from(e.querySelectorAll('.day-row__who > *, .pill')) // и в свёрнутой работе
      .map((x) => x.textContent).join(' ').replace(/\s+/g, ' ').trim()));
}

async function waitText(page, sel, part, timeout) {
  await page.waitForFunction(([s, p]) => {
    const el = document.querySelector(s);
    return el && el.innerText.replace(/\s+/g, ' ').includes(p);
  }, [sel, part], { timeout: timeout || 6000 });
}

// Доска #67: «Назначить работу» — одна, первой на «Сегодня», и весь день выглядит одинаково.
async function assignOnTop(page) {
  const b = await page.$$eval(DASH + ' [data-action="day-assign"]', (els) => els.map((e) => ({
    first: e === document.querySelector('#managerDashBody').firstElementChild,
    cls: e.className, text: e.innerText.trim(), bottom: e.getBoundingClientRect().bottom + scrollY,
    top: e.getBoundingClientRect().top + scrollY, height: e.getBoundingClientRect().height,
    gap: e.nextElementSibling.getBoundingClientRect().top - e.getBoundingClientRect().bottom })));
  expect(b.length === 1 && b[0].first, '«Назначить работу» не одна или не первая: ' + JSON.stringify(b));
  expect(b[0].text === 'Назначить работу' && b[0].height >= 56 && b[0].bottom <= 780 && b[0].gap >= 12,
    'кнопка сверху: ' + JSON.stringify(b[0]));
  return b[0].cls + ' @ ' + b[0].top;
}

module.exports = (SEED) => ({
  // Утро: работа не назначена. Большая кнопка «Назначить работу», под ней вчерашнее поле
  // с «Сегодня туда же»; ниже вчера у кого сколько.
  // pytest: сегодня часов нет, вчера Пётр и Олег по 8 ч, Иван 7 ч на «Сборе урожая».
  async day_like_yesterday(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const empty = norm(await text(page, DASH + ' [data-testid="day-empty"]'));
    data.empty = empty;
    expect(empty.includes('На сегодня работа ещё не назначена'), 'нет пустого утра: ' + empty);
    const morning = await assignOnTop(page);
    const yest = await rows(page, DASH + ' [data-testid="day-yesterday"]');
    data.yest = yest;
    expect(JSON.stringify(yest) === JSON.stringify([
      'Иван Петров 7 ч', 'Олег Иванов 8 ч', 'Пётр Сидоров 8 ч']), 'вчера: ' + JSON.stringify(yest));
    const ysum = norm(await text(page, DASH + ' [data-testid="day-y-sum"]'));
    data.ysum = ysum;
    expect(ysum.endsWith('3 человека · 23 ч'), 'итог вчера: ' + ysum);
    const again = norm(await text(page, DASH + ' [data-testid="day-past-job"]')).replace(/\s+/g, ' ');
    data.again = again;
    expect(again === 'Сбор урожая — томаты Поле 1 (север) · Ферма Солнечная 3 человека · 23 ч ' +
      'Сегодня туда же Иван Петров 7 ч Олег Иванов 8 ч Пётр Сидоров 8 ч', 'вчерашнее поле: ' + again);

    await page.click(DASH + ' [data-testid="day-copy"]');
    await page.waitForSelector(DASH + ' [data-testid="day-job"]', { timeout: 6000 });
    const toastText = norm(await text(page, '#toast'));
    const atWork = norm(await text(page, DASH + ' [data-testid="day-at-work"]'));
    const today = await rows(page, DASH + ' [data-testid="day-job"]');
    Object.assign(data, { toastText, atWork, today });
    expect(toastText === '3 человека на «Поле 1 (север)»', 'тост: ' + toastText);
    expect(atWork === '3 из 3', 'на работе: ' + atWork);
    expect(today.length === 3 && today.every((r) => r.endsWith('нет часов')), 'сегодня: ' + JSON.stringify(today));
    // Вчерашняя работа остаётся на экране; вместо кнопки — почему её нет.
    const past = norm(await text(page, DASH + ' [data-testid="day-past-job"]')).replace(/\s+/g, ' ');
    expect(past.includes('23 ч Сегодня уже назначена') &&
      await page.locator(DASH + ' [data-testid="day-copy"]').count() === 0, 'вчерашнее поле: ' + past);
    const main = norm(await text(page, DASH + ' [data-testid="day-hours"]'));
    expect(main === 'Записать часы за сегодня', 'следующий шаг: ' + main);
    const day = await assignOnTop(page);
    expect(day === morning, 'кнопка сменила вид или место: ' + morning + ' → ' + day);
    // Залита только «Записать часы»: две кнопки не спутать.
    const primary = await page.$$eval(DASH + ' .btn--primary', (els) => els.map((e) => e.dataset.testid).join());
    expect(primary === 'day-hours', 'залитые кнопки: ' + primary);
  },

  // Доска #71: было вчера — значит показано. Две законченные работы, у каждой своя карточка.
  async day_yesterday_all(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const block = DASH + ' [data-testid="day-yesterday"]';
    await page.waitForSelector(block);
    const cards = await page.$$eval(block + ' [data-testid="day-past-job"]', (els) => els.map((e) => ({
      text: e.innerText.replace(/\s+/g, ' ').trim(),
      people: e.querySelectorAll('[data-testid="day-row"]').length })));
    data.cards = cards;
    expect(cards.length === 2, 'карточек: ' + cards.length);
    const harvest = cards.find((c) => c.text.startsWith('Сбор урожая'));
    const water = cards.find((c) => c.text.startsWith('Полив'));
    expect(harvest && harvest.people === 10 && harvest.text.includes('Поле 1 (север)') &&
      harvest.text.includes('10 человек · 64 ч Работа закончена'), 'сбор: ' + JSON.stringify(harvest));
    expect(water && water.people === 1 && water.text.includes('Поле 2') &&
      water.text.includes('1 человек · 8 ч Работа закончена'), 'полив: ' + JSON.stringify(water));
    expect(await page.locator(DASH + ' [data-testid="day-copy"]').count() === 0, '«туда же» у законченной');
    data.head = norm(await text(page, DASH + ' [data-testid="day-y-sum"]'));
    expect(data.head.endsWith('2 работы · 11 человек · 72 ч'), 'шапка: ' + data.head);
    // Забытые часы — выше «Вчера» и на первом экране: по ним ещё не заплачено.
    const top = (sel) => page.$eval(DASH + ' ' + sel, (e) => e.getBoundingClientRect().top + scrollY);
    data.late = await top('[data-testid="day-late"]');
    expect(data.late < await top('.day-yhead') && data.late < 640, 'забытые часы: ' + data.late);
    // Маленький телефон: имена свёрнуты, ничего не уезжает вбок.
    expect(await page.locator(block + ' [data-testid="day-row"]:visible').count() === 0, 'имена видны сразу');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width: width, height: 640 });
      const box = await page.$eval(block, (e) => ({ height: e.getBoundingClientRect().height,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
      data['box' + width] = box;
      expect(box.wide <= 0, 'прокрутка вбок на ' + width + ': ' + box.wide);
      expect(box.height < 420, 'простыня на ' + width + ': ' + box.height);
    }
    const job = block + ' [data-testid="day-past-job"][data-job="' + SEED.task_harvest + '"]';
    await openJob(page, job);
    await page.click(job + ' [data-testid="day-row"][data-user="' + SEED.worker2.id + '"]');
    await page.waitForSelector('.sheet [data-testid="day-chips"]');
  },

  // Большая бригада: работа — одна строка с итогом, люди по нажатию (доски #71, #74).
  // pytest: вчера 24 человека на «Сборе урожая» (двое без часов, один 4 ч) и 6 на «Поливе».
  async day_yesterday_thirty(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const block = DASH + ' [data-testid="day-yesterday"]';
    await page.waitForSelector(block);
    const job = (id) => block + ' [data-testid="day-past-job"][data-job="' + id + '"]';
    const big = job(SEED.task_harvest);
    const small = job(SEED.task_water);
    for (const width of [360, 320]) {
      await page.setViewportSize({ width: width, height: 640 });
      const box = await page.evaluate((s) => ({
        height: document.querySelector('.day-yhead').getBoundingClientRect().height +
          document.querySelector(s).getBoundingClientRect().height,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }), block);
      data['box' + width] = box;
      expect(box.wide <= 0, 'прокрутка вбок на ' + width + ': ' + box.wide);
      expect(box.height <= 480, 'простыня на ' + width + ': ' + box.height);
    }
    data.head = norm(await text(page, DASH + ' [data-testid="day-y-sum"]'));
    expect(data.head.includes('2 работы · 30 человек'), 'шапка: ' + data.head);
    data.sum = norm(await text(page, big + ' [data-testid="day-job-sum"]'));
    expect(data.sum === '24 человека · 172 ч', 'итог работы: ' + data.sum);
    await page.locator(big).scrollIntoViewIfNeeded();
    const at = await page.evaluate(() => scrollY);
    await openJob(page, big);
    expect(Math.abs(await page.evaluate(() => scrollY) - at) <= 1, 'прокрутка потерялась');
    data.open = await rows(page, big);
    expect(data.open.length === 24 && data.open.filter((r) => r.endsWith('нет часов')).length === 2 &&
      data.open.filter((r) => r.endsWith(' 4 ч')).length === 1, 'раскрыто: ' + JSON.stringify(data.open));
    expect(await page.locator(small + ' [data-testid="day-row"]:visible').count() === 0, 'раскрылась и вторая работа');
    // Последний в списке: одно нажатие — правка, карточка остаётся раскрытой.
    const row = big + ' [data-testid="day-row"][data-user="' + SEED.hidden + '"]';
    await page.click(row);
    await page.click('.sheet [data-dh="6"]');
    await page.waitForFunction((s) => /6\sч/.test(document.querySelector(s).innerText), row, { timeout: 6000 });
    expect(await page.locator(big + ' [data-testid="day-row"]:visible').count() === 24, 'после правки свернулась');
    await page.click(big + ' [data-action="fold"]');
    expect(await page.locator(big + ' [data-testid="day-row"]:visible').count() === 0, 'не свернулась');
  },

  // Доска #74: нет связи. Экран сам пишет об этом — второго сообщения нет; действие, которое
  // не дошло, — сообщение об ошибке над кнопкой часов, оно держится дольше обычного.
  async no_network_said_once(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const job = DASH + ' [data-testid="day-job"]';
    await openJob(page, job);
    await page.click(job + ' [data-testid="day-people"]');
    await page.route(/\/api\//, (route) => route.abort());
    await page.click('#screenDayPeople [data-testid="day-all"]');
    await page.click('#screenDayPeople [data-testid="day-all"]');
    await page.click('#screenDayPeople [data-testid="day-assign-ok"]');
    await page.waitForSelector('#toast.toast--error:not([hidden])');
    await page.waitForTimeout(4500);
    const box = await page.evaluate(() => ['#toast', '#screenDayPeople .day-sticky']
      .map((q) => document.querySelector(q).getBoundingClientRect()).map((b) => [b.top, b.bottom]));
    data.box = box;
    expect(box[0][1] > 0 && box[0][1] <= box[1][0], 'ошибка исчезла рано или закрывает кнопку: ' + JSON.stringify(box));
    await page.click('#toast');
    expect(await page.locator('#toast:visible').count() === 0, 'касание не убрало сообщение');
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForFunction(() => /Ошибка сети/.test(document.querySelector('.screen:not([hidden])').innerText));
    await page.waitForTimeout(400);
    expect(await page.locator('#toast:visible').count() === 0, 'второе сообщение о связи');
    // Экран работы шлёт несколько запросов сразу — сообщения поверх его текста тоже нет.
    await page.unroute(/\/api\//);
    await page.click('.bottom-nav__item[data-nav-target="tasks"]');
    await page.waitForSelector('#tasksList [data-task-id]');
    await page.route(/\/api\//, (route) => route.abort());
    await page.waitForTimeout(1600); // ошибки дальше — уже не те, что были на «Деньгах»
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"]');
    await page.waitForFunction(() => /Ошибка сети/.test(document.querySelector('.screen:not([hidden])').innerText));
    await page.waitForTimeout(400);
    expect(await page.locator('#toast:visible').count() === 0, 'второе сообщение на экране работы');
    data.haptic = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'haptic').map((c) => c.args[0]));
    expect(data.haptic.length >= 2 && data.haptic.every((k) => k === 'error'), 'вибрация: ' + data.haptic);
  },

  // Доска #74: у работы свой цвет и рисунок — одни и те же на всех экранах; это не цвет «нажми».
  async job_look(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const look = (sel) => page.$eval(sel, (e) => {
      const art = e.querySelector('.job__art, .job-mark__art');
      return { color: Array.from(e.classList).find((c) => c.startsWith('job--')), art: art && art.innerHTML,
        bg: getComputedStyle(e).backgroundColor };
    });
    const task = '[data-job="' + SEED.task_harvest + '"]';
    await page.waitForSelector(DASH + ' [data-testid="day-job"]' + task);
    data.dash = await look(DASH + ' [data-testid="day-job"]' + task + ' .fold__head');
    const tap = await page.$eval(DASH + ' [data-testid="day-assign"]', (e) => getComputedStyle(e).backgroundColor);
    expect(data.dash.color && data.dash.art && data.dash.bg !== tap, 'вид на «Сегодня»: ' + JSON.stringify(data.dash));
    await page.click(DASH + ' [data-testid="day-assign"]');
    data.chip = await look('#screenDayNew [data-testid="day-title"][data-title^="Сбор урожая"] .job-mark');
    await page.click('.bottom-nav__item[data-nav-target="tasks"]');
    await page.waitForSelector('#tasksList [data-task-id="' + SEED.task_harvest + '"]');
    data.card = await look('#tasksList [data-task-id="' + SEED.task_harvest + '"]');
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"]');
    await page.waitForSelector('#matrixTitle .job-mark');
    data.head = await look('#matrixTitle .job-mark');
    for (const k of ['chip', 'card', 'head']) {
      expect(data[k].color === data.dash.color && data[k].art === data.dash.art && data[k].bg === data.dash.bg,
        'другой вид (' + k + '): ' + JSON.stringify([data.dash, data[k]]));
    }
  },

  // Доска #74: большой день — 6 работ, на одной 30 человек. «Записать часы» видна без прокрутки,
  // работа — одна строка, предупреждение о ставке видно и у свёрнутой.
  async day_busy(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const job = DASH + ' [data-testid="day-job"]';
    const big = job + '[data-job="' + SEED.task_harvest + '"]';
    await page.waitForSelector(big);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width: width, height: 640 });
      const seen = await page.evaluate((sel) => {
        const b = document.querySelector('#screenManagerDash [data-testid="day-hours"]').getBoundingClientRect();
        const nav = document.querySelector('#bottomNav').getBoundingClientRect();
        const jobs = Array.from(document.querySelectorAll(sel)).map((e) => e.getBoundingClientRect().height);
        return { bottom: b.bottom, nav: nav.top, left: b.left, jobs: jobs,
          wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      }, job);
      data['seen' + width] = seen;
      expect(seen.bottom <= seen.nav + 1 && seen.bottom > 400, 'кнопка часов не над вкладками: ' + JSON.stringify(seen));
      expect(seen.wide <= 0, 'прокрутка вбок на ' + width);
      expect(seen.jobs.length === 6 && seen.jobs.every((h) => h < 230), 'высота работ: ' + seen.jobs);
    }
    expect(await page.locator(job + ' [data-testid="day-row"]:visible').count() === 0, 'имена видны сразу');
    data.warn = norm(await text(page, big + ' [data-testid="day-job-warn"]'));
    expect(data.warn === 'нет ставки: Работников Константин 01', 'предупреждение: ' + data.warn);
    // Раскрытая работа остаётся раскрытой после часов человека и после экрана «Кто едет».
    await openJob(page, big);
    expect(await page.locator(big + ' [data-testid="day-row"]:visible').count() === 30, 'раскрыты не все');
    await page.click(big + ' [data-testid="day-row"][data-user="' + SEED.worker2.id + '"]');
    await page.click('.sheet [data-dh="6"]');
    await waitText(page, big + ' [data-user="' + SEED.worker2.id + '"]', '6 ч');
    expect(await page.locator(big + ' [data-testid="day-row"]:visible').count() === 30, 'после часов свернулась');
    await page.click(big + ' [data-testid="day-people"]');
    await page.waitForSelector('#screenDayPeople:not([hidden])');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForSelector(DASH + ':not([hidden])');
    expect(await page.locator(big + ' [data-testid="day-row"]:visible').count() === 30, 'после «Кто едет» свернулась');
    // Сообщение — над кнопкой часов, не поверх неё.
    const box = await page.evaluate(() => ['#toast', '#screenManagerDash [data-testid="day-hours"]']
      .map((q) => document.querySelector(q).getBoundingClientRect()).map((b) => [b.top, b.bottom]));
    data.box = box;
    expect(box[0][1] <= box[1][0], 'сообщение закрывает кнопку: ' + JSON.stringify(box));
  },

  // Доска #74: много людей не на работе — одной строкой; нажали, выбрали человека и работу.
  async day_off_many(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const off = DASH + ' [data-testid="day-off"]';
    const chip = off + ' [data-action="day-add-one"][data-user="' + SEED.off + '"]';
    await page.waitForSelector(off + ' [data-action="fold"]');
    expect(await page.locator(off + ' [data-action="day-add-one"]:visible').count() === 0, 'раскрыто сразу');
    await openJob(page, off);
    await page.click(chip);
    await page.click('.sheet [data-dj="' + SEED.task_harvest + '"]');
    await page.waitForSelector(chip, { state: 'detached' });
    data.left = await page.locator(off + ' [data-action="day-add-one"]:visible').count();
    expect(data.left === 5, 'после назначения видно: ' + data.left);
    await page.setViewportSize({ width: 320, height: 640 });
    // Ошибка с экрана работы ещё видна (держится 7 с), а человек уже на другом: кнопку внизу не закрывает.
    await page.click('.bottom-nav__item[data-nav-target="tasks"]');
    await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"]');
    await page.waitForSelector('#screenMatrix [data-action="mx-finish"]');
    await page.route(/\/api\//, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
    await page.click('#screenMatrix [data-action="mx-finish"]');
    await page.waitForSelector('#toast.toast--error:not([hidden])');
    const clear = async (name, button) => {
      await page.waitForSelector(button);
      data[name] = await page.evaluate((b) => ['#toast', b]
        .map((q) => document.querySelector(q).getBoundingClientRect()).map((r) => [r.top, r.bottom]), button);
      expect(data[name][0][1] > 0 && data[name][0][1] <= data[name][1][0],
        'сообщение закрывает кнопку (' + name + '): ' + JSON.stringify(data[name]));
    };
    await page.click('#screenMatrix [data-action="mx-enter-hours"]');
    await clear('hours', '.screen:not([hidden]) .he-sticky');
    await page.click('.bottom-nav__item[data-nav-target="manager-dash"]');
    await clear('today', DASH + ':not([hidden]) .day-sticky');
  },

  // Доска #74: на 320 px вкладки делят всю ширину без промежутков — иначе «Инвентарь» у работника шире
  // своей кнопки. Ширину самой подписи не меряем: шрифт на каждом компьютере свой.
  async tabs_fit_320(data) {
    for (const who of [SEED.manager, SEED.worker]) {
      const { page } = await openApp(who.tg_id);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.waitForSelector('.bottom-nav__item:visible');
      const tabs = await page.$$eval('.bottom-nav__item', (els) => els.filter((e) => e.offsetWidth)
        .map((e) => [e.innerText.trim(), e.getBoundingClientRect().width]));
      data[who.name] = tabs;
      expect(tabs.length === 4 && tabs.every((x) => x[1] >= 80), 'вкладки уже четверти экрана: ' + JSON.stringify(tabs));
    }
  },

  // Доска #74: без связи «Не работал(а)» и часы остальным — часов больше не ждут ни строка, ни кнопка.
  async day_absent_offline(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const job = DASH + ' [data-testid="day-job"][data-job="' + SEED.task_harvest + '"]';
    await openJob(page, job);
    await page.context().setOffline(true);
    await page.click(job + ' [data-user="' + SEED.worker3.id + '"]');
    await page.click('.sheet [data-testid="day-not-worked"]');
    await waitText(page, job + ' [data-testid="day-job-sum"]', '2 человека · нет часов');
    for (const w of [SEED.worker, SEED.worker2]) {
      await page.click(job + ' [data-user="' + w.id + '"]');
      await page.click('.sheet [data-dh="8"]');
      await waitText(page, job + ' [data-user="' + w.id + '"]', '8 ч');
    }
    data.sum = norm(await text(page, job + ' [data-testid="day-job-sum"]'));
    data.button = norm(await text(page, DASH + ' [data-testid="day-hours"]'));
    expect(data.sum === '2 человека · 16 ч', 'строка работы: ' + data.sum);
    expect(data.button === 'Изменить часы за сегодня', 'кнопка: ' + data.button);
    // Не работал никто — «часы записаны» не пишем: записывать было нечего.
    for (const w of [SEED.worker, SEED.worker2]) {
      await page.click(job + ' [data-user="' + w.id + '"]');
      await page.click('.sheet [data-testid="day-not-worked"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
    }
    await waitText(page, job + ' [data-testid="day-job-sum"]', '0 человек · нет часов');
    data.total = norm(await text(page, DASH + ' [data-testid="day-summary"]')).replace(/\s+/g, ' ');
    expect(data.total.endsWith('— нет часов'), 'итог дня: ' + data.total);
  },

  // Работа не закончена, но сегодня уже не идёт: вместо кнопки — почему.
  async day_job_not_today(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const card = DASH + ' [data-testid="day-past-job"]';
    await page.waitForSelector(card);
    data.state = norm(await text(page, card + ' [data-testid="day-state"]'));
    expect(data.state === 'Сегодня эта работа не идёт', 'строка: ' + data.state);
    expect(await page.locator(card + ' [data-testid="day-copy"]').count() === 0, '«туда же» у неидущей');
  },

  // Сегодняшнюю работу уже закончили: людей не меняют — и видно почему (доска #71).
  async day_today_done(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const job = DASH + ' [data-testid="day-job"][data-job="' + SEED.task_harvest + '"]';
    await page.waitForSelector(job);
    data.job = norm(await text(page, job)).replace(/\s+/g, ' ');
    expect(data.job.includes('нет часов Работа закончена'), 'сегодняшняя: ' + data.job);
    expect(await page.locator(job + ' [data-testid="day-people"]').count() === 0, '«Изменить людей» у законченной');
  },

  // «Да, закончили» — и на сегодняшней, и на вчерашней карточке это видно.
  async day_finish_marks_cards(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click(DASH + ' [data-testid="day-hours"]');
    await page.click('#screenDayHours [data-testid="day-all-hours"]');
    await page.waitForSelector('.sheet [data-testid="ask-yes"]');
    // День с сервера больше не читается: карточки должно отметить само приложение.
    await page.route(/\/api\/day(\?|$)/, (route) => route.fulfill({ status: 503, body: '{}' }));
    await page.click('.sheet [data-testid="ask-yes"]');
    await page.waitForSelector('.sheet', { state: 'detached' });
    await page.click('#screenDayHours [data-testid="day-hours-done"]');
    await waitText(page, DASH + ' [data-testid="day-past-job"]', 'Работа закончена');
    data.today = norm(await text(page, DASH + ' [data-testid="day-job"]')).replace(/\s+/g, ' ');
    expect(data.today.includes('Работа закончена'), 'сегодняшняя: ' + data.today);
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
    // доска #52: сегодняшние часы — спрашивает, закончили ли
    await page.waitForSelector('.sheet [data-testid="ask-no"]');
    // Сообщение ещё видно, но кнопки вопроса не закрывает; телефон завибрировал (доска #74).
    const over = await page.evaluate(() => {
      const a = document.querySelector('#toast').getBoundingClientRect();
      const b = document.querySelector('.sheet [data-testid="ask-yes"]').getBoundingClientRect();
      return { toast: [a.top, a.bottom], yes: [b.top, b.bottom],
        haptic: window.__tgCalls.filter((c) => c.name === 'haptic').map((c) => c.args[0]).join() };
    });
    data.over = over;
    expect(over.toast[1] > 0 && over.toast[1] <= over.yes[0], 'сообщение закрывает «Да, закончили»: ' + JSON.stringify(over));
    expect(over.haptic === 'success', 'вибрация: ' + over.haptic);
    await page.click('.sheet [data-testid="ask-no"]');
    // Касание доходит до кнопки под сообщением — «Готово» внизу экрана.
    const taps = await page.$eval('#toast', (e) => getComputedStyle(e).pointerEvents);
    expect(taps === 'none', 'сообщение перехватывает касания: ' + taps);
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
    await page.click('#screenDayHours [data-testid="day-hours-done"]');
    await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-summary"]');
    const total = norm(await text(page, DASH + ' [data-testid="day-hours-total"]'));
    const again = norm(await text(page, DASH + ' [data-testid="day-hours"]'));
    Object.assign(data, { total, again });
    expect(total === '22 ч', 'итог: ' + total);
    expect(again === 'Изменить часы за сегодня', 'кнопка после записи: ' + again);
    await assignOnTop(page);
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

  // «Не работал(а)»: человек уходит с работы в «Не на работе»; оттуда — на другую работу:
  // экран назначения, где отмечен только он.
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
    await page.click('.sheet [data-dj=""]');
    await page.waitForSelector('#screenDayNew:not([hidden]) [data-testid="day-field"]');
    data.on = await page.$$eval('#screenDayNew [data-testid="day-check"].is-on b', (els) => els.map((e) => e.innerText).join());
    expect(data.on === 'Иван Петров', 'отмечены: ' + data.on);
    await page.click('#screenDayNew [data-testid="day-title"][data-title=""]');
    await page.fill('#dnTitle', 'полив');
    await page.click('#screenDayNew [data-testid="day-field"]:has-text("Поле 2")');
    await page.click('#screenDayNew [data-testid="day-new-ok"]');
    await page.waitForSelector(DASH + ' [data-testid="day-job"][data-job="' + SEED.task_water + '"]', { timeout: 6000 });
    data.water = await rows(page, DASH + ' [data-testid="day-job"][data-job="' + SEED.task_water + '"]');
    expect(JSON.stringify(data.water) === '["Иван Петров нет часов"]', 'на «Поливе»: ' + JSON.stringify(data.water));
    expect(await page.locator(DASH + ' [data-testid="day-off"]').count() === 0, '«Не на работе» осталось');
  },

  // Испанский: те же экраны без русских слов (кроме имён из данных).
  async day_lang_es(data) {
    const { page } = await openApp(SEED.manager.tg_id, { lang: 'es' });
    await page.click(DASH + ' [data-lang="es"]');
    await waitText(page, DASH, 'Asignar trabajo');
    const t1 = norm(await text(page, DASH));
    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.waitForSelector('#screenDayNew:not([hidden]) [data-testid="day-field"]');
    const t2 = norm(await text(page, '#screenDayNew'));
    Object.assign(data, { t1, t2 });
    const strip = (s) => s.replace(/Иван Петров|Олег Иванов|Пётр Сидоров|Анна Руководитель|Сбор урожая — томаты|Полив|Поле 1 \(север\)|Поле 2|Ферма Солнечная/g, '');
    expect(!/[а-яё]/i.test(strip(t1)), 'русские слова на «Hoy»: ' + strip(t1));
    expect(!/[а-яё]/i.test(strip(t2)), 'русские слова на «Trabajo de hoy»: ' + strip(t2));
    expect(t1.includes('Hoy al mismo sitio'), '«туда же»: ' + t1);
    expect(t2.includes('Todos: 3 personas'), '«todos»: ' + t2);
  },
});
