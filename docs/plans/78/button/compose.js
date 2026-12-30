// Все варианты на одной картинке с номерами:  node docs/plans/78/button/compose.js <снимки> <куда.png> [столбцов]
'use strict';
const fs = require('fs');
const { chromium } = require('playwright');
const [dir, out] = process.argv.slice(2);
const cols = parseInt(process.argv[4] || '2', 10);
(async () => {
  const names = fs.readdirSync(dir).filter((f) => /^\d+\.png$/.test(f)).sort();
  const cells = names.map((f) => '<div><b>' + parseInt(f, 10) + '</b><img src="data:image/png;base64,' +
    fs.readFileSync(dir + '/' + f).toString('base64') + '"></div>').join('');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: cols * 390 + (cols + 1) * 24, height: 800 } });
  await page.setContent('<style>body{margin:0;background:#3a3f3b;display:grid;gap:24px;padding:24px;width:max-content;' +
    'grid-template-columns:repeat(' + cols + ',390px);font-family:Segoe UI,sans-serif}' +
    'b{display:block;width:72px;height:72px;margin:0 auto 14px;border-radius:12px;background:#fff;color:#101b15;font-size:48px;' +
    'font-weight:800;line-height:70px;text-align:center}img{display:block;width:390px;border-radius:12px}</style>' + cells);
  await page.screenshot({ path: out, fullPage: true });
  await browser.close();
})();
