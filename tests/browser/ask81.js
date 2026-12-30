// Доска #81: руководитель спрашивает и просит. Сервер, проверка обычным кодом, экраны и запись —
// настоящие; подменена только модель: что она «ответила», задаёт сценарий.
'use strict';
const { BASE, openApp, text, norm, expect } = require('./harness');

module.exports = (SEED) => {
  const ITEM = 1; // «Секатор №3», один, на руках у Петра
  const id = (name) => '[data-testid="cmd-' + name + '"]';

  // said(body) → {draft, answer}: ответ модели на фразу body.text (и body.meant — кого выбрали).
  async function manager(said, seen, opts) {
    return openApp(SEED.manager.tg_id, Object.assign({}, opts, {
      beforeGoto: async (page, ctx) => {
        await ctx.route('**/api/command', (r) => r.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ on: true }) }));
        await ctx.route(/\/api\/command\/parse$/, async (r) => {
          const body = r.request().postDataJSON();
          seen.push(body);
          const got = said(body);
          const headers = Object.assign({}, r.request().headers());
          delete headers['content-length'];
          const res = await r.fetch({ url: BASE + '/api/command/check', method: 'POST', headers,
            postData: JSON.stringify({ text: body.text, key: 'a1b2c3d4e5f60718', answers: {}, skip: [], draft: got.draft }) });
          await r.fulfill({ status: res.status(), contentType: 'application/json',
            body: JSON.stringify(Object.assign(await res.json(), got.answer ? { answer: got.answer } : {})) });
        });
      },
    }));
  }

  async function type(page, phrase) {
    await page.click(id('open'));
    await page.click(id('edit'));
    await page.fill(id('text'), phrase);
    await page.click('[data-cmd="text"]');
  }

  const row = (name, value, note) => ({ name, value, was: '', note: note || '', big: false, off: false });
  const answered = (said, open, table) => ({ draft: { answer: { text: said, open } }, answer: { text: said, table: table || null } });

  return {
    // Вопрос: ответ крупно, под ним строки из данных, кнопка ведёт на карточку человека.
    async ask81_answer(data) {
      const seen = [];
      const { page } = await manager(() => answered('Вы должны: Пётр Сидоров, 120 €.', { screen: 'person', id: SEED.worker.id },
        { head: 'Кто — Долг', rows: [row('Пётр Сидоров', '120,00 €', 'Часы: 12')], more: 'и ещё 3' }), seen);
      await type(page, 'сколько я должен Петру');
      await page.waitForSelector(id('answer'), { timeout: 6000 });
      const size = (s) => page.locator(s).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      expect(await size(id('answer')) > await size(id('heard')), 'ответ не крупнее остального');
      data.from = await text(page, id('from'));
      expect(/Кто — Долг/.test(data.from) && /120,00 €/.test(data.from) && /и ещё 3/.test(data.from), 'строки: ' + data.from);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-answer.png' });
      data.go = await text(page, id('go'));
      expect(data.go === 'Открыть: Пётр Сидоров', 'кнопка: ' + data.go);
      await page.click(id('go'));
      await page.waitForFunction((n) => document.querySelector('#summaryTitle').innerText.includes(n), 'Пётр Сидоров', { timeout: 6000 });
      expect(!await page.isVisible(id('sheet')), 'окно голоса осталось поверх');
    },

    // Каждый экран, который может назвать ответ, открывается.
    async ask81_screens(data) {
      const p = SEED.worker.id;
      const old = new Date(Date.parse(SEED.today) - 9 * 864e5).toISOString().slice(0, 10);
      const cases = [
        [{ screen: 'today' }, '#screenManagerDash', ''],
        [{ screen: 'day', day: old }, '.sheet, [data-screen-name="day-hours"]', ''],
        [{ screen: 'jobs' }, '[data-screen-name="tasks"]', ''],
        [{ screen: 'job', id: SEED.task_harvest }, '[data-screen-name="matrix"]', ''],
        [{ screen: 'money', day: old }, '[data-screen-name="money"]', ''],
        [{ screen: 'person', id: p, day: old }, '[data-screen-name="user-summary"]', 'Пётр Сидоров'],
        [{ screen: 'people' }, '#teamPeopleBlock', 'Пётр Сидоров'],
        [{ screen: 'invite', id: p }, '[data-testid="invite-sheet"]', 'Пётр Сидоров'],
        [{ screen: 'clients' }, '#teamClientsBlock', ''],
        [{ screen: 'client', id: SEED.client }, '.sheet', ''],
        [{ screen: 'client_report', id: SEED.client, day: old, until: SEED.today }, '[data-testid="client-report"]', ''],
        [{ screen: 'inventory' }, '#teamInvBlock', ''],
        [{ screen: 'item', id: ITEM }, '.sheet', 'Секатор №3'],
        [{ screen: 'payments' }, '.sheet', 'История выплат'],
        [{ screen: 'payments', id: p }, '.sheet', 'Пётр Сидоров'],
        [{ screen: 'reports' }, '[data-screen-name="reports"]', ''],
        [{ screen: 'changes' }, '[data-reports-tab="changes"].is-active', 'Изменения'],
      ];
      let open = null;
      const { page } = await manager(() => answered('Вот.', open), []);
      data.names = [];
      for (const [o, where, has] of cases) {
        open = o;
        if (await page.isVisible('.sheet')) await page.evaluate(() => document.querySelector('.sheet__backdrop').click());
        await type(page, 'открой');
        await page.waitForSelector(id('go'), { timeout: 6000 }).catch(() => { throw new Error('нет кнопки: ' + o.screen); });
        data.names.push(await text(page, id('go')));
        await page.click(id('go'));
        await page.waitForFunction(([s, w]) => !document.querySelector('[data-cmd-box]') &&
          [...document.querySelectorAll(s)].some((e) => e.offsetHeight && e.innerText.includes(w)), [where, has], { timeout: 6000 })
          .catch(() => { throw new Error('не открылся экран ' + JSON.stringify(o)); });
        await page.waitForLoadState('networkidle');
      }
      expect(!data.names.some((n) => /cmd|undefined|null|: $/.test(n)), 'подписи: ' + data.names);
    },

    // Имя из вопроса подходит двоим: спросили, выбрали — фраза ушла снова, уже с выбранным.
    async ask81_who(data) {
      const seen = [];
      const { page } = await manager((b) => (b.meant.length ? answered('Олег Иванов, 7 часов.', { screen: 'person', id: b.meant[0].id })
        : { draft: { unknown: [{ ref: -1, kind: 'person', heard: 'Олег', options: [SEED.worker2.id, SEED.worker3.id] }] } }), seen);
      await type(page, 'сколько часов у Олега');
      await page.waitForSelector(id('question'), { timeout: 6000 });
      await page.locator(id('option'), { hasText: SEED.worker2.name }).click();
      await page.waitForSelector(id('answer'), { timeout: 6000 });
      data.sent = seen[1];
      expect(seen.length === 2 && seen[1].text === seen[0].text && seen[1].meant.length === 1 &&
        seen[1].meant[0].kind === 'person' && seen[1].meant[0].id === SEED.worker2.id, 'ушло не то: ' + JSON.stringify(seen));
      // «Спросить ещё» — новая фраза, прежний выбор на неё не действует
      await page.click(id('speak'));
      await page.click(id('edit'));
      await page.fill(id('text'), 'а у кого больше');
      await page.click('[data-cmd="text"]');
      await page.waitForSelector(id('question'), { timeout: 6000 });
      expect(seen[2].meant.length === 0, 'выбор перешёл на новую фразу');
    },

    // Удаление: красным и крупно, что исчезнет; кнопка так и называется. До неё ничего не удалено.
    async ask81_delete(data) {
      const { page } = await manager(() => ({ draft: { commands: [{ type: 'item_delete', item: ITEM }] } }), []);
      const gone = [];
      page.on('request', (r) => { if (r.method() === 'DELETE') gone.push(r.url()); });
      await type(page, 'удали секатор №3');
      await page.waitForSelector(id('gone'), { timeout: 6000 });
      data.sheet = await text(page, id('sheet'));
      expect(await text(page, id('title')) === 'Удалить?' && await text(page, id('yes')) === 'Да, удалить' &&
        /Секатор №3/.test(data.sheet) && /Пётр Сидоров/.test(data.sheet) && /вернуть нельзя/.test(data.sheet), 'окно: ' + data.sheet);
      expect(await page.locator(id('yes') + '.btn--danger').count() === 1, 'кнопка не красная');
      const size = await page.locator('.cmd-step--gone .cmd-row__name').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      expect(size >= 24, 'что исчезнет, мелко: ' + size);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-delete.png' });
      expect(!gone.length, 'удалили до «Да»');
      await page.click(id('yes'));
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      expect(gone.length === 1, 'запросов на удаление: ' + gone.length);
    },

    // «Добавь Карима и пригласи»: после «Да» приложение само открывает его приглашение.
    async ask81_invite(data) {
      const { page } = await manager(() => ({ draft: { commands: [{ type: 'person_new', ref: -1, name: 'Карим Хаддад', rate: 9 }],
        answer: { text: 'Ссылка будет в его приглашении.', open: { screen: 'invite', id: -1 } } },
      answer: { text: 'Ссылка будет в его приглашении.', table: null } }), []);
      await type(page, 'новый работник Карим Хаддад, ставка девять, пригласи его');
      await page.waitForSelector(id('yes'), { timeout: 6000 });
      expect(await page.isVisible(id('answer')), 'сказанное моделью пропало');
      await page.click(id('yes'));
      await page.waitForSelector('[data-testid="invite-sheet"]', { timeout: 6000 });
      data.sheet = await text(page, '[data-testid="invite-sheet"]');
      expect(/Карим Хаддад/.test(data.sheet), 'не то приглашение: ' + data.sheet);
    },

    // 320 px и тёмная тема, на языке руководителя: длинный ответ, строки и удаление помещаются.
    async ask81_look(data) {
      const long = 'Мухаммадабдуррахманэльидрисси Абдуррахман';
      let said = answered('Больше всего вы должны: ' + long + ', 1152 €. Потом Пётр Сидоров, 995 €.',
        { screen: 'person', id: SEED.worker.id },
        { head: '', rows: [row(long, '1 152,00 €', 'Часы: 42,5; Работа: Сбор урожая'), row('Пётр Сидоров', '995,00 €')], more: '' });
      const { page } = await manager(() => said, [], { colorScheme: 'dark' });
      await page.setViewportSize({ width: 320, height: 640 });
      const fits = async (where) => {
        const wide = await page.$$eval('.sheet, .sheet *', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 &&
          getComputedStyle(e).display !== 'inline' && e.clientWidth > 0 && !e.matches('input, .muted')).map((e) => e.className));
        expect(wide.length === 0, where + ': не помещается ' + wide);
        const low = await page.$$eval('.sheet__actions button', (els) => els.filter((e) => e.offsetHeight < 48).length);
        expect(low === 0, where + ': мелкие кнопки');
      };
      await type(page, 'x');
      await page.waitForSelector(id('answer'), { timeout: 6000 });
      await fits('ответ');
      data.answer = await text(page, id('sheet'));
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-answer.png' });
      said = { draft: { commands: [{ type: 'item_delete', item: ITEM },
        { type: 'advance', people: [SEED.worker.id], amount: 20 }] } };
      await page.click('.sheet [data-action="close-sheet"]');
      await type(page, 'удали секатор №3, Петру Сидорову аванс двадцать');
      await page.waitForSelector(id('gone'), { timeout: 6000 });
      await fits('удаление');
      data.check = await text(page, id('sheet'));
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-both.png' });
      expect(!/cmd_|cmd[A-Z]|undefined|null/.test(norm(data.answer + data.check)), 'непереведённый текст');
    },
  };
};
