---
title: One step to send people to a field, several fields a day - Plan
type: feat
date: 2026-12-28
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# One step to send people to a field - Plan

## Goal Capsule

- **Objective:** the manager says what, where and who in one pass; a crew can work on two or three fields in a day.
- **Ticket:** board #57. No code before the owner's «да».
- **Mockup:** `docs/plans/57-mockup.png`.
- **Owner's answer (2026-12-28):** yes, with one change to R5: with several fields, one window with a number per field, saved together; with one field, everything as before.
- **Stop if:** a change would rewrite recorded hours or money.

## Product Contract

### Requirements

- R1. One button, «Назначить работу», on «Сегодня» and on «Задания». «Новое задание», its form and the «Какая работа?» step go away.
- R2. One screen: **what** (recent work names, the last one preselected, «Другое…»), **which field** (recent first, search, the customer comes from the field, «+ Новое поле», «Без поля» asks for the customer), **who** (preselected: the people of today's latest field, else yesterday's).
- R3. The job is created by the server. An active job with the same name on the same single field is reused.
- R4. A person can be on several fields in one day. Sending them to another field adds it. «Изменить людей» on the field card removes them.
- R5. Hours are written per field. When the day has several fields, «Записать часы» opens one window with all of them, a number for each, the day's sum, and one button that saves everything. 8 hours are split between the fields in half hours, the remainder to the first ones. People with the same day share a block; other days get their own. With one field nothing changes.
- R6. The open fields of the last working day (yesterday, or earlier after a day off) have «Сегодня туда же» (one tap, same people, same job). It replaces «Как вчера».
- R7. The worker sees every field of today with its map point; the Telegram message lists all of them.
- R8. The question after saving hours says «Поле закончили?» when the job has a field. Its rules (#52) do not change.
- R9. ru, uk, es. Recorded data is kept as it is.
- R10. «+ Новое поле» creates the field without leaving the screen, with everything the client card offers for a field (place on the map, «Я сейчас здесь», plot number, «как проехать» as voice and text). A new customer (name, notes) is created in the same place. Only the field name and the customer are required. What was already picked stays, and the new field comes back selected. Both show in «Заказчики» as usual. (Owner's addition of 2026-12-28.)
- R11. A typed field or customer name that already exists offers the existing one.

### Out of scope

- Creating a job for a future date (the plan question says so; the owner may ask for «завтра»). Description and dates stay editable in the job card.
- Splitting one daily total between fields automatically.

## Planning Contract

### Key Technical Decisions

- KTD1. One field visit is an ordinary job (`tasks`) with one field. Reports by field and customer and payroll already follow the job's fields (`services/fields.py`), so money code does not change. The alternative, one long job with a field per day, would change the unique key of `work_entries`.
- KTD2. Migration: the unique key of `day_assignments` goes from (`work_date`, `user_id`) to (`work_date`, `user_id`, `task_id`). No row changes. `all_hours` is already per row.
- KTD3. New endpoint `POST /api/day/job` (title, field or customer, people): find or create the job and place the people in one transaction, so a lost connection cannot leave a job without people. No send key: a repeat finds the same job and places the same people.
- KTD4. Everything that reads one placement per person becomes a list: `app/services/day.py` (`_placements`, `_copy_source`, `job_hours`, `person_hours`), `app/routers/aggregates.py` (`today_tasks`), `app/bot/notifications.py` (`place` messages), `64_dash.js` (`dayJobOf`).

- KTD5. «+ Новое поле» is a sheet over the screen and reuses the #55 map and voice code (`57_map.js`, `58a_voice.js`); no second copies. Tapping the map or voice button saves the customer and field first, since both need a field id.

## Implementation Units

### U1. Data and server

- **Goal:** R3, R4, R5, R6, R7, R9.
- **Files:** `app/models.py`, `migrations/versions/`, `app/services/day.py`, `app/routers/day.py`, `app/routers/aggregates.py`, `app/bot/notifications.py`, `app/i18n/`, `tests/test_day.py`, `tests/test_db_migrations.py`.
- **Test scenarios:**
  - New name and field: one job with the field's customer, people placed today.
  - Same name and field next day: no new job. Finished job: a new one.
  - Repeated request: one job.
  - Two fields, same crew: both on «Сегодня», both in the worker's screen and in one Telegram message.
  - «Всем по 4» on field A, then on field B: both written, 8 h for the day, two rows in the field and customer reports.
  - Hours entered apart, or on a job the person was not sent to, are not overwritten or doubled.
  - Over 24 h in a day is refused.
  - Existing placements survive the migration.

### U2. Screens

- **Goal:** R1, R2, R4, R5, R6, R8, R10, R11.
- **Dependencies:** U1.
- **Files:** `webapp/src/64_dash.js`, `webapp/src/55_new_task.js`, `webapp/src/50_tasks.js`, `webapp/src/53_ask.js`, `webapp/src/57_map.js`, `webapp/src/58_clients.js`, `webapp/src/58a_voice.js`, `webapp/src/80_events.js`, `webapp/src/15_outbox.js`, `webapp/src/20_api.js`, `webapp/index.html`, `webapp/i18n.json`, `webapp/styles.css`, built `webapp/app.js`, `tests/browser/`.
- **Test scenarios:**
  - Morning: one button, one screen, one tap on «Назначить».
  - Second field the same day: name and people preselected.
  - «Сегодня туда же» places yesterday's people, no new job.
  - Evening with two fields: suggested 4 h on each; a row shows the person's total for the day.
  - Offline hours for two fields are both sent and neither is held back.
  - New customer and field from the screen: picks stay, the field is selected, both appear in «Заказчики», a double tap creates one of each.

## Verification Contract

`venv\Scripts\python -m pytest -q` (with `BROWSER_TESTS=1` for browser scenarios), `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, green CI, migration run on a copy of a filled database.

## Definition of Done

R1–R11 hold with tests, `STATUS.md` updated, no second way to create a job left in the screens.
