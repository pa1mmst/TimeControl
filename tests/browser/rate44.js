// Доска #44: ставка по дням и часы по 0 €. «Нет ставки» видно, пустое поле не становится
// нулём, часы по 0 € пересчитываются кнопкой после вопроса с цифрами.
// SHOTS=<папка> — снимки экранов для проверки глазами.
'use strict';
const path = require('path');
const { openHoursScreen, openApp, text, expect, openCard, openTopic, openJob } = require('./harness');

module.exports = (SEED) => {
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
  };
  const toast = (page, re) => page.waitForFunction(
    (src) => new RegExp(src).test(document.getElementById('toastRoot').innerText), re, { timeout: 5000 });
  const tab = (page, name) => page.click('.bottom-nav__item[data-nav-target="' + name + '"]');
  const confirms = (page) => page.evaluate(() => window.__tgCalls
    .filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));
  const answer = (page, yes) => page.evaluate((v) => { window.__tgConfirmAnswer = v; }, yes);
  const notice = '#userSummaryBody [data-testid="rate-notice"]';

  return {
    // Люди → Деньги → карточка: указать ставку, увидеть цифры, пересчитать.
    async rate44_recalc(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      const row = '#teamList .person-row[data-user-id="' + SEED.worker3.id + '"]';
      await page.waitForSelector(row, { timeout: 6000 });
      expect((await text(page, row)).includes('нет ставки'), 'в «Людях»: ' + await text(page, row));
      await shot(page, '1-people');
      await tab(page, 'money');
      await page.waitForSelector('[data-testid="pay-norate"]', { timeout: 6000 });
      expect((await text(page, '[data-testid="pay-norate"]')).includes('Часов по 0 €: 8'),
        'в «Деньгах»: ' + await text(page, '[data-testid="pay-norate"]'));
      await shot(page, '2-money');
      await openCard(page, SEED.worker3.id);
      await page.waitForSelector(notice, { timeout: 6000 });
      expect((await text(page, notice)).includes('Ставка не указана'), await text(page, notice));
      await shot(page, '3-card-norate');
      await page.click(notice + ' [data-action="person-edit"]');
      expect(await page.inputValue('#ueRate') === '', 'поле ставки не пустое');
      expect(await page.locator('#ueFrom').count() === 0, 'дата у первой ставки не нужна');
      await page.fill('#ueRate', '12');
      await page.click('#userEditForm button[type="submit"]');
      await page.waitForSelector(notice + ' [data-action="person-recalc"]', { timeout: 6000 });
      const offer = await text(page, notice);
      expect(offer.includes('по 0 €: 8') && offer.includes('96 €'), 'цифры: ' + offer);
      await shot(page, '4-card-recalc');
      await answer(page, false);
      await page.click(notice + ' [data-action="person-recalc"]');
      await page.waitForTimeout(500);
      expect(await page.locator(notice).count() === 1, '«нет» всё равно пересчитало');
      const asked = (await confirms(page)).pop().replace(/[\u00a0\u202f]/g, ' ');
      expect(asked.includes('Иван Петров') && asked.includes('96 €'), 'вопрос: ' + asked);
      await answer(page, true);
      await page.click(notice + ' [data-action="person-recalc"]');
      await toast(page, 'Пересчитано');
      await page.waitForFunction(() => !document.querySelector('[data-testid="rate-notice"]'),
        null, { timeout: 5000 });
      data.done = true;
    },

    // Стёртая ставка не сохраняется; новая — с выбранного дня.
    async rate44_edit() {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      await page.click('#teamList .person-row[data-user-id="' + SEED.worker.id + '"]');
      await openTopic(page, 'card.data');
      await page.click('[data-action="person-edit"]');
      await page.fill('#ueRate', '');
      await page.click('#userEditForm button[type="submit"]');
      await page.waitForSelector('#ueError:not([hidden])', { timeout: 3000 });
      expect((await text(page, '#ueError')).includes('Впишите ставку'), await text(page, '#ueError'));
      await page.fill('#ueRate', '14');
      await page.fill('#ueFrom', SEED.yesterday);
      await shot(page, '5-edit');
      await page.click('#userEditForm button[type="submit"]');
      await page.waitForFunction(() => /14\s€\/ч/.test(document.querySelector('#userSummaryBody').innerText),
        null, { timeout: 5000 });
    },

    // Дату трогали, а цифру нет: ставка переносится только после «да».
    async rate44_date_only() {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      await page.click('#teamList .person-row[data-user-id="' + SEED.worker.id + '"]');
      await openTopic(page, 'card.data');
      const save = async (yes) => {
        await page.click('[data-action="person-edit"]');
        await page.fill('#ueFrom', SEED.yesterday);
        await answer(page, yes);
        await page.click('#userEditForm button[type="submit"]');
        await toast(page, 'Сохранено');
        await page.waitForFunction(() => !document.querySelector('#userEditForm'), null, { timeout: 5000 });
        const asked = (await confirms(page)).pop().replace(/[\u00a0\u202f]/g, ' ');
        expect(asked.includes('12,50 €') && asked.includes('более ранних'), 'вопрос: ' + asked);
      };
      await save(false);
      await save(true);
    },

    // Вторая правка ставки в тот же день: форма показывает дату, которая и сохранится.
    async rate44_same_day() {
      const { page } = await openApp(SEED.manager.tg_id);
      const save = async (rate, from) => {
        await page.fill('#ueRate', rate);
        if (from) await page.fill('#ueFrom', from);
        await page.click('#userEditForm button[type="submit"]');
        await page.waitForFunction((r) => !document.querySelector('#userEditForm') &&
          new RegExp(r + '\\s€/ч').test(document.querySelector('#userSummaryBody').innerText), rate, { timeout: 5000 });
      };
      const open = async (id) => {
        await tab(page, 'team');
        await page.click('#teamList .person-row[data-user-id="' + id + '"]');
        await openTopic(page, 'card.data');
        await page.click('[data-action="person-edit"]');
      };
      await open(SEED.worker.id);
      await save('14', SEED.yesterday);
      await page.click('[data-action="person-edit"]');
      expect(await page.inputValue('#ueFrom') === SEED.yesterday, 'дата: ' + await page.inputValue('#ueFrom'));
      await save('15', SEED.today);
      await open(SEED.worker3.id);
      await save('12');
      await page.click('[data-action="person-edit"]');
      expect(await page.inputValue('#ueFrom') === '', 'дата: ' + await page.inputValue('#ueFrom'));
      expect((await text(page, '#userEditForm')).includes('на все дни'), await text(page, '#userEditForm'));
      await shot(page, '10-same-day');
      await save('13');
    },

    // «Добавить человека» без ставки — только после «да».
    async rate44_add() {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'team');
      await page.click('#btnAddWorker');
      await page.fill('#twName', 'Новый Без Ставки');
      await answer(page, false);
      await page.click('#twSubmit');
      await page.waitForTimeout(500);
      expect(await page.locator('#teamAddForm').count() === 1, 'форма закрылась после «нет»');
      expect((await confirms(page)).pop().includes('без ставки'), 'не спросили про ставку');
      await answer(page, true);
      await page.click('#twSubmit');
      await toast(page, 'Добавлен');
    },

    // При записи часов видно, у кого нет ставки.
    async rate44_day() {
      const { page } = await openApp(SEED.manager.tg_id);
      const row = '.day-row[data-user="' + SEED.worker3.id + '"]';
      // Работ две, обе свёрнуты: о ставке сказано в строке работы, а не только внутри (доска #74).
      const job = '#managerDashBody [data-testid="day-job"]:has(' + row + ')';
      expect(await text(page, job + ' [data-testid="day-job-warn"]') === 'нет ставки: Иван Петров', 'в свёрнутой работе');
      await openJob(page, job);
      await page.waitForSelector('#managerDashBody ' + row, { timeout: 6000 });
      expect((await text(page, '#managerDashBody ' + row)).includes('нет ставки'), 'на «Сегодня»');
      await page.click('[data-testid="day-hours"]');
      // работ сегодня две — часы пишутся окошком (доска #57)
      await page.waitForSelector('.sheet [data-testid="day-split"]', { timeout: 6000 });
      expect((await text(page, '.sheet')).includes('Без ставки, часы по 0 €: Иван Петров'), 'в окошке часов');
      await shot(page, '6-day-hours');
      await page.click('.sheet [data-testid="split-save"]');
      await toast(page, 'Записано: 1 человек. Без ставки, часы по 0 €: Иван Петров');
      // доска #52: сегодняшние часы — спрашивает, закончили ли
      await page.click('.sheet [data-testid="ask-no"]');
      await page.click('#managerDashBody ' + row);
      await page.waitForSelector('[data-testid="day-norate"]', { timeout: 3000 });
      await shot(page, '7-day-person');
    },

    // Тот же человек в «Записать часы» из задания.
    async rate44_task_hours() {
      const { page } = await openApp(SEED.manager.tg_id);
      await tab(page, 'tasks');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-row', { timeout: 6000 });
      const rows = await page.$$eval('#hePeople .he-row', (els) => els.map((e) => e.innerText));
      expect(rows.filter((r) => r.includes('нет ставки')).length === 1, rows.join(' | '));
      expect(rows.find((r) => r.includes('нет ставки')).includes('Иван'), rows.join(' | '));
      await shot(page, '8-task-hours');
    },

    // Кнопка бота «Указать ставку» открывает карточку с формой.
    async rate44_link() {
      const { page } = await openApp(SEED.manager.tg_id, { path: '/app?rate=' + SEED.worker3.id });
      await page.waitForSelector('#ueRate', { timeout: 6000 });
      expect((await text(page, '.sheet')).includes('Иван Петров'), await text(page, '.sheet'));
      await shot(page, '9-from-bot');
    },
  };
};
