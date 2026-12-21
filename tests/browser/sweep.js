// Сценарии «сети безопасности» перед рефакторингом (этап 2 ТЗ): обход экранов
// руководителя и работника, правка часов, деньги, офлайн-очередь, языки.
// Подключаются из scenarios.js. Сид — tests/browser/seed.py:
//   Пётр (worker) 4 ч и Олег (worker2) 6 ч на «Поливе» сегодня, аванс Петру 20 €,
//   у Петра «Секатор №3», Иван (worker3) назначен на «Сбор урожая — томаты» без часов.
'use strict';
const { openApp, workerTab, visibleScreens, text, norm, expect } = require('./harness');

const SEEDED_TEXT = [
  'Сбор урожая — томаты', 'Полив', 'Ферма Солнечная', 'Поле 1 (север)', 'Поле 2',
  'Секатор №3', 'Анна Руководитель', 'Пётр Сидоров', 'Олег Иванов', 'Иван Петров',
];

/* ---------- общие помощники ---------- */

const NAV = { dash: 'manager-dash', tasks: 'tasks', money: 'money', team: 'team' };

async function waitVisible(page, sel, timeout) {
  await page.waitForSelector(sel, { state: 'visible', timeout: timeout || 6000 });
}

// Перейти на корневую вкладку руководителя и дождаться её экрана.
async function managerTab(page, tab) {
  await page.click('.bottom-nav__item[data-nav-target="' + NAV[tab] + '"]');
  const screen = { dash: '#screenManagerDash', tasks: '#screenTasks', money: '#screenMoney', team: '#screenTeam' }[tab];
  await page.waitForSelector(screen + ':not([hidden])', { timeout: 6000 });
}

// Бывшие пункты ☰ (доска #11, шаг 6): «Люди» и «Заказчики» — вкладка «Люди» и её сегмент,
// «Отчёты» — кнопка на «Деньги».
async function managerMenu(page, action, readySel) {
  if (action === 'open-reports') {
    await managerTab(page, 'money');
    await page.click('#screenMoney [data-action="open-reports"]');
  } else {
    await managerTab(page, 'team');
    if (action === 'open-clients') await page.click('#teamSegment [data-team-tab="clients"]');
  }
  await waitVisible(page, readySel);
}

// Один «назад» внутри Telegram — его BackButton (зелёных «← Назад» там нет).
async function tgBack(page) {
  await page.evaluate(() => window.__tgPress('BackButton'));
}

// Весь видимый текст приложения: открытый экран, шторка, нижняя навигация, тосты.
async function pageText(page) {
  const s = await page.evaluate(() => {
    // инициалы в аватарках («ПС») — не текст интерфейса
    const av = Array.from(document.querySelectorAll('.avatar'));
    av.forEach((a) => { a.dataset.d = a.style.display; a.style.display = 'none'; });
    const sels = ['.screen:not([hidden])', '#sheetRoot', '#bottomNav:not([hidden])', '#toastRoot'];
    const out = sels.map((q) => Array.from(document.querySelectorAll(q))
      .map((e) => e.innerText || '').join('\n')).join('\n');
    av.forEach((a) => { a.style.display = a.dataset.d; });
    return out;
  });
  return norm(s.replace(/\n+/g, ' \n '));
}

// Сырые ключи i18n: camelCase («moneyColNet») или с точкой («status.done»).
function rawKeys(s) {
  const out = [];
  for (const tok of s.split(/[\s·—–/()«»,:;!?›‹←→✓⏳"'=−+]+/)) {
    const w = tok.replace(/\.+$/, '');
    if (!w) continue;
    if (/^[a-z]+[A-Z][A-Za-z]+$/.test(w) || /^[a-z]+(\.[a-z]+)+$/.test(w)) out.push(w);
  }
  return out;
}

function stripSeeded(s) {
  let r = s;
  for (const w of SEEDED_TEXT) r = r.split(w).join(' ');
  return r;
}

// Проверка языка интерфейса на открытом сейчас экране/шторке.
async function checkLang(page, lang, where, data) {
  const s = await pageText(page);
  const raw = rawKeys(s);
  expect(raw.length === 0, where + ': сырые ключи i18n: ' + raw.join(', '));
  const rest = stripSeeded(s);
  const cyr = (rest.match(/[А-Яа-яЁёІіЇїЄєҐґ]+/g) || []).filter((w) => w);
  if (lang === 'es') {
    expect(cyr.length === 0, where + ': русский текст на es-экране: ' + cyr.join(', '));
  } else {
    // украинский: русские буквы ы э ъ ё встречаться не должны
    const ru = cyr.filter((w) => /[ыэъёЫЭЪЁ]/.test(w));
    expect(ru.length === 0, where + ': русские слова на uk-экране: ' + ru.join(', '));
  }
  (data.checked = data.checked || []).push(where);
}

async function dismissHints(page) {
  const b = page.locator('.screen:not([hidden]) [data-action="hint-dismiss"]').first();
  if (await b.count()) await b.click();
}

// Закрыть шторку, если она открыта (шторки закрываются и при смене экрана).
async function closeAnySheet(page) {
  if (!(await page.locator('.sheet').count())) return;
  const b = page.locator('.sheet [data-action="close-sheet"]').first();
  if (await b.count()) await b.click();
  else await page.locator('.sheet__backdrop').click({ position: { x: 5, y: 5 } });
  await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });
}

const OFFLINE_KEY = 'tc_offline_queue';

// Часы, записанные без сети прежней версией приложения, лежат в очереди телефона.
async function queueHours(page, taskId, day) {
  await page.evaluate(([k, id, d]) => {
    localStorage.setItem(k, JSON.stringify([{
      id: Date.now(), payload: { task_id: id, work_date: d, hours: '8.00' },
      created_at: new Date().toISOString(),
    }]));
  }, [OFFLINE_KEY, taskId, day]);
}

const EXPECT = {
  uk: { hours: 'Години', tasks: 'Завдання' },
  es: { hours: 'Horas', tasks: 'Tareas' },
};

module.exports = (SEED) => {
  /* ---------- обход экранов на языке ---------- */

  async function langWorker(data, lang) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.click('#screenToday [data-lang-switch] [data-lang="' + lang + '"]');
    await page.waitForFunction((s) => {
      const l = document.querySelector('.bottom-nav__item[data-nav-target="my-hours"] .nav-label');
      return l && l.innerText.trim() === s;
    }, EXPECT[lang].hours, { timeout: 6000 });
    await page.waitForSelector('#screenToday:not([hidden]) .wk-job', { timeout: 6000 });
    await checkLang(page, lang, 'Работник: сегодня', data);
    await workerTab(page, 'my-hours');
    await page.waitForSelector('#myHours [data-testid="history-row"]', { timeout: 5000 });
    await checkLang(page, lang, 'Работник: часы', data);
    await workerTab(page, 'my-money');
    await page.waitForSelector('#screenMyMoney [data-testid="pay-topay"]', { timeout: 5000 });
    await checkLang(page, lang, 'Работник: деньги', data);
    await workerTab(page, 'my-items');
    await page.waitForSelector('#myItems [data-testid="my-item"]', { timeout: 5000 });
    await checkLang(page, lang, 'Работник: инвентарь', data);
  }

  async function langManager(data, lang) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('#screenManagerDash [data-lang-switch] [data-lang="' + lang + '"]');
    await page.waitForFunction((s) => {
      const l = document.querySelector('.bottom-nav__item[data-nav-target="tasks"] .nav-label');
      return l && l.innerText.trim() === s;
    }, EXPECT[lang].tasks, { timeout: 6000 });
    await managerTab(page, 'dash');
    await page.waitForSelector('#screenManagerDash:not([hidden]) [data-testid="day-summary"]', { timeout: 6000 });
    await checkLang(page, lang, 'Сегодня руководителя (с подсказками)', data);
    await dismissHints(page);
    // Часы человека (шторка), «Какая работа?», «Кто едет?», «Часы за сегодня»
    await page.click('[data-testid="day-row"][data-user="' + SEED.worker.id + '"]');
    await waitVisible(page, '.sheet [data-testid="day-chips"]');
    await checkLang(page, lang, 'Часы человека', data);
    await closeAnySheet(page);
    await page.click('#screenManagerDash [data-testid="day-assign"]');
    await waitVisible(page, '#screenDayJob [data-testid="day-pick-job"]');
    await checkLang(page, lang, 'Какая работа', data);
    await page.click('#screenDayJob [data-testid="day-pick-job"][data-task="' + SEED.task_harvest + '"]');
    await waitVisible(page, '#screenDayPeople [data-testid="day-all"]');
    await checkLang(page, lang, 'Кто едет', data);
    await managerTab(page, 'dash');
    await page.click('#screenManagerDash [data-testid="day-hours"]');
    await waitVisible(page, '#screenDayHours [data-testid="day-all-hours"]');
    await checkLang(page, lang, 'Часы за сегодня', data);
    // Задания
    await managerTab(page, 'tasks');
    await waitVisible(page, '#tasksList [data-task-id]');
    await checkLang(page, lang, 'Задания: активные', data);
    await page.click('#tasksSegment [data-tasks-seg="done"]');
    await waitVisible(page, '#tasksList .empty');
    await checkLang(page, lang, 'Задания: завершённые', data);
    await page.click('#tasksSegment [data-tasks-seg="active"]');
    await waitVisible(page, '#tasksList [data-task-id]');
    // матрица
    await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
    await waitVisible(page, '#screenMatrix table.matrix');
    await checkLang(page, lang, 'Матрица', data);
    await tgBack(page);
    await page.waitForSelector('#screenTasks:not([hidden])');
    // ввод часов руководителем (с полем причины)
    await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
    const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
    await waitVisible(page, inp);
    await page.fill(inp, '5');
    await page.dispatchEvent(inp, 'input');
    await waitVisible(page, '#heReasonField');
    await checkLang(page, lang, 'Ввод часов руководителем', data);
    await managerTab(page, 'tasks');
    // новое задание
    await page.click('[data-action="new-task"]');
    await waitVisible(page, '#newTaskForm');
    await checkLang(page, lang, 'Новое задание', data);
    await managerTab(page, 'tasks');
    // Деньги
    await managerTab(page, 'money');
    await waitVisible(page, '#screenMoney [data-testid="pay-total"]');
    await checkLang(page, lang, 'Деньги', data);
    await page.click('[data-action="pay-advance-open"]');
    await waitVisible(page, '#advUser');
    await checkLang(page, lang, 'Аванс', data);
    await closeAnySheet(page);
    // Люди
    await managerMenu(page, 'open-team', '#screenTeam #teamList [data-user-id]');
    await checkLang(page, lang, 'Люди', data);
    await page.click('#btnAddWorker');
    await waitVisible(page, '#teamAddForm');
    await checkLang(page, lang, 'Люди: добавить', data);
    await closeAnySheet(page);
    // доска #19: одно касание — сразу карточка
    await page.click('#teamList [data-user-id="' + SEED.worker.id + '"]');
    await waitVisible(page, '#userSummaryBody .stat');
    await checkLang(page, lang, 'Карточка работника', data);
    await page.click('#userSummaryBody [data-action="person-edit"]');
    await waitVisible(page, '#userEditForm');
    await checkLang(page, lang, 'Карточка: изменить', data);
    await closeAnySheet(page);
    await page.click('#userSummaryBody [data-action="person-give"]');
    await waitVisible(page, '.sheet [data-testid="give-sheet"]');
    await checkLang(page, lang, 'Карточка: выдать предмет', data);
    await closeAnySheet(page);
    await tgBack(page);
    await waitVisible(page, '#teamList [data-user-id]');
    await page.click('#teamSegment [data-team-tab="inventory"]');
    await page.waitForFunction(() => /Секатор №3/.test(document.getElementById('inventoryList').innerText),
      null, { timeout: 5000 });
    await checkLang(page, lang, 'Инвентарь', data);
    await page.click('#inventoryList [data-action="inv-holding"]');
    await waitVisible(page, '.sheet [data-testid="holding-sheet"]');
    await checkLang(page, lang, 'Инвентарь: у человека', data);
    await page.click('.sheet [data-testid="hold-pass"]');
    await waitVisible(page, '.sheet [data-testid="give-sheet"]');
    await checkLang(page, lang, 'Инвентарь: передать', data);
    await closeAnySheet(page);
    await page.locator('#inventoryList [data-testid="inv-card"] .inv-item__name').first().click();
    await waitVisible(page, '.sheet [data-testid="item-sheet"]');
    await checkLang(page, lang, 'Инвентарь: предмет', data);
    await closeAnySheet(page);
    await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
    await waitVisible(page, '#inventoryList [data-testid="inv-group"]');
    await checkLang(page, lang, 'Инвентарь: у кого что', data);
    await closeAnySheet(page);
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await checkLang(page, lang, 'Инвентарь: добавить', data);
    await closeAnySheet(page);
    // Заказчики
    await managerMenu(page, 'open-clients', '#screenTeam #clientsList [data-client-id]');
    await checkLang(page, lang, 'Заказчики', data);
    await page.click('#clientsList [data-client-id]');
    await waitVisible(page, '#ceLocations .row-line');
    await checkLang(page, lang, 'Заказчик: карточка', data);
    await closeAnySheet(page);
    await page.click('#btnAddClient');
    await waitVisible(page, '#clientAddForm');
    await checkLang(page, lang, 'Заказчик: добавить', data);
    await closeAnySheet(page);
    // Отчёты
    await managerMenu(page, 'open-reports', '#screenReports');
    await page.waitForFunction(() => /Пётр Сидоров/.test(document.getElementById('reportsBody').innerText),
      null, { timeout: 6000 });
    await checkLang(page, lang, 'Отчёты: выплаты', data);
    await page.click('#reportsSegment [data-reports-tab="summary"]');
    await page.waitForFunction(() => /Ферма Солнечная/.test(document.getElementById('reportsBody').innerText),
      null, { timeout: 6000 });
    await checkLang(page, lang, 'Отчёты: сводка', data);
  }

  // вкладка «Выплаты» рисует людей, «Отчёты» — заказчиков
  const reportsReady = (page, re) => page.waitForFunction(
    (src) => new RegExp(src).test(document.getElementById('reportsBody').innerText),
    (re || /Пётр Сидоров/).source, { timeout: 6000 });

  return {
    /* ---------- Руководитель: вкладка «Люди» ---------- */

    // Список людей, карточка работника (имя, часы, деньги, инвентарь) и вкладка «Инвентарь».
    async manager_team(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-team', '#screenTeam #teamList [data-user-id]');
      const list = await text(page, '#teamList');
      data.list = list;
      for (const n of ['Анна Руководитель', 'Пётр Сидоров', 'Олег Иванов', 'Иван Петров']) {
        expect(list.includes(n), 'в списке людей нет «' + n + '»: ' + list);
      }
      // доска #19: одно касание по человеку — сразу карточка, без промежуточной шторки
      await page.click('#teamList [data-user-id="' + SEED.worker.id + '"]');
      await waitVisible(page, '#userSummaryBody .stat');
      expect(await page.locator('.sheet').count() === 0, 'перед карточкой открылась шторка');
      const card = await text(page, '#userSummaryBody');
      data.card = card;
      for (const s of ['Пётр Сидоров', '4 ч', '50,00 €', '12,50 €/ч', 'Секатор №3', 'Полив · Поле 2']) {
        expect(card.includes(s), 'в карточке работника нет «' + s + '»: ' + card);
      }
      // назад -> «Люди»; сегмент «Инвентарь»
      await tgBack(page);
      await waitVisible(page, '#teamList [data-user-id]');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await page.waitForFunction(() => /Секатор №3/.test(document.getElementById('inventoryList').innerText),
        null, { timeout: 5000 });
      const inv = await text(page, '#inventoryList');
      data.inv = inv;
      expect(inv.includes('Пётр Сидоров'), 'в инвентаре не указан держатель Пётр: ' + inv);
    },

    // Руководитель выдаёт «Секатор №3» Олегу (holder_id проверяет pytest).
    async manager_inventory_handover(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-team', '#screenTeam #teamList [data-user-id]');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await waitVisible(page, '#inventoryList [data-action="inv-view"]');
      await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
      await page.click('#inventoryList [data-action="inv-pass"][data-user="' + SEED.worker.id + '"]');
      await page.click('.sheet [data-action="inv-give-one"][data-user="' + SEED.worker2.id + '"]');
      await page.waitForFunction(() => /Олег Иванов/.test(document.getElementById('inventoryList').innerText),
        null, { timeout: 5000 });
      data.afterAssign = await text(page, '#inventoryList');
    },

    // Руководитель возвращает «Секатор №3» на склад (holder_id IS NULL проверяет pytest).
    async manager_inventory_return(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-team', '#screenTeam #teamList [data-user-id]');
      await page.click('#teamSegment [data-team-tab="inventory"]');
      await waitVisible(page, '#inventoryList [data-action="inv-view"]');
      await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
      await waitVisible(page, '#inventoryList [data-action="inv-return-all"]');
      await page.click('#inventoryList [data-action="inv-return-all"]');
      await page.waitForFunction(() => /на складе/i.test(document.getElementById('inventoryList').innerText),
        null, { timeout: 5000 });
      expect(await page.locator('#inventoryList [data-action="inv-return-all"]').count() === 0,
        'после возврата осталась кнопка возврата');
      data.afterReturn = await text(page, '#inventoryList');
    },

    /* ---------- Руководитель: «Люди» -> Заказчики ---------- */

    async manager_clients(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-clients', '#screenTeam #clientsList [data-client-id]');
      const list = await text(page, '#clientsList');
      expect(list.includes('Ферма Солнечная'), 'нет «Ферма Солнечная»: ' + list);
      await page.click('#clientsList [data-client-id]');
      await waitVisible(page, '#ceLocations .row-line');
      const locs = await text(page, '#ceLocations');
      data.locs = locs;
      for (const l of ['Поле 1 (север)', 'Поле 2']) {
        expect(locs.includes(l), 'в карточке заказчика нет «' + l + '»: ' + locs);
      }
      expect(await page.inputValue('#ceName') === 'Ферма Солнечная', 'в форме заказчика другое имя');
    },

    /* ---------- Руководитель: «Деньги» -> Отчёты ---------- */

    // Обе вкладки отчётов рисуются, показывают людей, часы с «ч» и числа; смена периода работает.
    async manager_reports_tabs(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-reports', '#screenReports');
      await reportsReady(page);
      const pay = await text(page, '#reportsBody');
      data.payouts = pay;
      for (const s of ['Пётр Сидоров', 'Олег Иванов', '4 ч', '6 ч']) {
        expect(pay.includes(s), 'вкладка «Выплаты» без «' + s + '»: ' + pay);
      }
      expect(/\d+[.,]\d\d/.test(pay), 'во вкладке «Выплаты» нет денежных сумм: ' + pay);
      await page.click('#reportsSegment [data-reports-tab="summary"]');
      await reportsReady(page, /Ферма Солнечная/);
      const sum = await text(page, '#reportsBody');
      data.summary = sum;
      for (const s of ['4 ч', '6 ч', '10 ч', 'Ферма Солнечная']) {
        expect(sum.includes(s), 'вкладка «Отчёты» без «' + s + '»: ' + sum);
      }
      expect(await page.locator('#reportsBody .stat').count() >= 5, 'в сводке мало плиток-итогов');
      // другой период: пусто
      await page.fill('#repStart', '2020-01-01');
      await page.fill('#repEnd', '2020-01-07');
      await page.dispatchEvent('#repEnd', 'change');
      await page.waitForFunction(() => {
        const d = document.getElementById('repData');
        return d && !d.querySelector('.skeleton') && !/10 ч/.test(d.innerText);
      }, null, { timeout: 6000 });
      // и обратно на «Выплаты»
      await page.click('#reportsSegment [data-reports-tab="payouts"]');
      await reportsReady(page);
    },

    // «По людям» в сводке показывает имена, а не «#2».
    async manager_reports_names(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-reports', '#screenReports');
      await page.click('#reportsSegment [data-reports-tab="summary"]');
      await reportsReady(page, /Ферма Солнечная/);
      const sum = await text(page, '#reportsBody');
      data.summary = sum;
      expect(!/#\d+/.test(sum), 'в «По людям» вместо имён номера: ' + sum);
      for (const n of ['Пётр Сидоров', 'Олег Иванов']) {
        expect(sum.includes(n), 'в «По людям» нет «' + n + '»: ' + sum);
      }
    },

    // Деньги в отчётах — с валютой в том же формате, что везде («30,00 €»).
    async manager_reports_money_format(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerMenu(page, 'open-reports', '#screenReports');
      await reportsReady(page);
      const bad = [];
      const scan = async (tab) => {
        const s = await text(page, '#reportsBody');
        for (const m of s.matchAll(/\d+[.,]\d{2}(?!\d)(?! €)/g)) bad.push(tab + ': ' + m[0]);
      };
      await scan('payouts');
      await page.click('#reportsSegment [data-reports-tab="summary"]');
      await reportsReady(page, /Ферма Солнечная/);
      await scan('summary');
      data.bad = bad;
      expect(bad.length === 0, 'суммы без « €»: ' + bad.join('; '));
    },

    /* ---------- Руководитель: задание ---------- */

    // Тап по карточке «Полив» -> матрица «Часы по дням»: Пётр 4, Олег 6.
    async manager_task_matrix(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
      await waitVisible(page, '#screenMatrix table.matrix');
      const rows = await page.$$eval('#matrixBody tr', (trs) =>
        trs.map((tr) => Array.from(tr.children).map((c) => c.innerText.trim())));
      data.rows = rows;
      const p = rows.find((r) => r[0] === 'Пётр Сидоров');
      const o = rows.find((r) => r[0] === 'Олег Иванов');
      expect(p && p.slice(1).includes('4'), 'в матрице у Петра нет 4: ' + JSON.stringify(rows));
      expect(o && o.slice(1).includes('6'), 'в матрице у Олега нет 6: ' + JSON.stringify(rows));
      expect((await text(page, '#matrixBody')).includes('Полив'), 'в матрице нет названия задания');
      await tgBack(page);
      await page.waitForSelector('#screenTasks:not([hidden])', { timeout: 4000 });
    },

    // Экран задания: тап по ячейке Петра за сегодня -> ввод часов (4 -> 5 с причиной) -> назад на экран задания.
    async manager_task_cell_edit(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
      await waitVisible(page, '#screenMatrix table.matrix');
      const cell = '#matrixBody td[data-mx-user="' + SEED.worker.id + '"][data-mx-date="' + SEED.today + '"]';
      expect((await text(page, cell)).trim() === '4', 'в ячейке Петра за сегодня не 4');
      await page.click(cell);
      const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
      await waitVisible(page, inp);
      expect(await page.locator('#hePeople .he-input').count() === 1, 'в форме не только Пётр');
      await page.fill(inp, '5');
      await page.dispatchEvent(inp, 'input');
      await waitVisible(page, '#heReasonField');
      await page.fill('#heReason', 'Ошибся при записи');
      await page.dispatchEvent('#heReason', 'input');
      await page.click('#heSave');
      await waitVisible(page, '#screenMatrix table.matrix');
      await page.waitForFunction((c) => {
        const el = document.querySelector(c);
        return el && el.innerText.trim() === '5';
      }, cell, { timeout: 5000 });
      await page.waitForTimeout(800);
      expect(await page.locator('.sheet').count() === 0, 'после правки открылся лист');
      expect((await visibleScreens(page)).includes('screenMatrix'), 'не вернулись на экран задания');
    },

    // Экран задания: «Завершить задание» -> подтверждение Telegram -> задание завершено, список «Задания».
    async manager_task_finish_screen(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
      await waitVisible(page, '#screenMatrix [data-action="mx-enter-hours"]');
      await page.click('#screenMatrix [data-action="mx-finish"]');
      await page.waitForSelector('#screenTasks:not([hidden])', { timeout: 5000 });
      await page.waitForFunction((id) => !document.querySelector('#tasksList [data-task-id="' + id + '"]'),
        SEED.task_water, { timeout: 5000 });
      const calls = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').length);
      expect(calls === 1, 'showConfirm вызван ' + calls + ' раз');
    },

    // Правка часов Петра на «Поливе» 4 -> 5: без причины кнопка заблокирована, с причиной — сохраняется
    // и открывается лист задания с итогом 11 ч (БД и аудит проверяет pytest).
    async manager_edit_hours(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
      const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
      await waitVisible(page, inp);
      const people = await text(page, '#hePeople');
      expect(/внесено/i.test(people), 'нет пометки «уже внесено»: ' + people);
      await page.fill(inp, '5');
      await page.dispatchEvent(inp, 'input');
      await waitVisible(page, '#heReasonField');
      expect(await page.isDisabled('#heSave'), 'без причины кнопка «Сохранить» не заблокирована');
      const hint = await text(page, '#heHint');
      expect(/причин/.test(hint), 'нет подсказки про причину: ' + hint);
      await page.fill('#heReason', 'Ошибся при записи');
      await page.dispatchEvent('#heReason', 'input');
      expect(!(await page.isDisabled('#heSave')), 'с причиной кнопка «Сохранить» осталась заблокированной');
      await page.click('#heSave');
      await page.waitForFunction(() => /Часы сохранены/.test(document.getElementById('toastRoot').innerText),
        null, { timeout: 5000 });
      // после сохранения теперь стабильно открыт лист задания — закрываем его
      await waitVisible(page, '.sheet [data-action="close-sheet"]');
      await page.click('.sheet [data-action="close-sheet"]');
      // новое значение видно в матрице задания
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] .card-title');
      await waitVisible(page, '#screenMatrix table.matrix');
      const rows = await page.$$eval('#matrixBody tr', (trs) =>
        trs.map((tr) => Array.from(tr.children).map((c) => c.innerText.trim())));
      data.rows = rows;
      const p = rows.find((r) => r[0] === 'Пётр Сидоров');
      expect(p && p.slice(1).includes('5') && !p.slice(1).includes('4'),
        'в матрице у Петра не 5: ' + JSON.stringify(rows));
    },

    // После сохранения правки руководитель должен остаться на листе задания с новыми итогами (11 ч).
    async manager_edit_hours_sheet(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
      const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
      await waitVisible(page, inp);
      await page.fill(inp, '5');
      await page.dispatchEvent(inp, 'input');
      await page.fill('#heReason', 'Ошибся при записи');
      await page.dispatchEvent('#heReason', 'input');
      await page.click('#heSave');
      await page.waitForFunction(() => /Часы сохранены/.test(document.getElementById('toastRoot').innerText),
        null, { timeout: 5000 });
      await page.waitForTimeout(1200);
      const sheet = await text(page, '.sheet');
      data.sheet = sheet;
      expect(sheet.includes('Полив') && sheet.includes('11 ч'),
        'после сохранения нет листа задания с итогом 11 ч: «' + sheet + '»');
    },

    // Причина не заполнена: сохранить нельзя, экран остаётся (БД не меняется — проверяет pytest).
    async manager_edit_hours_no_reason(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
      const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
      await waitVisible(page, inp);
      await page.fill(inp, '7');
      await page.dispatchEvent(inp, 'input');
      expect(await page.isDisabled('#heSave'), 'без причины кнопка не заблокирована');
      await page.locator('#heSave').click({ force: true, timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(500);
      const screens = await visibleScreens(page);
      expect(screens.includes('screenHoursEntry'), 'экран ввода часов закрылся без причины: ' + screens);
      expect(await page.locator('.sheet').count() === 0, 'без причины открылся лист задания');
    },

    // Завершить задание: правка часов -> лист задания -> «Завершить» (status=done проверяет pytest).
    async manager_finish_task(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'tasks');
      await page.click('#tasksList [data-task-id="' + SEED.task_water + '"] [data-action="enter-hours"]');
      const inp = '#hePeople .he-input[data-user="' + SEED.worker.id + '"]';
      await waitVisible(page, inp);
      await page.fill(inp, '5');
      await page.dispatchEvent(inp, 'input');
      // «назад» с экрана ввода открывает лист задания с кнопкой «Завершить задание»
      await tgBack(page);
      await waitVisible(page, '.sheet [data-action="finish-task"]');
      await page.click('.sheet [data-action="finish-task"]');
      await waitVisible(page, '.sheet [data-action="finish-task-yes"]');
      await page.click('.sheet [data-action="finish-task-yes"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 5000 });
      await page.waitForFunction((id) => !document.querySelector('#tasksList [data-task-id="' + id + '"]'),
        SEED.task_water, { timeout: 5000 });
      await page.click('#tasksSegment [data-tasks-seg="done"]');
      await waitVisible(page, '#tasksList [data-task-id="' + SEED.task_water + '"]');
      expect((await text(page, '#tasksList')).includes('Полив'), 'во вкладке «Завершённые» нет «Полив»');
    },

    /* ---------- Руководитель: Деньги ---------- */

    // Периоды «Прошлый месяц» и обратно «Этот месяц».
    async manager_money_periods(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'money');
      await waitVisible(page, '#screenMoney [data-testid="pay-row"]');
      const ready = (k) => page.waitForFunction((p) => {
        const b = document.querySelector('#screenMoney [data-period="' + p + '"]');
        return b && b.classList.contains('is-active') && !document.querySelector('#payTable .skeleton');
      }, k, { timeout: 5000 });
      const sinceLabel = await text(page, '#screenMoney [data-testid="pay-period"]');
      // «Этот месяц» — отчёт за даты: те же люди и суммы, но закрывать расчёт отсюда нельзя.
      await page.click('#screenMoney [data-period="month"]');
      await ready('month');
      const monthLabel = await text(page, '#screenMoney [data-testid="pay-period"]');
      data.labels = [sinceLabel, monthLabel];
      expect(monthLabel && monthLabel !== sinceLabel, 'период не сменился: ' + monthLabel);
      expect((await text(page, '#screenMoney [data-testid="pay-total"]')).includes('90,00 €'), 'итог месяца не 90,00 €');
      expect(await page.locator('#screenMoney [data-action="pay-all"], #screenMoney [data-action="pay-one"]').count() === 0,
        'в отчёте за месяц есть кнопки выплаты');
      // «Свой»: даты выбираются; вчерашний день пуст, сегодня — Пётр.
      await page.click('#screenMoney [data-period="custom"]');
      await ready('custom');
      await waitVisible(page, '#payFrom');
      const y = new Date(SEED.today + 'T00:00:00');
      y.setDate(y.getDate() - 1);
      const yIso = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' +
        String(y.getDate()).padStart(2, '0');
      await page.fill('#payFrom', yIso);
      await page.fill('#payTo', yIso);
      await page.dispatchEvent('#payTo', 'change');
      await page.waitForFunction(() => /нет часов/.test(document.getElementById('payTable').innerText),
        null, { timeout: 5000 });
      await page.fill('#payTo', SEED.today);
      await page.dispatchEvent('#payTo', 'change');
      await page.waitForFunction(() => /Пётр/.test(document.getElementById('payTable').innerText),
        null, { timeout: 5000 });
      await page.click('#screenMoney [data-period="since"]');
      await ready('since');
      expect(await text(page, '#screenMoney [data-testid="pay-period"]') === sinceLabel,
        'после возврата на «С последнего расчёта» период не вернулся');
      expect(await page.locator('#payFrom').count() === 0, 'поля «Свой» остались');
    },

    // После «Отметить всем»: «С последнего расчёта» — 0 и строка о выплате,
    // а отчёт «Этот месяц» по-прежнему показывает заработанное за месяц.
    async manager_money_since_close(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await managerTab(page, 'money');
      await waitVisible(page, '#screenMoney [data-action="pay-all"]');
      await page.click('[data-action="pay-all"]');
      await waitVisible(page, '#screenMoney [data-testid="pay-closed"]');
      const calls = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').length);
      expect(calls === 1, 'подтверждение закрытия показано ' + calls + ' раз');
      const label = await text(page, '#screenMoney [data-testid="pay-period"]');
      data.label = label;
      expect(/\d/.test(label), 'у периода «С последнего расчёта» нет дат: ' + label);
      const body = await text(page, '#payTable');
      expect(!body.includes('90,00 € ·') && body.includes('Последний расчёт'), 'после выплаты: ' + body);
      await page.click('#screenMoney [data-period="month"]');
      await page.waitForFunction(() => /90,00/.test(
        (document.querySelector('#screenMoney [data-testid="pay-total"]') || {}).textContent || ''),
        null, { timeout: 5000 });
      for (const p of ['custom', 'since', 'month']) {
        await page.click('#screenMoney [data-period="' + p + '"]');
        await page.waitForFunction((k) => {
          const b = document.querySelector('#screenMoney [data-period="' + k + '"]');
          return b && b.classList.contains('is-active') && !document.querySelector('#payTable .skeleton');
        }, p, { timeout: 5000 });
      }
    },

    /* ---------- Работник: офлайн-очередь ---------- */

    // Очередь с записью: без сети — плашка; сеть вернулась (событие online) — запись ушла.
    async worker_offline_queue(data) {
      const { page } = await openApp(SEED.worker.tg_id);
      await page.context().setOffline(true);
      await queueHours(page, SEED.task_harvest, SEED.today);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#offlineBanner', { state: 'visible', timeout: 5000 });
      const banner = await text(page, '#offlineBanner');
      data.banner = banner;
      expect(/^⏳ 1 /.test(banner), 'нет плашки очереди: ' + banner);
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '[]').length === 0,
        OFFLINE_KEY, { timeout: 6000 });
      await page.waitForFunction(() => {
        const b = document.getElementById('offlineBanner');
        return b && b.hidden;
      }, null, { timeout: 4000 });
      // дубль (сервер ответит 409): очередь всё равно очищается, лишней записи нет
      await queueHours(page, SEED.task_harvest, SEED.today);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '[]').length === 0,
        OFFLINE_KEY, { timeout: 6000 });
    },

    // То же, но очередь уходит при следующем запуске приложения (перезагрузка страницы).
    async worker_offline_reload(data) {
      const { page } = await openApp(SEED.worker.tg_id);
      await queueHours(page, SEED.task_harvest, SEED.today);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '[]').length === 0,
        OFFLINE_KEY, { timeout: 8000 });
      await page.waitForFunction(() => {
        const l = document.getElementById('screenLoading');
        return l && l.hidden;
      }, null, { timeout: 8000 });
    },

    /* ---------- Языки ---------- */

    async lang_worker_uk(data) { return langWorker(data, 'uk'); },
    async lang_worker_es(data) { return langWorker(data, 'es'); },
    async lang_manager_uk(data) { return langManager(data, 'uk'); },
    async lang_manager_es(data) { return langManager(data, 'es'); },
  };
};
