// Доска #73: там, где на экране несколько тем, каждая — свёрнутая крупная строка в своей
// рамке; всё про тему (и кнопки) внутри. Подключаются из scenarios.js, запускаются из
// tests/test_browser.py.
'use strict';
const { openHoursScreen, openApp, openCard, openTopic, pickWeek, text, norm, expect } = require('./harness');

module.exports = (SEED) => {
  const weekAgo = new Date(SEED.today + 'T00:00:00Z');
  weekAgo.setUTCDate(weekAgo.getUTCDate() - 7);
  SEED.weekAgoLabel = weekAgo.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .toLowerCase();
  const CARD = '#userSummaryBody';
  const flat = async (page, sel) => norm(await text(page, sel)).replace(/\s+/g, ' ');
  const count = (page, sel) => page.locator(sel).count();
  const sum = (page, key) => flat(page, '[data-topic="' + key + '"] .topic__sum');
  const topics = (page, root) => page.$$eval(root + ' [data-topic]',
    (els) => els.map((e) => e.getAttribute('data-topic') + (e.open ? ':open' : '')));
  const waitSum = (page, key, part) => page.waitForFunction(([k, p]) => {
    const el = document.querySelector('[data-topic="' + k + '"] .topic__sum');
    return el && el.textContent.includes(p);
  }, [key, part], { timeout: 6000 });
  const noSideScroll = async (page, where) => {
    const wide = await page.evaluate(() => Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      ...Array.from(document.querySelectorAll('.sheet, .topic__head, .topic__body'))
        .filter((e) => e.getClientRects().length).map((e) => e.scrollWidth - e.clientWidth)));
    expect(wide <= 0, where + ': горизонтальная прокрутка ' + wide + ' px');
  };

  async function teamCard(page, userId) {
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamList [data-user-id="' + userId + '"]');
    await page.waitForSelector(CARD + ' [data-topic="card.money"]', { timeout: 6000 });
  }

  return {
    // Карточка: порядок тем, главное в строке, кнопки в своих темах, увольнение в самом конце;
    // раскрытое переживает перерисовку, а новое открытие карточки — снова всё свёрнуто.
    async t73_card(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.setViewportSize({ width: 320, height: 640 });
      await teamCard(page, SEED.worker.id);
      data.order = await topics(page, CARD);
      expect(data.order.join() === 'card.money,card.stuff,card.hours,card.data', 'темы: ' + data.order);
      expect((await sum(page, 'card.money')) === 'Должны сейчас: 55 €', 'деньги: ' + await sum(page, 'card.money'));
      expect((await sum(page, 'card.stuff')) === '1 шт.: Секатор №3', 'инвентарь: ' + await sum(page, 'card.stuff'));
      expect((await sum(page, 'card.hours')) === 'Сегодня 4 ч · ' + SEED.weekAgoLabel + ' 2 ч', 'часы: ' + await sum(page, 'card.hours'));
      expect((await sum(page, 'card.data')) === '12,50 €/ч', 'данные: ' + await sum(page, 'card.data'));

      for (const [key, action] of [['card.money', 'person-advance'], ['card.money', 'pay-one'],
        ['card.stuff', 'person-give'], ['card.stuff', 'person-item-return'], ['card.data', 'person-edit']]) {
        const inside = await count(page, '[data-topic="' + key + '"] [data-action="' + action + '"]');
        expect(inside > 0 && inside === await count(page, CARD + ' [data-action="' + action + '"]'),
          action + ' не в теме ' + key);
        expect(!(await page.locator(CARD + ' [data-action="' + action + '"]').first().isVisible()),
          action + ' виден при свёрнутой теме');
      }
      const last = await page.$eval(CARD, (el) => el.lastElementChild.getAttribute('data-action'));
      expect(last === 'person-deactivate', '«Больше не работает» не в самом конце: ' + last);
      await noSideScroll(page, 'свёрнутая карточка');

      for (const key of ['card.money', 'card.stuff', 'card.hours', 'card.data']) await openTopic(page, key);
      await page.waitForSelector(CARD + ' [data-testid="person-given"] [data-testid="given-row"]', { timeout: 6000 });
      await noSideScroll(page, 'раскрытая карточка');
      await page.click('[data-topic="card.hours"] > summary'); // часы свернули обратно

      // другая неделя и «На склад» перерисовывают карточку: раскрытое не сбивается
      const kept = 'card.money:open,card.stuff:open,card.hours,card.data:open';
      await pickWeek(page, CARD, 1);
      expect((await topics(page, CARD)).join() === kept, 'после недели: ' + await topics(page, CARD));
      await page.click(CARD + ' [data-action="person-item-return"]');
      await waitSum(page, 'card.stuff', 'Инвентаря на руках нет');
      expect((await topics(page, CARD)).join() === kept, 'после «На склад»: ' + await topics(page, CARD));
      await page.click(CARD + ' [data-action="person-lang"][data-plang="es"]');
      await page.waitForSelector(CARD + ' [data-plang="es"].is-active', { timeout: 6000 });
      expect((await topics(page, CARD)).join() === kept, 'после языка: ' + await topics(page, CARD));

      // ушли и открыли снова — как в первый раз
      await teamCard(page, SEED.worker.id);
      expect((await topics(page, CARD)).join() === 'card.money,card.stuff,card.hours,card.data',
        'открыли снова: ' + await topics(page, CARD));
    },

    // Пришли из «Денег» — «Деньги» раскрыты, остальное свёрнуто.
    async t73_from_money(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="money"]');
      await openCard(page, SEED.worker.id);
      data.topics = await topics(page, CARD);
      expect(data.topics.join() === 'card.money:open,card.stuff,card.hours,card.data', 'темы: ' + data.topics);
    },

    // Кто больше не работает: ни аванса, ни выдачи; «Вернуть в список» — под темами.
    async t73_gone(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await teamCard(page, SEED.worker2.id);
      await page.click(CARD + ' [data-action="person-deactivate"]');
      await page.waitForSelector(CARD + ' [data-testid="person-gone"]', { timeout: 6000 });
      expect(await count(page, CARD + ' [data-action="person-advance"]') === 0, 'аванс ушедшему');
      expect(await count(page, CARD + ' [data-action="person-give"]') === 0, 'выдача ушедшему');
      data.stuff = await sum(page, 'card.stuff');
      expect(data.stuff === 'Инвентаря на руках нет', 'инвентарь: ' + data.stuff);
      const last = await page.$eval(CARD, (el) => el.lastElementChild.getAttribute('data-action'));
      expect(last === 'person-restore', '«Вернуть» не в конце: ' + last);
      // Залитая кнопка в карточке — только выплата (доска #76).
      expect(await count(page, CARD + ' [data-action="person-restore"].btn--primary') === 0, '«Вернуть» залита');
    },

    // Часы в строке темы — по дням; последний день из пяти записей мог войти не весь, его
    // не складываем. «Всё выплачено» не умалчивает о днях без часов.
    async t73_summaries(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await teamCard(page, SEED.worker.id);
      data.cut = await sum(page, 'card.hours');
      expect(data.cut === 'Сегодня 6 ч · вчера 3 ч', 'по дням: ' + data.cut);
      await teamCard(page, SEED.worker3.id);
      data.one = await sum(page, 'card.hours');
      expect(/^Последняя запись: /.test(data.one), 'пять записей за день: ' + data.one);
      await teamCard(page, SEED.worker2.id);
      await openTopic(page, 'card.money');
      await page.click(CARD + ' [data-action="pay-one"]');
      await page.click('[data-testid="pay-give"]');
      await waitSum(page, 'card.money', 'Всё выплачено');
      expect(await page.locator('[data-topic="card.money"] .topic__warn').isVisible(),
        'не сказано про дни без часов: ' + await sum(page, 'card.money'));
    },

    // «Сохранить» из «О заказчике» при ошибке в свёрнутых «Полях» не молчит: тема раскрывается.
    async t73_hidden_error() {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.click('#clientsList [data-client-id]');
      await page.click('#ceLocations .loc:has-text("Поле 2") [data-loc-open]');
      await page.click('#ceLocations [data-loc-rename]');
      await page.fill('#ceFieldName', '');
      await page.click('[data-topic="client.fields"] > summary');
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.waitForSelector('[data-topic="client.fields"][open] #ceLocError:not([hidden])',
        { timeout: 6000 });
    },

    // Заказчик и предмет инвентаря: первая тема раскрыта, «Закрыть» и «Удалить» — под темами.
    async t73_sheets(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.click('#clientsList [data-client-id]');
      await page.waitForSelector('.sheet [data-topic="client.fields"]', { timeout: 6000 });
      expect((await topics(page, '.sheet')).join() === 'client.fields:open,client.about',
        'заказчик: ' + await topics(page, '.sheet'));
      expect((await sum(page, 'client.fields')) === '2 поля', 'поля: ' + await sum(page, 'client.fields'));
      expect((await sum(page, 'client.about')) === 'название, заметка', 'о заказчике');
      await noSideScroll(page, 'заказчик');

      // набранное и не сохранённое после «Добавить поле» не прячется в свёрнутой теме
      await openTopic(page, 'client.about');
      await page.fill('#ceName', 'Ферма Новая');
      await page.click('#ceAddLoc');
      await page.fill('#nfName', 'Поле 3');
      await page.click('#nfDone');
      await waitSum(page, 'client.fields', '3 поля');
      expect(await page.locator('#ceName').isVisible(), 'набранное имя спрятано');
      expect(await page.inputValue('#ceName') === 'Ферма Новая', 'набранное имя пропало');
      await page.fill('#ceNotes', 'Хозяин: Хосе');
      await page.press('#ceName', 'Enter'); // сохраняет, как и раньше
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 6000 });
      await page.waitForFunction(() => /Ферма Новая/.test(document.getElementById('clientsList').innerText),
        null, { timeout: 6000 });
      await page.click('#clientsList [data-client-id]');
      await page.waitForSelector('.sheet [data-topic="client.fields"]', { timeout: 6000 });
      expect((await topics(page, '.sheet')).join() === 'client.fields:open,client.about', 'открыли снова');
      expect((await sum(page, 'client.about')) === 'Хозяин: Хосе', 'заметка в строке темы');
      await page.click('.sheet [data-action="close-sheet"]');

      await page.click('#teamSegment [data-team-tab="inventory"]');
      await page.click('#inventoryList [data-testid="inv-card"] .inv-item__name');
      await page.waitForSelector('.sheet [data-testid="item-sheet"]', { timeout: 6000 });
      expect((await topics(page, '.sheet')).join() === 'item.stock:open,item.who',
        'предмет: ' + await topics(page, '.sheet'));
      data.who = await sum(page, 'item.who');
      expect(data.who === 'Пётр Сидоров — 1 шт.', 'у кого: ' + data.who);
      expect(await count(page, '[data-topic="item.stock"] [data-action="inv-restock"]') === 1, '«Докупили» не там');
      await openTopic(page, 'item.who');
      expect(await count(page, '[data-topic="item.who"] [data-action="inv-take-all"]') === 1, '«Забрать» не там');
      expect(await count(page, '.sheet .topic [data-action="inv-delete"]') === 0, '«Удалить» внутри темы');
      await noSideScroll(page, 'предмет');
    },

    // Окно работы (после записи часов из «Заданий»): «Люди и часы» раскрыты, там же
    // «Записать часы»; то, что делается со всей работой, — под темами.
    async t73_job(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.click('.bottom-nav__item[data-nav-target="tasks"]');
      await openHoursScreen(page, '#tasksList [data-task-id="' + SEED.task_harvest + '"] [data-action="enter-hours"]');
      await page.waitForSelector('#hePeople .he-row', { timeout: 6000 });
      await page.check('#heSame');
      await page.click('#heSave');
      await page.getByRole('button', { name: 'Нет, ещё продолжим' }).click();
      await page.waitForSelector('.sheet [data-topic="job.crew"]', { timeout: 6000 });
      expect((await topics(page, '.sheet')).join() === 'job.crew:open,job.job',
        'работа: ' + await topics(page, '.sheet'));
      data.crew = await sum(page, 'job.crew');
      expect(data.crew === '3 человека · 24 ч', 'люди и часы: ' + data.crew);
      expect((await sum(page, 'job.job')) === 'Поле 1 (север)', 'работа: ' + await sum(page, 'job.job'));
      expect(await count(page, '[data-topic="job.crew"] [data-action="enter-hours"]') === 1,
        '«Записать часы» не в «Люди и часы»');
      for (const action of ['finish-task', 'edit-task', 'close-sheet']) {
        expect(await count(page, '.sheet [data-action="' + action + '"]') === 1 &&
          await count(page, '.sheet .topic [data-action="' + action + '"]') === 0, action + ' внутри темы');
      }
      await openTopic(page, 'job.job');
      await noSideScroll(page, 'окно работы');
    },
  };
};
