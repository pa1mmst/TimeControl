// Картинки вопросов работника (доска #83): настоящее приложение, настоящий экран работника и окно
// голоса; кнопка на нём и ответы нарисованы, в приложении их ещё нет. Имена и суммы выдуманные.
//   python docs/plans/83/serve.py 8783
//   BASE_URL=http://127.0.0.1:8783 BOT_TOKEN=12345:browser-test-token node docs/plans/83/shoot.js docs/plans/83
'use strict';
const path = require('path');
const { openApp } = require(path.resolve('tests/browser/harness'));
const out = path.resolve(process.argv[2]);

const RU = { asked: 'Вы спросили: «', fix: 'Исправить', more: 'Спросить ещё', close: 'Закрыть' };
const ES = { asked: 'Ha preguntado: «', fix: 'Corregir', more: 'Preguntar otra vez', close: 'Cerrar' };

const heard = (l, q) => '<div class="cmd-heard"><p class="muted">' + l.asked + q + '»</p>' +
  '<button type="button" class="btn btn-small">' + l.fix + '</button></div>';
const said = (t) => '<p class="cmd-answer">' + t.replace(/ (€|ч\.)/g, '\u00a0$1') + '</p>';
const row = (name, value, note) => '<div class="cmd-row"><div class="cmd-row__name">' + name + '</div>' +
  (value ? '<div class="cmd-row__value">' + value + '</div>' : '') +
  (note ? '<div class="cmd-row__note">' + note + '</div>' : '') + '</div>';
const card = (...rows) => '<div class="cmd-step">' + rows.join('') + '</div>';
const buttons = (l, open) => '<div class="sheet__actions">' +
  (open ? '<button type="button" class="btn btn--block btn--big btn--primary">' + open + '</button>' : '') +
  '<button type="button" class="btn btn--block btn--big ' + (open ? 'btn--outline' : 'btn--primary') + '">' +
  l.more + '</button></div><div class="sheet__actions"><button type="button" class="btn btn--ghost btn--block">' +
  l.close + '</button></div>';

const days = card(
  row('пн, 28 декабря', '96 €', '8 ч'),
  row('вт, 29 декабря', '84 €', '7 ч'),
  row('ср, 30 декабря', '66 €', '5,5 ч'),
  row('Аванс 29 декабря', '−50 €'),
  row('<b>Осталось выплатить</b>', '<b>196 €</b>'));

const SHOTS = [
  ['555000222', 'ru', [
    ['2-pochemu', heard(RU, 'Почему мне 196 евро?') +
      said('Вам должны 196 €: за три дня 246 €, из них 50 € вы уже получили авансом.') + days +
      buttons(RU, 'Открыть «Деньги»')],
    ['4-chuzhoe', heard(RU, 'Сколько денег у Ахмеда?') +
      said('Я отвечаю только про вас: ваши деньги, часы, работу и инвентарь.') + buttons(RU)],
    ['5-chasy', heard(RU, 'Во вторник я работал 9 часов, а не 7') +
      said('За вторник, 29 декабря, записано 7 ч.') +
      '<p class="muted">Если это неправильно, скажите руководителю: «Во вторник я работал 9 часов». ' +
      'Исправить может только он.</p>' + buttons(RU, 'Открыть «Часы»')],
  ]],
  ['555000333', 'es', [
    ['3-donde', heard(ES, '¿Dónde trabajo hoy?') +
      said('Hoy trabaja en La Loma.') +
      card(row('Cómo llegar', '', 'Después de la gasolinera, segundo camino a la derecha.')) +
      buttons(ES, 'Abrir «Hoy»')],
  ]],
];

(async () => {
  for (const [tg, lang, shots] of SHOTS) {
    const { browser, page } = await openApp(tg, {
      lang,
      launch: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      beforeGoto: async (p, ctx) => {
        await ctx.grantPermissions(['microphone']);
        await p.addInitScript(() => localStorage.setItem('hintsSeen:worker', '1'));
      } });
    await page.waitForTimeout(700);
    // Кнопки у работника ещё нет: показываем ту, что у руководителя, там же, посередине панели.
    await page.evaluate(() => { document.getElementById('navMic').hidden = false; });
    await page.waitForTimeout(250);
    if (lang === 'ru') await page.screenshot({ path: path.join(out, '1-knopka.png') });
    await page.click('#navMic');
    await page.waitForSelector('[data-testid="cmd-sheet"]');
    await page.click('[data-testid="cmd-edit"]');
    for (const [name, html] of shots) {
      const height = await page.evaluate((h) => {
        const box = document.querySelector('[data-cmd-box]');
        box.innerHTML = h;
        const sheet = box.closest('.sheet');
        sheet.scrollTop = 0;
        return sheet.scrollHeight;
      }, html);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(out, name + '.png') });
      console.log(name, 'высота окна', height);
    }
    await browser.close();
  }
})();
