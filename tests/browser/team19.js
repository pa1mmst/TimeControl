// Доска #19: «Люди» · Заказчики · Инвентарь — понятно новичку.
// Одно касание по человеку — сразу карточка; всё про человека правится в ней;
// заказчик: добавить, участки без prompt(), удалить с вопросом; инвентарь «у кого что»,
// выдать / передать — два касания, добавить — шторка. Подключаются из scenarios.js;
// что записалось в базу, проверяет pytest (tests/test_browser.py, раздел «Доска #19»).
'use strict';
const { openApp, visibleScreens, text, norm, expect } = require('./harness');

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
  await waitVisible(page, '#userSummaryBody [data-testid="person-data"]');
}

module.exports = (SEED) => ({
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
    await waitVisible(page, '#userSummaryBody .stat');
    const screens = await visibleScreens(page);
    expect(screens.includes('screenUserSummary'), 'не открылась карточка: ' + screens);
    const card = norm(await text(page, '#userSummaryBody'));
    data.card = card;
    for (const s of ['Пётр Сидоров', '12,50 €/ч', 'Секатор №3', 'Изменить имя, ставку, телефон',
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
    expect(data.title !== 'Карточка работника', 'экран остался русским: ' + data.title);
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
    await waitText(page, '#userSummaryBody', '13,00 €/ч');
    await waitText(page, '#userSummaryBody', '+34 600 111 222');
    data.card = norm(await text(page, '#userSummaryBody [data-testid="person-data"]'));
  },

  // Язык человека: ES одним касанием, подсветка переехала (базу проверяет pytest).
  async t19_person_lang(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page);
    await openCard(page, SEED.worker.id);
    await page.click('#userSummaryBody [data-action="person-lang"][data-plang="es"]');
    await page.waitForSelector('#userSummaryBody [data-plang="es"].is-active', { timeout: 4000 });
    // свой язык приложения не поменялся
    const own = norm(await text(page, '#screenUserSummary h2'));
    data.own = own;
    expect(own === 'Карточка работника', 'поменялся язык руководителя: ' + own);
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

  // Заказчик: «Добавить» -> сразу его шторка; участок по Enter, второй кнопкой; удалить — с вопросом.
  async t19_client_add_places(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'clients');
    await page.click('#btnAddClient');
    await waitVisible(page, '#clientAddForm');
    await page.fill('#clName', 'Rosa Martínez');
    await page.click('#clSubmit');
    await waitVisible(page, '#clientEditForm #ceNewLoc');
    expect(await page.inputValue('#ceName') === 'Rosa Martínez', 'открылась не та шторка');
    await page.fill('#ceNewLoc', 'Kakis, parcela 7');
    await page.press('#ceNewLoc', 'Enter');
    await waitText(page, '#ceLocations', 'Kakis, parcela 7');
    expect(await page.locator('.sheet #clientEditForm').count() === 1, 'Enter закрыл шторку');
    await page.fill('#ceNewLoc', 'Kiwis, parcela 9');
    await page.click('#ceAddLoc');
    await waitText(page, '#ceLocations', 'Kiwis, parcela 9');
    await page.click('#ceLocations [data-loc-del]');   // первый по алфавиту: Kakis
    await page.waitForFunction(() => !/Kakis/.test(document.getElementById('ceLocations').innerText),
      null, { timeout: 4000 });
    const asked = await page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm'));
    expect(asked.length === 1 && /Kakis, parcela 7/.test(asked[0].args[0]), 'не спросили: ' + JSON.stringify(asked));
    // список под шторкой уже знает участок
    data.list = norm(await text(page, '#clientsList'));
    expect(data.list.includes('Rosa Martínez') && data.list.includes('Kiwis, parcela 9'), 'список: ' + data.list);
  },

  // Заказчик: поменять имя и заметку (базу проверяет pytest); удаление участка можно отменить.
  async t19_client_edit(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'clients');
    await page.click('#clientsList [data-client-id]');
    await waitVisible(page, '#ceLocations .row-line');
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('#ceLocations [data-loc-del]');
    await page.waitForTimeout(500);
    expect((await text(page, '#ceLocations')).includes('Поле 1 (север)'), 'участок удалился без «да»');
    await page.fill('#ceName', 'Ферма Солнечная 2');
    await page.fill('#ceNotes', 'Хозяин: Хосе');
    // участок вписан, но нажата «Сохранить», а не «Добавить» — он не теряется
    await page.fill('#ceNewLoc', 'Поле 3');
    await page.click('#clientEditForm button[type="submit"]');
    await waitNoSheet(page);
    await waitText(page, '#clientsList', 'Ферма Солнечная 2');
    await waitText(page, '#clientsList', 'Поле 3');
  },

  // Инвентарь «у кого что»: группа по человеку; добавить сразу на человека — 2 шага;
  // передать — кнопка + человек; на склад — одна кнопка.
  async t19_inventory_flow(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    const groups = await page.$$eval('#inventoryList [data-testid="inv-group"]',
      (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    data.groups = groups;
    expect(groups.length === 1 && /Пётр Сидоров/.test(groups[0]) && /Секатор №3/.test(groups[0]),
      'группы: ' + JSON.stringify(groups));
    // добавить: «Добавить предмет» -> название + кому -> «Сохранить»
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await page.fill('#invName', 'Лестница');
    await page.selectOption('#invHolder', String(SEED.worker2.id));
    await page.click('#invSubmit');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Олег Иванов');
    // передать «Секатор №3» Ивану: «Передать» -> Иван
    const row = page.locator('#inventoryList .inv-item', { hasText: 'Секатор №3' });
    await row.locator('[data-action="assign-item"]').click();
    await waitVisible(page, '.sheet [data-action="assign-to"]');
    const who = norm(await text(page, '.sheet'));
    expect(who.includes('Кому передать?'), 'в шторке нет «Кому передать?»: ' + who);
    expect(await page.locator('.sheet [data-action="assign-to"][data-user="' + SEED.worker.id + '"]').count() === 0,
      'в списке «кому» есть тот, у кого предмет сейчас');
    await page.click('.sheet [data-action="assign-to"][data-user="' + SEED.worker3.id + '"]');
    await waitNoSheet(page);
    await waitText(page, '#inventoryList', 'Иван Петров');
    // «Лестница» — на склад одной кнопкой
    await page.locator('#inventoryList .inv-item', { hasText: 'Лестница' })
      .locator('[data-action="return-item"]').click();
    await waitText(page, '#inventoryList', 'На складе');
    data.after = norm(await text(page, '#inventoryList'));
  },

  // Карточка человека: «Выдать предмет» -> предмет; «На склад» у предмета на руках;
  // «Списать» из шторки предмета — с вопросом.
  async t19_inventory_card_and_writeoff(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await openTeam(page, 'inventory');
    // добавим на склад «Ведро»
    await page.click('#btnAddItem');
    await waitVisible(page, '#invAddForm');
    await page.fill('#invName', 'Ведро');
    await page.click('#invSubmit');
    await waitText(page, '#inventoryList', 'Ведро');
    // имя в группе «у кого что» -> карточка Петра; «назад» — снова «Инвентарь»
    await page.click('#inventoryList [data-action="inv-open-person"][data-user="' + SEED.worker.id + '"]');
    await waitVisible(page, '#userSummaryBody [data-testid="person-inventory"]');
    await waitText(page, '#userSummaryBody', 'Пётр Сидоров');
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#inventoryList .inv-item');
    expect(await page.locator('#teamInvBlock').isVisible(), '«назад» вернул не в «Инвентарь»');
    // карточка Олега: выдать «Ведро»
    await page.click('#teamSegment [data-team-tab="people"]');
    await openCard(page, SEED.worker2.id);
    await page.click('#userSummaryBody [data-action="person-give"]');
    await waitVisible(page, '.sheet [data-action="person-give-item"]');
    await page.locator('.sheet [data-action="person-give-item"]', { hasText: 'Ведро' }).click();
    await waitNoSheet(page);
    await waitText(page, '#userSummaryBody [data-testid="person-inventory"]', 'Ведро');
    // карточка Петра: «Секатор №3» — на склад
    await page.evaluate(() => window.__tgPress('BackButton'));
    await openCard(page, SEED.worker.id);
    await page.click('#userSummaryBody [data-action="person-item-return"]');
    await waitText(page, '#userSummaryBody [data-testid="person-inventory"]', 'Инвентаря на руках нет');
    // «Списать» «Секатор №3» из шторки предмета
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamList [data-user-id]');
    await page.click('#teamSegment [data-team-tab="inventory"]');
    await waitText(page, '#inventoryList', 'Секатор №3');
    await page.locator('#inventoryList .inv-item', { hasText: 'Секатор №3' }).locator('.inv-item__name').click();
    await waitVisible(page, '.sheet [data-action="item-writeoff"]');
    // «нет» — предмет остаётся
    await page.evaluate(() => { window.__tgConfirmAnswer = false; });
    await page.click('.sheet [data-action="item-writeoff"]');
    await page.waitForTimeout(500);
    expect(await page.locator('.sheet [data-action="item-writeoff"]').count() === 1, 'шторка закрылась без «да»');
    await page.evaluate(() => { window.__tgConfirmAnswer = true; });
    await page.click('.sheet [data-action="item-writeoff"]');
    await waitNoSheet(page);
    await page.waitForFunction(() => !/Секатор №3/.test(document.getElementById('inventoryList').innerText),
      null, { timeout: 4000 });
    data.after = norm(await text(page, '#inventoryList'));
  },
});
