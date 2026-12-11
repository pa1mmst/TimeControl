// Сценарии этапа 1 ТЗ 11.11.2026 («понятность»). Подключаются из scenarios.js.
// Сид (tests/browser/seed.py): Пётр (worker) и Олег (worker2) сегодня отметились на «Поливе»
// (4 ч и 6 ч), Иван (worker3) назначен на «Сбор урожая — томаты» и сегодня часов не записал.
'use strict';
const { openApp, visibleScreens, text, norm, expect } = require('./harness');

const ROLE_WORDS = /Сотрудник|Руководитель|Пользователь|Работник/;

// Цвет «красный»: заметно больше красного, чем зелёного и синего.
function isRed(rgb) {
  const m = String(rgb).match(/\d+/g);
  if (!m) return false;
  const [r, g, b] = m.map(Number);
  return r > 170 && g < 110 && b < 110;
}

async function gotoTab(page, tab) {
  await page.click('.bottom-nav__item[data-nav-target="' + tab + '"]');
  await page.waitForTimeout(700);
}

async function waitVisible(page, sel) {
  await page.waitForSelector(sel, { state: 'visible', timeout: 6000 });
}

async function dismissHintsIfAny(page) {
  const b = page.locator('.screen:not([hidden]) [data-action="hint-dismiss"]').first();
  if (await b.count()) await b.click();
}

async function cardTitles(page, screenSel) {
  return page.$$eval(screenSel + ' .card-title', (els) => els.map((e) => e.innerText.trim()));
}

async function readabilityCheck(data, scheme) {
    const { page } = await openApp(SEED_REF.worker.tg_id, { colorScheme: scheme });
    const r = await page.evaluate(() => {
      const lum = (c) => {
        const [r, g, b] = (c.match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(Number).map((v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const bgOf = (el) => {
        for (let e = el; e; e = e.parentElement) {
          const c = getComputedStyle(e).backgroundColor;
          if (c && !/rgba\(.*,\s*0\)$/.test(c) && c !== 'transparent') return c;
        }
        return 'rgb(255, 255, 255)';
      };
      const contrast = (el) => {
        const a = lum(getComputedStyle(el).color);
        const b = lum(bgOf(el));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      const vis = (el) => el.offsetParent !== null && el.innerText.trim() !== '';
      const body = parseFloat(getComputedStyle(document.body).fontSize);
      const small = Array.from(document.querySelectorAll('#screenToday *'))
        .filter((e) => vis(e) && e.children.length === 0)
        .map((e) => ({ t: e.innerText.trim().slice(0, 40), fs: parseFloat(getComputedStyle(e).fontSize) }))
        .filter((x) => x.fs < 14);
      const lowContrast = Array.from(document.querySelectorAll('#screenToday *'))
        .filter((e) => vis(e) && e.children.length === 0)
        .map((e) => ({ t: e.innerText.trim().slice(0, 40), c: Math.round(contrast(e) * 100) / 100 }))
        .filter((x) => x.c < 4.5);
      const lowButtons = Array.from(document.querySelectorAll('#screenToday .btn, .bottom-nav__item'))
        .filter((e) => e.offsetParent !== null)
        .map((e) => ({ t: e.innerText.trim().slice(0, 30), h: e.getBoundingClientRect().height }))
        .filter((x) => x.h < 44);
      const bgLum = Math.round(lum(bgOf(document.body)) * 1000) / 1000;
      return { body, small, lowContrast, lowButtons, bgLum };
    });
    Object.assign(data, r);
    expect(r.body >= 16, 'шрифт body ' + r.body + 'px < 16');
    expect(r.small.length === 0, 'текст мельче 14px: ' + JSON.stringify(r.small));
    expect(r.lowContrast.length === 0, 'контраст < 4.5:1: ' + JSON.stringify(r.lowContrast));
    expect(r.lowButtons.length === 0, 'кнопки ниже 44px: ' + JSON.stringify(r.lowButtons));
}

let SEED_REF = null;

module.exports = (SEED) => (SEED_REF = SEED, {
  /* ---------- 4.2 Шапка + 4.4 читаемость ---------- */

  // Доска #11, шаг 6: шапки нет, ☰ нет ни на одном главном экране; дата — под «Сегодня»,
  // без подписи роли; у руководителя внизу 4 вкладки; язык — на «Сегодня» работника
  // и на вкладке «Люди» руководителя; ширина 390 px без горизонтальной прокрутки.
  // Язык (доска #11, отзыв владельца): RU · ES · UK — на виду, в заголовке «Сегодня».
  async header_clean(data) {
    const noMenu = (page) => page.evaluate(() => ({
      header: document.querySelectorAll('.app-header').length,
      burger: Array.from(document.querySelectorAll('button')).filter((b) =>
        b.offsetParent !== null && b.innerText.includes('☰')).length,
      wide: document.documentElement.scrollWidth > window.innerWidth,
    }));
    for (const who of ['worker', 'manager']) {
      const { page } = await openApp(SEED[who].tg_id);
      const first = who === 'worker' ? 'screenToday' : 'screenManagerDash';
      const date = await text(page, '#' + first + ' [data-screen-date]');
      data[who + '_date'] = date;
      expect(/\d/.test(date) && !ROLE_WORDS.test(date), who + ': под «Сегодня» нет даты: ' + date);
      // Язык на виду: RU · ES · UK вверху первого экрана, текущий подсвечен
      const sw = await page.evaluate((id) => {
        const g = document.querySelector('#' + id + ' [data-lang-switch]');
        if (!g || g.offsetParent === null) return null;
        const r = g.getBoundingClientRect();
        const btns = Array.from(g.querySelectorAll('[data-lang]'));
        return {
          bottom: r.bottom, right: r.right,
          labels: btns.map((b) => b.innerText.trim()),
          active: btns.filter((b) => b.classList.contains('is-active')).map((b) => b.getAttribute('data-lang')),
          minH: Math.min(...btns.map((b) => b.getBoundingClientRect().height)),
        };
      }, first);
      data[who + '_lang'] = sw;
      expect(sw && sw.bottom < 200 && sw.right <= 390, who + ': язык не на виду вверху «Сегодня»: ' + JSON.stringify(sw));
      expect(sw.labels.join('|') === 'RU|ES|UK', who + ': кнопки языка ' + sw.labels);
      expect(sw.active.join() === 'ru', who + ': подсвечен не русский: ' + sw.active);
      expect(sw.minH >= 44, who + ': кнопки языка ниже 44px: ' + sw.minH);
      const screens = who === 'worker'
        ? [[null, 'screenToday']]
        : [[null, 'screenManagerDash'], ['tasks', 'screenTasks'], ['money', 'screenMoney'], ['team', 'screenTeam']];
      for (const [tab, screen] of screens) {
        if (tab) await gotoTab(page, tab);
        const r = await noMenu(page);
        expect(!r.header, who + ': на ' + screen + ' есть шапка');
        expect(!r.burger, who + ': на ' + screen + ' есть ☰');
        expect(!r.wide, who + ': на ' + screen + ' горизонтальная прокрутка');
      }
      if (who === 'manager') {
        const tabs = await page.$$eval('.bottom-nav__item:not([hidden])', (els) => els.map((e) => e.innerText.trim()));
        data.tabs = tabs;
        expect(tabs.join('|') === 'Сегодня|Задания|Деньги|Люди', 'вкладки: ' + tabs);
        expect(await page.isVisible('#screenTeam [data-lang-switch]'), 'на «Люди» нет выбора языка');
      } else {
        expect(!(await page.isVisible('#bottomNav')), 'у работника видны вкладки');
        expect(await page.isVisible('#screenToday [data-lang-switch]'), 'на «Сегодня» работника нет выбора языка');
      }
    }
  },

  // 4.4: основной текст от 16 px, кнопки от 44 px, второстепенный текст контрастный (>= 4.5:1).
  async readability(data) { return readabilityCheck(data, 'light'); },

  // 4.4: тёмная тема Telegram (colorScheme=dark): тёмный фон и те же требования к тексту.
  async readability_dark(data) {
    await readabilityCheck(data, 'dark');
    expect(data.bgLum < 0.2, 'в тёмной теме фон не тёмный, яркость ' + data.bgLum);
  },

  // 4.3 + доска #11 п. 16: первый запуск — одна строка подсказки; «Понятно» её убирает, после перезапуска её нет.
  async first_run_hints(data) {
    for (const who of ['worker', 'manager']) {
      const { page } = await openApp(SEED[who].tg_id);
      const hints = page.locator('.screen:not([hidden]) [data-testid="hint"]');
      const n = await hints.count();
      data[who] = n;
      expect(n === 1, who + ': подсказок ' + n + ', ждём одну строку');
      await page.locator('.screen:not([hidden]) [data-action="hint-dismiss"]').first().click();
      await page.waitForTimeout(400);
      expect(await hints.count() === 0, who + ': «Понятно» не убрал подсказки');
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.getElementById('screenLoading').hidden, null, { timeout: 10000 });
      await page.waitForTimeout(500);
      expect(await page.locator('[data-testid="hint"]').count() === 0, who + ': подсказки вернулись после перезапуска');
    }
  },

  /* ---------- 4.2 Работник, «Сегодня» ---------- */

  // Три строки денег с подписями; без пояснения про минус, если минуса нет.
  async worker_today_money(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const rows = {
      earned: ['Заработано', '50,00 €'], advances: ['Авансы', '20,00 €'], topay: ['К выплате', '30,00 €'],
    };
    for (const [k, [label, sum]] of Object.entries(rows)) {
      const tx = await text(page, '#screenToday [data-testid="pay-' + k + '"]');
      data[k] = tx;
      expect(tx.includes(label) && tx.includes(sum), 'pay-' + k + ': ждём «' + label + '» и «' + sum + '», есть: ' + tx);
    }
    expect(await page.locator('#screenToday [data-testid="pay-negative-note"]').count() === 0,
      'пояснение про минус при плюсовом остатке');
  },

  // Аванс больше заработка: пояснение текстом, сумма обычным цветом (pytest добавляет аванс 100 €).
  async worker_today_negative(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const note = await text(page, '#screenToday [data-testid="pay-negative-note"]');
    data.note = note;
    expect(note.includes('Аванс больше заработка на 70,00 €'), 'нет пояснения про минус: ' + note);
    const color = await page.$eval('#screenToday [data-testid="pay-topay"]', (e) => getComputedStyle(e).color);
    data.color = color;
    expect(!isRed(color), 'строка «К выплате» красная: ' + color);
  },

  // Коллеги — простой текст «С вами: …», не кнопки и не чипы.
  async worker_coworkers(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const card = page.locator('#screenToday .card', { hasText: 'Сбор урожая' }).first();
    const tx = norm(await card.locator('[data-testid="coworkers"]').innerText().catch(() => ''));
    data.coworkers = tx;
    expect(/^С вами: /.test(tx), 'нет строки «С вами: …»: ' + tx);
    for (const n of ['Олег Иванов', 'Иван Петров']) expect(tx.includes(n), 'в «С вами» нет ' + n);
    expect(!tx.includes('Пётр Сидоров'), 'в «С вами» указан сам работник');
    expect(await card.locator('[data-testid="coworkers"] button, [data-testid="coworkers"] .chip').count() === 0,
      'коллеги оформлены как кнопки/чипы');
  },

  // История в одном формате: «15 нояб. · Полив · Поле 2 · 4 ч».
  async worker_history_format(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    const rows = await page.$$eval('#screenToday [data-testid="history-row"]',
      (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').replace(/[  ]/g, ' ').trim()));
    data.rows = rows;
    expect(rows.length >= 1, 'нет строк истории [data-testid="history-row"]');
    const water = rows.find((r) => r.includes('Полив'));
    expect(water && /^\d{1,2} \S+ · Полив · Поле 2 · 4 ч$/.test(water), 'строка истории не в формате: ' + water);
  },

  // 4.3: быстрые кнопки часов 4, 6, 8, 10, 12 у работника (у руководителя — в manager_enter_for).
  async worker_quick_hours(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.click('[data-action="enter-hours"][data-id="' + SEED.task_harvest + '"]');
    const vals = await page.$$eval('#whQuick [data-wh]', (els) => els.map((e) => e.dataset.wh));
    data.vals = vals;
    expect(JSON.stringify(vals.filter((v) => v !== 'more')) === '["4","6","8","10","12"]', 'быстрые часы: ' + vals);
  },

  /* ---------- 4.2 Руководитель, «Сегодня» ---------- */

  // Доска #11, шаг 3: две плитки сверху, в каждом задании — люди с часами или «нет».
  async manager_dash_summary(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const checked = norm(await text(page, '#screenManagerDash [data-testid="dash-checked"]'));
    const hours = norm(await text(page, '#screenManagerDash [data-testid="dash-hours"]'));
    Object.assign(data, { checked, hours });
    expect(checked === '2 из 3', 'плитка «отметились»: ' + checked);
    expect(hours === '10 ч', 'плитка «за сегодня»: ' + hours);
    expect(await page.locator('#screenManagerDash .fab, #screenManagerDash [data-action="new-task"]').count() === 0,
      'кнопка нового задания всё ещё на «Сегодня»');
    // «Полив»: оба с часами — одна строка «2 из 2 · 10 ч», без списка людей и без кнопки.
    const water = page.locator('#screenManagerDash [data-testid="dash-task"][data-dash-task="' + SEED.task_water + '"]');
    const waterText = norm(await water.innerText());
    data.water = waterText;
    expect(waterText.includes('2 из 2') && waterText.includes('10 ч') && waterText.includes('✓'), 'Полив: ' + waterText);
    expect(await water.locator('[data-testid="dash-row"], [data-testid="dash-rest"]').count() === 0,
      'у отмеченного задания остались строки людей или кнопка');
    // «Сбор урожая»: Пётр и Олег с часами на «Поливе», Иван без часов.
    const harvest = page.locator('#screenManagerDash [data-testid="dash-task"][data-dash-task="' + SEED.task_harvest + '"]');
    const rows = await harvest.locator('[data-testid="dash-row"]').evaluateAll((els) =>
      els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    data.rows = rows;
    expect(JSON.stringify(rows) === JSON.stringify(['Пётр Сидоров есть 4 ч', 'Олег Иванов есть 6 ч', 'Иван Петров нет']),
      'строки «Сбора урожая»: ' + JSON.stringify(rows));
    const rest = norm(await harvest.locator('[data-testid="dash-rest"]').innerText());
    expect(rest === 'Остальным по 8 ч', 'кнопка: ' + rest);
    const redNames = await page.$$eval('#screenManagerDash *', (els) => els
      .filter((e) => e.children.length === 0 && /Иван Петров|Пётр Сидоров|Олег Иванов/.test(e.innerText || ''))
      .map((e) => getComputedStyle(e).color));
    expect(!redNames.some(isRed), 'имена людей красным: ' + redNames);
  },

  // Нажатие на человека без часов — шторка «Часы за сегодня» с этим заданием (быстрые часы 4…12).
  // pytest проверяет запись.
  async manager_enter_for(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const harvest = '#screenManagerDash [data-testid="dash-task"][data-dash-task="' + SEED.task_harvest + '"]';
    await page.click(harvest + ' [data-testid="dash-row"][data-user="' + SEED.worker3.id + '"]');
    await waitVisible(page, '#whQuick');
    const title = norm(await text(page, '.sheet'));
    data.sheet = title;
    expect(title.includes('Иван Петров') && title.includes('Сбор урожая'), 'шторка: ' + title);
    expect(await page.locator('.sheet #efTasks').count() === 0, 'в шторке выбор задания, а задание уже выбрано');
    const vals = await page.$$eval('#whQuick [data-wh]', (els) => els.map((e) => e.dataset.wh));
    data.vals = vals;
    expect(JSON.stringify(vals.filter((v) => v !== 'more')) === '["4","6","8","10","12"]', 'быстрые часы руководителя: ' + vals);
    await page.click('#whQuick [data-wh="8"]');
    await page.click('#whSave');
    await page.waitForSelector(harvest + '.dash-task--done', { timeout: 6000 });
    const card = norm(await text(page, harvest));
    data.card = card;
    expect(card.includes('1 из 3') && card.includes('8 ч'), '«Сбор урожая» после записи: ' + card);
  },

  // «Остальным по 8 ч»: одно нажатие, только тем, у кого нет часов нигде; «Ещё N»; нажатие
  // на человека с часами — экран часов на него, «Назад» — снова «Сегодня» без шторки.
  // pytest добавляет трёх людей на «Сбор урожая» и Ивану 8 ч, потом проверяет записи.
  async manager_dash_rest(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await dismissHintsIfAny(page);
    const harvest = '#screenManagerDash [data-testid="dash-task"][data-dash-task="' + SEED.task_harvest + '"]';
    const checked = norm(await text(page, '#screenManagerDash [data-testid="dash-checked"]'));
    const hours = norm(await text(page, '#screenManagerDash [data-testid="dash-hours"]'));
    Object.assign(data, { checked, hours });
    expect(checked === '3 из 6' && hours === '18 ч', 'плитки: ' + checked + ' / ' + hours);
    expect(await page.locator(harvest + ' [data-testid="dash-row"]').count() === 4, 'видно не 4 человека');
    const more = norm(await text(page, harvest + ' [data-action="dash-more"]'));
    data.more = more;
    expect(more.startsWith('Ещё 2'), 'строка «Ещё»: ' + more);
    await page.click(harvest + ' [data-action="dash-more"]');
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 6,
      harvest + ' [data-testid="dash-row"]', { timeout: 3000 });
    // Иван с часами: экран часов на одного Ивана.
    await page.click(harvest + ' [data-testid="dash-row"][data-user="' + SEED.worker3.id + '"]');
    await waitVisible(page, '#screenHoursEntry #hePeople .he-row');
    const heRows = await page.locator('#hePeople .he-row').count();
    expect(heRows === 1, 'на экране часов ' + heRows + ' человек, ждём только Ивана');
    expect(!(await page.isVisible('#btnBackHoursEntry')), 'в Telegram видна вторая кнопка «Назад»');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForSelector('#screenManagerDash:not([hidden]) ' + '[data-testid="dash-rest"]', { timeout: 6000 });
    await page.waitForTimeout(400);
    expect(await page.locator('.sheet').count() === 0, 'после «Назад» открылась шторка задания');
    // Двойное нажатие не пишет дважды.
    const btn = page.locator(harvest + ' [data-testid="dash-rest"]');
    await btn.dblclick();
    await page.waitForSelector(harvest + '.dash-task--done', { timeout: 8000 });
    const toastText = norm(await text(page, '#toast'));
    data.toast = toastText;
    expect(toastText === 'Записано по 8 ч: 3 чел.', 'тост: ' + toastText);
    expect(!(await page.locator('#screenManagerDash').isHidden()), 'второе нажатие ушло в карточку задания');
    const after = norm(await text(page, '#screenManagerDash [data-testid="dash-checked"]'));
    data.after = after;
    expect(after === '6 из 6', 'после записи: ' + after);
  },

  /* ---------- 4.2 Руководитель, «Задания» + 4.3 пустые экраны ---------- */

  async manager_tasks_list(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const dash = await cardTitles(page, '#screenManagerDash');
    await gotoTab(page, 'tasks');
    const tasks = await cardTitles(page, '#screenTasks');
    const sorted = tasks.slice().sort((a, b) => a.localeCompare(b, 'ru'));
    Object.assign(data, { dash, tasks });
    expect(tasks.length === 2, 'на «Заданиях» не 2 задания: ' + tasks);
    expect(JSON.stringify(tasks) === JSON.stringify(sorted), 'задания не по названию: ' + tasks);
    expect(JSON.stringify(dash) === JSON.stringify(tasks), 'порядок на «Сегодня» и «Заданиях» разный');
    const badges = await page.$$eval('#screenTasks .badge', (els) => els.map((e) => e.innerText.trim()));
    expect(!badges.some((b) => /актив/i.test(b)), 'бейдж «Активно» на вкладке «Активные»: ' + badges);
    expect(!badges.some((b) => /учётчик|старш/i.test(b)), 'бейдж учётчика: ' + badges);
    await page.locator('#screenTasks .card', { hasText: 'Полив' }).first().click();
    await page.waitForTimeout(800);
    const opened = await visibleScreens(page);
    expect(opened.includes('screenMatrix'), 'карточка задания не открыла экран задания: ' + opened);
    const mt = await text(page, '#screenMatrix');
    expect(mt.includes('Часы по дням'), 'экран задания без заголовка «Часы по дням»');
    await gotoTab(page, 'tasks');
    const nb = page.locator('#screenTasks [data-action="new-task"]:visible');
    expect(await nb.count() >= 1, 'на «Заданиях» нет кнопки нового задания');
    expect(/Новое задание/.test(await nb.first().innerText()), 'текст кнопки: ' + (await nb.first().innerText()));
    await nb.first().click();
    await page.waitForTimeout(600);
    expect((await visibleScreens(page)).includes('screenNewTask'), 'кнопка не открыла форму задания');
  },

  async manager_tasks_empty(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks');
    await page.click('#tasksSegment [data-tasks-seg="done"]');
    await page.waitForTimeout(700);
    const list = await text(page, '#tasksList');
    data.list = list;
    expect(/Заданий нет/.test(list), 'пустой список без «Заданий нет»: ' + list);
    expect(await page.locator('#tasksList [data-action="new-task"]').count() === 1, 'в пустом списке нет «Создать задание»');
  },

  // Решение владельца 15.11: роли учётчика в интерфейсе нет. Новое задание создаётся без выбора учётчика.
  async manager_new_task_no_reporter(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await gotoTab(page, 'tasks');
    await page.locator('#screenTasks [data-action="new-task"]:visible').first().click();
    await page.waitForTimeout(500);
    await page.fill('#ntTitle', 'Обрезка винограда');
    await page.selectOption('#ntClient', { index: 1 });
    await page.waitForTimeout(400);
    await page.locator('#ntLocations [data-chip]').first().click();
    await page.locator('#ntWorkers [data-chip][data-id="' + SEED.worker.id + '"]').click();
    await page.waitForTimeout(300);
    const formText = await text(page, '#screenNewTask');
    data.form = formText;
    expect(!/учётчик|Старш/i.test(formText), 'в форме есть учётчик/старший');
    expect(!(await page.isVisible('#ntReporterField')), 'поле учётчика видно');
    await page.click('#ntSubmit');
    await page.waitForTimeout(1500);
    const err = await text(page, '#ntError');
    expect(!err || !(await page.isVisible('#ntError')), 'ошибка формы: ' + err);
  },

  /* ---------- 4.2 Навигация и вход ---------- */

  // Вложенный экран (задание из «Задания»): Telegram BackButton показан, зелёной «← Назад» нет,
  // вкладка «Задания» подсвечена; BackButton возвращает на «Задания» и прячется.
  // «Люди» — теперь вкладка, на ней BackButton не нужен.
  async nav_back_manager(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    const backVisible = () => page.evaluate(() => window.Telegram.WebApp.BackButton.isVisible);
    expect(!(await backVisible()), 'BackButton виден на корневом экране');
    await gotoTab(page, 'team');
    expect((await visibleScreens(page)).includes('screenTeam'), 'вкладка «Люди» не открылась');
    expect(!(await backVisible()), 'BackButton на вкладке «Люди»');
    await gotoTab(page, 'tasks');
    await page.click('#screenTasks [data-task-id]');
    await waitVisible(page, '#screenMatrix');
    data.opened = await visibleScreens(page);
    expect(await backVisible(), 'на экране задания нет BackButton');
    expect(!(await page.isVisible('#btnBackMatrix')), 'на экране задания вторая «← Назад»');
    const active = await page.getAttribute('.bottom-nav__item.is-active', 'data-nav-target');
    expect(active === 'tasks', 'на экране задания подсвечена вкладка ' + active);
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForTimeout(700);
    const screens = await visibleScreens(page);
    data.after = screens;
    expect(screens.includes('screenTasks'), 'BackButton не вернул на «Задания»: ' + screens);
    expect(!(await backVisible()), 'BackButton остался на корневом экране');
  },

  async nav_back_worker(data) {
    const { page } = await openApp(SEED.worker.tg_id);
    await page.click('#screenToday [data-action="open-history"]');
    await page.waitForTimeout(800);
    expect((await visibleScreens(page)).includes('screenHistory'), 'не открылась история');
    expect(await page.evaluate(() => window.Telegram.WebApp.BackButton.isVisible), 'на истории нет BackButton');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await page.waitForTimeout(700);
    const screens = await visibleScreens(page);
    data.after = screens;
    expect(screens.includes('screenToday'), 'BackButton не вернул на «Сегодня»: ' + screens);
  },

  // Незарегистрированный: три пронумерованных шага с именем бота и кнопка.
  async login_steps(data) {
    const { page } = await openApp(555000999);
    expect((await visibleScreens(page)).includes('screenLogin'), 'не показан экран входа');
    const steps = await page.$$eval('#screenLogin [data-testid="login-steps"] li', (els) => els.map((e) => e.innerText.trim()));
    data.steps = steps;
    expect(steps.length === 3, 'шагов не 3: ' + steps);
    expect(/@\w+/.test(steps[0]), 'в первом шаге нет имени бота: ' + steps[0]);
    expect(await page.isVisible('#btnOpenBot'), 'нет кнопки «Открыть бота»');
  },

  // 4.3: язык хранится на сервере — выбор на «Сегодня» переживает перезапуск, даже если
  // Telegram говорит «ru».
  async worker_lang_persist(data) {
    let { page, browser } = await openApp(SEED.worker.tg_id);
    await page.click('#screenToday [data-lang-switch] [data-lang="es"]');
    await page.waitForTimeout(1200);
    await browser.close();
    ({ page } = await openApp(SEED.worker.tg_id, { lang: 'ru' }));
    const btn = await text(page, '[data-action="enter-hours"]');
    data.btn = btn;
    expect(btn === 'Registrar horas', 'после перезапуска не испанский: ' + btn);
  },
});
