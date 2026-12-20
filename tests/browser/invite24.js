// Доска #24: приглашение по ссылке и QR. Руководитель добавляет человека и сразу видит QR
// и «Отправить приглашение»; в «Людях» и в карточке — кто ещё не зашёл; отмена и
// «Отключить Telegram». Подключается из scenarios.js; базу проверяет pytest.
'use strict';
const { BASE, openApp, text, norm, expect } = require('./harness');

async function waitVisible(page, sel) {
  await page.waitForSelector(sel, { state: 'visible', timeout: 6000 });
}

async function waitText(page, sel, part) {
  await page.waitForFunction(([s, p]) => {
    const el = document.querySelector(s);
    return el && el.innerText.replace(/\s+/g, ' ').includes(p);
  }, [sel, part], { timeout: 6000 });
}

module.exports = (SEED) => ({
  async invite24_flow(data) {
    const { page } = await openApp(SEED.manager.tg_id);
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await waitVisible(page, '#teamList [data-user-id]');
    expect(await page.locator('#teamFilter').isHidden(), 'фильтр виден, хотя ждать некого');

    // короткий номер — ошибка сразу, человек не создаётся
    await page.click('#btnAddWorker');
    await page.fill('#twName', 'Марко Новый');
    await page.fill('#twRate', '11');
    await page.fill('#twPhone', '12345');
    await page.click('#twSubmit');
    await waitText(page, '#twError', 'не меньше 9 цифр');

    await page.fill('#twPhone', '+34 600 700 800');
    await page.click('#twSubmit');
    await waitVisible(page, '.sheet [data-action="invite-share"]');
    // на виду одна кнопка; QR и остальное — под «Другими способами»
    expect(await page.locator('.sheet [data-testid="invite-qr"]').isHidden(), 'QR не свёрнут');
    await page.click('.sheet .invite-more > summary');
    await waitVisible(page, '.sheet [data-testid="invite-qr"]');
    const qr = await page.getAttribute('.sheet [data-testid="invite-qr"]', 'src');
    expect(qr.startsWith('data:image/svg+xml'), 'QR не картинка: ' + qr.slice(0, 30));
    // картинка действительно загрузилась (её не режет разбор data URI)
    await page.waitForFunction(() => document.querySelector('.invite-qr').naturalWidth > 0);
    const link = norm(await text(page, '.sheet [data-testid="invite-link"]'));
    expect(/^https:\/\/t\.me\/test_farm_bot\?startapp=[\w-]{20,}$/.test(link), 'ссылка: ' + link);
    data.link = link;
    const sms = await page.getAttribute('.sheet [data-testid="invite-sms"]', 'href');
    expect(sms.startsWith('sms:+34600700800?&body='), 'sms: ' + sms.slice(0, 40));

    // Telegram и WhatsApp открывают готовое сообщение со ссылкой
    await page.click('.sheet [data-action="invite-telegram"]');
    await page.click('.sheet [data-action="invite-whatsapp"]');
    const opened = await page.evaluate(() => window.__tgCalls
      .filter((c) => c.name === 'openTelegramLink' || c.name === 'openLink')
      .map((c) => String(c.args[0])));
    expect(opened.some((u) => u.startsWith('https://t.me/share/url?url=')), 'Telegram: ' + opened);
    expect(opened.some((u) => u.startsWith('https://wa.me/34600700800?text=')), 'WhatsApp: ' + opened);

    // «Новая ссылка» меняет код
    await page.click('.sheet [data-action="invite-renew"]');
    await page.waitForFunction((old) => {
      const el = document.querySelector('.sheet [data-testid="invite-link"]');
      return el && el.innerText.trim() !== old;
    }, link, { timeout: 6000 });

    await page.click('.sheet [data-action="close-sheet"]');
    await waitText(page, '#teamList', 'Приглашён, ещё не зашёл');
    // «Ещё не зашли» оставляет только новичка
    await page.click('#teamFilter [data-value="waiting"]');
    expect(await page.locator('#teamList [data-user-id]').count() === 1, 'фильтр не сузил список');
    await page.click('#teamList [data-user-id]');
    await waitText(page, '#userSummaryBody [data-testid="person-tg-state"]', 'Приглашён, ещё не зашёл');

    // из карточки — та же шторка; «Отменить ссылку» убирает приглашение
    await page.click('#userSummaryBody [data-action="person-invite"]');
    await page.click('.sheet .invite-more > summary');
    await page.click('.sheet [data-action="invite-revoke"]');
    await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 6000 });
    await waitText(page, '#userSummaryBody [data-testid="person-tg-state"]', 'ещё не в боте');

    // уже вошедшему можно отключить Telegram
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamFilter');
    await page.click('#teamFilter [data-value="all"]');
    await page.click('#teamList [data-user-id="' + SEED.worker2.id + '"]');
    await page.click('#userSummaryBody [data-action="person-tg-off"]');
    await waitText(page, '#userSummaryBody [data-testid="person-tg-state"]', 'ещё не в боте');
    expect(await page.locator('#userSummaryBody [data-action="person-tg-off"]').count() === 0,
      'кнопка «Отключить Telegram» осталась');
  },

  // Работник: открыл ссылку → «Поделиться» → свой экран.
  async invite24_join(data) {
    const boss = await openApp(SEED.manager.tg_id);
    await boss.page.click('.bottom-nav__item[data-nav-target="team"]');
    await boss.page.click('#btnAddWorker');
    await boss.page.fill('#twName', 'Нина Новая');
    await boss.page.fill('#twRate', '11');
    await boss.page.fill('#twPhone', '+34 600 111 222');
    await boss.page.click('#twLang [data-plang="es"]');
    await boss.page.click('#twSubmit');
    await boss.page.waitForSelector('.sheet [data-testid="invite-link"]', { state: 'attached', timeout: 6000 });
    const token = (await boss.page.textContent('.sheet [data-testid="invite-link"]')).split('startapp=')[1];

    data.tg = 777000111;
    const { page } = await openApp(data.tg, { startParam: token });
    await waitVisible(page, '#screenInvite');
    // окно «Поделиться» открывается само
    const asked = () => page.evaluate(() => window.__tgCalls.filter((c) => c.name === 'requestContact').length);
    expect(await asked() === 1, 'номер не спросили сразу');
    // экран — на языке из карточки (es), хотя Telegram у человека русский
    await waitText(page, '#screenInvite', 'Le han invitado');
    const words = await text(page, '#screenInvite');
    expect(!/Start|Iniciar|enviar/i.test(words), 'лишние слова: ' + words);

    // то, что сделает Telegram: контакт уходит боту, приложение получает «да»
    const share = async (phone) => {
      const r = await fetch(BASE + '/bot/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'test' },
        body: JSON.stringify({ message: { chat: { id: data.tg }, from: { id: data.tg, first_name: 'Nina' },
          contact: { user_id: data.tg, phone_number: phone } } }),
      });
      expect(r.ok, 'webhook ' + r.status);
      await page.evaluate(() => window.__tgShare(true));
    };

    // закрыл окно — остаётся одна кнопка «Поделиться»
    await page.evaluate(() => window.__tgShare(false));
    await waitVisible(page, '#btnJoinShare');
    await page.click('#btnJoinShare');
    await page.waitForFunction(() => window.__tgCalls.filter((c) => c.name === 'requestContact').length === 2);
    await share('+34 699 999 999');
    await waitText(page, '#joinText', 'para otro número');

    await page.click('#btnJoinShare');
    await page.waitForFunction(() => window.__tgCalls.filter((c) => c.name === 'requestContact').length === 3);
    await share('34600111222');
    await page.waitForFunction(() => document.getElementById('screenInvite').hidden, null, { timeout: 6000 });
    await waitVisible(page, '.screen[data-screen-name="today"]');

    // старый Telegram: вместо «Поделиться» — кнопка в бота с тем же кодом
    await boss.page.click('.sheet [data-action="close-sheet"]');
    await boss.page.click('#btnAddWorker');
    await boss.page.fill('#twName', 'Олег Старый');
    await boss.page.fill('#twRate', '11');
    await boss.page.fill('#twPhone', '+34 600 333 444');
    await boss.page.click('#twSubmit');
    await boss.page.waitForSelector('.sheet [data-testid="invite-link"]', { state: 'attached', timeout: 6000 });
    const second = (await boss.page.textContent('.sheet [data-testid="invite-link"]')).split('startapp=')[1];
    const old = await openApp(777000222, {
      startParam: second,
      beforeGoto: (p) => p.addInitScript(() => { window.Telegram.WebApp.isVersionAtLeast = () => false; }),
    });
    await waitVisible(old.page, '#btnJoinBot');
    await old.page.click('#btnJoinBot');
    const url = await old.page.evaluate(() => window.__tgCalls.find((c) => c.name === 'openTelegramLink').args[0]);
    expect(url === 'https://t.me/test_farm_bot?start=' + second, 'ссылка в бота: ' + url);
  },
});
