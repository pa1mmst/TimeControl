// Доска #19: «Люди» · Заказчики · Инвентарь — понятно новичку.
// Одно касание по человеку — сразу карточка; всё про человека правится в ней;
// заказчик: добавить, поля без prompt(), удалить с вопросом; инвентарь с количеством:
// выдать бригаде одним действием, вернуть / передать часть, добавить — шторка. Подключаются из scenarios.js;
// что записалось в базу, проверяет pytest (tests/test_browser.py, раздел «Доска #19»).
'use strict';
const { openApp, visibleScreens, text, norm, expect, openTopic, openTopics } = require('./harness');

async function waitVisible(page, sel, timeout) {
  await page.waitForSelector(sel, { state: 'visible', timeout: timeout || 6000 });
}

async function waitText(page, sel, part, timeout) {
  await page.waitForFunction(([s, p]) => {
    const el = document.querySelector(s);
    return el && el.innerText.replace(/\s+/g, ' ').includes(p);
  }, [sel, part], { timeout: timeout || 6000 });
}

async function waitNoSheet(page) {
  await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 4000 });
}

async function openTeam(page, segment) {
  await page.click('.bottom-nav__item[data-nav-target="team"]');
  await waitVisible(page, '#teamList [data-user-id]');
  if (segment) {
    await page.click('#teamSegment [data-team-tab="' + segment + '"]');
    await waitVisible(page, segment === 'clients' ? '#clientsList [data-client-id]' : '#inventoryList .inv-item');
  }
}

async function openCard(page, userId) {
  await page.click('#teamList [data-user-id="' + userId + '"]');
  await openTopics(page, '#userSummaryBody');
}

// Форма «Добавить человека» с номером отключённого Олега (доска #48).
async function addWithPhoneOfLeft(page) {
  await openTeam(page);
  await page.click('#btnAddWorker');
  await page.fill('#twName', 'Олег снова');
  await page.fill('#twRate', '11');
  await page.fill('#twPhone', '611 480 777');
  await page.click('#twSubmit');
  await waitVisible(page, '#twLeft');
}

module.exports = (SEED) => ({
  // Номер уволенного: предложить старую карточку; «вернуть» — он снова в списке.
  async t48_restore_left(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await addWithPhoneOfLeft(page);
    data.offer = norm(await text(page, '#twLeft'));
    expect(data.offer.includes(SEED.worker2.name), 'не назван человек: ' + data.offer);
    expect(/ 11\s€/.test(data.offer), 'не сказано про новую ставку: ' + data.offer);
    expect(await page.locator('#twSubmit').isHidden(), '«Сохранить» осталось рядом с предложением');
    // поправили номер — предложение убирается, вернули — спрашиваем снова
    await page.fill('#twPhone', '611 480 778');
    expect(await page.locator('#twLeft').isHidden(), 'предложение не убралось');
    await page.fill('#twPhone', '611 480 777');
    await page.click('#twSubmit');
    await waitVisible(page, '#twRestore');
    // ставку поправили после вопроса — спрашиваем заново и берём новую
    await page.fill('#twRate', '13');
    expect(await page.locator('#twLeft').isHidden(), 'предложение со старой ставкой осталось');
    await page.click('#twSubmit');
    await page.waitForFunction(() => /13\s€/.test(document.getElementById('twLeft').innerText), null, { timeout: 6000 });
    await page.click('#twRestore');
    await waitText(page, '#teamList', SEED.worker2.name);
  },

  // «Это другой человек» — добавляется новый, старая карточка остаётся отключённой.
  async t48_add_new_anyway() {
    const { page } = await openApp(SEED.manager.tg_id);
    await addWithPhoneOfLeft(page);
    await page.click('#twAnyway');
    await waitText(page, '#teamList', 'Олег снова');
  },

  // Одно касание по человеку — сразу карточка (без шторки «Изменить»); «назад» — в «Люди».
  async t19_person_one_tap(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    expect(await page.locator('#teamSearch').isHidden(), 'при 4 людях видно поле «Найти…»');
    const row = norm(await text(page, '#teamList [data-user-id="' + SEED.worker.id + '"]'));
    data.row = row;
    expect(!/Активен|Работник/.test(row), 'в строке человека лишние слова: ' + row);
    await page.click('#teamList [data-user-id="' + SEED.worker.id + '"]');
    await page.waitForTimeout(150);
    expect(await page.locator('.sheet').count() === 0, 'перед карточкой открылась шторка');
    await openTopics(page, '#userSummaryBody');
    await waitVisible(page, '#userSummaryBody [data-testid="calendar"]');
    const screens = await visibleScreens(page);
    expect(screens.includes('screenUserSummary'), 'не открылась карточка: ' + screens);
    expect(norm(await text(page, '#summaryTitle')) === 'Пётр Сидоров', 'в заголовке не имя');
    const card = norm(await text(page, '#userSummaryBody'));
    data.card = card;
    for (const s of ['12,50 €/ч', 'Секатор №3', 'Изменить имя, ставку, телефон',
      'Выдать предмет', 'Отметить: больше не работает', 'уже в боте']) {
      expect(card.includes(s), 'в карточке нет «' + s + '»: ' + card);
    }
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamList [data-user-id]');
  },

  // Своя карточка руководителя: кнопки «Больше не работает» нет (сервер всё равно не даст).
  async t19_self_no_deactivate(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.manager.id);
    expect(await page.locator('[data-action="person-deactivate"]').count() === 0,
      'у себя есть «Больше не работает»');
    data.ok = true;
  },

  // Своя карточка: «Язык человека» — это и свой язык приложения, экран переключается сразу.
  async t19_self_lang(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.manager.id);
    await page.click('#userSummaryBody [data-action="person-lang"][data-plang="es"]');
    await page.waitForFunction(() => document.documentElement.lang === 'es', null, { timeout: 4000 });
    await waitVisible(page, '#userSummaryBody [data-plang="es"].is-active');
    data.title = norm(await text(page, '#screenUserSummary h2'));
    // Доска #75: вверху карточки — имя человека; перевод виден по роли под ним.
    const role = norm(await text(page, '#userSummaryBody .person-role'));
    expect(role === 'Gerente', 'экран остался русским: ' + role);
  },

  // Карточка -> «Изменить»: ставка 13, телефон; карточка показывает новое (базу проверяет pytest).
  async t19_person_edit(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.worker.id);
    await page.click('#userSummaryBody [data-action="person-edit"]');
    await waitVisible(page, '#userEditForm');
    await page.fill('#ueRate', '13');
    await page.fill('#uePhone', '+34 600 111 222');
    await page.click('#userEditForm button[type="submit"]');
    await waitNoSheet(page);
    await waitText(page, '#userSummaryBody', '13 €/ч');
    await waitText(page, '#userSummaryBody', '+34 600 111 222');
    data.card = norm(await text(page, '#userSummaryBody [data-testid="person-data"]'));
  },

  // Язык человека: ES одним касанием, подсветка переехала (базу проверяет pytest).
  async t19_person_lang(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.worker.id);
    data.title0 = norm(await text(page, '#screenUserSummary h2'));
    expect(data.title0 === 'Пётр Сидоров', 'в заголовке не имя: ' + data.title0);
    await page.click('#userSummaryBody [data-action="person-lang"][data-plang="es"]');
    await page.waitForSelector('#userSummaryBody [data-plang="es"].is-active', { timeout: 4000 });
    // свой язык приложения не поменялся
    const own = norm(await text(page, '#userSummaryBody .person-role'));
    data.own = own;
    expect(own === 'Работник', 'поменялся язык руководителя: ' + own);
    expect(norm(await text(page, '#screenUserSummary h2')) === data.title0, 'заголовок не имя человека');
  },

  // «Больше не работает» (с вопросом) -> пропал из списка, виден в «Больше не работают»,
  // оттуда карточка и «Вернуть в список».
  async t19_person_deactivate_restore(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.worker2.id);
    // «нет» — ничего не меняется
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('#userSummaryBody [data-action="person-deactivate"]');
    await page.waitForTimeout(500);
    expect(await page.locator('#userSummaryBody [data-testid="person-gone"]').count() === 0,
      'убрали без «да»');
    await page.evaluate(() => { window.__tgConfirmAnswer = true; });
    await page.click('#userSummaryBody [data-action="person-deactivate"]');
    await waitVisible(page, '#userSummaryBody [data-testid="person-gone"]');
    const asked = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    data.asked = asked;
    expect(asked.length === 2 && /Олег Иванов/.test(asked[1].args[0]), 'не спросили: ' + JSON.stringify(asked));
    expect(await page.locator('#userSummaryBody [data-testid="person-tg-hint"]').count() === 0,
      'ушедшему показана подсказка, как войти');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamList [data-user-id]');
    // список перерисовывается после свежего запроса — ждём его, а не первый кадр
    await page.waitForFunction((id) => !document.querySelector('#teamList [data-user-id="' + id + '"]'),
      SEED.worker2.id, { timeout: 4000 }).catch(() => {});
    expect(await page.locator('#teamList [data-user-id="' + SEED.worker2.id + '"]').count() === 0,
      'ушедший остался в списке');
    const gone = norm(await text(page, '#teamInactive summary'));
    data.gone = gone;
    expect(gone === 'Больше не работают: 1', 'нет «Больше не работают»: ' + gone);
    await page.click('#teamInactive summary');
    await page.click('#teamInactive [data-user-id="' + SEED.worker2.id + '"]');
    await waitVisible(page, '#userSummaryBody [data-action="person-restore"]');
    await page.click('#userSummaryBody [data-action="person-restore"]');
    await page.waitForFunction(() => !document.querySelector('#userSummaryBody [data-testid="person-gone"]'),
      null, { timeout: 4000 });
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamList [data-user-id="' + SEED.worker2.id + '"]');
    expect(norm(await text(page, '#teamInactive')) === '', '«Больше не работают» не пусто после возврата');
  },

  // «Добавить человека» — шторка: имя, ставка, телефон, язык ES (базу проверяет pytest).
  async t19_person_add(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await page.click('#btnAddWorker');
    await waitVisible(page, '#teamAddForm');
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'twName',
      'курсор не в поле «Имя»');
    await page.fill('#twName', 'Lucía Romero');
    await page.fill('#twRate', '11.5');
    await page.fill('#twPhone', '+34 611 222 333');
    await page.click('#teamAddForm [data-plang="es"]');
    await page.click('#twSubmit');
    // с телефоном сразу открывается приглашение (доска #24) — закрываем
    await waitVisible(page, '.sheet [data-action="invite-whatsapp"]');
    await page.click('.sheet [data-action="close-sheet"]');
    await waitNoSheet(page);
    await waitText(page, '#teamList', 'Lucía Romero');
    const row = norm(await text(page, '#teamList'));
    expect(row.includes('11,50 €/ч'), 'ставка новой: ' + row);
  },

  // Поиск по людям: «олег» оставляет одного Олега.
  async t19_people_search(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    // pytest добавил людей: больше 6 — поле «Найти…» видно само
    await waitVisible(page, '#teamSearch');
    await page.fill('#teamSearch', 'олег');
    await page.waitForFunction(() => document.querySelectorAll('#teamList [data-user-id]').length === 1,
      null, { timeout: 3000 });
    data.list = norm(await text(page, '#teamList'));
    expect(data.list.includes('Олег Иванов'), 'нашёлся не Олег: ' + data.list);
    await page.fill('#teamSearch', 'нет такого');
    await waitText(page, '#teamList', 'Ничего не найдено');
    // поиск не переживает касания вкладки внизу
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.waitForFunction(() => document.querySelectorAll('#teamList [data-user-id]').length > 6,
      null, { timeout: 4000 });
    expect(await page.inputValue('#teamSearch') === '', 'поиск остался после перехода на вкладку');
  },

  // Заказчик: «Добавить» -> сразу новое поле; второе кнопкой сверху (доска #64); удалить — с вопросом.
  async t19_client_add_places(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'clients');
    await page.click('#btnAddClient');
    await waitVisible(page, '#clientAddForm');
    await page.fill('#clName', 'Rosa Martínez');
    await page.click('#clSubmit');
    await waitVisible(page, '#fieldNewForm #nfName');
    await page.fill('#nfName', 'Kakis, campo 7');
    await page.press('#nfName', 'Enter');
    await waitText(page, '#ceLocations', 'Kakis, campo 7');
    expect(await page.inputValue('#ceName') === 'Rosa Martínez', 'открылась не та шторка');
    await page.click('#ceAddLoc');
    await page.fill('#nfName', 'Kiwis, campo 9');
    await page.click('#nfDone');
    await waitText(page, '#ceLocations', 'Kiwis, campo 9');
    await page.click('#ceLocations .loc:has-text("Kakis") [data-loc-open]');
    await page.click('#ceLocations [data-loc-del]');
    await page.waitForFunction(() => !/Kakis/.test(document.getElementById('ceLocations').innerText),
      null, { timeout: 4000 });
    const asked = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    expect(asked.length === 1 && /Kakis, campo 7/.test(asked[0].args[0]), 'не спросили: ' + JSON.stringify(asked));
    // список под шторкой уже знает участок
    data.list = norm(await text(page, '#clientsList'));
    expect(data.list.includes('Rosa Martínez') && data.list.includes('Kiwis, campo 9'), 'список: ' + data.list);
  },

  // Заказчик: поменять имя и заметку (базу проверяет pytest); удаление участка можно отменить.
  async t19_client_edit(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'clients');
    await page.click('#clientsList [data-client-id]');
    await waitVisible(page, '#ceLocations .row-line');
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('#ceLocations .loc:has-text("Поле 1") [data-loc-open]');
    await page.click('#ceLocations [data-loc-del]');
    await page.waitForTimeout(500);
    expect((await text(page, '#ceLocations')).includes('Поле 1 (север)'), 'участок удалился без «да»');
    await openTopic(page, 'client.about');
    await page.fill('#ceName', 'Ферма Солнечная 2');
    await page.fill('#ceNotes', 'Хозяин: Хосе');
    // набранные название и заметка не теряются, пока добавляли поле
    await page.click('#ceAddLoc');
    await page.fill('#nfName', 'Поле 3');
    await page.click('#nfDone');
    await waitText(page, '#ceLocations', 'Поле 3');
    await page.click('#clientEditForm button[type="submit"]');
    await waitNoSheet(page);
    await waitText(page, '#clientsList', 'Ферма Солнечная 2');
    await waitText(page, '#clientsList', 'Поле 3');
  },

  // Передать одну штуку — два касания («Передать» -> человек); на склад — одно.
  // Новый предмет: название + сколько -> «Сохранить», и сразу «Кому выдать?».
  async t19_inventory_flow(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    const card = norm(await text(page, '#inventoryList [data-testid="inv-card"]'));
    expect(/Секатор №3/.test(card) && /Всего 1 · на складе 0/.test(card) && /Пётр Сидоров 1/.test(card),
      'карточка предмета: ' + card);
    // «У кого что»: Пётр — Секатор №3; «Передать» -> Иван (одна штука — без подтверждения)
    await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
    await waitText(page, '#inventoryList', 'Пётр Сидоров');
    await page.click('#inventoryList [data-action="inv-pass"][data-user="' + SEED.worker.id + '"]');
    await waitVisible(page, '.sheet [data-action="inv-give-one"]');
    const who = norm(await text(page, '.sheet'));
    expect(who.includes('Кому передать?'), 'в шторке нет «Кому передать?»: ' + who);
    expect(await page.locator('.sheet [data-action="inv-give-one"][data-user="' + SEED.worker.id + '"]').count() === 0,
      'в списке «кому» есть тот, у кого предмет сейчас');
    await page.click('.sheet [data-action="inv-give-one"][data-user="' + SEED.worker3.id + '"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Иван Петров');
    // добавить «Лестница», 1 шт. -> сразу «Кому выдать?» -> Олег
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await page.fill('#invName', 'Лестница');
    await page.click('#invSubmit');
    await waitVisible(page, '.sheet [data-testid="give-sheet"]');
    expect(norm(await text(page, '.sheet')).includes('Оставить на складе'), 'нет «Оставить на складе»');
    await page.click('.sheet [data-action="inv-give-one"][data-user="' + SEED.worker2.id + '"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Олег Иванов');
    // у Олега «Лестница» — на склад одной кнопкой
    await page.click('#inventoryList [data-action="inv-return-all"][data-user="' + SEED.worker2.id + '"]');
    await page.waitForFunction(() => !/Олег Иванов/.test(document.getElementById('inventoryList').innerText),
      null, { timeout: 4000 });
    data.after = norm(await text(page, '#inventoryList'));
  },

  // Купили партию: 30 перчаток -> по 2 всем на «Поливе» одним действием; то же имя — «докупили».
  async t19_inventory_batch_crew(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await page.fill('#invName', 'Перчатки (пары)');
    await page.fill('#invAddQty', '30');
    await page.click('#invSubmit');
    await waitVisible(page, '.sheet [data-testid="give-ok"]');
    await waitText(page, '.sheet [data-testid="give-have"]', 'Сейчас на складе: 30 шт.');
    // бригада на сегодня — кнопкой (из дня руководителя); «Всем» — только работники
    await page.waitForSelector('.sheet [data-testid="give-group"]', { timeout: 6000 });
    const groups = await page.$$eval('.sheet [data-testid="give-group"], .sheet [data-testid="give-all"]',
      (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    data.groups = groups;
    expect(groups.some((g) => /Всем на «Полив»: 2 человека/.test(g)), 'нет кнопки бригады: ' + groups);
    expect(groups.some((g) => /^Всем: 3 человека/.test(g)), '«Всем» не 3 работника: ' + groups);
    expect(await page.locator('.sheet [data-testid="give-ok"]').isDisabled(), 'никого не отметили, а «Выдать» нажимается');
    await page.locator('.sheet [data-testid="give-group"]', { hasText: 'Полив' }).click();
    await page.click('.sheet [data-qty-step="1"][data-for="invEach"]');
    await waitText(page, '.sheet [data-testid="give-ok"]', 'Выдать по 2 шт. — 2 человека, всего 4');
    await page.click('.sheet [data-testid="give-ok"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Всего 30 · на складе 26');
    // то же имя ещё раз — к нему же
    await page.click('#btnAddItem');
    await page.fill('#invName', 'перчатки (ПАРЫ)');
    await page.fill('#invAddQty', '5');
    await page.click('#invSubmit');
    await waitVisible(page, '.sheet [data-testid="give-sheet"]');
    await page.click('.sheet [data-action="close-sheet"]');
    await waitText(page, '#inventoryList', 'Всего 35 · на складе 31');
    // конец работы: «Забрать у всех на склад» — с вопросом
    await page.locator('#inventoryList [data-testid="inv-card"]', { hasText: 'Перчатки' }).locator('.inv-item__name').click();
    await openTopic(page, 'item.who');
    await page.click('.sheet [data-action="inv-take-all"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Всего 35 · на складе 35');
    const asked = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    expect(asked.length === 1 && /вернуть на склад всё, что на руках \(4 шт\.\)/.test(asked[0].args[0]),
      'не спросили: ' + JSON.stringify(asked));
    data.after = norm(await text(page, '#inventoryList'));
  },

  // Нескольким людям по N: не хватает — кнопка не нажимается и сказано, сколько есть.
  async t19_inventory_several_short(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    await page.click('#btnAddItem');
    await page.fill('#invName', 'Ведро');
    await page.fill('#invAddQty', '3');
    await page.click('#invSubmit');
    await waitVisible(page, '.sheet [data-testid="give-ok"]');
    for (const w of [SEED.worker, SEED.worker2, SEED.worker3]) {
      await page.click('.sheet [data-action="inv-pick"][data-user="' + w.id + '"]');
    }
    await page.fill('#invEach', '2');
    await page.dispatchEvent('#invEach', 'input');
    await waitText(page, '.sheet', 'Не хватает: есть 3 шт., а нужно 6');
    expect(await page.locator('.sheet [data-testid="give-ok"]').isDisabled(), 'кнопка «Выдать» нажимается');
    await page.click('.sheet [data-qty-step="-1"][data-for="invEach"]');
    await waitText(page, '.sheet [data-testid="give-ok"]', 'Выдать по 1 шт. — 3 человека, всего 3');
    await page.click('.sheet [data-testid="give-ok"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Всего 3 · на складе 0');
    // со склада выдавать нечего — вместо «Выдать» «Докупили»
    const card = page.locator('#inventoryList [data-testid="inv-card"]', { hasText: 'Ведро' });
    expect(await card.locator('[data-action="inv-restock"]').count() === 1, 'нет «Докупили» у пустого склада');
    data.after = norm(await text(page, '#inventoryList'));
  },

  // У человека 4 шт.: вернуть 1, передать 2 другому, списать последнюю (с вопросом).
  async t19_inventory_part(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    const card = '#inventoryList [data-testid="inv-card"]:has-text("Секатор Felco")';
    await page.locator(card).locator('[data-action="inv-holding"][data-user="' + SEED.worker.id + '"]').click();
    await waitVisible(page, '.sheet [data-testid="holding-sheet"]');
    await waitText(page, '.sheet', 'Пётр Сидоров: на руках 4 шт.');
    await page.fill('#invHoldQty', '1');
    await page.dispatchEvent('#invHoldQty', 'input');
    await waitText(page, '.sheet [data-testid="hold-back"]', 'Вернуть на склад: 1 шт.');
    await page.click('.sheet [data-testid="hold-back"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Всего 9 · на складе 6');
    // передать 2 Олегу
    await page.locator(card).locator('[data-action="inv-holding"][data-user="' + SEED.worker.id + '"]').click();
    await waitText(page, '.sheet', 'на руках 3 шт.');
    await page.click('.sheet [data-qty-step="-1"][data-for="invHoldQty"]');
    await page.click('.sheet [data-testid="hold-pass"]');
    await waitVisible(page, '.sheet [data-testid="give-ok"]');
    await page.click('.sheet [data-action="inv-pick"][data-user="' + SEED.worker2.id + '"]');
    await waitText(page, '.sheet [data-testid="give-ok"]', 'Передать по 2 шт. — 1 человек, всего 2');
    await page.click('.sheet [data-testid="give-ok"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Олег Иванов 2');
    // последняя штука у Петра: «Списать» — «нет» оставляет, «да» списывает
    await page.locator(card).locator('[data-action="inv-holding"][data-user="' + SEED.worker.id + '"]').click();
    await waitVisible(page, '.sheet [data-testid="hold-broke"]');
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('.sheet [data-testid="hold-broke"]');
    await page.waitForTimeout(400);
    expect(await page.locator('.sheet [data-testid="hold-broke"]').count() === 1, 'шторка закрылась без «да»');
    await page.evaluate(() => { window.__tgConfirmAnswer = true; });
    await page.click('.sheet [data-testid="hold-broke"]');
    await waitNoSheet(page);
    await page.locator(card).locator('[data-action="inv-holding"][data-user="' + SEED.worker.id + '"]')
      .waitFor({ state: 'detached', timeout: 4000 });
    await waitText(page, '#inventoryList', 'Всего 8 · на складе 6');
    data.after = norm(await text(page, '#inventoryList'));
  },

  // Карточка человека: «Выдать предмет» -> предмет (1 шт.); «На склад» у предмета на руках;
  // в шторке предмета «Списать со склада» N шт. и «Удалить предмет» — с вопросом.
  async t19_inventory_card_and_writeoff(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    // на склад «Ведро», 2 шт.: после «Сохранить» — «Кому выдать?», «Оставить на складе»
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await page.fill('#invName', 'Ведро');
    await page.fill('#invAddQty', '2');
    await page.click('#invSubmit');
    await waitVisible(page, '.sheet [data-testid="give-sheet"]');
    await page.click('.sheet [data-action="close-sheet"]');
    await waitText(page, '#inventoryList', 'Ведро');
    // имя в «У кого что» -> карточка Петра; «назад» — снова «Инвентарь»
    await page.click('#inventoryList [data-action="inv-view"][data-view="people"]');
    await page.click('#inventoryList [data-action="inv-open-person"][data-user="' + SEED.worker.id + '"]');
    await openTopics(page, '#userSummaryBody');
    await waitVisible(page, '#userSummaryBody [data-testid="person-inventory"]');
    await waitText(page, '#summaryTitle', 'Пётр Сидоров');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#inventoryList .inv-item');
    expect(await page.locator('#teamInvBlock').isVisible(), '«назад» вернул не в «Инвентарь»');
    // карточка Олега: выдать «Ведро» (одна штука)
    await page.click('#teamSegment [data-team-tab="people"]');
    await openCard(page, SEED.worker2.id);
    await page.click('#userSummaryBody [data-action="person-give"]');
    await waitVisible(page, '.sheet [data-action="person-give-item"]');
    await page.locator('.sheet [data-action="person-give-item"]', { hasText: 'Ведро' }).click();
    await waitNoSheet(page);
    await waitText(page, '#userSummaryBody [data-testid="person-inventory"]', 'Ведро 1 шт.');
    // карточка Петра: «Секатор №3» — на склад
    await page.evaluate(() => window.__tgPress('BackButton'));
    await openCard(page, SEED.worker.id);
    await page.click('#userSummaryBody [data-action="person-item-return"]');
    await waitText(page, '#userSummaryBody [data-testid="person-inventory"]', 'Инвентаря на руках нет');
    // «Ведро»: списать со склада 1 шт.
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamList [data-user-id]');
    await page.click('#teamSegment [data-team-tab="inventory"]');
    await page.click('#inventoryList [data-action="inv-view"][data-view="items"]');
    await waitText(page, '#inventoryList', 'Ведро');
    await page.locator('#inventoryList [data-testid="inv-card"]', { hasText: 'Ведро' }).locator('.inv-item__name').click();
    await page.click('.sheet [data-action="inv-writeoff-stock"]');
    await waitVisible(page, '.sheet [data-testid="qty-ok"]');
    await waitText(page, '.sheet [data-testid="qty-ok"]', 'Списать 1 шт.');
    await page.click('.sheet [data-testid="qty-ok"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Всего 1 · на складе 0');
    // «Секатор №3» — удалить из списка; «нет» оставляет
    await page.locator('#inventoryList [data-testid="inv-card"]', { hasText: 'Секатор №3' }).locator('.inv-item__name').click();
    await waitVisible(page, '.sheet [data-action="inv-delete"]');
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('.sheet [data-action="inv-delete"]');
    await page.waitForTimeout(400);
    expect(await page.locator('.sheet [data-action="inv-delete"]').count() === 1, 'шторка закрылась без «да»');
    await page.evaluate(() => { window.__tgConfirmAnswer = true; });
    await page.click('.sheet [data-action="inv-delete"]');
    await waitNoSheet(page);
    await page.waitForFunction(() => !/Секатор №3/.test(document.getElementById('inventoryList').innerText),
      null, { timeout: 4000 });
    data.after = norm(await text(page, '#inventoryList'));
  },
});
