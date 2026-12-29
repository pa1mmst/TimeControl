---
title: Screens with several topics show where each one starts and ends - Plan
type: feat
date: 2026-12-29
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Screens with several topics show where each one starts and ends - Plan

## Goal Capsule

- **Objective:** someone who is not good with phones can tell at a glance where one topic ends and the next begins (money, inventory, hours, the person's data).
- **Ticket:** board #73. No code before the owner picks А or Б.
- **Pictures:** `docs/plans/73-variants.md`. The chosen variant also becomes the app-wide section look for board #74, so no third variant.
- **Order:** build after board #71 and #72 are merged (same screens). Start from a fresh `origin/master`.
- **Stop if:** a change would alter data, sums, what a button does, or an API response.

## Product Contract

### Problem Frame

The person card is one ribbon: calendar, money, advance, history, data, language, inventory, hours, deactivate. Topics are marked only by small grey headings, so the owner cannot see where money stops and inventory starts.

### Requirements

- R1. Each topic has a large heading with a line icon and its own border or block. Everything of that topic is inside, buttons included. Not told apart by colour alone.
- R2. Person card order: Деньги (calendar, week, pay buttons, «Выдать аванс», «Что отдали»), Инвентарь (items, «Выдать предмет»), Часы (last entries), Данные (rate, phone, status, Telegram, language, edit). «Больше не работает» / «Вернуть в список» stands apart at the very end. Notices about a missing rate or a deactivated person stay above the topics.
- R3. The same look on every screen that mixes topics:
  - client sheet: Поля, О заказчике (name, note, «Сохранить»);
  - job sheet: Работа (status, client, fields, dates, description), Люди и часы (who works, totals, «Записать часы»); finish, edit, delete and close stay below the topics;
  - inventory item sheet: На складе (count, give, restock, write off), У кого (holders, take all); delete and close below.
- R4. Screens with one topic stay as they are: Сегодня, Задания, Деньги, Люди, Отчёты, the worker's four tabs, the step-by-step forms.
- R5. ru, uk, es; 320 px; light and dark Telegram themes. No shadows, pills, side stripes or nested cards (`docs/design-audit-31/`).
- R6. The rules of the chosen look are written to `docs/design/sections.md`.

### What the variant decides

- **А. All open.** Page background turns grey where topics are shown; each topic is a white block with a heading row, a 2px line under it, a short summary on the right, and a wide gap to the next block.
- **Б. Folded.** Each topic is a bordered row with a large heading and one line of the main facts («Должны сейчас: 792,50 €», «4 шт.: лестница, …»). A tap opens it. All closed at first; the card opened for a particular week has Деньги open. What is open survives re-draws of the card (calendar tap, payment, returning an item). Client sheet: Поля open. Cost: paying from the card takes one tap more.

## Planning Contract

### Key Technical Decisions

- KTD1. One shared helper in `webapp/src/40_components.js` and one style block in `webapp/styles.css` build every topic; the four screens use it. For Б the helper renders native `<details>`, as «Остальные» in «Деньги» already does.
- KTD2. `data-testid` and `data-action` attributes stay, so event handling in `webapp/src/80_events.js` does not change.
- KTD3. Heading summaries come from what the screen already loads. No server change.

### Assumptions

- #72 changes the wording of the week state inside the money topic; the grouping is unaffected.

## Implementation Units

### U1. Shared topic block and the person card
- **Goal:** R1, R2, R5 on the card.
- **Files:** `webapp/src/40_components.js`, `webapp/src/66_user_summary.js`, `webapp/styles.css`, `webapp/i18n.json`, `webapp/index.html` (`?v=`), built `webapp/app.js`, `tests/browser/sweep.js` or `tests/browser/day.js` where card scenarios live, `tests/test_browser.py`.
- **Approach:** regroup the existing markup, no new data. Under Б keep the open topics in `state`, and open a topic in browser scenarios before clicking inside it.
- **Test scenarios:** each topic holds its own buttons (advance in money, give item in inventory); order of topics; deactivate is outside and last; a deactivated person has no advance or give buttons and no empty block; after returning an item or tapping a week the card keeps its layout (and, under Б, what was open); no horizontal scroll at 320 px.

### U2. Client, job and item sheets
- **Goal:** R3, R6.
- **Files:** `webapp/src/58_clients.js`, `webapp/src/51_task_sheet.js`, `webapp/src/59_inventory.js`, `webapp/styles.css`, `docs/design/sections.md`, existing browser scenarios for these sheets.
- **Approach:** the same helper. In the client sheet, «Сохранить» stays inside the form and Enter still saves; search, voice recording and the open field keep working.
- **Test scenarios:** save a client name from its topic; add and open a field; enter hours from the job sheet; give and take back from the item sheet.

One PR for both units.

## Verification Contract

`venv\Scripts\python -m pytest -q`, `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, `python tools/build_webapp.py --check`, browser tests (`BROWSER_TESTS=1`, `PYTHONUTF8=1`), screenshots of the four screens at 390 px and 320 px, light and dark, compared with the chosen pictures.

## Definition of Done

R1–R6 hold, sums and buttons behave as before, the checks above pass, no leftover mock code, the site's `/version` matches the merge commit.
