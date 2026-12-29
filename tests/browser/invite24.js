// Доска #24, #28: приглашение по ссылке и QR. Руководитель добавляет человека и сразу видит,
// куда отправить (WhatsApp, Telegram, SMS, копия, QR); в «Людях» и в карточке — кто ещё не
// зашёл; отмена и
// «Отключить Telegram». Подключается из scenarios.js; базу проверяет pytest.
'use strict';
const { BASE, openApp, text, norm, expect, openTopics } = require('./harness');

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
    // все способы отправки видны сразу, без сворачивания и без общей кнопки
    for (const way of ['whatsapp', 'telegram', 'sms', 'copy', 'qr', 'renew', 'revoke']) {
      await waitVisible(page, '.sheet [data-action="invite-' + way + '"]');
    }
    expect(await page.locator('.sheet details, .sheet [data-action="invite-share"]').count() === 0,
      'осталась общая кнопка или «Другие способы»');
    await waitText(page, '.sheet [data-testid="invite-hint"]', 'Марко Новый нажмёт на неё');

    // QR: показать и спрятать; картинка действительно загрузилась
    const qrBox = page.locator('.sheet [data-testid="invite-qrbox"]');
    expect(await qrBox.isHidden(), 'QR виден до нажатия');
    await page.click('.sheet [data-action="invite-qr"]');
    await waitVisible(page, '.sheet [data-testid="invite-qr"]');
    const qr = await page.getAttribute('.sheet [data-testid="invite-qr"]', 'src');
    expect(qr.startsWith('data:image/svg+xml'), 'QR не картинка: ' + qr.slice(0, 30));
    await page.waitForFunction(() => document.querySelector('.invite-qr').naturalWidth > 0);
    await page.click('.sheet [data-action="invite-qr"]');
    expect(await qrBox.isHidden(), 'QR не спрятался');
    await page.click('.sheet [data-action="invite-qr"]');
    const link = norm(await text(page, '.sheet [data-testid="invite-link"]'));
    expect(/^https:\/\/t\.me\/test_farm_bot\?startapp=[\w-]{20,}$/.test(link), 'ссылка: ' + link);
    data.link = link;

    // «Скопировать ссылку»: в буфере текст вместе со ссылкой, на экране подсказка
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async (s) => { window.__copied = s; } },
    }));
    await page.click('.sheet [data-action="invite-copy"]');
    await waitText(page, '.toast', 'Скопировано');
    const copied = await page.evaluate(() => window.__copied);
    expect(copied.startsWith('Привет, Марко Новый!') && copied.endsWith('\n' + link), 'копия: ' + copied);

    // WhatsApp, Telegram и SMS открывают готовое сообщение со ссылкой
    for (const way of ['whatsapp', 'telegram', 'sms']) {
      await page.click('.sheet [data-action="invite-' + way + '"]');
    }
    const opened = await page.evaluate(() => window.__tgCalls
      .filter((c) => c.name === 'openTelegramLink' || c.name === 'openLink')
      .map((c) => [c.name, String(c.args[0])]));
    expect(opened.length === 3, 'открыто: ' + JSON.stringify(opened));
    const [wa, tg, sms] = opened;
    expect(wa[0] === 'openLink' && wa[1].startsWith('https://wa.me/34600700800?text=') &&
      decodeURIComponent(wa[1]).includes(link), 'WhatsApp: ' + wa);
    const share = new URL(tg[1]);
    expect(tg[0] === 'openTelegramLink' && tg[1].startsWith('https://t.me/share/url?url=') &&
      share.searchParams.get('url') === link &&
      share.searchParams.get('text').startsWith('Привет, Марко Новый!'), 'Telegram: ' + tg);
    // номер и текст — после «#»: на сервер код приглашения не уходит
    expect(sms[0] === 'openLink' && sms[1].startsWith(BASE + '/app/static/sms.html#'), 'SMS: ' + sms);

    // страница SMS: кнопка открывает SMS с номером и текстом, «Скопировать текст» отвечает
    const smsPage = await page.context().newPage();
    await smsPage.goto(sms[1]);
    const href = await smsPage.getAttribute('#open', 'href');
    expect(href.startsWith('sms:+34600700800?&body='), 'sms: ' + href.slice(0, 40));
    expect(decodeURIComponent(href.split('body=')[1]) === copied, 'текст SMS: ' + href);
    await waitText(smsPage, '#open', 'Открыть SMS');
    await smsPage.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async (s) => { window.__copied = s; } },
    }));
    await smsPage.click('#copy');
    await waitText(smsPage, '#status', 'Скопировано');
    expect(await smsPage.evaluate(() => window.__copied) === copied, 'скопирован не тот текст');
    await smsPage.close();

    // буфер недоступен: открывается ссылка, чтобы выделить её пальцем
    await page.click('.sheet [data-action="invite-qr"]'); // спрятать
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error('denied'); };
      document.execCommand = () => false;
    });
    await page.click('.sheet [data-action="invite-copy"]');
    await waitVisible(page, '.sheet [data-testid="invite-link"]');
    await waitText(page, '.toast--error', 'Не получилось скопировать');

    // «Новая ссылка» меняет код
    await page.click('.sheet [data-action="invite-renew"]');
    await page.waitForFunction((old) => {
      const el = document.querySelector('.sheet [data-testid="invite-link"]');
      return el && el.innerText.trim() !== old;
    }, link, { timeout: 6000 });
    expect(await qrBox.isVisible(), 'после «Новой ссылки» QR закрылся');

    await page.click('.sheet [data-action="close-sheet"]');
    await waitText(page, '#teamList', 'Приглашён, ещё не зашёл');
    // «Ещё не зашли» оставляет только новичка
    await page.click('#teamFilter [data-value="waiting"]');
    expect(await page.locator('#teamList [data-user-id]').count() === 1, 'фильтр не сузил список');
    await page.click('#teamList [data-user-id]');
    await openTopics(page, '#userSummaryBody');
    await waitText(page, '#userSummaryBody [data-testid="person-tg-state"]', 'Приглашён, ещё не зашёл');

    // из карточки — та же шторка; «Отменить ссылку» убирает приглашение
    await waitText(page, '#userSummaryBody [data-action="person-invite"]', 'Пригласить');
    await page.click('#userSummaryBody [data-action="person-invite"]');
    await page.click('.sheet [data-action="invite-revoke"]');
    await page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 6000 });
    await waitText(page, '#userSummaryBody [data-testid="person-tg-state"]', 'ещё не в боте');

    // уже вошедшему можно отключить Telegram
    await page.evaluate(() => window.__tgPress('BackButton'));
    await waitVisible(page, '#teamFilter');
    await page.click('#teamFilter [data-value="all"]');
    await page.click('#teamList [data-user-id="' + SEED.worker2.id + '"]');
    await openTopics(page, '#userSummaryBody');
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
