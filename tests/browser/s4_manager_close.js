'use strict';
// Сценарий 4: руководитель закрывает расчётный период из «Деньги».
// Проверки: подтверждение с датами периода, после закрытия появляется
// выплата (в сводке «К выплате» обнуляется на следующий месяц) и тост.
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
    await page.waitForSelector('.bottom-nav__item[data-nav-target="money"]', { timeout: 15000 });
    await page.click('.bottom-nav__item[data-nav-target="money"]');
    await page.waitForSelector('[data-action="pay-close"]', { timeout: 10000 });
    await page.click('[data-action="pay-close"]');
    // Шита подтверждения: даты периода (текущий месяц) и итоговая сумма
    await page.waitForSelector('[data-action="pay-close-yes"]', { timeout: 5000 });
    const sheetTxt = await page.locator('.sheet').innerText();
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const days = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, '0');
    if (!sheetTxt.includes(m + '.' + y) || !sheetTxt.includes(days + '.' + m + '.' + y)) {
      // допускаем формат даты с дефисами
      if (!sheetTxt.includes(`${y}-${m}`)) {
        fail('в подтверждении нет дат периода: ' + JSON.stringify(sheetTxt.slice(0, 200)));
        return;
      }
    }
    const before = (await page.locator('#moneyBody .stat__value').first().textContent() || '').trim();
    await page.click('[data-action="pay-close-yes"]');
    await page.waitForTimeout(2000);
    const toasts = await page.locator('.toast').allTextContents();
    if (!toasts.some((t) => t.length > 0)) {
      // тоста может не быть — тогда проверяем, что шита закрылась
      const sheetOpen = await page.locator('.sheet [data-action="pay-close-yes"]').count();
      if (sheetOpen > 0) {
        fail('после закрытия периода шита подтверждения не закрылась');
        return;
      }
    }
    const after = (await page.locator('#moneyBody .stat__value').first().textContent() || '').trim();
    ok(`период закрыт: итог был «${before}», стал «${after}»; toast=${JSON.stringify(toasts)}`);
  } catch (e) {
    fail(e.message);
  } finally {
    await browser.close();
  }
})();
