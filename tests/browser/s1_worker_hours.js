'use strict';
// Сценарий 1: работник записывает часы на задании (быстрый ввод 8 ч).
// Шаг: «Сегодня» → карточка задания → чип «8» → «Сохранить» → тост об успехе.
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
    // Экран «Сегодня» работника с карточкой задания
    await page.waitForSelector('#todayBody .card, #todayBody [data-action="enter-hours"]', { timeout: 15000 });
    const card = page.locator('[data-action="enter-hours"]').first();
    await card.click();
    // Шита быстрого ввода часов: чипы 6/8/10
    await page.waitForSelector('#whSave', { timeout: 5000 });
    await page.click('.chip[data-wh="8"]');
    await page.click('#whSave');
    // Тост об успехе или обновление карточки («уже введено N ч»)
    await page.waitForTimeout(1500);
    const toast = await page.locator('.toast').allTextContents();
    const done = await page.locator('.today-done, [data-action="fix-hours"]').count();
    if (done > 0 || toast.some((t) => t.length > 0)) {
      ok('часы записаны: today-done/fix-hours=' + done + ', toast=' + JSON.stringify(toast));
    } else {
      fail('после сохранения нет ни тоста, ни признака введённых часов; toasts=' + JSON.stringify(toast));
    }
  } catch (e) {
    fail(e.message);
  } finally {
    await browser.close();
  }
})();
