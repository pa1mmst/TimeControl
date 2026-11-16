'use strict';
// Сценарий 3: руководитель выдаёт аванс 50 € из «Деньги» → «+ Аванс».
// Проверка: шита с полями (Кому · Сумма · Дата), после сохранения аванс
// виден в сводке (авансы растут на 50 €).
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
    await page.waitForSelector('[data-action="pay-advance-open"]', { timeout: 10000 });
    // Запоминаем «авансы» до (строка «Заработано X − Авансы Y»)
    const before = await advTotal(page);
    await page.click('[data-action="pay-advance-open"]');
    await page.waitForSelector('#advUserS', { timeout: 5000 });
    if ((await page.locator('#advAmountS').count()) === 0 || (await page.locator('#advDateS').count()) === 0) {
      fail('в шите аванса нет полей Сумма/Дата');
      return;
    }
    await page.selectOption('#advUserS', { label: 'Petr Worker' });
    await page.fill('#advAmountS', '50');
    await page.click('[data-action="pay-advance-save"]');
    await page.waitForTimeout(1500);
    const after = await advTotal(page);
    if (after === null || before === null) {
      fail('не удалось прочитать строку «Заработано − Авансы» (before=' + before + ', after=' + after + ')');
      return;
    }
    if (Math.abs(after - before - 50) > 0.01) {
      fail(`авансы не выросли на 50: before=${before}, after=${after}`);
      return;
    }
    ok('аванс 50 € выдан, сводка обновилась: ' + before + ' → ' + after);
  } catch (e) {
    fail(e.message);
  } finally {
    await browser.close();
  }
})();

async function advTotal(page) {
  // Строка сводки: «Заработано 80,00 € − авансы 0,00 €» (ключ moneyEarnedAdv)
  const txt = (await page.locator('#moneyBody').innerText()).match(/−\s*авансы\s*([\d ,.]+)\s*€/i)
    || (await page.locator('#moneyBody').innerText()).match(/авансы\s*([\d ,.]+)\s*€/i);
  if (!txt) return null;
  return parseFloat(txt[1].replace(',', '.'));
}
