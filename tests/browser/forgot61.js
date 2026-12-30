// Доска #61: забытые часы на «Сегодня», пока их не запишут; «Часы уже записаны» — только
// когда они есть у всех. Подключаются из scenarios.js; данные перед сценарием готовит
// pytest (tests/test_browser.py, раздел «Доска #61»).
'use strict';
const path = require('path');
const { openApp, openHoursScreen, text, norm, expect, openJob } = require('./harness');

const DASH = '#screenManagerDash';
const HOURS = '#screenDayHours';
const ASK = '.sheet [data-testid="ask-sheet"]';
const LATE = DASH + ' [data-testid="day-late-day"]';

module.exports = (SEED) => {
  const flat = async (page, sel) => (await text(page, sel)).replace(/\s+/g, ' ');
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
  };
  const noScroll = async (page, where) => {
    const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
      ...Array.from(document.querySelectorAll('.sheet')).map((e) => e.scrollWidth)) - innerWidth);
    expect(wide <= 0, where + ': шире экрана на ' + wide);
  };
  const lateDays = (page) => page.$$eval(LATE, (els) =>
    els.map((e) => ({ date: e.getAttribute('data-date'), text: e.innerText.replace(/\s+/g, ' ').trim() })));
  const row = (id, who) => HOURS + ' [data-testid="day-hours-job"][data-job="' + id + '"] [data-user="' + SEED[who].id + '"]';
  const open = async (page, date) => {
    await page.click(LATE + '[data-date="' + date + '"] [data-testid="day-late-go"]');
    await page.waitForSelector(HOURS + ':not([hidden]) [data-testid="day-hours-job"]');
  };
  const filled = (page) => page.waitForFunction((s) => {
    const rows = document.querySelectorAll(s + ' [data-testid="day-row"]');
    return rows.length && Array.from(rows).every((r) => !r.querySelector('.pill--empty'));
  }, HOURS, { timeout: 6000 });
  const done = async (page) => {
    await page.click(HOURS + ' [data-testid="day-hours-done"]');
    await page.waitForSelector(DASH + ':not([hidden])');
  };

  return {
    // pytest: SEED.late — дни без часов, свежие первыми; в первом два поля, дальше по одному.
    async f61_late(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.waitForSelector(LATE);
      const [several, single] = SEED.late;
      data.days = await lateDays(page);
      await shot(page, '1-late');
      expect(data.days.map((d) => d.date).join() === SEED.late.slice(0, 3).join(), 'дни: ' + JSON.stringify(data.days));
      expect(data.days[0].text.includes('Сбор урожая — томаты · Поле 1 (север): нет часов, 2 человека') &&
        data.days[0].text.includes('Полив · Поле 2: нет часов, 1 человек'), 'два поля: ' + data.days[0].text);
      expect(await page.locator(DASH + ' [data-testid="ask-card"]').count() === 0, 'предлагает закрыть работу с людьми без часов');
      // Сегодняшнее — выше забытого, забытое — выше «Вчера» (доска #71).
      const y = (sel) => page.$eval(DASH + ' ' + sel, (e) => e.getBoundingClientRect().top);
      expect(await y('[data-testid="day-assign"]') < await y('[data-testid="day-late"]') &&
        await y('[data-testid="day-empty"]') < await y('[data-testid="day-late"]'), 'забытое закрыло сегодняшнее');
      expect(await y('[data-testid="day-late"]') < await y('[data-testid="day-yesterday"]'), 'забытое под «Вчера»');
      expect(await flat(page, DASH + ' [data-testid="day-late-all"]') === 'Показать ещё 2 дня', 'сколько ещё');
      await page.click(DASH + ' [data-testid="day-late-all"]');
      expect((await lateDays(page)).length === 5, 'не все дни');

      // Два поля: Олега на «Сборе» не было, остальное — окошком.
      await open(page, several);
      await shot(page, '2-several');
      await noScroll(page, 'прошлый день');
      expect(await text(page, HOURS + ' h2') === 'Часы за прошлый день', 'заголовок');
      await page.click(row(SEED.task_harvest, 'worker2'));
      data.person = await flat(page, '.sheet');
      expect(!/Сегодня|Вчера/.test(data.person), 'шторка: ' + data.person);
      await page.click('.sheet [data-testid="day-not-worked"]');
      await page.waitForSelector(row(SEED.task_harvest, 'worker2'), { state: 'detached' });
      await page.click(HOURS + ' [data-testid="day-split-open"]');
      await page.waitForSelector('.sheet [data-testid="day-split"]');
      await page.click('.sheet [data-testid="split-save"]');
      await filled(page);
      await done(page);
      expect(!(await lateDays(page)).some((d) => d.date === several), 'записанный день остался');

      // Одно поле: всем одной кнопкой, назад — кнопкой Telegram.
      await open(page, single);
      await page.click(HOURS + ' [data-testid="day-all-hours"]');
      await filled(page);
      await page.evaluate(() => window.__tgPress('BackButton'));
      await page.waitForSelector(DASH + ':not([hidden]) [data-testid="day-late"]');
      data.left = await lateDays(page);
      expect(data.left.map((d) => d.date).join() === SEED.late.slice(2).join(), 'остались: ' + JSON.stringify(data.left));
      expect(await page.locator('.sheet').count() === 0, 'лишний вопрос о старом дне');
    },

    // pytest: вчера трое на «Сборе урожая» без часов. Без связи: записанное в телефоне — не забытое.
    async f61_late_offline(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.waitForSelector(LATE);
      data.day = await flat(page, LATE);
      expect(data.day.startsWith('Вчера,') && data.day.includes('нет часов, 3 человека'), 'вчера: ' + data.day);
      await page.context().setOffline(true);
      await open(page, SEED.yesterday);
      await page.click(HOURS + ' [data-testid="day-all-hours"]');
      await filled(page);
      await done(page);
      expect(await page.locator(LATE).count() === 0, 'ждёт отправки, а названо забытым');
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#outboxBar', { state: 'hidden', timeout: 10000 });
      expect(await page.locator(LATE).count() === 0, 'после отправки снова забыто');
    },

    // pytest: все трое на «Сборе урожая». Часы одному — «Часы записаны не всем» и у кого нет.
    async f61_ask(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click(DASH + ' [data-testid="day-hours"]');
      await page.click(row(SEED.task_harvest, 'worker'));
      await page.click('.sheet [data-dh="8"]');
      await page.waitForSelector('.sheet', { state: 'detached' });
      await done(page);
      await page.waitForSelector(ASK);
      data.first = await flat(page, ASK);
      await shot(page, '3-ask');
      expect(data.first.includes('Часы записаны не всем.') && !data.first.includes('Часы уже записаны') &&
        data.first.includes('Нет часов: Олег Иванов, Иван Петров'), 'вопрос: ' + data.first);
      await page.click(ASK + ' [data-testid="ask-write"]');
      await page.waitForSelector(HOURS + ':not([hidden]) [data-testid="day-all-hours"]');
      await page.click(HOURS + ' [data-testid="day-all-hours"]');
      await page.waitForSelector(ASK);
      data.second = await flat(page, ASK);
      expect(data.second.includes('Часы уже записаны.') && !data.second.includes('Нет часов') &&
        await page.locator(ASK + ' [data-testid="ask-write"]').count() === 0, 'всем записано: ' + data.second);
    },

    // pytest: сегодня Пётр и Олег; четыре дня назад там был Иван: часов нет, ставки нет, уже отключён.
    // Сегодня записали всем, но закрыть работу, не сказав об Иване, не предлагаем.
    async f61_ask_older(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click(DASH + ' [data-testid="day-hours"]');
      await page.click(HOURS + ' [data-testid="day-all-hours"]');
      await page.waitForSelector(ASK);
      data.sheet = await flat(page, ASK);
      expect(data.sheet.includes('Часы записаны не всем.') && /Нет часов за \d+ \S+: Иван Петров/.test(data.sheet) &&
        !data.sheet.includes('Олег'), 'вопрос: ' + data.sheet);
      await page.click(ASK + ' [data-testid="ask-write"]');
      await page.waitForFunction((s) => document.querySelector(s).innerText === 'Часы за прошлый день', HOURS + ' h2');
      data.row = await flat(page, row(SEED.task_harvest, 'worker3'));
      expect(data.row.includes('нет ставки'), 'не сказано, что ставки нет: ' + data.row);
      await page.click(HOURS + ' [data-testid="day-all-hours"]');
      await filled(page);
      await done(page);
      expect(await page.locator(LATE).count() === 0, 'записанный день остался');
    },

    // pytest: на двух полях; Петру записали на обоих, Олегу — ни на одном.
    async f61_ask_fields(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      for (const id of [SEED.task_harvest, SEED.task_water]) {
        const mine = DASH + ' [data-testid="day-job"][data-job="' + id + '"] [data-user="' + SEED.worker.id + '"]';
        await openJob(page, DASH + ' [data-testid="day-job"][data-job="' + id + '"]');
        await page.click(mine);
        await page.click('.sheet [data-dh="4"]');
        await page.waitForFunction((s) => !document.querySelector(s + ' .pill--empty'), mine);
      }
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await page.waitForSelector(ASK);
      data.sheet = await flat(page, ASK);
      await shot(page, '4-ask-fields');
      await noScroll(page, 'вопрос');
      const missing = await page.$$eval(ASK + ' [data-testid="ask-missing"]', (els) => els.map((e) => e.innerText));
      data.missing = missing.map(norm);
      expect(data.missing.join('|') === 'Нет часов: Олег Иванов, Иван Петров|Нет часов: Олег Иванов', 'у кого нет: ' + data.missing);
      expect(data.sheet.includes('Часы записаны не всем. Отметьте законченные.'), 'вопрос: ' + data.sheet);
      await page.click(ASK + ' [data-testid="ask-write"]');
      await page.waitForSelector('.sheet [data-testid="day-split"]');
    },

    // pytest: часы одному записали с экрана задания — под вопросом была шторка задания.
    async f61_ask_task(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.fill('#hePeople .he-input[data-user="' + SEED.worker.id + '"]', '8');
      await page.click('#heSave');
      await page.waitForSelector(ASK);
      data.sheet = await flat(page, ASK);
      expect(data.sheet.includes('Нет часов: Олег Иванов, Иван Петров'), 'вопрос: ' + data.sheet);
      await page.click(ASK + ' [data-testid="ask-write"]');
      await page.waitForSelector(HOURS + ':not([hidden]) [data-testid="day-all-hours"]');
      await page.waitForTimeout(300);
      expect(await page.locator('.sheet').count() === 0, 'поверх часов открылась шторка');
    },

    // pytest: два дня назад, оба поля. Самый узкий телефон, испанский и украинский.
    async f61_langs(data) {
      for (const lang of ['uk', 'es']) {
        const { page } = await openApp(SEED.manager.tg_id);
        await page.setViewportSize({ width: 320, height: 640 });
        await page.click(DASH + ' [data-lang="' + lang + '"]');
        await page.waitForFunction((l) => document.documentElement.lang === l, lang);
        data[lang] = await flat(page, DASH + ' [data-testid="day-late"]');
        expect(!/Часы|нет часов|Показать|Записать/.test(data[lang]) && !/dayLate/.test(data[lang]), lang + ': ' + data[lang]);
        await noScroll(page, lang);
        await open(page, SEED.late[0]);
        await noScroll(page, lang + ', прошлый день');
        await shot(page, '5-' + lang);
      }
    },
  };
};
