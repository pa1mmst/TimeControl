// Картинки доски #82: настоящее приложение + нарисованные поверх будущие кнопка, окна и сообщения.
// Не код приложения. Переводы здесь написаны для картинок, не моделью.
// Из корня проекта, сервер поднят docs/design-audit-74/tools/up.sh, у 700000103 в базе lang='es':
//   node docs/design-82/tools/mock.js <адрес> <папка для снимков>
const { chromium, open } = require('../../design-audit-74/tools/lib');
const [base, dir] = process.argv.slice(2);

const RU = 'Завтра в 7 у канала, возьмите перчатки.';
const AR = 'غدًا الساعة 7 عند القناة. أحضروا القفازات.';
const NOTE_AR = 'المدخل من جهة القناة، بعد البيت الأبيض انعطف يسارًا. أغلق البوابة خلفك.';

const writeSheet = `
<div class="card-title sheet__title">Написать людям</div>
<div class="form">
<p class="form-label">Кому</p>
<div class="chip-row">
  <button type="button" class="chip">Всем</button><button type="button" class="chip chip--on">Одной работе</button>
  <button type="button" class="chip">Одному человеку</button>
</div>
<div class="chip-row"><button type="button" class="chip chip--on">Сбор мандаринов · 10</button>
  <button type="button" class="chip">Полив · 4</button></div>
<label class="form-field"><span class="form-label">Что передать</span>
  <textarea rows="3">${RU}</textarea></label>
<p class="muted" style="margin:-4px 0 0">Пишите как обычно, переведём сами. Можно и в микрофон: «Объяви всем: …»</p>
<button type="button" class="btn btn--primary btn--block">Дальше</button>
<button type="button" class="btn btn--ghost btn--block">Отмена</button>
</div>`;

const block = (title, names, text, rtl) => `
<div class="card" style="margin:0">
  <p class="form-label" style="margin:0 0 4px">${title}</p>
  <p dir="${rtl ? 'rtl' : 'ltr'}" style="margin:0 0 6px;font-size:17px;line-height:1.5">${text}</p>
  <p class="muted" style="margin:0">${names}</p>
</div>`;

const checkSheet = `
<div class="card-title sheet__title">Получат 9 человек</div>
<div class="form">
${block('По-русски · 2', 'Оксана Мельник, Олександра Костянтинівна Білоцерківська', RU)}
${block('По-украински · 2', 'Тарас Коваленко, Богдан Шевчук', 'Завтра о 7 біля каналу, візьміть рукавички.')}
${block('По-испански · 2', 'Juan García, Fernando López', 'Mañana a las 7 junto al canal. Traed guantes.')}
${block('По-арабски · 3', 'Ahmed Benali, Youssef El Amrani, Mohammed Abdelkader Bouazzaoui Ziani', AR, true)}
<p style="color:var(--warn);margin:4px 0 0">Не получит, нет Telegram: Fatima Zahra Idrissi</p>
<button type="button" class="btn btn--primary btn--block">Отправить 9 людям</button>
<button type="button" class="btn btn--ghost btn--block">Назад</button>
</div>`;

const chat = (inner) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#d9e4cf;font:16px/1.5 Roboto,'Segoe UI',sans-serif;padding:0 10px 14px;width:370px}
.who{background:#fff;margin:0 -10px 12px;padding:12px 16px;font-weight:700;font-size:17px}
.cap{margin:12px 2px 6px;font-size:13px;color:#3d4a3a;font-weight:700}
.msg{background:#fff;border-radius:16px 16px 16px 4px;padding:10px 13px;margin-right:34px;box-shadow:0 1px 2px #0002}
.msg p{margin:0}
.kb{margin:4px 34px 0 0;background:#0000002e;color:#fff;text-align:center;border-radius:10px;padding:9px;
font-weight:600;font-size:15px}
a{color:#2481cc;text-decoration:none}</style><div class="who">TimeControl</div>${inner}`;

const messages = chat(`
<div class="cap">Ahmed, выбрал арабский:</div>
<div class="msg" dir="rtl"><p>📣 <b>رسالة</b></p><p>${AR}</p></div>
<div class="kb">النص الأصلي</div>
<div class="cap">Juan, испанский:</div>
<div class="msg"><p>📣 <b>Aviso</b></p><p>Mañana a las 7 junto al canal. Traed guantes.</p></div>
<div class="kb">Ver original</div>
<div class="cap">Что придёт по этой кнопке:</div>
<div class="msg"><p>${RU}</p></div>`);

const place = chat(`
<div class="cap">«Куда ехать» у Ahmed (имя поля и число не переводятся):</div>
<div class="msg" dir="rtl"><p>🚜 31 ديسمبر: <bdi>Сбор мандаринов</bdi></p><p>📍 <bdi>Mandarinas, campo 3</bdi></p>
<p>${NOTE_AR}</p><p><a href="#">افتح الخريطة</a></p></div>
<div class="kb">النص الأصلي</div>
<div class="kb">📲 افتح التطبيق</div>`);

async function sheet(page, html, path, full) {
    await page.evaluate((h) => {
        document.querySelector('#sheetRoot').innerHTML =
            '<div class="sheet__backdrop"></div><div class="sheet" role="dialog"><div class="sheet__handle"></div>' +
            h + '</div>';
    }, html);
    if (full) {   // окно длиннее экрана: снимаем целиком
        const h = await page.evaluate(() => document.querySelector('.sheet').scrollHeight);
        await page.setViewportSize({ width: 390, height: Math.ceil(h / 0.88) + 20 });
    }
    await page.waitForTimeout(300);
    await page.screenshot({ path });
}

(async () => {
    const br = await chromium.launch();
    let o = await open(br, base, 700000001, { lang: 'ru' });
    await o.page.evaluate(() => {
        const add = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Назначить работу'));
        const btn = add.cloneNode(false);
        btn.textContent = '📣  Написать людям';
        btn.removeAttribute('data-action');
        add.after(btn);
        btn.style.marginTop = '8px';
    });
    await o.page.screenshot({ path: `${dir}/1-button.png` });
    await sheet(o.page, writeSheet, `${dir}/2-write.png`, true);
    await o.page.setViewportSize({ width: 390, height: 780 });
    await sheet(o.page, checkSheet, `${dir}/3-check.png`, true);
    await o.ctx.close();

    o = await open(br, base, 700000103, { lang: 'es' });
    await o.page.evaluate(([note]) => {
        const group = [...document.querySelectorAll('[data-lang-switch]')].find((g) => g.offsetParent);
        const ar = group.lastElementChild.cloneNode(true);
        ar.textContent = 'AR';
        group.querySelectorAll('button').forEach((x) => x.classList.remove('is-active'));
        ar.classList.add('is-active');
        group.appendChild(ar);
        const how = document.querySelector('.wk-howto');
        how.dir = 'rtl';
        how.textContent = note;
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'btn btn--ghost';
        link.textContent = 'Ver original';
        link.style.marginTop = '8px';
        how.after(link);
    }, [NOTE_AR]);
    await o.page.waitForTimeout(300);
    await o.page.screenshot({ path: `${dir}/6-worker.png`, fullPage: true });
    await o.ctx.close();

    for (const [name, html] of [['4-messages', messages], ['5-place', place]]) {
        const ctx = await br.newContext({ viewport: { width: 390, height: 200 }, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        await page.setContent(html);
        await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
        await ctx.close();
    }
    await br.close();
})();
