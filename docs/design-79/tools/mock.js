// Картинки доски #79: настоящее приложение + нарисованный поверх будущий отчёт. Не код приложения.
// Из корня проекта, сервер поднят на базе из seed.py:
//   node docs/design-79/tools/mock.js <адрес> <вывод seed.py> <report.json> <папка для снимков>
const { chromium, open, fs } = require('../../design-audit-74/tools/lib');
const [base, seedFile, reportFile, dir] = process.argv.slice(2);
const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8').trim().split('\n').pop());
const rep = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
const CLIENT = 'Antonio Pérez Lloret';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const sheetHtml = `
<div class="card-title sheet__title">Отчёт для ${CLIENT}</div>
<div class="form">
<div class="chip-row">
  <button type="button" class="chip">Эта неделя</button><button type="button" class="chip">Прошлая неделя</button>
  <button type="button" class="chip chip--on">Этот месяц</button><button type="button" class="chip">Прошлый месяц</button>
  <button type="button" class="chip">Свои даты</button>
</div>
<label class="form-field"><span class="form-label">«Сбор мандаринов» по-испански</span>
  <input type="text" value="Recogida de mandarinas"></label>
<label class="form-field"><span class="form-label">«Обрезка деревьев» по-испански</span>
  <input type="text" value="Poda"></label>
<p class="muted" style="margin:-4px 0 0">Спросит один раз и запомнит.</p>
<p style="color:var(--warn);margin:4px 0 0">18 декабря у 2 человек часы не записаны: в отчёт они не вошли.</p>
<p class="form-label">Что уйдёт</p>
<div class="card" style="white-space:pre-wrap;max-height:300px;overflow:hidden;font-size:15px;line-height:1.45;
  -webkit-mask-image:linear-gradient(#000 80%,transparent)">${esc(rep.month.text)}</div>
<p class="muted">Всего ${rep.month.total} часов. Денег и ставок в отчёте нет.</p>
<button type="button" class="btn btn--primary btn--block">Отправить в Telegram</button>
<button type="button" class="btn btn--ghost btn--block">Отправить в WhatsApp</button>
<button type="button" class="btn btn--ghost btn--block">Файл PDF</button>
<button type="button" class="btn btn--ghost btn--block">Закрыть</button>
</div>`;

const bubble = (text) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#d9e4cf;font:15px/1.45 Roboto,'Segoe UI',sans-serif;padding:14px 10px}
.who{background:#fff;margin:-14px -10px 14px;padding:12px 16px;font-weight:700;font-size:17px}
.msg{background:#effdde;border-radius:16px 16px 4px 16px;padding:10px 13px;margin-left:24px;white-space:pre-wrap;
overflow-wrap:anywhere;box-shadow:0 1px 2px #0002}</style>
<div class="who">Antonio</div><div class="msg">${esc(text)}</div>`;

function paper(text) {
    const lines = text.split('\n');
    const head = lines.slice(1, 3), meta = [];
    let i = 4;
    while (lines[i]) meta.push(lines[i++]);
    const rows = [];
    let day = '';
    for (const l of lines.slice(i + 1, -2)) {
        if (!l) continue;
        if (l.startsWith('• ')) rows.push([day, l.slice(2)]);
        else day = l;
    }
    let body = '', last = '';
    for (const [d, job] of rows) {
        if (d !== last) body += `<tr class="d"><td>${esc(d.split(' — ')[0])}</td><td>${esc(d.split(' — ')[1])}</td></tr>`;
        body += `<tr><td colspan="2">${esc(job)}</td></tr>`;
        last = d;
    }
    return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#888;padding:12px;font:13px/1.45 'Segoe UI',Arial,sans-serif;color:#111}
.p{background:#fff;padding:26px 22px;min-height:520px}
h1{font-size:19px;margin:0 0 6px}.m{color:#333;margin:0 0 3px}
table{border-collapse:collapse;width:100%;margin-top:14px}
td{padding:3px 0;vertical-align:top}.d td{border-top:1px solid #bbb;font-weight:700;padding-top:7px}
td+td{text-align:right;white-space:nowrap}
.t{border-top:2px solid #111;margin-top:10px;padding-top:8px;font-size:16px;font-weight:700;text-align:right}</style>
<div class="p"><h1>Informe de trabajo</h1><p class="m">${esc(head[0])}<br>${esc(head[1])}</p>
${meta.map((l) => `<p class="m">${esc(l)}</p>`).join('')}<table>${body}</table>
<div class="t">${esc(lines[lines.length - 1])}</div></div>`;
}

(async () => {
    const br = await chromium.launch();
    const o = await open(br, base, seed.manager.tg_id, { lang: 'ru' });
    const page = o.page;
    await page.click('.bottom-nav__item[data-nav-target="team"]');
    await page.waitForTimeout(300);
    await page.click('#teamSegment [data-team-tab="clients"]');
    await page.waitForTimeout(500);
    await page.locator('[data-client-id]', { hasText: CLIENT }).first().click();
    await page.waitForTimeout(600);
    await page.evaluate(() => {
        document.querySelector('.sheet .sheet__title').insertAdjacentHTML('afterend',
            '<button type="button" class="btn btn--primary btn--block" style="margin:8px 0 14px">Отчёт заказчику</button>');
        document.querySelectorAll('.sheet [type="submit"]').forEach((b) => b.classList.replace('btn--primary', 'btn--ghost'));
    });
    await page.screenshot({ path: dir + '/1-card.png' });
    await page.evaluate((html) => { document.querySelector('.sheet').innerHTML = html; }, sheetHtml);
    await page.setViewportSize({ width: 390, height: 1280 });
    await page.addStyleTag({ content: '.sheet{max-height:none !important}' });
    await page.waitForTimeout(300);
    await page.screenshot({ path: dir + '/2-report.png' });
    if (o.errs.length) console.log('page errors', o.errs);
    await o.ctx.close();

    const ctx = await br.newContext({ viewport: { width: 390, height: 500 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    for (const [name, html] of [['3-no-names', bubble(rep.week.text)], ['4-names', bubble(rep.week_names.text)],
        ['5-pdf', paper(rep.month.text)]]) {
        await p.setContent(html);
        await p.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    }
    await br.close();
})();
