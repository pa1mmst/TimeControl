---
title: A week's money shows the days it is made of - Plan
type: feat
date: 2026-12-29
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# A week's money shows the days it is made of - Plan

## Goal Capsule

- **Objective:** a manager or worker can check a week's sum day by day: which day, how many hours, how much money.
- **Ticket:** board #77, one PR. No code until the owner answers the `## Decision needed` there. Their answer overrides this plan.
- **Pictures:** `docs/design-77/README.md` (mock-ups on real screens).
- **Order:** start from a fresh `origin/master`. Board #76 (less green) and #75 (order of «Деньги») touch the same files. No green fill in the new rows.
- **Stop if:** a change would alter a sum, a stored record or what a button does.

## Product Contract

### Problem Frame

A week shows «106 €» and four totals. Nothing says which days they came from, so the sum cannot be checked. The owner named this as the main reason «Деньги» does not work for them.

### Requirements

- R1. Owner's answer (board #77): a tap on the large sum opens, under it, one row per day with hours, showing weekday and date, hours and money. Days without hours are not listed.
- R2. A day with two jobs or fields names them with their hours in small text. When rates differ inside the week the small text gives the rate; hours at 0 € say «без ставки».
- R3. After the days: «Заработано» with total hours and money. It equals the sum of the days to the cent.
- R4. While the week is owed: «Аванс −», «Уже выплачено −» (worker: «Уже получили»), «Осталось выплатить» (worker: «Осталось получить»). The last line equals the large sum. A zero line is not shown.
- R5. A paid week ends at «Заработано»; the advance sentences above it stay as they are. It gets no «отдали» line, because the order money is netted in is not the story of what was handed over (board #72). A week counted but not marked paid shows «Аванс −» and ends at the large sum. A week with only an advance keeps its advance line and lists no days.
- R6. Same block in three places: the worker's «Деньги», the manager's «Деньги» → person, the person card → «Деньги».
- R7. ru, uk, es; 320 and 390 px; light and dark. Works offline as far as these screens do now. A worker receives only their own days.

## Planning Contract

### Key Technical Decisions

- KTD1. The server sends the days; the phone does no money arithmetic across days. Day money is `earned_by_day` in `app/services/payroll.py` `weekly_by_user`: the running-total rounding whose sum is the week's `gross`. Recomputing hours × rate per day elsewhere drifts by a cent.
- KTD2. Days go out with the shown week only, from `weekly_overview` rows and `worker_weeks`. Jobs, fields and rates per day come from one query with the same bounds as the ledger (≤ today, ≥ `ledger_floor`, users filtered). No money per job.
- KTD3. `weekFactsHtml` in `webapp/src/59a_week_calendar.js` becomes the breakdown, so all three places change at once. «Уже отдали» is `gross − advances − amount`, so the lines always add up to the large sum. Keep the `week-facts` and `pay-hours` / `pay-earned` / `pay-advances` / `pay-given` test ids.

## Implementation Units

### U1. Days in the week data
- **Goal:** R1–R3, R7 data.
- **Files:** `app/services/payroll.py`, `tests/test_weekly_pay.py`.
- **Test scenarios:** 7,25 h × 13,33 € over several days sums to `gross`; two jobs in a day; two rates in a week; 0 € hours; 0 h entry gives no day; week across two months; week starting on Sunday; a worker's `/me/money` holds only their days.

### U2. The breakdown on the three screens
- **Goal:** R1–R7.
- **Files:** `webapp/src/59a_week_calendar.js`, `webapp/styles.css`, `webapp/i18n.json`, `webapp/index.html` (`?v=` above master), built `webapp/app.js`, `tests/browser/money.js`.
- **Approach:** follow the pictures in `docs/design-77/` for the layout; escape job and field names.
- **Test scenarios:** on screen, days add up to «Заработано» and the lines to the large sum for owed, partly paid, fully paid, advance above earnings; no sideways scroll at 320 px.

## Verification Contract

`venv\Scripts\python -m pytest -q`, `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, browser scenarios with `PYTHONUTF8=1 BROWSER_TESTS=1`.

## Definition of Done

R1–R7 hold, the commands above pass, review by `REVIEW.md` is clean, `STATUS.md` is updated.
