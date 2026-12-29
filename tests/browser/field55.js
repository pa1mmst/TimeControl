// Доска #55: место поля. Карта — настоящая (Leaflet из webapp/vendor), а снимки и ответы
// /api/geo подменены: живые службы в тестах не вызываются.
'use strict';
const fs = require('fs');
const path = require('path');
const { openApp, text, expect, openTopic } = require('./harness');

const FIX = path.join(__dirname, '..', 'fixtures', 'geo');
// Серый квадрат вместо снимка с воздуха
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNsaGj4DwAFhAKB+Xhn2QAAAABJRU5ErkJggg==', 'base64');
const FOUND = { place: 'Pla de Corbera, Alzira (Valencia)', crop: 'citrus', failed: false };
const AUTO = 'Pla de Corbera, Alzira (Valencia) · цитрусовые';
const PIN = { latitude: 39.162178, longitude: -0.387316 };

module.exports = (SEED) => {
  // geo — что отвечает «сервер» на /api/geo/*; меняется по ходу сценария
  async function manager(geo, asked, more) {
    return openApp(SEED.manager.tg_id, Object.assign({}, more, {
      beforeGoto: async (page, ctx) => {
        await ctx.route('https://www.ign.es/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: TILE }));
        await ctx.route('**/api/geo/**', (r) => {
          const url = new URL(r.request().url());
          const what = url.pathname.split('/').pop();
          asked.push(what + url.search);
          const answer = geo[what] || { point: FOUND, provinces: ['ALACANT', 'VALENCIA'],
            towns: ['ALZIRA', 'CARCAIXENT'], parcel: Object.assign({ lat: PIN.latitude, lon: PIN.longitude }, FOUND) }[what];
          setTimeout(() => r.fulfill({ status: answer.status || 200, contentType: 'application/json',
            body: JSON.stringify(answer.body || answer) }).catch(() => {}), answer.delay || 0);
        });
        await ctx.grantPermissions(['geolocation']);
        await ctx.setGeolocation(Object.assign({ accuracy: 10 }, PIN));
        if (more) await ctx.grantPermissions(['geolocation', 'microphone']);
      },
    }));
  }

  // Ненастоящий микрофон Chromium: пишет ровный писк
  const MIC = { launch: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } };

  // Плеер скачал запись и знает её длину — значит, телефон сможет её сыграть
  const playable = (page, selector) => page.waitForFunction((s) => {
    const a = document.querySelector(s);
    return a && a.readyState >= 1 && a.duration >= 1 && !a.error;
  }, selector, { timeout: 8000 });

  const field = (page, name) => page.locator('.sheet .loc', { hasText: name });

  // Строки полей свёрнуты (доска #64): раскрыть, если ещё не раскрыто
  async function expand(page, name) {
    const head = field(page, name).locator('[data-loc-open]');
    if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  }

  async function reopenClient(page) {
    await page.click('#clientsList [data-client-id]');
    await expand(page, 'Поле 1');
  }

  async function openClient(page) {
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamSegment [data-team-tab="clients"]');
    await reopenClient(page);
  }

  async function openMap(page, name) {
    await expand(page, name);
    await field(page, name).locator('[data-loc-map]').click();
    await page.waitForSelector('#fmapMap.leaflet-container', { timeout: 6000 });
  }

  const tapMap = (page, dx, dy) => page.locator('#fmapMap').click({ position: { x: 190 + (dx || 0), y: 150 + (dy || 0) } });

  const value = (page) => page.inputValue('#fmapText');

  async function filled(page, want) {
    await page.waitForFunction((v) => document.querySelector('#fmapText').value === v &&
      !document.querySelector('#fmapSave').disabled, want, { timeout: 6000 });
  }

  const confirms = (page) => page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'showConfirm').map((c) => c.args[0]));

  return {
    // Нажали на снимок: точка, место и культура; свой текст без вопроса не заменяется.
    async field_map_tap(data) {
      const geo = {};
      const asked = [];
      const { page } = await manager(geo, asked);
      await openClient(page);
      const card = field(page, 'Поле 1');
      expect((await card.innerText()).includes('Точки на карте нет'), 'нет «Точки на карте нет»');
      await openTopic(page, 'client.about');
      await page.fill('#ceName', 'Ферма Солнечная (набрано)');
      await openMap(page, 'Поле 1');
      // издалека нажатие только приближает
      await tapMap(page);
      expect((await text(page, '#fmapMsg')).includes('Теперь нажмите'), 'нет просьбы нажать ещё раз');
      expect(await page.locator('.fmap-pin').count() === 0, 'точка поставлена издалека');
      await page.waitForTimeout(600);
      await tapMap(page);
      await filled(page, AUTO);
      expect(await page.locator('.fmap-pin').count() === 1, 'нет точки');
      expect(asked.length === 1, 'запросы: ' + asked.join(' '));
      await page.click('#fmapSave');
      await page.waitForFunction(() => !document.querySelector('.fmap'), null, { timeout: 6000 });
      await field(page, 'Поле 1').filter({ hasText: 'цитрусовые' }).waitFor();
      // набранное в шторке под картой не пропало
      expect(await page.inputValue('#ceName') === 'Ферма Солнечная (набрано)', 'пропало набранное');

      await openMap(page, 'Поле 1');
      await page.fill('#fmapText', 'Мой сад у реки');
      await page.evaluate(() => { window.__tgConfirmAnswer = false; });
      await tapMap(page, 40, 20);
      await filled(page, 'Мой сад у реки');
      await page.waitForFunction(() => window.__tgCalls.some((c) => c.name === 'showConfirm'));
      expect((await confirms(page))[0] === 'Заменить ваш текст на «' + AUTO + '»?', 'вопрос: ' + (await confirms(page)));
      // закрыть с несохранённым — спросить; «нет» оставляет карту
      await page.click('.fmap [data-map="close"]');
      await page.waitForTimeout(200);
      expect(await page.locator('.fmap').count() === 1, 'карта закрылась без согласия');
      await page.click('#fmapSave');
      await page.waitForFunction(() => !document.querySelector('.fmap'), null, { timeout: 6000 });
      data.asked = asked;
    },

    // «№ по кадастру» и «Я сейчас здесь» заполняют то же самое; неточное место не ставится.
    async field_map_number(data) {
      const geo = {};
      const asked = [];
      const { page } = await manager(geo, asked);
      await openClient(page);
      await openMap(page, 'Поле 1');
      await page.click('.fmap [data-map="number"]');
      await page.waitForFunction(() => document.querySelectorAll('#fmapTown option').length === 3);
      await page.click('#fmapFind');
      expect((await text(page, '#fmapMsg')).includes('впишите оба числа'), 'пустая форма принята');
      await page.selectOption('#fmapTown', 'ALZIRA');
      await page.fill('#fmapPolygon', '10');
      await page.fill('#fmapParcel', '20');
      await page.click('#fmapFind');
      await filled(page, AUTO);
      expect(asked.includes('parcel?province=VALENCIA&town=ALZIRA&polygon=10&number=20'), 'запросы: ' + asked.join(' '));
      expect(await page.locator('.fmap-pin').count() === 1, 'нет точки по номеру');

      await page.context().setGeolocation({ latitude: 39.2, longitude: -0.4, accuracy: 300 });
      await page.click('.fmap [data-map="here"]');
      await page.waitForFunction(() => /неточно \(±300 м\)/.test(document.querySelector('#fmapMsg').textContent), null, { timeout: 6000 });
      expect(!asked.some((a) => a.includes('lat=39.2')), 'неточное место принято');

      await page.context().setGeolocation({ latitude: 39.17, longitude: -0.39, accuracy: 8 });
      await page.click('.fmap [data-map="here"]');
      await page.waitForFunction(() => !document.querySelector('#fmapSave').disabled, null, { timeout: 6000 });
      await page.waitForTimeout(900);
      expect(asked.includes('point?lat=39.17&lon=-0.39'), 'запросы: ' + asked.join(' '));
      await page.click('#fmapSave');
      await page.waitForFunction(() => !document.querySelector('.fmap'), null, { timeout: 6000 });
    },

    // Испанские службы молчат: сообщение, точка сохраняется, описание вписано руками.
    async field_map_down(data) {
      const geo = { point: { place: null, crop: null, failed: true }, provinces: { status: 503, body: { detail: 'нет связи с базой' } } };
      const { page } = await manager(geo, []);
      await openClient(page);
      await openMap(page, 'Поле 1');
      await page.click('.fmap [data-map="number"]');
      await page.waitForFunction(() => /нет связи с базой/.test(document.querySelector('#fmapMsg').textContent), null, { timeout: 6000 });
      await page.click('.fmap [data-map="here"]');
      await page.waitForFunction(() => /базы не отвечают/.test(document.querySelector('#fmapMsg').textContent), null, { timeout: 6000 });
      await page.fill('#fmapText', 'Сад за мостом');
      await page.click('#fmapSave');
      await page.waitForFunction(() => !document.querySelector('.fmap'), null, { timeout: 6000 });
      await field(page, 'Поле 1').filter({ hasText: 'Сад за мостом' }).waitFor();
    },

    // Telegram LocationManager: отказ, настройки, неизвестная точность; поздний ответ не
    // переставляет точку, выбранную на снимке; отменённый поиск не бросает нажатую точку;
    // нетронутый текст не отправляется.
    async field_map_location(data) {
      const geo = { parcel: { status: 404, body: { detail: 'такого номера нет' } } };
      const asked = [];
      const { page } = await manager(geo, asked);
      const sent = [];
      page.on('request', (r) => { if (r.method() === 'PATCH') sent.push(r.postDataJSON()); });
      await page.evaluate(() => {
        const lm = { isInited: false, isLocationAvailable: true, isAccessRequested: false, isAccessGranted: false,
          opened: 0, init(cb) { lm.isInited = true; cb(); }, getLocation(cb) { lm.answer = cb; },
          openSettings() { lm.opened += 1; } };
        window.Telegram.WebApp.LocationManager = lm;
      });
      const answer = (value) => page.evaluate((v) => window.Telegram.WebApp.LocationManager.answer(v), value);
      const msg = (re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#fmapMsg').textContent),
        re, { timeout: 6000 });
      await openClient(page);
      await openMap(page, 'Поле 1');
      // без точки текст не пишут: он ушёл бы работнику в поиске карты
      expect(await page.locator('#fmapText').getAttribute('readonly') !== null, 'текст пишется без точки');

      await page.click('.fmap [data-map="here"]');
      await answer(null);
      await msg('не разрешили');
      expect(await page.locator('.fmap-pin').count() === 0, 'точка после отказа');
      await page.evaluate(() => { window.Telegram.WebApp.LocationManager.isAccessRequested = true; });
      await page.click('.fmap [data-map="here"]');
      await msg('не разрешили');
      expect(await page.evaluate(() => window.Telegram.WebApp.LocationManager.opened) === 1, 'настройки не открыты');
      await page.evaluate(() => { window.Telegram.WebApp.LocationManager.isAccessGranted = true; });

      // телефон думает, а поле уже нажали на снимке
      await page.click('.fmap [data-map="here"]');
      await tapMap(page);
      await page.waitForTimeout(600);
      await tapMap(page);
      await filled(page, AUTO);
      const before = asked.length;
      await answer({ latitude: 39.47, longitude: -0.37, horizontal_accuracy: 5 });
      await page.waitForTimeout(900);
      expect(asked.length === before, 'поздний ответ телефона переставил точку: ' + asked.join(' '));

      // нажали на снимок и сразу ищут по номеру: не нашлось — о нажатой точке спрашиваем заново
      await page.click('.fmap [data-map="number"]');
      await page.waitForFunction(() => document.querySelectorAll('#fmapTown option').length === 3);
      await page.selectOption('#fmapTown', 'ALZIRA');
      await page.fill('#fmapPolygon', '10');
      await page.fill('#fmapParcel', '99');
      const points = () => asked.filter((a) => a.startsWith('point')).length;
      const was = points();
      await page.evaluate(() => {
        const map = document.querySelector('#fmapMap').getBoundingClientRect();
        const at = { bubbles: true, clientX: map.left + 120, clientY: map.top + 40 };
        for (const type of ['mousedown', 'mouseup', 'click']) {
          document.querySelector('#fmapMap').dispatchEvent(new MouseEvent(type, at));
        }
        document.querySelector('#fmapNumber').requestSubmit();
      });
      await msg('такого номера нет');
      await filled(page, AUTO);
      expect(points() === was + 1, 'о точке не спросили заново: ' + asked.join(' '));
      // сообщение о неудачном поиске не теряется за ответом о нажатой точке
      expect((await text(page, '#fmapMsg')).includes('такого номера нет'), 'пропало сообщение');
      await page.click('.fmap [data-map="number-back"]');

      // «Найти», а потом «Я сейчас здесь»: позднее нажатие главнее, поиск не ждём
      geo.parcel = { delay: 1500, body: Object.assign({ lat: 39.1, lon: -0.3 }, FOUND) };
      await page.click('.fmap [data-map="number"]');
      await page.click('#fmapFind');
      await page.click('.fmap [data-map="here"]');
      await page.waitForTimeout(2000);
      await answer({ latitude: 39.19, longitude: -0.41, horizontal_accuracy: 5 });
      await filled(page, AUTO);
      await page.waitForTimeout(900);
      expect(asked.includes('point?lat=39.19&lon=-0.41'), 'ответ телефона пропал: ' + asked.join(' '));
      // отмена формы без поиска ответ телефона не отбрасывает
      await page.click('.fmap [data-map="here"]');
      await page.click('.fmap [data-map="number"]');
      await page.click('.fmap [data-map="number-back"]');
      await answer({ latitude: 39.195, longitude: -0.405, horizontal_accuracy: 5 });
      await page.waitForTimeout(900);
      expect(asked.includes('point?lat=39.195&lon=-0.405'), 'отмена отбросила ответ телефона: ' + asked.join(' '));
      await filled(page, AUTO);

      // неизвестная точность: точка ставится, но просим проверить
      await page.click('.fmap [data-map="here"]');
      await answer({ latitude: 39.18, longitude: -0.4, horizontal_accuracy: null });
      await msg('не сообщил точность');
      await page.click('#fmapSave');
      await page.waitForFunction(() => !document.querySelector('.fmap'), null, { timeout: 6000 });
      data.sent = sent;
      expect(sent.length === 1 && !('address' in sent[0]) && sent[0].lat === 39.18, 'отправлено: ' + JSON.stringify(sent));
    },

    // Голосовое: руководитель записывает и слушает, работник слушает одной кнопкой;
    // закрытая шторка отпускает микрофон; отказ в микрофоне — понятная фраза.
    async field_voice(data) {
      const { page } = await manager({}, [], MIC);
      await page.evaluate(() => {
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.__tracks = [];
        navigator.mediaDevices.getUserMedia = async (c) => {
          const stream = await real(c);
          window.__tracks.push(...stream.getTracks());
          return stream;
        };
      });
      const live = () => page.evaluate(() => window.__tracks.filter((x) => x.readyState === 'live').length);
      await openClient(page);
      const card = () => field(page, 'Поле 1');
      const record = async (ms) => {
        await card().locator('[data-action="voice-rec"]').click();
        await card().locator('[data-action="voice-stop"]').waitFor({ timeout: 6000 });
        await page.waitForTimeout(ms);
      };

      // отменили — ничего не сохранено, микрофон отпущен
      await record(1200);
      await card().locator('[data-action="voice-cancel"]').click();
      await card().locator('[data-action="voice-rec"]').waitFor();
      expect(await live() === 0, 'микрофон не отпущен после отмены');

      await record(2200);
      expect((await card().innerText()).includes('Идёт запись'), 'не видно, что идёт запись');
      await card().locator('[data-action="voice-stop"]').click();
      await card().locator('[data-action="voice-del"]').waitFor({ timeout: 8000 });
      expect(await live() === 0, 'микрофон не отпущен после записи');
      await card().locator('[data-action="voice-play"], audio').first().waitFor();
      await playable(page, '.sheet .voice audio');

      // «Сохранить» внизу во время записи заново не теряет её
      await record(3300);
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 8000 });

      // закрыли шторку во время записи — микрофон отпущен, запись не пропала и прежнюю не заменила
      await reopenClient(page);
      await record(1500);
      await page.click('.sheet [data-action="close-sheet"]');
      await page.waitForFunction(() => window.__tracks.every((x) => x.readyState === 'ended'), null, { timeout: 4000 });
      await page.waitForTimeout(800);
      await reopenClient(page);
      expect((await card().innerText()).includes('Запись не сохранена'), 'нет несохранённой записи');
      await card().locator('[data-action="voice-cancel"]').click();
      await card().locator('[data-action="voice-del"]').waitFor();
      await page.click('.sheet [data-action="close-sheet"]');

      const worker = (await openApp(SEED.worker.tg_id)).page;
      data.body = await text(worker, '#screenToday');
      expect(data.body.includes('Как проехать') && data.body.includes('Слушать · 0:0'), 'нет голосового: ' + data.body);
      await worker.click('#screenToday [data-action="voice-play"]');
      await playable(worker, '#screenToday audio');

      // телефон не дал микрофон
      await reopenClient(page);
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('нет', 'NotAllowedError'));
      });
      await card().locator('[data-action="voice-rec"]').click();
      await page.waitForFunction(() => document.querySelector('.sheet .voice .form-error') &&
        document.querySelector('.sheet .voice .form-error').textContent.includes('не дал микрофон'), null, { timeout: 4000 });

      // не отправилось (нет связи): запись ждёт, «Сохранить запись» отправляет её
      await page.evaluate(() => {
        delete navigator.mediaDevices.getUserMedia;
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (c) => {
          const stream = await real(c);
          window.__tracks.push(...stream.getTracks());
          return stream;
        };
      });
      await page.route('**/api/voice/**', (r) => r.abort());
      await card().locator('[data-action="voice-rec"]').click();
      await card().locator('[data-action="voice-stop"]').waitFor({ timeout: 6000 });
      await openTopic(page, 'client.about');
      await page.fill('#ceName', 'Ферма (набрано)');
      await page.waitForTimeout(2200);
      await card().locator('[data-action="voice-stop"]').click();
      await card().locator('[data-action="voice-retry"]').waitFor({ timeout: 8000 });
      // закрыли и открыли — запись на месте
      await page.click('.sheet [data-action="close-sheet"]');
      await reopenClient(page);
      await card().locator('[data-action="voice-retry"]').waitFor();
      // связь вернулась, но медленная: карточку закрыли и открыли, пока шла отправка
      await page.unroute('**/api/voice/**');
      await page.route('**/api/voice/**', (r) => setTimeout(() => r.continue().catch(() => {}), 1500));
      await card().locator('[data-action="voice-retry"]').click();
      await page.click('.sheet [data-action="close-sheet"]');
      await reopenClient(page);
      await card().locator('[data-action="voice-del"]').waitFor({ timeout: 8000 });

      // «Сохранить» и сразу закрыли: всё дошло, и открытая потом карточка это показывает
      await card().locator('[data-action="voice-rec"]').click();
      await card().locator('[data-action="voice-stop"]').waitFor({ timeout: 6000 });
      await page.waitForTimeout(1800);
      await openTopic(page, 'client.about');
      await page.fill('#ceNotes', 'новая заметка');
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.click('.sheet [data-action="close-sheet"]');
      await page.waitForTimeout(3500);
      await reopenClient(page);
      expect(await page.inputValue('#ceNotes') === 'новая заметка', 'старая заметка заказчика');
      await card().locator('[data-action="voice-del"]').waitFor({ timeout: 3000 });
      // другая карточка открыта, пока идёт запись: запись не продолжается без кнопок
      await card().locator('[data-action="voice-rec"]').click();
      await card().locator('[data-action="voice-stop"]').waitFor({ timeout: 6000 });
      await page.waitForTimeout(1500);
      await page.evaluate(() => {
        document.querySelector('.sheet [data-action="close-sheet"]').click();
        document.querySelectorAll('#clientsList [data-client-id]')[1].click();
      });
      await page.waitForFunction(() => window.__tracks.every((x) => x.readyState === 'ended'), null, { timeout: 4000 });
      await page.click('.sheet [data-action="close-sheet"]');
      await reopenClient(page);
      await card().locator('[data-action="voice-cancel"]').click();

      // удалить
      await card().locator('[data-action="voice-del"]').click();
      await page.waitForFunction(() => !document.querySelector('.sheet .voice [data-action="voice-del"]'), null, { timeout: 6000 });
    },

    // Пометка «как проехать»: руководитель пишет, «Сохранить» внизу не теряет набранное,
    // работник читает её у поля и открывает карту на точке — без заказчика и адреса.
    async field_note(data) {
      const { page } = await manager({}, []);
      await openClient(page);
      await field(page, 'Поле 1').locator('[data-loc-edit]').click();
      await page.fill('#ceNote', 'Въезд у колодца,\nпосле восьми');
      await openTopic(page, 'client.about');
      await page.click('#clientEditForm button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 6000 });
      const worker = (await openApp(SEED.worker.tg_id)).page;
      const body = await text(worker, '#screenToday');
      data.body = body;
      expect(body.includes('Как проехать') && body.includes('Въезд у колодца,'), 'нет пометки: ' + body);
      expect(!/Ферма|Camino|Corbera|цитрус|Заказчик/.test(body), 'лишнее у работника: ' + body);
      await worker.locator('#screenToday [data-action="open-map"]').first().click();
      const links = await worker.evaluate(() => window.__tgCalls.filter((x) => x.name === 'openLink'));
      expect(links.length >= 1 && links[0].args[0] === 'https://www.google.com/maps/search/?api=1&query=39.162178,-0.387316',
        'карта открылась не так: ' + JSON.stringify(links));
    },
  };
};
