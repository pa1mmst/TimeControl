// Доска #78: руководитель говорит, приложение спрашивает «Записать?». Сервер, проверка обычным
// кодом и запись — настоящие; подменены распознавалка и модель (их ответ задаёт сценарий).
'use strict';
const { BASE, openApp, openJob, openHoursScreen, text, norm, expect } = require('./harness');

module.exports = (SEED) => {
  const MIC = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] };
  const id = (name) => '[data-testid="cmd-' + name + '"]';

  // said — {text, commands, unknown}: что «услышали» и что «предложила модель».
  // net: {off} — запрос на разбор не доходит; seen — что приложение прислало.
  async function manager(said, net, seen, opts) {
    return openApp(SEED.manager.tg_id, Object.assign({ launch: MIC }, opts, {
      beforeGoto: async (page, ctx) => {
        await ctx.grantPermissions(['microphone']);
        await ctx.route('**/api/command', (r) => r.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ on: !net.absent }) }));
        await ctx.route(/\/api\/command\/(listen|parse)$/, async (r) => {
          if (net.off) { await r.abort(); return; }
          const req = r.request();
          seen.push({ path: new URL(req.url()).pathname.split('/').pop(), body: req.postDataBuffer() });
          const headers = Object.assign({}, req.headers(), { 'content-type': 'application/json' });
          delete headers['content-length'];
          const res = await r.fetch({ url: BASE + '/api/command/check', method: 'POST', headers,
            postData: JSON.stringify({ text: said.text, key: 'a1b2c3d4e5f60718', answers: {}, skip: [],
              draft: { commands: said.commands, unknown: said.unknown || [] } }) });
          await r.fulfill({ response: res });
        });
      },
    }));
  }

  async function speak(page) {
    await page.click(id('open'));
    await page.waitForSelector(id('stop') + ':not([disabled])', { timeout: 6000 });
    await page.waitForTimeout(1200); // сказать хоть что-то: короче половины секунды не примут
    await page.click(id('stop'));
  }

  async function type(page, phrase) {
    await page.click(id('open'));
    await page.click(id('edit'));
    await page.fill(id('text'), phrase);
    await page.click('[data-cmd="text"]');
  }

  const title = (page, want) => page.waitForFunction(([s, w]) => {
    const e = document.querySelector(s);
    return e && e.innerText.trim() === w;
  }, [id('title'), want], { timeout: 6000 });

  const scenarios = {
    // На сервере голос не настроен — кнопки нет, остальное как было.
    async cmd78_absent() {
      const { page } = await manager({}, { absent: true }, []);
      await page.waitForTimeout(500);
      expect(!await page.isVisible(id('open')), 'кнопка есть, хотя голос не настроен');
      expect(await page.locator('#screenManagerDash button').count() > 0, 'экран «Сегодня» пуст');
    },

    // Микрофон стоит между вкладками на каждом экране; записанное видно там, где говорили, а набранное
    // на этом экране остаётся.
    async cmd78_everywhere(data) {
      const said = {};
      const { page } = await manager(said, {}, []);
      const record = async (text, commands) => {
        Object.assign(said, { text: text, commands: commands });
        await type(page, 'x');
        await title(page, 'Записать?');
        await page.click(id('yes'));
        await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      };
      const tab = (name) => page.click('[data-nav-target="' + name + '"]');

      for (const [name, screen] of [['tasks', 'Tasks'], ['money', 'Money'], ['team', 'Team'], ['manager-dash', 'ManagerDash']]) {
        await tab(name);
        await page.waitForSelector('#screen' + screen + ':not([hidden])');
        const xs = await page.$$eval('#bottomNav > *', (els) => els.filter((e) => e.offsetWidth)
          .map((e) => [e.id || e.getAttribute('data-nav-target'), e.getBoundingClientRect().x]));
        expect(xs.map((x) => x[0]).join() === 'manager-dash,tasks,navMic,money,team' &&
          xs.every((x, i) => !i || x[1] > xs[i - 1][1]), name + ': порядок в панели ' + JSON.stringify(xs));
      }
      expect(await page.getAttribute(id('open'), 'aria-label') === 'Голосовой ввод', 'кнопка без подписи для чтения вслух');

      // «Назначить работу»: новое поле появилось в списке, набранное название на месте
      await page.click('[data-testid="day-assign"]');
      await page.waitForSelector('#dnFieldNew:not([hidden])');
      if (!await page.locator('#dnTitle').count()) await page.click('[data-testid="day-title"][data-title=""]');
      await page.fill('#dnTitle', 'Обрезка');
      await record('у Солнечной новое поле Монте Альто',
        [{ type: 'field_new', ref: -1, client: SEED.client, name: 'Монте Альто' }]);
      await page.waitForFunction(() => document.getElementById('dnFields').innerText.includes('Монте Альто'), null, { timeout: 6000 });
      expect(await page.inputValue('#dnTitle') === 'Обрезка', 'набранное пропало');

      // «Кто едет»: добавленный голосом отмечен, иначе «Назначить» сняло бы его; своя галочка осталась
      await tab('manager-dash');
      const job = '#screenManagerDash [data-testid="day-job"]:has-text("Полив")';
      await openJob(page, job);
      await page.click(job + ' [data-testid="day-people"]');
      const box = (who) => page.locator('#screenDayPeople [data-testid="day-check"][data-user="' + SEED[who].id + '"]');
      const on = async (who) => await box(who).getAttribute('aria-checked') === 'true';
      expect(!await on('worker3'), 'Иван уже отмечен');
      await box('worker').click();
      const mine = await on('worker');
      await record('Иван на полив', [{ type: 'assign', people: [SEED.worker3.id], job: SEED.task_water }]);
      await page.waitForFunction((s) => document.querySelector(s).getAttribute('aria-checked') === 'true',
        '#screenDayPeople [data-user="' + SEED.worker3.id + '"]', { timeout: 6000 });
      expect(await on('worker') === mine, 'своя галочка сбилась');
    },

    // «Часы за работу»: часы, сказанные голосом, видны рядом с именем, набранное другому не пропало.
    async cmd78_hours_screen() {
      const { page } = await manager({ text: 'Олегу на сборе урожая семь',
        commands: [{ type: 'hours', people: [SEED.worker2.id], job: SEED.task_harvest, hours: 7 }] }, {}, []);
      await page.click('[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      const row = (who) => '#hePeople .he-input[data-user="' + SEED[who].id + '"]';
      await page.fill(row('worker'), '6');
      await type(page, 'x');
      await title(page, 'Записать?');
      await page.click(id('yes'));
      await page.waitForFunction((s) => parseFloat(document.querySelector(s).getAttribute('data-was')) === 7,
        row('worker2'), { timeout: 6000 });
      expect(await page.inputValue(row('worker')) === '6', 'набранное пропало');
    },

    // Человек, записанный голосом с «Заказчиков», виден и находится на «Людях».
    async cmd78_team() {
      const { page } = await manager({ text: 'новый работник Хуан Лопес, ставка девять',
        commands: [{ type: 'person_new', ref: -1, name: 'Хуан Лопес', phone: '+34612345678', rate: 9 }] }, {}, []);
      await page.click('[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.waitForSelector('#clientsList [data-client-id]');
      await type(page, 'x');
      await title(page, 'Записать?');
      await page.click(id('yes'));
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      await page.waitForFunction(() => document.getElementById('teamList').textContent.includes('Хуан Лопес'), null, { timeout: 6000 });
      await page.click('#teamSegment [data-team-tab="people"]');
      expect((await text(page, '#teamList')).includes('Хуан Лопес'), 'нового человека нет');
    },

    // «Выдать аванс» ещё ждёт сеть, а уже говорят: его окно не ложится поверх голоса. Окно, которое
    // всё же легло, отпускает микрофон. Набранное не пропадает, если фразу не разобрали.
    async cmd78_over(data) {
      const net = {};
      const { page } = await manager({}, net, []);
      await page.evaluate(() => {
        const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.mics = [];
        navigator.mediaDevices.getUserMedia = async (x) => { const s = await get(x); window.mics.push(s); return s; };
      });
      const live = () => page.evaluate(() => window.mics.some((s) => s.getTracks().some((x) => x.readyState === 'live')));
      let free;
      const wait = new Promise((resolve) => { free = resolve; });
      await page.route('**/api/users', async (r) => { await wait; await r.continue(); });
      await page.click('[data-nav-target="money"]');
      await page.click('[data-action="pay-advance-open"]');
      await page.click(id('open'));
      await page.waitForSelector(id('stop') + ':not([disabled])', { timeout: 6000 });
      const got = page.waitForResponse('**/api/users');
      free();
      await got;
      await page.waitForTimeout(300);
      expect(await page.isVisible(id('stop')) && await live(), 'окно аванса легло поверх голоса');
      // ответ на форму, которую закрыли, не дождавшись, тоже не прерывает
      await page.click('.sheet [data-action="close-sheet"]');
      let late;
      const slow = new Promise((resolve) => { late = resolve; });
      await page.route('**/api/payroll/advances', async (r) => { await slow; await r.continue(); });
      await page.click('[data-action="pay-advance-open"]');
      await page.selectOption('#advUser', String(SEED.worker.id));
      await page.fill('#advAmount', '5');
      await page.click('.sheet .btn--primary');
      await page.locator('.sheet__backdrop').click({ position: { x: 10, y: 10 } });
      await page.click(id('open'));
      await page.waitForSelector(id('stop') + ':not([disabled])', { timeout: 6000 });
      const saved = page.waitForResponse('**/api/payroll/advances');
      late();
      await saved;
      await page.waitForTimeout(300);
      expect(await page.isVisible(id('stop')) && await live(), 'поздний ответ закрыл голос');
      // любое другое окно
      await page.evaluate(() => document.querySelector('[data-action="given-open"]').click());
      await page.waitForSelector(id('stop'), { state: 'detached', timeout: 6000 });
      expect(!await live(), 'микрофон остался включён');
      await page.click('.sheet [data-action="close-sheet"]');

      net.off = true;
      await type(page, 'Петру аванс десять');
      await page.waitForSelector(id('error'), { timeout: 8000 });
      await page.click(id('edit'));
      data.typed = await page.inputValue(id('text'));
      expect(data.typed === 'Петру аванс десять', 'набранное пропало: ' + data.typed);
    },

    // «Сегодня» ещё грузится, а микрофон уже нажали: догрузившийся экран окна не закрывает.
    async cmd78_loading() {
      const { page } = await manager({}, {}, []);
      await page.waitForSelector(id('open'));
      let free;
      const wait = new Promise((resolve) => { free = resolve; });
      await page.route('**/api/day', async (r) => { await wait; await r.continue(); });
      await page.click('[data-nav-target="tasks"]');
      await page.click('[data-nav-target="manager-dash"]');
      await page.waitForSelector('#screenLoading:not([hidden])');
      await page.click(id('open'));
      await page.waitForSelector(id('stop') + ':not([disabled])', { timeout: 6000 });
      free();
      await page.waitForSelector('#screenManagerDash:not([hidden])', { state: 'attached', timeout: 6000 });
      expect(await page.isVisible(id('stop')), 'окно закрылось само');
    },

    // Голос → «Кто это?» → сумма крупно → «Да» → аванс записан. До «Да» ничего не пишется.
    async cmd78_advance(data) {
      const seen = [];
      const posts = [];
      const { page } = await manager({ text: 'Хосе аванс пятьдесят евро',
        commands: [{ type: 'advance', people: [-1], amount: 50 }],
        unknown: [{ ref: -1, kind: 'person', heard: 'Хосе', options: [] }] }, {}, seen);
      page.on('request', (r) => { if (r.method() !== 'GET' && !/\/command\//.test(r.url())) posts.push(r.url()); });
      await speak(page);
      await page.waitForSelector(id('question'), { timeout: 6000 });
      const wav = seen[0].body;
      expect(seen[0].path === 'listen' && wav.slice(0, 4).toString() === 'RIFF', 'на сервер ушёл не WAV');
      expect(wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === 16000 && wav.readUInt16LE(34) === 16,
        'WAV не 16 кГц моно 16 бит');
      data.question = await text(page, id('question'));
      expect(data.question.includes('Хосе'), 'в вопросе нет услышанного имени: ' + data.question);
      await page.locator(id('option'), { hasText: 'Пётр Сидоров' }).click();
      await title(page, 'Записать?');
      data.step = await text(page, id('step'));
      expect(/Пётр Сидоров/.test(data.step) && /50,00 €/.test(data.step), 'нет имени или суммы: ' + data.step);
      const size = await page.locator('.cmd-row__value.is-big').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      expect(size >= 20, 'сумма мелкая: ' + size);
      expect(posts.length === 0, 'записали до «Да»: ' + posts);
      await page.click(id('yes'));
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      expect(posts.length === 1, 'запросов не один: ' + posts);
    },

    // Пока говорят, волна движется. Двое сказаны о той же работе по-разному: карточка одна, день один,
    // а убрать можно каждую запись отдельно.
    async cmd78_hours(data) {
      const { page } = await manager({ text: 'Петру на сборе урожая восемь, Олегу семь',
        commands: [{ type: 'hours', people: [SEED.worker.id], job: SEED.task_harvest, hours: 8 },
          { type: 'hours', people: [SEED.worker2.id], job: SEED.task_harvest, hours: 7 }] }, {}, []);
      await page.click(id('open'));
      await page.waitForFunction(() => [...document.querySelectorAll('[data-cmd-wave] i')]
        .some((b) => parseFloat((b.style.transform.match(/[\d.]+/) || [0])[0]) > 0.2), null, { timeout: 8000 });
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-wave.png' });
      await page.waitForTimeout(800); // короче половины секунды не примут
      await page.click(id('stop'));
      await title(page, 'Записать?');
      const sheet = await text(page, id('sheet'));
      const count = (what) => sheet.split(what).length - 1;
      expect(count('сегодня, ') === 1 && await page.locator(id('step') + ' h4').count() === 1,
        'заголовок или день повторяются: ' + sheet);
      expect(await page.locator(id('drop')).count() === 2, 'убрать можно не каждую запись');
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-hours.png' });
      await page.locator(id('drop')).nth(1).click();
      await page.waitForFunction((s) => document.querySelectorAll(s).length === 1, id('step'), { timeout: 6000 });
      data.left = await text(page, id('step'));
      expect(/Пётр Сидоров/.test(data.left) && !/Олег/.test(data.left) && /сегодня, /.test(data.left),
        'убралось не то: ' + data.left);
      // закрыли без «Да»: ничего не записано, микрофон отпущен
      await page.click('.sheet [data-action="close-sheet"]');
    },

    // Несколько команд одной фразой: новый заказчик, его поле, работа; лишнее убрали.
    async cmd78_chain(data) {
      const { page } = await manager({ text: 'новый заказчик Хавьер, поле Монте, Пётр туда на обрезку, Олегу аванс двадцать',
        commands: [{ type: 'client_new', ref: -1, name: 'Хавьер Мора' },
          { type: 'field_new', ref: -2, client: -1, name: 'Монте Альто', note: 'за мостом направо' },
          { type: 'assign', people: [SEED.worker.id], title: 'Обрезка', field: -2 },
          { type: 'advance', people: [SEED.worker2.id], amount: 20 }] }, {}, []);
      await type(page, 'набрано руками');
      await title(page, 'Записать?');
      expect(await page.locator(id('step')).count() === 4, 'шагов не четыре');
      await page.locator(id('step') + '[data-type="advance"] ' + id('drop')).click();
      await page.waitForFunction((s) => document.querySelectorAll(s).length === 3, id('step'), { timeout: 6000 });
      data.steps = await page.$$eval(id('step'), (els) => els.map((e) => e.innerText));
      await page.click(id('yes'));
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      // «Сегодня» под окном перечиталось само
      await page.waitForFunction(() => document.getElementById('screenManagerDash').innerText.includes('Обрезка'),
        null, { timeout: 6000 });
    },

    // Ответ на второй аванс потерялся (он записан), приложение закрыли. При новом запуске оно само
    // предлагает дописать: уходит только остаток, второй раз деньги не пишутся.
    async cmd78_lost(data) {
      const { page } = await manager({ text: 'Петру аванс десять, Олегу двадцать, Ивану тридцать',
        commands: [{ type: 'advance', people: [SEED.worker.id], amount: 10 },
          { type: 'advance', people: [SEED.worker2.id], amount: 20 },
          { type: 'advance', people: [SEED.worker3.id], amount: 30 }] }, {}, []);
      let n = 0;
      await page.route('**/api/payroll/advances', async (r) => {
        n += r.request().method() === 'POST';
        if (n !== 2) { await r.continue(); return; }
        await r.fetch(); // дошло и записано, а ответа нет
        await r.abort();
      });
      await type(page, 'x');
      await title(page, 'Записать?');
      await page.click(id('yes'));
      await title(page, 'Записалось не всё');
      data.states = await page.$$eval(id('state'), (els) => els.map((e) => e.innerText));
      expect(data.states.length === 3 && data.states[0] === 'Записано' && /неизвестно/.test(data.states[1]) &&
        /ещё не записано/.test(data.states[2]), 'состояния: ' + data.states);
      await page.reload();
      await title(page, 'Прошлая запись не закончена');
      await page.click(id('yes'));
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
      expect(n === 4, 'запросов не четыре: ' + n);
      await page.reload();
      await page.waitForSelector(id('open'), { timeout: 6000 });
      expect(await page.locator(id('sheet')).count() === 0, 'дописанное предлагает снова');
    },

    // Одному из двоих отказ: видно, кому записано, а кому нет. Потерянный ответ о выплате и отказ
    // «суммы изменились» на повтор — «возможно, уже записано», а не «не записано».
    async cmd78_partly(data) {
      const { page } = await manager({ text: 'Петру и Олегу аванс по десять, неделя с субботы',
        commands: [{ type: 'advance', people: [SEED.worker.id, SEED.worker2.id], amount: 10 },
          { type: 'week_start', weekday: 5 }] }, {}, []);
      let n = 0;
      await page.route('**/api/payroll/advances', (r) => (++n === 1 ? r.continue() : r.fulfill({ status: 404,
        contentType: 'application/json', body: JSON.stringify({ detail: 'Работник не найден' }) })));
      let weeks = 0;
      await page.route('**/api/payroll/week-start', (r) => (r.request().method() !== 'PUT' ? r.continue()
        : ++weeks === 1 ? r.abort() : r.fulfill({ status: 409, contentType: 'application/json',
          body: JSON.stringify({ detail: 'Уже изменилось' }) })));
      await type(page, 'x');
      await title(page, 'Записать?');
      await page.click(id('yes'));
      await title(page, 'Записалось не всё');
      await page.click(id('yes'));
      await page.waitForSelector(id('yes'), { state: 'detached', timeout: 6000 });
      await title(page, 'Записалось не всё');
      data.states = await page.$$eval(id('state'), (els) => els.map((e) => e.innerText));
      expect(data.states[0] === 'Записано: Пётр Сидоров' && /^Не записано: Олег Иванов/.test(data.states[1]) &&
        /Возможно, это уже записано/.test(data.states[2]), 'состояния: ' + data.states);
      expect(n === 2, 'отказанный аванс отправлен снова: ' + n);
    },

    // Нет связи при разборе: честно сказано, «Повторить» шлёт ту же запись; число переспрашивается.
    // Олега модель пропустила: перед «Да» видно, что имя слышали, а его в записи нет.
    async cmd78_offline(data) {
      const net = { off: true };
      const seen = [];
      const { page } = await manager({ text: 'Петру и Олегу аванс', commands: [{ type: 'advance', people: [SEED.worker.id] }] },
        net, seen);
      await speak(page);
      await page.waitForSelector(id('error'), { timeout: 8000 });
      data.error = await text(page, id('error'));
      net.off = false;
      await page.click(id('retry'));
      await page.waitForSelector(id('value'), { timeout: 6000 });
      expect((await text(page, id('sheet'))).includes('Пётр Сидоров'), 'не видно, кому деньги');
      await page.fill(id('value'), 'много');
      await page.click(id('answer'));
      await page.waitForSelector(id('bad'), { timeout: 6000 });
      await page.fill(id('value'), '12,5');
      await page.keyboard.press('Enter');
      await title(page, 'Записать?');
      expect(/12,50 €/.test(await text(page, id('step'))), 'сумма не та');
      data.warn = await text(page, id('warn'));
      expect(data.warn.includes('«Олегу»'), 'нет предупреждения о пропущенном: ' + data.warn);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
      // закрыли без «Да» — ничего не записано (проверяет pytest)
      await page.click('.sheet [data-action="close-sheet"]');
      await page.waitForSelector(id('sheet'), { state: 'detached', timeout: 6000 });
    },

    // 320 px и тёмная тема, на языке руководителя: ничего не вылезает, кнопки крупные.
    async cmd78_look(data) {
      const { page } = await manager({ text: 'новый работник, Ивану на урожае семь с половиной, Олегу отдай всё, ' + 'и ещё длинная фраза '.repeat(6).trim(),
        commands: [{ type: 'person_new', ref: -1, name: 'Мухаммад Абдуррахман Эль-Идрисси', phone: '+34612345678', rate: 9.5 },
          { type: 'hours', people: [SEED.worker3.id], job: SEED.task_harvest, hours: 7.5 },
          { type: 'pay', people: [SEED.worker2.id], all: true },
          { type: 'person_off', person: -5 }],
        unknown: [{ ref: -5, kind: 'person', heard: 'Мухаммадабдуррахманэльидрисси', options: [] }] }, {}, [],
        { colorScheme: 'dark' });
      await page.setViewportSize({ width: 320, height: 640 });
      const fits = async (where) => {
        const wide = await page.$$eval('.sheet, .sheet *', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 &&
          getComputedStyle(e).display !== 'inline' && e.clientWidth > 0 && !e.matches('input, .muted')).map((e) => e.className));
        expect(wide.length === 0, where + ': не помещается ' + wide);
        const low = await page.$$eval('.sheet__actions button', (els) => els.filter((e) => e.offsetHeight < 48).length);
        expect(low === 0, where + ': мелкие кнопки');
      };
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide <= 320, 'главный экран шире телефона: ' + wide);
      const nav = await page.$$eval('#bottomNav > *', (els) => els.map((e) => e.getBoundingClientRect())
        .filter((r) => r.width).map((r) => [r.left, r.right, r.width]));
      expect(nav.length === 5 && nav[0][0] >= 0 && nav[4][1] <= 320 && nav[2][2] >= 48 &&
        nav.every((r, i) => !i || r[0] >= nav[i - 1][1] - 0.5), 'нижняя панель не помещается: ' + JSON.stringify(nav));
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-nav.png' });
      await page.click(id('open'));
      await page.waitForSelector(id('stop') + ':not([disabled])', { timeout: 6000 });
      await fits('запись');
      await page.click(id('edit'));
      await fits('текст');
      await page.fill(id('text'), 'x');
      await page.click('[data-cmd="text"]');
      await page.waitForSelector(id('question'), { timeout: 6000 });
      await fits('вопрос');
      data.question = await text(page, id('sheet'));
      await page.click(id('skip'));
      await page.waitForSelector(id('question'), { state: 'detached', timeout: 6000 });
      await page.waitForSelector(id('yes'), { timeout: 6000 });
      await fits('проверка');
      data.check = await text(page, id('sheet'));
      expect(!/cmd_|cmd[A-Z]|undefined|null/.test(norm(data.question + data.check)), 'непереведённый текст');
    },
  };
  return scenarios;
};
