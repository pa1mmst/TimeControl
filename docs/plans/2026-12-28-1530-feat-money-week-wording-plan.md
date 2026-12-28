---
title: Money screens say which week and how much in words - Plan
type: feat
date: 2026-12-28
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Money screens say which week and how much in words - Plan

## Goal Capsule

- **Objective:** someone who is not good with phones can tell at a glance which week is on screen and how much money belongs to it.
- **Ticket:** board #60. No code before the owner's «да».
- **Mockup:** `docs/plans/60-mockup.png`.
- **Order:** build after board #62 is merged (same screen: the «всем» button at the top and the «всем выплачено» mark). Start from a fresh `origin/master`.
- **Stop if:** a change would alter how money is computed or what is stored.

## Product Contract

### Summary

The manager's «Деньги», the worker's «Мои деньги» and the person card show the week by name and full dates, one big number that belongs to that week only, every other number with a word next to it, and debt for other weeks in its own block. Display only.

### Problem Frame

The week reads «Неделя 21–27 дек». The big number on the current week includes debt from earlier weeks, on a past week it does not. A person's row is «32 ч · 400,00 € − 50,00 €». Owner (voice, 2026-12-28): the weeks and abbreviations are impossible to understand.

### Requirements

- R1. Week heading: «Эта неделя», «Прошлая неделя» or «N недель назад», and under it the first and last day with weekday and full month («понедельник 21 – воскресенье 27 декабря»). A week in another year shows the year.
- R2. The arrows become two buttons with words: «Неделя раньше», «Неделя позже».
- R3. The biggest number is about the shown week only. While something is left to give: «Осталось отдать за эту неделю». Once nothing is left: what was given for that week, labelled as such. A week with nothing says so in words.
- R4. Each other number has its own labelled line: hours, earned, taken in advance, already given. No «a · b − c» strings and no «ч», «дек», «22.12» on these screens.
- R5. Debt for other weeks is a separate block with words, outside the week's number. The total with debt is its own labelled line.
- R6. Week status in words: «ещё не выплачено», «выплачено 22 декабря», «всё взято авансом», and for a closed but not handed out calculation «посчитано, деньги ещё не отданы».
- R7. The same on the manager screen, the worker screen, the person card and the week lines of «Что отдали». ru, uk, es. Fits a 320 px screen, in the app's existing style.
- R8. Sums, buttons' effects and what is paid stay as they are.

### Out of scope

The bot's messages, «Отчёты», the week-start setting.

## Planning Contract

### Key Technical Decisions

- KTD1. No server change. Every figure comes from `/api/payroll/weeks`, `/api/me/money` and the user summary (`app/services/payroll.py:person_week`). «Already given» is `gross − advances − week_pay` when positive, per person, then summed.
- KTD2. Lines on a screen must add up to what its pay buttons offer. The debt shown is the smaller of `debt_before` and `to_pay − week_pay`, which differ only for rounding dust or money paid ahead.
- KTD3. The relative week name comes from `Intl.RelativeTimeFormat` in the interface language, so Russian and Ukrainian plurals are right without own tables. «Эта неделя» and «Прошлая неделя» are fixed strings.
- KTD4. One week-summary block in `webapp/src` is used by all three screens.

## Implementation Units

### U1. Week heading, dates, status words

- **Files:** `webapp/src/63_money_manager.js` (`fmtWeekRange`, `weekLabel`, `weekNavHtml`, `weekStatusText`), `webapp/i18n.json`, `webapp/styles.css`.
- **Requirements:** R1, R2, R6.
- **Test scenarios:** this week, last week, 3 weeks ago; a week across two months and across two years; each status in ru, uk, es.

### U2. Manager, worker, person card, «Что отдали»

- **Files:** `webapp/src/63_money_manager.js`, `60_today.js`, `66_user_summary.js`, `61_given.js`, `webapp/index.html` (cache `?v=`), `webapp/app.js` (built), `STATUS.md`, `CODING_STANDARDS.md` if a new rule appears.
- **Requirements:** R3, R4, R5, R7, R8.
- **Test scenarios:** waiting, partly paid, fully paid, covered by advance, advance above earnings, empty week, debt on the current and on a past week; `tests/browser/money.js` and `scenarios.js` updated to the new labels with the same sums; 320 px in es and uk.

## Verification Contract

`venv\Scripts\python -m pytest -q`, `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, `python tools/build_webapp.py --check`, browser tests (`BROWSER_TESTS=1`, `PYTHONUTF8=1`), screenshots of the three screens at 390 px and 320 px compared with the mockup.

## Definition of Done

R1–R8 hold, tests on sums pass with unchanged amounts, no server money code in the diff, the site's `/version` matches the merge commit.
