const fs = require('fs'); const { chromium } = require('playwright');
(async () => {
  const dir = process.argv[2];
  const cells = fs.readdirSync(dir).filter((f) => /^\d-.*\.png$/.test(f)).sort().map((f) =>
    '<img src="data:image/png;base64,' + fs.readFileSync(dir + '/' + f).toString('base64') + '">').join('');
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1266, height: 800 } });
  await p.setContent('<style>body{margin:0;background:#3a3f3b;display:grid;grid-template-columns:repeat(3,390px);gap:24px;padding:24px;width:max-content}img{width:390px;border-radius:12px}</style>' + cells);
  await p.screenshot({ path: dir + '/all.png', fullPage: true }); await b.close();
})();
