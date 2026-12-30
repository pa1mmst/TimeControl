// Картинки ответов на вопросы (доска #81): настоящее приложение и его окно голоса, а сам ответ —
// нарисованный, его в приложении ещё нет. Имена и суммы выдуманные.
//   python docs/plans/81/serve.py 8781
//   BASE_URL=http://127.0.0.1:8781 BOT_TOKEN=12345:browser-test-token node docs/plans/81/shoot.js docs/plans/81
'use strict';
const path = require('path');
const { openApp } = require(path.resolve('tests/browser/harness'));
const out = path.resolve(process.argv[2]);

const heard = (q) => '<div class="cmd-heard"><p class="muted">Вы спросили: «' + q + '»</p>' +
  '<button type="button" class="btn btn-small">Исправить</button></div>';
const row = (name, value, note) => '<div class="cmd-row"><div class="cmd-row__name">' + name + '</div>' +
  (value ? '<div class="cmd-row__value">' + value + '</div>' : '') +
  (note ? '<div class="cmd-row__note">' + note + '</div>' : '') + '</div>';
const card = (...rows) => '<div class="cmd-step">' + rows.join('') + '</div>';
const big = (label, value) => '<p class="muted" style="margin:0">' + label + '</p>' +
  '<p style="margin:2px 0 14px;font-size:var(--fs-sum);font-weight:800;line-height:1.1">' + value + '</p>';
const buttons = (open) => '<div class="sheet__actions">' +
  (open ? '<button type="button" class="btn btn--block btn--big btn--primary">' + open + '</button>' : '') +
  '<button type="button" class="btn btn--block btn--big ' + (open ? 'btn--outline' : 'btn--primary') + '">Спросить ещё</button>' +
  '</div><div class="sheet__actions"><button type="button" class="btn btn--ghost btn--block">Закрыть</button></div>';
const title = (t) => '<h3 class="sheet__title">' + t + '</h3>';

const SHOTS = {
  '1-dolg': heard('Сколько я должен Ахмеду?') + title('Ahmed Benali') + big('Выплатить', '110 €') +
    card(row('Часы с 28 декабря', '16 ч · 160 €'), row('Аванс 28 декабря', '−50 €')) +
    buttons('Открыть «Деньги»'),
  '2-ne-rabotali': heard('Кто вчера не работал?') + title('Вчера, 29 декабря') + big('Не работал', '1 человек') +
    card(row('Тарас Шевчук', '')) +
    '<p class="muted">Ещё у двоих часы не записаны:</p>' +
    card(row('Mohamed El Idrissi', ''), row('Ігор Ткаченко', '')) +
    buttons('Открыть «Вчера»'),
  '3-benzopila': heard('У кого бензопила?') + title('Бензопила') +
    card(row('Тарас Шевчук', '1 шт.'), row('Rachid Ouali', '1 шт.'), row('На складе', 'нет')) +
    buttons('Открыть инвентарь'),
  '4-kakoy': heard('Сколько я должен Хосе?') + title('Услышано «Хосе». Кто это?') +
    '<div class="day-checks">' + ['José Martínez', 'José Luis Fernández'].map((n) =>
      '<button type="button" class="day-check"><span class="day-row__who"><b>' + n + '</b></span></button>').join('') +
    '</div><div class="sheet__actions"><button type="button" class="btn btn--ghost btn--block">Закрыть</button></div>',
  '5-net': heard('У кого газонокосилка?') + title('Такого в инвентаре нет') +
    '<p class="muted">Есть: бензопила, вёдра, лестницы, опрыскиватель, перчатки, секаторы, ящики.</p>' +
    buttons('Открыть инвентарь'),
};

(async () => {
  const { browser, page } = await openApp('555000111', {
    launch: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    beforeGoto: async (p, ctx) => {
      await ctx.grantPermissions(['microphone']);
      await ctx.route('**/api/command', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"on":true}' }));
      await p.addInitScript(() => localStorage.setItem('hintsSeen:manager', '1'));
    } });
  await page.click('#screenManagerDash [data-lang="ru"]');
  await page.waitForTimeout(700);
  await page.click('#navMic');
  await page.waitForSelector('[data-testid="cmd-sheet"]');
  await page.click('[data-testid="cmd-edit"]');
  for (const [name, html] of Object.entries(SHOTS)) {
    await page.setViewportSize({ width: 390, height: 780 });
    const height = await page.evaluate((h) => {
      const box = document.querySelector('[data-cmd-box]');
      box.innerHTML = h;
      return box.closest('.sheet').scrollHeight;
    }, html);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(out, name + '.png') });
    console.log(name, 'высота окна', height);
  }
  await browser.close();
})();
