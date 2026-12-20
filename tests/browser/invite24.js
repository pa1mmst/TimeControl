// Доска #24: приглашение по ссылке и QR. Руководитель добавляет человека и сразу видит QR
// и «Отправить приглашение»; в «Людях» и в карточке — кто ещё не зашёл; отмена и
// «Отключить Telegram». Подключается из scenarios.js; базу проверяет pytest.
'use strict';
const { openApp, text, norm, expect } = require('./harness');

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
    await waitVisible(page, '.sheet [data-testid="invite-qr"]');
    const qr = await page.getAttribute('.sheet [data-testid="invite-qr"]', 'src');
    expect(qr.startsWith('data:image/svg+xml'), 'QR не картинка: ' + qr.slice(0, 30));
    // картинка действительно загрузилась (её не режет разбор data URI)
    await page.waitForFunction(() => document.querySelector('.invite-qr').naturalWidth > 0);
    const link = norm(await text(page, '.sheet [data-testid="invite-link"]'));
    expect(/^https:\/\/t\.me\/test_farm_bot\?start=[\w-]{20,}$/.test(link), 'ссылка: ' + link);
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
    await waitVisible(page, '.sheet [data-testid="invite-qr"]');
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
});
