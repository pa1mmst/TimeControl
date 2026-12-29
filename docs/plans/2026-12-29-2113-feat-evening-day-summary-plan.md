---
title: One evening day summary replaces the hours reminder - Plan
type: feat
date: 2026-12-29
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# One evening day summary replaces the hours reminder - Plan

## Goal Capsule

- **Objective:** in the evening a manager learns from one Telegram message who worked where today, who has no hours and what looks wrong.
- **Means:** the 20:00 reminder (`remind_managers`) becomes the summary (KTD1).
- **Ticket:** board #80. No code before the owner says yes. Their yes also covers the merge and the deploy.
- **Pictures:** `docs/design-80/`.
- **Delivery:** one PR.
- **Stop if:** a change would alter recorded data, sums or an API response.

## Product Contract

### Problem Frame

Today the only evening message says how many people lack hours, per job. The manager has to open the app to see what was done and whether anything is off. The owner asked for a short day summary (idea 6 of board #80).

### Requirements

- R1. At the reminder time (20:00) each active manager with Telegram gets one message in their language (ru, uk, es). It replaces the hours reminder.
- R2. It lists today's jobs with job title, field, number of people and hours, then the day total. A person on two jobs counts once in the total.
- R3. It names the people placed on a job today who have no hours. When there are none it says all hours are recorded.
- R4. A «check this» block appears only when it has lines:
  - a person has more than 12 hours today, summed over all jobs;
  - a worker's hours today are recorded at rate 0 (managers need no rate).
- R5. Long lists fold: at most 7 names then «and N more», at most 8 jobs then «and N more jobs». The message fits one Telegram message.
- R6. A day with no placed people and no recorded hours sends nothing.
- R7. At most one message per manager per day, also after a server restart.
- R8. One button opens the app, which starts on «Сегодня».

### Assumptions

- «Assigned but not marked» in the ticket is the same as «no hours» (R3), so it is one list, not two.
- Active workers who were not placed on any job today are not listed: not everyone works every day.
- 12 hours is the limit; the ticket's example is 14.
- The decision is taken once at 20:00, as the reminder does now. Work first entered later that evening sends nothing.

### Scope Boundaries

- No model, no paid service, no new screen, no data migration.
- Forgotten hours of earlier days stay on «Сегодня», not in the message.

## Planning Contract

- KTD1. **Extend the reminder, do not add a second sender.** Keep the background thread, `deliver`, the `REMIND_AT` setting and the `hours_reminder:` mark, so the deploy day cannot get two messages.
- KTD2. **Numbers come from the same code as the screens.** Jobs, people and hours follow `_day()` in `app/services/day.py`; missing hours follow `without_hours` in `app/services/forgotten.py`; rate 0 follows the money screen (`rate_snapshot == 0`, not a manager). `app/services/day.py` imports `app/bot/notifications.py`, so the reverse import must not be at module level.

## Implementation Units

### U1. Summary text and sending

- **Goal:** the evening message of R1–R8.
- **Requirements:** R1–R8.
- **Files:** `app/bot/notifications.py`, `app/i18n/ru.json`, `app/i18n/uk.json`, `app/i18n/es.json`, `tests/test_summary80.py`, `tests/test_forgotten61.py`.
- **Approach:** build the text per language from KTD2 data, then send as now. Mark the day as done also when there was no work.
- **Patterns to follow:** `_reminder_text` and `remind_managers`; text and escaping through `t()`, dates and numbers passed as objects.
- **Test scenarios:**
  - All hours recorded: jobs, people, hours, total, «all recorded», no check block.
  - Placed without hours: named in the list; a job with no hours says so.
  - 13 h over two jobs is flagged, 12 h is not.
  - Worker with rate 0 is flagged, a manager with rate 0 is not.
  - 30 people, 14 without hours: 7 names and «and 7 more»; 10 jobs fold to 8.
  - No work: nothing sent. Second run and a restart: nothing sent.
  - Each manager gets their own language; names with `<` are escaped.
- **Verification:** the existing reminder tests for retry, restart and stop still pass.

### U2. Project notes

- **Goal:** the next reader knows the reminder is now the summary.
- **Requirements:** R1.
- **Files:** `STATUS.md`.
- **Test expectation:** none -- notes only.

## Verification Contract

| Check | Command |
|---|---|
| Tests | `venv\Scripts\python -m pytest -q` |
| Linter | `venv\Scripts\ruff check app tests` |

## Definition of Done

R1–R8 hold, both checks pass, no abandoned code in the diff, and after the deploy `/version` shows the merged commit.
