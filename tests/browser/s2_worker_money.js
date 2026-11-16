'use strict';
// Сценарий 2: работник смотрит «Деньги» — «К выплате» = заработано − авансы,
// у сумм есть знак €. Часы (8 ч по 10 €/ч) занесены сценарием 1.
const { chromium } = require('playwright-core');
const { BASE, newPage, fail, ok } = require('./_helpers');

(async () => {
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    console.error('SKIP: playwright-core не запускается: ' + e.message);
    return;
  }
  const page = await newPage(browser);
  try {
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForSelector('#moneyBody, .bottom-nav__item[data-nav-target="money"]', { timeout: 15000 });
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('#moneyBody .stat', { timeout: 10000 });
    const labels = await page.locator('#moneyBody .stat__label').allTextContents();
    const values = await page.locator('#moneyBody .stat__value').allTextContents();
    const idx = (needle) => labels.findIndex((l) => l.includes(needle));
    const iEarned = idx('Заработано');
    const iAdv = idx('Аванс');
    const iPay = idx('К выплате');
    if (iEarned < 0 || iAdv < 0 || iPay < 0) {
      fail('нет нужных строк: labels=' + JSON.stringify(labels));
      return;
    }
    const eur = /€/;
    if (!eur.test(values[iEarned]) || !eur.test(values[iAdv]) || !eur.test(values[iPay])) {
      fail('нет знака €: values=' + JSON.stringify(values));
      return;
    }
    const num = (s) => parseFloat(s.replace(/[^\d,.-]/g, '').replace(',', '.'));
    const earned = num(values[iEarned]);
    const adv = num(values[iAdv]);
    const pay = num(values[iPay]);
    if (Math.abs(pay - (earned - adv)) > 0.01) {
      fail(`К выплате (${pay}) != Заработано (${earned}) − Аванс (${adv})`);
      return;
    }
    ok(`К выплате=${pay} = ${earned} − ${adv}, все суммы с €`);
  } catch (e) {
    fail(e.message);
  } finally {
    await browser.close();
  }
})();
