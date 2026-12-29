// Доска #64: поля в карточке заказчика. Название правится, перед удалением названа работа,
// «Добавить поле» сверху (та же шторка, что в «Назначить работу»), новые поля первыми,
// строки свёрнуты. Подключаются из scenarios.js; данные готовит pytest
// (tests/test_browser.py, раздел «Доска #64»).
'use strict';
const path = require('path');
const { openApp, text, norm, expect, openTopic } = require('./harness');

module.exports = (SEED) => {
  const ROW = '#ceLocations .loc';
  const row = (name) => ROW + ':has(.loc__row:has-text("' + name + '"))';
  const names = (page) => page.$$eval(ROW + ':not([hidden]) .loc__row', (els) => els.map((e) => e.innerText.trim()));
  const confirms = (page) => page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));
  // Картинки для просмотра глазами: SHOTS=<папка>
  const shot = async (page, name) => {
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
  };

  // Окно выезжает снизу: где что стоит, меряем после
  const settled = (page) => page.waitForFunction(() =>
    document.querySelector('.sheet').getAnimations().every((a) => a.playState === 'finished'));

  async function openClient(page) {
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamSegment [data-team-tab="clients"]');
    await page.click('#clientsList [data-client-id]');
    await page.waitForSelector(ROW);
  }
  const openField = async (page, name) => {
    await page.click(row(name) + ' [data-loc-open]');
    await page.waitForSelector(row(name) + ' [data-loc-del]');
  };

  return {
    // pytest: на «Поле 1» сегодня стоят двое.
    async f64_rename(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openClient(page);
      await openField(page, 'Поле 1');
      await page.click('#ceLocations [data-loc-rename]');
      expect(await page.inputValue('#ceFieldName') === 'Поле 1 (север)', 'в поле ввода не название');
      await page.fill('#ceFieldName', '   ');
      await page.click('#ceLocations [data-loc-save]');
      await page.waitForSelector('#ceLocError:not([hidden])');
      expect((await text(page, '#ceLocError')).includes('Напишите название поля'), 'пустое название принято');
      await page.fill('#ceFieldName', 'поле  2 ');
      await page.click('#ceLocations [data-loc-save]');
      await page.waitForSelector('#ceLocError:not([hidden])');
      expect((await text(page, '#ceLocError')).includes('уже есть поле с таким названием'), 'двойник принят');
      await page.fill('#ceFieldName', 'Поле у реки');
      expect(!(await page.isVisible('#ceLocError')), 'старая ошибка осталась');
      await shot(page, 'f64-rename');
      // пока название уходит на сервер, отменять поздно
      await page.route('**/locations/*', (r) => (r.request().method() === 'PATCH'
        ? setTimeout(() => r.continue().catch(() => {}), 1500) : r.continue()));
      await page.click('#ceLocations [data-loc-save]');
      expect(await page.isDisabled('#ceLocations [data-loc-cancel]'), '«Отмена» нажимается, пока сохраняется');
      await page.waitForSelector(row('Поле у реки') + ' [data-loc-rename]');
      await page.unroute('**/locations/*');
      expect(await page.locator('#ceFieldName').count() === 0, 'редактор названия не закрылся');
      expect((await text(page, '#clientsList')).includes('Поле у реки'), 'список заказчиков со старым названием');
      // изменить и передумать — ничего не меняется
      await page.click('#ceLocations [data-loc-rename]');
      await page.fill('#ceFieldName', 'Не то');
      await page.click('#ceLocations [data-loc-cancel]');
      expect((await names(page)).includes('Поле у реки'), 'отмена поменяла название');
      // набранное и «Сохранить» внизу карточки — название тоже сохраняется
      await page.click('#ceLocations [data-loc-rename]');
      await page.fill('#ceFieldName', 'Поле за мостом');
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'));
      await page.click('.bottom-nav__item[data-nav-target="manager-dash"]');
      await page.waitForSelector('#screenManagerDash:not([hidden]) [data-testid="day-job"]');
      data.dash = norm(await text(page, '#screenManagerDash'));
      expect(data.dash.includes('Поле за мостом') && !data.dash.includes('Поле 1 (север)'), '«Сегодня»: ' + data.dash);
      const worker = (await openApp(SEED.worker.tg_id)).page;
      await worker.waitForSelector('#screenToday .wk-job');
      data.worker = norm(await text(worker, '#screenToday'));
      expect(data.worker.includes('Поле за мостом'), 'у работника: ' + data.worker);
    },

    // pytest: на «Поле 1» сегодня стоят двое; на «Поле 2» уже есть часы.
    async f64_delete(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openClient(page);
      await openField(page, 'Поле 1');
      await page.evaluate(() => { window.__tgConfirmAnswer = false; });
      await page.click('#ceLocations [data-loc-del]');
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      data.ask = (await confirms(page))[0];
      expect(data.ask.includes('«Поле 1 (север)»') && data.ask.includes('«Сбор урожая — томаты»') &&
        data.ask.includes('пропадёт') && data.ask.includes('2 человека') && data.ask.length <= 256, 'вопрос: ' + data.ask);
      expect((await names(page)).includes('Поле 1 (север)'), 'удалилось без «да»');
      await page.evaluate(() => { window.__tgConfirmAnswer = true; });
      await page.click('#ceLocations [data-loc-del]');
      await page.waitForFunction(() => !/Поле 1/.test(document.getElementById('ceLocations').innerText), null, { timeout: 6000 });
      // на этом поле есть часы: удалить нельзя, отказ виден у самого поля
      await openField(page, 'Поле 2');
      // пока читали вопрос, работу на поле изменили: не удаляем молча
      await page.route('**/use', async (r) => {
        const real = await (await r.fetch()).json();
        await r.fulfill({ json: Object.assign(real, { seen: '999' }) });
      });
      await page.click('#ceLocations [data-loc-del]');
      await page.waitForSelector('#ceLocError:not([hidden])');
      expect((await text(page, '#ceLocError')).includes('изменили'), 'нет просьбы нажать ещё раз');
      await page.unroute('**/use');
      await page.click('#ceLocations [data-loc-del]');
      await page.waitForFunction(() => /удалить нельзя/.test(document.getElementById('ceLocError').textContent));
      expect((await names(page)).includes('Поле 2'), 'поле с часами пропало');
    },

    // pytest: у заказчика 8 полей (Участок 3 … Участок 8 новее «Поле 1» и «Поле 2»).
    async f64_add(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await openClient(page);
      data.first = await names(page);
      expect(data.first[0] === 'Участок 8' && data.first[data.first.length - 1] === 'Поле 1 (север)',
        'новые не сверху: ' + data.first);
      // свёрнутые строки: на виду только название и где это
      expect(await page.locator('#ceLocations [data-loc-map], #ceLocations [data-loc-del], #ceLocations .voice').count() === 0,
        'кнопки на виду');
      await settled(page);
      const add = await page.locator('[data-testid="field-add"]').boundingBox();
      const list = await page.locator(ROW).first().boundingBox();
      expect(add.y < list.y && add.y + add.height < 780, '«Добавить поле» не над списком: ' + JSON.stringify(add));
      await shot(page, 'f64-card');
      await page.fill('#ceSearch', 'участок 7');
      expect((await names(page)).join('|') === 'Участок 7', 'поиск: ' + await names(page));
      await page.press('#ceSearch', 'Enter');
      expect(await page.locator('#clientEditForm').count() === 1, 'Enter в поиске закрыл карточку');
      await page.fill('#ceSearch', 'нет такого');
      await page.waitForSelector('#ceNothing:not([hidden])');
      await page.fill('#ceSearch', '');
      // всё, что было у поля, открывается нажатием на него; открыто одно
      await openField(page, 'Участок 8');
      await openField(page, 'Участок 7');
      expect(await page.locator('#ceLocations [data-loc-map]').count() === 1, 'открыто не одно поле');
      for (const sel of ['[data-loc-map]', '[data-action="voice-rec"]', '[data-loc-edit]', '[data-loc-rename]', '[data-loc-del]']) {
        expect(await page.locator(row('Участок 7') + ' ' + sel).count() === 1, 'нет ' + sel);
      }
      await shot(page, 'f64-field');

      // «Добавить поле» — та же шторка, что в «Назначить работу»; набранное в карточке не теряется
      await openTopic(page, 'client.about');
      await page.fill('#ceName', 'Ферма (набрано)');
      await page.fill('#ceSearch', 'участок');
      await page.click('[data-testid="field-add"]');
      await page.waitForSelector('[data-testid="field-new"]');
      expect((await text(page, '.sheet')).includes('Ферма Солнечная'), 'заказчик не выбран');
      expect(await page.locator('[data-nf-client]').count() === 0, 'заказчика спрашивают снова');
      expect(!(await text(page, '.sheet')).includes('вернётесь к назначению'), 'подпись про назначение');
      await page.click('.sheet .sheet__exit');
      await page.waitForSelector('#clientEditForm');
      expect(await page.inputValue('#ceName') === 'Ферма (набрано)', 'набранное название пропало');
      await page.click('[data-testid="field-add"]');
      await page.fill('#nfName', 'участок 5');
      await page.click('#nfDone');
      await page.waitForSelector('#nfError:not([hidden])'); // такое уже есть
      // похожее, что уже есть, открывается в карточке
      await page.click('[data-nf-take]');
      await page.waitForSelector(row('Участок 5') + ' [data-loc-del]');
      await page.click('[data-testid="field-add"]');
      await page.fill('#nfName', 'Новая низина');
      await page.fill('#nfNote', 'Въезд у колодца');
      await page.click('#nfDone');
      await page.waitForSelector('#clientEditForm');
      await page.waitForSelector(row('Новая низина'));
      expect((await names(page))[0] === 'Новая низина', 'новое поле не сверху: ' + await names(page));
      await settled(page);
      const fresh = await page.locator(row('Новая низина')).boundingBox();
      expect(fresh.y + fresh.height < 780, 'новое поле не видно: ' + JSON.stringify(fresh));
      await openField(page, 'Новая низина');
      expect((await text(page, row('Новая низина'))).includes('Въезд у колодца'), 'нет пометки');
      expect((await text(page, '#clientsList')).includes('Новая низина'), 'список под шторкой старый');
    },

    // Задели соседнюю строку во время записи взамен: прежнее голосовое не заменяется само.
    async f64_voice(data) {
      const mic = { launch: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
        beforeGoto: async (p, ctx) => { await ctx.grantPermissions(['microphone']); } };
      const { page } = await openApp(SEED.manager.tg_id, mic);
      await openClient(page);
      await openField(page, 'Поле 1');
      const record = async () => {
        await page.click('#ceLocations [data-action="voice-rec"]');
        await page.waitForSelector('#ceLocations [data-action="voice-stop"]', { timeout: 6000 });
        await page.waitForTimeout(1800);
      };
      // первую запись переключение сохраняет
      await record();
      await page.click(row('Поле 2') + ' [data-loc-open]');
      await page.waitForSelector(row('Поле 2') + ' [data-loc-del]', { timeout: 8000 });
      await openField(page, 'Поле 1');
      await page.waitForSelector(row('Поле 1') + ' [data-action="voice-del"]');
      // запись взамен — ждёт «Сохранить» в открытом поле
      await record();
      await page.click(row('Поле 2') + ' [data-loc-open]');
      await page.waitForSelector(row('Поле 1') + ' [data-action="voice-retry"]', { timeout: 8000 });
      expect(await page.locator(row('Поле 2') + ' [data-loc-del]').count() === 0, 'ушли из поля с записью');
      // второе касание уходит; «Сохранить» внизу запись свёрнутого поля не отправляет
      await openField(page, 'Поле 2');
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 8000 });
      await page.click('#clientsList [data-client-id]');
      await page.waitForSelector(row('Поле 1') + ' [data-action="voice-retry"]');
    },

    // Новый заказчик: сразу шторка нового поля, из неё — карточка с этим полем.
    async f64_new_client(data) {
      const { page } = await openApp(SEED.manager.tg_id);
      await page.click('.bottom-nav__item[data-nav-target="team"]');
      await page.click('#teamSegment [data-team-tab="clients"]');
      await page.click('#btnAddClient');
      await page.fill('#clName', 'Rosa Martínez');
      await page.click('#clSubmit');
      await page.waitForSelector('[data-testid="field-new"]');
      await page.fill('#nfName', 'Kakis, campo 7');
      await page.click('#nfDone');
      await page.waitForSelector(row('Kakis, campo 7'));
      expect(await page.inputValue('#ceName') === 'Rosa Martínez', 'открылась не та карточка');
      data.list = norm(await text(page, '#clientsList'));
      expect(data.list.includes('Kakis, campo 7'), 'список: ' + data.list);
    },
  };
};
