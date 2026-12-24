// Доска #55: место поля. Карта — настоящая (Leaflet из webapp/vendor), а снимки и ответы
// /api/geo подменены: живые службы в тестах не вызываются.
'use strict';
const fs = require('fs');
const path = require('path');
const { openApp, text, expect } = require('./harness');

const FIX = path.join(__dirname, '..', 'fixtures', 'geo');
// Серый квадрат вместо снимка с воздуха
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNsaGj4DwAFhAKB+Xhn2QAAAABJRU5ErkJggg==', 'base64');
const FOUND = { place: 'Pla de Corbera, Alzira (Valencia)', crop: 'citrus', failed: false };
const AUTO = 'Pla de Corbera, Alzira (Valencia) · цитрусовые';
const PIN = { latitude: 39.162178, longitude: -0.387316 };

module.exports = (SEED) => {
  // geo — что отвечает «сервер» на /api/geo/*; меняется по ходу сценария
  async function manager(geo, asked) {
    return openApp(SEED.manager.tg_id, {
      beforeGoto: async (page, ctx) => {
        await ctx.route('https://www.ign.es/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: TILE }));
        await ctx.route('**/api/geo/**', (r) => {
          const url = new URL(r.request().url());
          const what = url.pathname.split('/').pop();
          asked.push(what + url.search);
          const answer = geo[what] || { point: FOUND, provinces: ['ALACANT', 'VALENCIA'],
            towns: ['ALZIRA', 'CARCAIXENT'], parcel: Object.assign({ lat: PIN.latitude, lon: PIN.longitude }, FOUND) }[what];
          r.fulfill({ status: answer.status || 200, contentType: 'application/json', body: JSON.stringify(answer.body || answer) });
        });
        await ctx.grantPermissions(['geolocation']);
        await ctx.setGeolocation(Object.assign({ accuracy: 10 }, PIN));
      },
    });
  }

  async function openClient(page) {
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.click('#teamSegment [data-team-tab="clients"]');
    await page.click('#clientsList [data-client-id]');
  }

  const field = (page, name) => page.locator('.sheet .loc', { hasText: name });

  async function openMap(page, name) {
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
      await page.waitForFunction(() => /цитрусовые/.test(document.querySelector('.sheet .loc').innerText));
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
      await page.waitForFunction(() => /Сад за мостом/.test(document.querySelector('.sheet .loc').innerText));
    },

    // Пометка «как проехать»: руководитель пишет, «Сохранить» внизу не теряет набранное,
    // работник читает её у поля и открывает карту на точке — без заказчика и адреса.
    async field_note(data) {
      const { page } = await manager({}, []);
      await openClient(page);
      await field(page, 'Поле 1').locator('[data-loc-edit]').click();
      await page.fill('#ceNote', 'Въезд у колодца,\nпосле восьми');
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
