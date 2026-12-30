// Доска #57: «Назначить работу» одним экраном, несколько полей за день, новое поле и
// заказчик тут же, часы по полям в одном окошке. Подключаются из scenarios.js; данные
// перед сценарием готовит pytest (tests/test_browser.py, раздел «Доска #57»).
'use strict';
const path = require('path');
const { openApp, text, norm, expect, openJob } = require('./harness');

const DASH = '#screenManagerDash';
const NEW = '#screenDayNew';
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNsaGj4DwAFhAKB+Xhn2QAAAABJRU5ErkJggg==', 'base64');

module.exports = (SEED) => {
  const flat = async (page, sel) => (await text(page, sel)).replace(/\s+/g, ' ');
  const field = (name) => NEW + ' [data-testid="day-field"]:has-text("' + name + '")';
  const person = (who, box) => (box || NEW) + ' [data-testid="day-check"][data-user="' + SEED[who].id + '"]';
  const on = async (page, sel) => (await page.getAttribute(sel, 'aria-checked')) === 'true';
  const okText = (page) => flat(page, NEW + ' [data-testid="day-new-ok"]');
  // Картинки для просмотра глазами: SHOTS=<папка>
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
  };
  const noScroll = async (page, where) => {
    const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
      ...Array.from(document.querySelectorAll('.sheet')).map((e) => e.scrollWidth)) - innerWidth);
    expect(wide <= 0, where + ': шире экрана на ' + wide);
  };
  async function openNew(page) {
    await page.click(DASH + ' [data-testid="day-assign"]');
    await page.waitForSelector(NEW + ':not([hidden]) [data-testid="day-field"]');
  }
  async function send(page, jobs) {
    await page.click(NEW + ' [data-testid="day-new-ok"]');
    await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n,
      [DASH + ':not([hidden]) [data-testid="day-job"]', jobs], { timeout: 6000 });
  }
  const splitRow = (group, id) => '.sheet [data-testid="split-group"]:nth-child(' + group +
    ') [data-testid="split-field"][data-job="' + id + '"]';
  const hoursOf = (page, group, id) => text(page, splitRow(group, id) + ' output');
  async function openSplit(page) {
    await page.click(DASH + ' [data-testid="day-hours"]');
    await page.waitForSelector('.sheet [data-testid="day-split"]');
  }

  return {
    // pytest: вчера трое на «Сборе урожая» (Поле 1). Утро: всё уже отмечено, выбрать осталось
    // поле. Второе поле — той же кнопкой, люди — с первого. Потом сняли Ивана со второго.
    async f57_morning(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openNew(page);
      data.first = await flat(page, NEW);
      expect(await page.getAttribute(NEW + ' [data-testid="day-title"]', 'aria-pressed') === 'true' &&
        (await text(page, NEW + ' [data-testid="day-title"]')).startsWith('Сбор урожая'), 'последняя работа не выбрана');
      expect(data.first.includes('отмечены те, кто был вчера'), 'не сказано, кто отмечен: ' + data.first);
      expect(await on(page, NEW + ' [data-testid="day-all"]'), 'вчерашние не отмечены');
      const fields = await page.$$eval(NEW + ' [data-testid="day-field"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
      data.fields = fields;
      expect(fields[0] === 'Поле 1 (север) заказчик: Ферма Солнечная', 'первое поле: ' + fields[0]);
      expect(await okText(page) === 'Выберите поле' &&
        await page.isDisabled(NEW + ' [data-testid="day-new-ok"]'), 'без поля: ' + await okText(page));
      await page.click(field('Поле 1'));
      expect(await okText(page) === 'Назначить: 3 человека', 'кнопка: ' + await okText(page));
      const box = await page.$eval(NEW + ' [data-testid="day-new-ok"]', (e) => ({
        bottom: e.getBoundingClientRect().bottom,
        nav: document.getElementById('bottomNav').getBoundingClientRect().top }));
      expect(box.bottom <= box.nav, 'кнопка не на виду: ' + JSON.stringify(box));
      await shot(page, '1-new');
      await send(page, 1);
      data.toast = norm(await text(page, '#toast'));
      expect(data.toast === '3 человека на «Поле 1 (север)»', 'тост: ' + data.toast);

      await openNew(page);
      data.second = await flat(page, NEW);
      expect(data.second.includes('отмечены те, кто на «Поле 1 (север)»') &&
        data.second.includes('сегодня ещё: Поле 1 (север)'), 'второе поле: ' + data.second);
      await page.click(field('Поле 2'));
      await send(page, 2);
      const cards = await page.$$eval(DASH + ' [data-testid="day-job"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
      data.cards = cards;
      expect(cards[0].includes('Поле 1') && cards[1].includes('Поле 2') &&
        cards.every((c) => c.startsWith('Сбор урожая — томаты') && c.includes('3 человека · нет часов')), 'карточки: ' + cards);
      expect(await text(page, DASH + ' [data-testid="day-at-work"]') === '3 из 3', 'на работе не 3 из 3');
      await shot(page, '2-today');

      const second = DASH + ' [data-testid="day-job"]:has-text("Поле 2")';
      await openJob(page, second);
      expect((await text(page, second)).includes('Иван Петров'), 'люди второй работы не раскрылись');
      await page.click(second + ' [data-testid="day-people"]');
      await page.waitForSelector('#screenDayPeople:not([hidden])');
      await page.click(person('worker3', '#screenDayPeople'));
      await page.click('#screenDayPeople [data-testid="day-assign-ok"]');
      await page.waitForFunction((s) => {
        const e = document.querySelectorAll(s)[1];
        return e && !e.textContent.includes('Иван Петров');
      }, DASH + ':not([hidden]) [data-testid="day-job"]');
      expect((await page.locator(DASH + ' [data-testid="day-job"]').first().textContent()).includes('Иван Петров'), 'Ивана сняли и с первого поля');
    },

    // pytest: Пётр и Олег на двух полях, Иван только на «Поливе». Одно окошко на всё.
    async f57_window(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.setViewportSize({ width: 320, height: 700 });
      const [a, b] = [SEED.task_harvest, SEED.task_water];
      await openSplit(page);
      const groups = await page.$$eval('.sheet .split__who', (els) => els.map((e) => e.innerText));
      data.groups = groups;
      expect(groups.join('|') === 'Олег Иванов, Пётр Сидоров|Иван Петров', 'группы: ' + groups);
      expect([await hoursOf(page, 1, a), await hoursOf(page, 1, b), await hoursOf(page, 2, b)].join() === '4 ч,4 ч,8 ч',
        'предложено: ' + await flat(page, '.sheet'));
      await noScroll(page, 'окошко');
      for (let i = 0; i < 2; i++) {
        await page.click(splitRow(1, a) + ' [data-delta="0.5"]');
        await page.click(splitRow(1, b) + ' [data-delta="-0.5"]');
      }
      await page.click(splitRow(1, a) + ' [data-delta="0.5"]');
      data.sum = await flat(page, '.sheet [data-testid="split-sum"]');
      expect(data.sum === 'Всего за день: 8,5 ч', 'сумма: ' + data.sum);
      await shot(page, '3-window');
      await page.click('.sheet [data-testid="split-save"]');
      // часы у всех на всех полях — сразу один вопрос о двух полях
      await page.waitForSelector('.sheet [data-testid="ask-sheet"]', { timeout: 6000 });
      data.ask = await flat(page, '.sheet');
      expect(data.ask.startsWith('Какие поля закончили?') && data.ask.includes('Поле 1 (север) Сбор урожая — томаты'),
        'вопрос: ' + data.ask);
      await shot(page, '4-ask');
      await page.click('.sheet [data-testid="ask-no"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
      data.total = await flat(page, DASH + ' [data-testid="day-summary"]');
      expect(data.total === '3 из 3 на работе 25 ч часы записаны', 'плитки: ' + data.total);
      // одному — отдельно; остальных это не трогает
      await openJob(page, DASH + ' [data-testid="day-job"][data-job="' + a + '"]');
      const petr = DASH + ' [data-testid="day-job"][data-job="' + a + '"] [data-user="' + SEED.worker.id + '"]';
      expect((await flat(page, petr)).includes('всего за день: 8,5 ч'), 'нет суммы дня: ' + await flat(page, petr));
      await page.click(petr);
      expect((await text(page, '.sheet [data-testid="day-not-worked"]')) === 'На этом поле не был(а)', 'кнопка в шторке');
      await page.click('.sheet [data-dh="2"]');
      await page.waitForFunction((s) => /день: 5\s/.test(document.querySelector(s).innerText), petr);
      // работа снова записана — снова спросят, закончили ли её поле
      await page.waitForTimeout(700);
      if (await page.locator('.sheet [data-testid="ask-no"]').count()) await page.click('.sheet [data-testid="ask-no"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
      await openSplit(page);
      data.after = await flat(page, '.sheet');
      expect(data.after.includes('2 ч записано отдельно'), 'отдельные часы: ' + data.after);
      await page.click('.sheet [data-testid="split-save"]'); // ничего не меняли — ничего не шлёт
      await page.waitForSelector('.sheet [data-testid="day-split"]', { state: 'detached' });
    },

    // pytest: Пётр и Олег на двух полях, Иван только на «Поливе». Часы уже есть, день почти
    // полный: одно поле меньше, другое больше. На «Поливе» не был никто из первой пары — 0 ч.
    async f57_window_edit(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const [a, b] = [SEED.task_harvest, SEED.task_water];
      await openSplit(page);
      data.before = [await hoursOf(page, 1, a), await hoursOf(page, 1, b)];
      expect(data.before.join() === '20 ч,4 ч', 'записанное: ' + data.before);
      expect(await page.isDisabled(splitRow(1, a) + ' [data-delta="0.5"]'), 'можно больше 24 ч');
      for (let i = 0; i < 4; i++) await page.click(splitRow(1, a) + ' [data-delta="-0.5"]');
      for (let i = 0; i < 4; i++) await page.click(splitRow(1, b) + ' [data-delta="0.5"]');
      for (let i = 0; i < 16; i++) await page.click(splitRow(2, b) + ' [data-delta="-0.5"]');
      await page.click('.sheet [data-testid="split-save"]');
      await page.waitForSelector('.sheet [data-testid="day-split"]', { state: 'detached' });
      await page.waitForSelector(DASH + ' [data-testid="day-off"]');
      data.summary = await flat(page, DASH + ' [data-testid="day-summary"]');
      expect(data.summary === '2 из 3 на работе 48 ч часы записаны', 'плитки: ' + data.summary);
    },

    // pytest: у Петра и Олега уже 8 ч на первом поле, на второе их поставили потом. Нетронутое
    // окошко никого со второго поля не снимает; 0 ч, поставленный кнопкой, — снимает.
    async f57_window_zero(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const [a, b] = [SEED.task_harvest, SEED.task_water];
      await openSplit(page);
      data.shown = [await hoursOf(page, 1, a), await hoursOf(page, 1, b)];
      expect(data.shown.join() === '8 ч,—', 'предложено: ' + data.shown);
      await page.click('.sheet [data-testid="split-save"]');
      await page.waitForSelector('.sheet [data-testid="day-split"]', { state: 'detached' });
      await page.waitForFunction((s) => document.querySelector(s).innerText.includes('24'), DASH + ' [data-testid="day-hours-total"]');
      const water = () => page.locator(DASH + ' [data-testid="day-job"][data-job="' + b + '"] [data-testid="day-row"]').count();
      expect(await water() === 3, 'людей сняли с поля без спроса: ' + await water());
      const main = await text(page, DASH + ' [data-testid="day-hours"]');
      expect(main === 'Записать часы за сегодня', 'о втором поле больше не напоминает: ' + main);
      await page.waitForTimeout(700);
      if (await page.locator('.sheet').count()) await page.click('.sheet [data-testid="ask-no"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
      await openSplit(page);
      await page.click(splitRow(1, b) + ' [data-delta="-0.5"]');
      expect(await hoursOf(page, 1, b) === '0 ч', 'ноль: ' + await hoursOf(page, 1, b));
      await page.click('.sheet [data-testid="split-save"]');
      await page.waitForFunction((s) => document.querySelectorAll(s).length === 1,
        DASH + ' [data-testid="day-job"][data-job="' + b + '"] [data-testid="day-row"]');
    },

    // Одно поле сервер не принял, другое ждёт связи: сказано и о том, и о другом.
    async f57_window_mixed(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openSplit(page);
      await page.route('**/day/hours', (r) => (r.request().postDataJSON().task_id === SEED.task_harvest
        ? r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'Часы уже поменяли' }) })
        : r.abort('failed')));
      await page.click('.sheet [data-testid="split-save"]');
      await page.waitForSelector('#outboxBar:not([hidden])', { timeout: 8000 });
      await page.waitForFunction(() => document.getElementById('toastRoot').innerText.trim());
      data.toast = await flat(page, '#toast');
      expect(data.toast.includes('Сбор урожая — томаты · Поле 1 (север): Часы уже поменяли'), 'отказ потерян: ' + data.toast);
    },

    // Без связи окошко кладёт всё в телефон, потом уходит само; повтора нет.
    async f57_window_offline(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openSplit(page);
      await page.context().setOffline(true);
      await page.click('.sheet [data-testid="split-save"]');
      await page.waitForSelector('#outboxBar:not([hidden])', { timeout: 8000 });
      data.bar = await flat(page, '#outboxBar');
      data.total = await flat(page, DASH + ' [data-testid="day-summary"]');
      expect(data.total.includes('24 ч часы записаны'), 'без связи не видно записанного: ' + data.total);
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#outboxBar', { state: 'hidden', timeout: 10000 });
      await page.waitForFunction((s) => !document.querySelector(s + ' [data-testid="day-pending"]'), DASH);
      // После отправки экран перерисовывается: у уже заменённого элемента innerText без пробелов.
      // Поэтому ищем и читаем одним шагом внутри страницы, пока не появится нужное.
      const summary = DASH + ' [data-testid="day-summary"]';
      const seen = await page.waitForFunction((s) => {
        const el = document.querySelector(s);
        const now = el ? el.innerText.replace(/\s+/g, ' ') : '';
        return now.includes('24 ч часы записаны') && now;
      }, summary, { timeout: 10000 }).catch(() => null);
      data.sent = seen ? await seen.jsonValue() : await flat(page, summary);
      expect(data.sent.includes('24 ч часы записаны'), 'после связи: ' + data.sent);
    },

    // Новое поле и новый заказчик, не уходя с экрана: выбранное остаётся.
    async f57_new_field(data) {
      const { page } = await openApp(SEED.manager.tg_id, {
        beforeGoto: async (p, ctx) => {
          await ctx.route('https://www.ign.es/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: TILE }));
          await ctx.route('**/api/geo/**', (r) => r.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ place: 'Alzira (Valencia)', crop: 'citrus', failed: false }) }));
          await ctx.grantPermissions(['geolocation']);
          await ctx.setGeolocation({ latitude: 39.162178, longitude: -0.387316, accuracy: 10 });
        },
      });
      await openNew(page);
      await page.click(NEW + ' [data-testid="day-title"][data-title=""]');
      await page.fill('#dnTitle', 'Обрезка');
      await page.click(person('worker3'));
      const open = () => page.click(NEW + ' [data-testid="day-field-new"]');
      const err = async (part) => {
        await page.waitForSelector('#nfError:not([hidden])');
        expect((await text(page, '#nfError')).includes(part), 'ошибка: ' + await text(page, '#nfError'));
      };
      await open();
      await page.click('#nfDone');
      await err('Напишите название поля');
      // такое поле уже есть — второе не заводится, а берётся в одно касание
      await page.fill('#nfName', 'поле 2');
      await page.click('.sheet [data-nf-client]:has-text("Ферма Солнечная")');
      await page.click('#nfDone');
      await err('уже есть такое поле');
      await page.click('.sheet [data-nf-take]:has-text("Поле 2 · Ферма Солнечная")');
      await page.waitForSelector('.sheet', { state: 'detached' });
      expect(await on(page, field('Поле 2')), 'имеющееся поле не выбрано');

      await open();
      await page.fill('#nfName', 'Участок за мостом');
      await page.click('.sheet [data-nf-client=""]');
      await page.fill('#nfClientName', 'ферма солнечная');
      await page.click('#nfDone');
      await err('Такой заказчик уже есть');
      await page.fill('#nfClientName', 'Хосе Мартинес');
      await page.fill('#nfClientNotes', 'платит в пятницу');
      await page.fill('#nfNote', 'ворота слева');
      await noScroll(page, 'новое поле');
      await shot(page, '5-field');
      // карта: поле сначала сохраняется само
      await page.click('.sheet [data-nf="map"]');
      await page.waitForSelector('#fmapMap.leaflet-container', { timeout: 6000 });
      await page.click('[data-map="here"]');
      await page.waitForFunction(() => document.querySelector('#fmapText').value.includes('Alzira') &&
        !document.querySelector('#fmapSave').disabled, null, { timeout: 6000 });
      await page.click('#fmapSave');
      await page.waitForFunction(() => /Alzira/.test((document.querySelector('#nfPlace') || {}).innerText || ''), null, { timeout: 6000 });
      expect(await page.inputValue('#nfNote') === 'ворота слева', 'набранное пропало после карты');
      expect(await page.locator('.sheet [data-action="voice-rec"]').count() === 1, 'нет записи голосового');
      await page.fill('#nfNote', 'ворота справа');
      await shot(page, '6-field-placed');
      await page.click('#nfDone');
      await page.waitForSelector('.sheet', { state: 'detached' });
      data.back = [await page.inputValue('#dnTitle'), await on(page, field('Участок за мостом')), await okText(page)];
      expect(data.back.join() === 'Обрезка,true,Назначить: 2 человека', 'выбранное потерялось: ' + data.back);
      await shot(page, '7-back');
      await send(page, 1);
      data.card = await flat(page, DASH + ' [data-testid="day-job"]');
      expect(data.card.startsWith('Обрезка Участок за мостом · Хосе Мартинес'), 'карточка: ' + data.card);
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.waitForSelector('#clientsList [data-client-id]:has-text("Участок за мостом")');
    },

    // Доска #75: заказчиков много — сначала пять, остальные по «Показать всех».
    async f75_clients_all() {
      const { page } = await openApp(SEED.manager.tg_id);
      await openNew(page);
      await page.click(NEW + ' [data-testid="day-field-new"]');
      const chips = page.locator('.sheet [data-nf-client]:not([data-nf-client=""])');
      const all = '.sheet [data-testid="nf-clients-all"]';
      await page.waitForSelector(all);
      expect(await chips.count() === 5, 'не пять заказчиков: ' + await chips.count());
      // у чьих полей недавно работали — среди пяти, хоть по алфавиту и последний
      expect((await text(page, '.sheet #nfClient')).includes('Ферма Солнечная'), 'нет недавнего заказчика');
      expect((await text(page, all)).includes('14'), 'кнопка: ' + await text(page, all));
      await page.click(all);
      expect(await chips.count() === 14, 'показаны не все: ' + await chips.count());
      expect(await page.locator(all).count() === 0, 'кнопка осталась');
    },

    // Ответ о новом поле потерялся: «Готово» ещё раз — поле одно. И двойное нажатие тоже.
    async f57_field_retry(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openNew(page);
      await page.click(NEW + ' [data-testid="day-field-new"]');
      await page.fill('#nfName', 'Нижний сад');
      await page.click('.sheet [data-nf-client=""]');
      await page.fill('#nfClientName', 'Клиент Б');
      await page.route('**/locations', async (r) => {
        if (r.request().method() !== 'POST') return r.continue();
        await r.fetch();
        return r.abort('failed');
      });
      await page.click('#nfDone');
      await page.waitForSelector('#nfError:not([hidden])', { timeout: 8000 });
      await page.unroute('**/locations');
      await page.locator('#nfDone').scrollIntoViewIfNeeded();
      // Пока сохраняется, «Готово» не сдвигается: иначе второе касание попадёт на «Закрыть».
      await page.evaluate(() => {
        const top = () => document.querySelector('#nfDone').getBoundingClientRect().top;
        window.__top = [top()];
        document.addEventListener('submit', () => window.__top.push(top()), { once: true });
      });
      await page.dblclick('#nfDone');
      await page.waitForSelector('.sheet', { state: 'detached', timeout: 8000 });
      data.top = await page.evaluate(() => window.__top);
      expect(data.top.length === 2 && data.top[0] === data.top[1], '«Готово» сдвинулось: ' + data.top);
      data.on = await on(page, field('Нижний сад'));
      expect(data.on, 'новое поле не выбрано');
      expect(await page.locator(field('Нижний сад')).count() === 1, 'поле в списке дважды');
      await page.click(NEW + ' [data-testid="day-new-ok"]', { clickCount: 2 });
      await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-job"]');
    },

    // pytest: вчера выходной, позавчера трое на «Сборе урожая». Поле предлагают, люди отмечены.
    async f57_after_day_off(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      data.again = await flat(page, DASH + ' [data-testid="day-yesterday"]');
      const head = await flat(page, DASH + ' .day-yhead');
      expect(head.startsWith('Последний рабочий день') && (await flat(page, DASH + ' [data-testid="day-y-nobody"]')) === 'Вчера никто не работал.' &&
        data.again.includes('Сбор урожая — томаты Поле 1 (север)') &&
        ['Иван Петров', 'Олег Иванов', 'Пётр Сидоров'].every((n) => data.again.includes(n)),
        'карточка: ' + head + ' / ' + data.again);
      const row = DASH + ' [data-testid="day-yesterday"] [data-user="' + SEED.worker2.id + '"]';
      await page.click(row);
      await page.click('.sheet [data-dh="6"]');
      await page.waitForFunction((s) => /6\sч/.test(document.querySelector(s).innerText), row, { timeout: 6000 });
      data.fixed = await flat(page, DASH + ' .day-yhead');
      expect(data.fixed.includes('21 ч'), 'итог после правки: ' + data.fixed);
      await openNew(page);
      data.form = await flat(page, NEW);
      expect(/отмечены те, кто был \d/.test(data.form) && await on(page, NEW + ' [data-testid="day-all"]'),
        'люди не отмечены: ' + data.form);
      await page.click('.bottom-nav__item[data-nav-target="manager-dash"]');
      await page.click(DASH + ' [data-testid="day-copy"]');
      await page.waitForSelector(DASH + ' [data-testid="day-job"]');
      // Без связи: правка на карточке того дня видна сразу — и на ней, и в шапке.
      await page.context().setOffline(true);
      await page.click(DASH + ' [data-testid="day-yesterday"] [data-user="' + SEED.worker3.id + '"]');
      await page.click('.sheet [data-testid="day-not-worked"]');
      await page.waitForFunction((s) => document.querySelector(s).innerText.includes('2 человека'),
        DASH + ' .day-yhead', { timeout: 6000 });
      data.offline = [await flat(page, DASH + ' .day-yhead'), await flat(page, DASH + ' [data-testid="day-past-job"]')];
      expect(data.offline[0].includes('2 человека · 14 ч') && data.offline[1].includes('2 человека · 14 ч'),
        'без связи: ' + JSON.stringify(data.offline));
      await page.context().setOffline(false);
      await page.waitForSelector('#outboxBar', { state: 'hidden', timeout: 15000 });
    },

    // Экран задания (Задания): второй день на поле — «Кто едет сегодня»; снять всех.
    async f57_task_people(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      const open = async () => {
        await page.click('.bottom-nav__item[data-nav-target="tasks"]');
        await page.click('#tasksList [data-task-id="' + SEED.task_harvest + '"] .card-title');
        await page.click('#screenMatrix [data-action="mx-people"]');
        await page.waitForSelector('#screenDayPeople:not([hidden]) [data-testid="day-all"]');
      };
      const ok = '#screenDayPeople [data-testid="day-assign-ok"]';
      await open();
      expect(await text(page, ok) === 'Назначить: 3 человека', 'вчерашние не отмечены: ' + await text(page, ok));
      await page.click('#screenDayPeople [data-testid="day-all"]');
      expect(await page.isDisabled(ok), 'можно назначить никого');
      await page.click('#screenDayPeople [data-testid="day-all"]');
      await page.click(ok);
      await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-job"]');
      await open();
      await page.click('#screenDayPeople [data-testid="day-all"]');
      data.off = await text(page, ok);
      expect(data.off === 'Снять всех с этой работы', 'кнопка: ' + data.off);
      await page.click(ok);
      await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-empty"]');
    },

    // pytest: Пётр сегодня на двух полях, у обоих есть точка. Видит оба, у каждого карта.
    async f57_worker(data) {
      const { page } = await openApp(SEED.worker.tg_id);
      data.today = await flat(page, '#todayBody');
      expect(data.today.includes('Поле 1 (север)') && data.today.includes('Поле 2'), 'не все поля: ' + data.today);
      expect(await page.locator('#todayBody [data-action="open-map"]').count() === 2, 'карт не две');
      await shot(page, '8-worker');
    },
  };
};
