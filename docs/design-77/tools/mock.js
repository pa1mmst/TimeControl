// Картинки для вопроса владельцу (#77). «Сейчас» это настоящий экран, «станет» тот же экран,
// где блок итогов недели заменён разбивкой по дням. Код приложения не меняется.
// Из корня проекта: сервер на тестовой базе (см. seed.py), затем
//   node docs/design-77/tools/mock.js <base-url> <файл с выводом seed.py> <папка для снимков>
const path = require('path');
const { chromium, open, fs } = require(path.resolve('docs/design-audit-74/tools/lib'));
const [base, seedFile, out] = process.argv.slice(2);
const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8').trim().split('\n').pop());
const dst = path.resolve('docs/design-77');

// Те же дни, что в seed.py: [день, часы, сумма, подпись мелким].
const TARAS = {
    days: [['Пн 21', '8', '64 €', ''], ['Вт 22', '8', '64 €', ''],
        ['Ср 23', '8,5', '68 €', 'Сбор киви 4 ч · Полив 4,5 ч']],
    total: ['24,5', '196 €'],
};
const lines = {
    taras: { ...TARAS, rest: [['Аванс', '− 50 €'], ['Уже отдали', '− 40 €']], left: ['Осталось отдать', '106 €'] },
    mine: { ...TARAS, rest: [['Аванс', '− 50 €'], ['Уже получили', '− 40 €']], left: ['Осталось получить', '106 €'] },
    oksana: {
        days: [['Пн 21', '8', '64 €', 'по 8 €/ч'],
            ['Ср 23', '7,25', '65,25 €', 'Обрезка 4 ч · Полив 3,25 ч · по 9 €/ч'],
            ['Сб 26', '6', '0 €', 'без ставки']],
        total: ['21,25', '129,25 €'], rest: [], left: null,
    },
    bogdan: {
        days: [['Пн 21', '8', '64 €', ''], ['Чт 24', '6', '48 €', '']],
        total: ['14', '112 €'], rest: [], left: null,
    },
};

const CSS = `
.wd { border-top: 1px solid var(--border); margin-bottom: 12px; font-size: var(--fs-name); }
.wd__row { display: grid; grid-template-columns: 1fr auto minmax(84px, auto); column-gap: 16px;
  align-items: baseline; padding: 9px 4px; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; }
.wd__row b, .wd__row span { white-space: nowrap; }
.wd__row b { text-align: right; }
.wd__row small { grid-column: 1 / -1; font-size: var(--fs-note); color: var(--muted); }
.wd__row--total { border-bottom: 2px solid var(--line); font-weight: 800; }
.wd__row--minus span:first-child, .wd__row--left span:first-child { grid-column: 1 / 3; }
.wd__row--left { font-weight: 800; font-size: var(--fs-head); border-bottom: 0; }
`;

function replaceFacts(data) {
    const row = (cls, cells) => '<div class="wd__row ' + cls + '">' + cells + '</div>';
    let html = data.days.map(([day, hours, sum, note]) => row('',
        '<span>' + day + '</span><span>' + hours + ' ч</span><b>' + sum + '</b>' +
        (note ? '<small>' + note + '</small>' : ''))).join('');
    html += row('wd__row--total', '<span>Заработано</span><span>' + data.total[0] + ' ч</span><b>' +
        data.total[1] + '</b>');
    html += data.rest.map(([label, sum]) => row('wd__row--minus', '<span>' + label + '</span><b>' + sum + '</b>')).join('');
    if (data.left) html += row('wd__row--left', '<span>' + data.left[0] + '</span><b>' + data.left[1] + '</b>');
    const old = [...document.querySelectorAll('[data-testid="week-facts"]')].find((e) => e.offsetParent);
    old.outerHTML = '<div class="wd" data-testid="week-facts">' + html + '</div>';
}

(async () => {
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch();
    const wait = (p) => p.waitForTimeout(700);
    const nav = async (p, t) => { await p.click(`.bottom-nav__item[data-nav-target="${t}"]`); await wait(p); };
    const click = async (p, sel) => { await p.locator(sel + ':visible').first().click(); await wait(p); };
    const week = (p) => click(p, `[data-testid="cal-week"][data-week="${seed.week}"]`);
    // Показанная неделя наверху: календарь на картинке не нужен.
    const toWeek = (p) => p.evaluate(() => {
        const head = [...document.querySelectorAll('.week-head')].find((e) => e.offsetParent);
        const sheet = head.closest('.sheet');
        if (sheet) sheet.scrollTop = 0;
        else window.scrollTo(0, head.getBoundingClientRect().top + window.scrollY - 70);
    });
    const shot = async (p, name) => { await p.waitForTimeout(300); await p.screenshot({ path: out + '/' + name + '.png' }); };
    async function pair(p, name, data) {
        await toWeek(p); await shot(p, name + '-now');
        await p.addStyleTag({ content: CSS });
        await p.evaluate(replaceFacts, data);
        await toWeek(p); await shot(p, name + '-new');
    }
    const person = async (p, name) => click(p, `.pay-item[data-name="${name}"] [data-testid="pay-row"]`);
    const manager = async (fn) => {
        const o = await open(browser, base, seed.manager);
        await nav(o.page, 'money'); await week(o.page); await fn(o.page); await o.ctx.close();
    };

    const worker = await open(browser, base, seed.users['Тарас Коваленко'].tg_id);
    await nav(worker.page, 'my-money'); await week(worker.page); await pair(worker.page, 'worker', lines.mine);
    await worker.ctx.close();
    await manager(async (p) => { await person(p, 'Тарас Коваленко'); await pair(p, 'money', lines.taras); });
    await manager(async (p) => {
        await person(p, 'Тарас Коваленко'); await click(p, '.sheet [data-action="pay-person"]');
        await wait(p); await pair(p, 'card', lines.taras);
    });
    await manager(async (p) => { await person(p, 'Оксана Мельник'); await pair(p, 'rates', lines.oksana); });
    await manager(async (p) => { await person(p, 'Богдан Шевчук'); await pair(p, 'advance', lines.bogdan); });

    const sets = {
        'worker': [['worker-now', 'СЕЙЧАС'], ['worker-new', 'СТАНЕТ']],
        'money': [['money-now', 'СЕЙЧАС'], ['money-new', 'СТАНЕТ']],
        'card': [['card-now', 'СЕЙЧАС'], ['card-new', 'СТАНЕТ']],
        'cases': [['rates-new', 'РАЗНЫЕ СТАВКИ'], ['advance-new', 'АВАНС БОЛЬШЕ']],
    };
    for (const [name, list] of Object.entries(sets)) {
        const page = await browser.newPage({ viewport: { width: list.length * 390 + (list.length + 1) * 16, height: 840 } });
        await page.setContent('<body style="margin:0;background:#3a3f3b;font:700 24px Segoe UI,sans-serif;color:#fff;display:flex;gap:16px;padding:0 16px 16px">' +
            list.map(([file, label]) => '<div><div style="height:44px;line-height:44px;text-align:center">' + label +
                '</div><img width="390" height="780" src="data:image/png;base64,' +
                fs.readFileSync(out + '/' + file + '.png').toString('base64') + '"></div>').join('') + '</body>');
        await page.waitForTimeout(200);
        await page.screenshot({ path: dst + '/' + name + '.png' });
        await page.close();
    }
    await browser.close();
})();
