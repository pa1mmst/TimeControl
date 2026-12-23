---
title: Ask whether a job is finished - Plan
type: feat
date: 2026-12-23
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Ask whether a job is finished - Plan

## Goal Capsule

- **Objective:** finished jobs leave the manager's morning list within a day or two, and nothing closes without the manager's answer.
- **Means:** ask after hours are saved (KTD1), ask on «Сегодня» after quiet days (KTD2).
- **Ticket:** board #52. No code before the owner's «да».
- **Sequencing:** build after #46 is merged, because both change how hours are saved. One PR.
- **Mockup:** `docs/plans/52-mockup.png`.

## Product Contract

### Summary

The app asks the manager whether a job is finished, right after the hours are saved, and again if nobody has been on it for 2 days. The 14-day rule goes away.

### Problem Frame

Jobs last two or three days. Since #45 a finished job stays in the morning list for 14 days.

### Requirements

- R1. After new or changed hours for today, ask about the job. «Да, закончили» completes it, «Нет, ещё продолжим» and closing the sheet leave it active. Hours are saved before the question.
- R2. Several jobs in one evening give one question with a tick per job.
- R3. Do not ask for a correction of a past day, a completed job, a job with people placed after the hours' date, or a person set to «не работал(а)».
- R4. An active job with no placements and no hours for `QUIET_DAYS = 2` full days, today also empty, gets a question card on «Сегодня». «Нет» starts the count again.
- R5. A job whose start date is in the future is not asked about.
- R6. The 14-day rule, `old_jobs` and «Давно никого не было» are removed. All active running jobs are in the morning list.
- R7. Texts in ru, uk, es. Manager only.

### Assumptions

- Yesterday's hours entered for the first time («Записать часы за вчера») are asked about like today's.
- A new job with no start date that never had anyone is asked about after 2 days.
- A job past its end date but still active is asked about on «Сегодня».
- Weekends count as quiet days.
- Without internet there is no question; R4 covers the job later.

### Scope Boundaries

- No question in the Telegram bot.
- No question queued for later when hours are saved offline: the 2-day card covers it.

## Planning Contract

### Key Technical Decisions

- KTD1. **The server decides which jobs to ask about.** The client sends the job ids and date it just wrote; the server applies R3 and drops jobs already answered «Нет» today. One place holds the rule for all three save screens.
- KTD2. **«Нет» is stored as an audit record on the task** (field `keep_open`, with a non-null old value so `last_changes` counts it). No migration. Its date counts as activity for R4 and as «already asked today» for KTD1.
- KTD3. **One sheet per visit to the hours screen.** It opens when every person on the screen has hours, or when the manager leaves the screen with «Готово» or back. It lists only jobs where hours were written in this visit. The one-person sheet and «Часы за работу» use the same rule for their single job.

## Implementation Units

### U1. Server: quiet jobs, ask rule, «Нет»

- **Goal:** R3, R4, R5, R6.
- **Files:** `app/services/day.py`, `app/routers/day.py`, `tests/test_day.py`, `tests/test_ended.py`.
- **Approach:** turn `_quiet_jobs` into the source of the «Сегодня» question list (all active, started jobs); return it instead of `old_jobs`; add the ask-check and keep-open endpoints, manager only.
- **Test scenarios:**
  - Last hours on Monday: not asked on Wednesday, asked on Thursday.
  - «Нет» on Thursday: not asked Friday or Saturday, asked Sunday.
  - People placed today or later, or start date in the future: not asked.
  - Job past its end date and still active: asked.
  - Reopened job: not asked for 2 days.
  - Ask-check drops a done job, a job placed after the date, and a job answered «Нет» today.
  - Worker calls to the new endpoints get 403.
  - Status and hours are unchanged after reading «Сегодня».

### U2. Screens

- **Goal:** R1, R2, R4, R6, R7.
- **Dependencies:** U1.
- **Files:** `webapp/src/64_dash.js`, `webapp/src/52_hours_entry.js`, `webapp/src/80_events.js`, `webapp/src/20_api.js`, `webapp/i18n.json`, `webapp/styles.css`, `webapp/index.html` (cache version), built `webapp/app.js`, `tests/browser/ended.js`, `tests/browser/day.js`.
- **Approach:** «Да» uses the existing task update to `done`. The sheet reuses `openSheet` and the `day-check` rows. A failed or offline check shows nothing and never blocks the save.
- **Test scenarios:**
  - One job, «Записать всем» then «Да»: job is done and gone from the morning list.
  - Three jobs: one sheet with three rows; ticking one completes only that one.
  - Closing the sheet leaves all jobs active.
  - Correcting a past day shows no sheet.
  - Card on «Сегодня»: «Нет» removes it, «Да» completes the job.
  - Offline save shows no sheet.

## Verification Contract

`venv\Scripts\python -m pytest -q` (with `BROWSER_TESTS=1` for the browser scenarios), `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, green CI.

## Definition of Done

R1–R7 hold with tests, `STATUS.md` updated, no 14-day rule code or text left.
