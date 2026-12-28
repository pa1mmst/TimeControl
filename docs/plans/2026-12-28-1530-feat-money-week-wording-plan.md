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
- **Ticket:** board #60. No code before the owner picks a variant.
- **Pictures:** `docs/plans/60-variants.md` (variants А, Б, В). The first before/after mockup was rejected by the owner.
- **Order:** build after board #62 is merged (same screen: the «всем» button at the top and the «всем выплачено» mark). Start from a fresh `origin/master`.
- **Stop if:** a change would alter how money is computed or what is stored.

## Product Contract

### Summary

The manager's «Деньги», the worker's «Мои деньги» and the person card follow the variant the owner picks. Display only.

### Requirements (all variants)

- R1. The week is named in words (this, last, N weeks ago) with its days and full month names.
- R2. The biggest number belongs to the shown week only. Debt for other weeks is apart from it.
- R3. Every number has a word next to it. No «a · b − c» strings, no «ч», «дек», «22.12».
- R4. Status in words: «ещё не выплачено», «выплачено 22 декабря», «всем выплачено».
- R5. Cents are shown only when they are not zero, as in the pictures.
- R6. The same on the manager screen, the worker screen, the person card and the week lines of «Что отдали». ru, uk, es. Fits a 320 px screen.
- R7. Sums, buttons' effects and what is paid stay as they are.
- R8. The «всем выплачено» button and mark keep the rules of board #62 (no mark for a week nobody earned in; say when hours are not written for everyone).

### What each variant needs

- **А. Short list.** Three tabs (this / last / earlier), one week on screen, a person is name and sum, tap opens the lines and the pay button. No server change. Debt older than last week reads «за прошлые недели».
- **Б. Weeks stacked.** No arrows. One card per week, the current one open. The manager screen needs totals for several weeks at once: `/api/payroll/weeks` returns one week, so add a read-only list built with the same functions in `app/services/payroll.py`. The worker screen already gets `history`.
- **В. Calendar.** A month grid with one row per week (columns follow the week-start setting) and the sum at the end of the row. Same server addition as Б, for both roles if `history` does not reach back far enough.

### Out of scope

The bot's messages, «Отчёты», the week-start setting.

## Verification Contract

`venv\Scripts\python -m pytest -q`, `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, `python tools/build_webapp.py --check`, browser tests (`BROWSER_TESTS=1`, `PYTHONUTF8=1`), screenshots of the three screens at 390 px and 320 px compared with the chosen pictures.

## Definition of Done

R1–R8 hold, tests on sums pass with unchanged amounts, money computation is unchanged, the site's `/version` matches the merge commit.
