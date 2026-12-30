// Варианты кнопки голоса поверх настоящего экрана «Сегодня» (доска #78). Код приложения не меняется.
//   python docs/plans/78/button/serve.py 8781
//   Запуски по одному: язык хранится у человека в базе, параллельные перемешают языки.
//   BASE_URL=http://127.0.0.1:8781 BOT_TOKEN=12345:browser-test-token node docs/plans/78/button/shoot.js <куда> [ширина] [язык] [dark]
'use strict';
const path = require('path');
const { openApp } = require(path.resolve('tests/browser/harness'));

const out = path.resolve(process.argv[2]);
const width = parseInt(process.argv[3] || '390', 10);
const lang = process.argv[4] || 'ru';
const dark = process.argv[5] === 'dark';

const CSS = `
.v-mic { flex: none; display: flex; align-items: center; justify-content: center; padding: 0; border: 0;
  background: var(--tap); box-shadow: var(--tap-edge); color: var(--tap-ink); cursor: pointer; }
.v-mic svg { width: 28px; height: 28px; }
.v-round { border-radius: 50%; }
.v-square { border-radius: var(--r-md); }
.v-row { display: flex; gap: 8px; align-items: stretch; }
.v-row > .btn { flex: 1; min-width: 0; margin: 0; }
.v-row > .v-mic { width: 60px; min-height: 60px; }
.v-dock { width: 56px; height: 56px; margin: 0 4px; align-self: center; }
.v-dock svg { width: 30px; height: 30px; }
.v-float { position: fixed; right: 16px; width: 64px; height: 64px; z-index: 5;
  box-shadow: var(--tap-edge), 0 4px 14px rgba(16, 27, 21, .22); }
.v-float svg { width: 32px; height: 32px; }
.v-head { width: 48px; height: 48px; margin-left: -4px; }
.v-head svg { width: 25px; height: 25px; }
@media (max-width: 360px) { /* иначе «Сьогодні» рвётся посреди слова */
  .screen-header:has(.v-head) { flex-wrap: wrap; }
  .screen-header:has(.v-head) [data-lang-switch] { order: 3; }
}
`;

const VARIANTS = {
  1: () => put('round v-dock', (b) => navAt(2, b)),
  2: () => put('round v-float', (b) => {
    document.body.appendChild(b);
    const bar = document.querySelector('#screenManagerDash .day-sticky');
    b.style.bottom = (innerHeight - bar.getBoundingClientRect().top + 12) + 'px';
  }),
  3: () => put('square', (b) => {
    const save = document.querySelector('#screenManagerDash .day-sticky .btn');
    // рядом с микрофоном длинная надпись переносится: «за сегодня» и так видно по экрану
    save.lastChild.textContent = { ru: 'Записать часы', uk: 'Записати години', es: 'Anotar horas' }[document.documentElement.lang];
    beside(save, b);
  }),
  4: () => {
    const tab = document.querySelector('.bottom-nav__item[data-nav-target="tasks"]').cloneNode(true);
    tab.querySelector('svg').innerHTML = MIC;
    tab.querySelector('.nav-label').textContent = { ru: 'Голос', uk: 'Голос', es: 'Voz' }[document.documentElement.lang] || 'Голос';
    navAt(2, tab);
  },
  5: () => put('square', (b) => beside(document.querySelector('#screenManagerDash .day-top'), b)),
  6: () => put('round v-head', (b) => document.querySelector('#screenManagerDash .screen-header').appendChild(b)),
};

const HELPERS = `
const MIC = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>';
function put(cls, where) {
  const b = document.createElement('button');
  b.className = 'v-mic v-' + cls;
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + MIC + '</svg>';
  where(b);
}
function navAt(n, el) {
  const tabs = [...document.querySelectorAll('.bottom-nav__item:not([hidden])')];
  tabs[n].before(el);
}
function beside(btn, b) {
  const row = document.createElement('div');
  row.className = 'v-row';
  btn.before(row);
  row.append(btn, b);
}`;

(async () => {
  for (const n of Object.keys(VARIANTS)) {
    const { browser, page } = await openApp('555000111', { lang, colorScheme: dark ? 'dark' : 'light',
      beforeGoto: async (p) => {
        await p.setViewportSize({ width, height: 780 });
        await p.addInitScript(() => localStorage.setItem('hintsSeen:manager', '1'));
      } });
    await page.click('#screenManagerDash [data-lang="' + lang + '"]');
    await page.waitForTimeout(700);
    await page.evaluate((l) => { document.documentElement.lang = l; }, lang);
    await page.addStyleTag({ content: CSS });
    await page.evaluate('(() => {' + HELPERS + '(' + VARIANTS[n].toString() + ')(); })()');
    await page.waitForTimeout(200);
    const wide = await page.evaluate(() => [...document.querySelectorAll('.bottom-nav__item, .screen-header, .v-row, .v-row > *')]
      .filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText));
    await page.screenshot({ path: path.join(out, n + '.png') });
    console.log(n, 'не помещается:', JSON.stringify(wide), 'экран', await page.evaluate(() => document.documentElement.scrollWidth));
    await browser.close();
  }
})();
