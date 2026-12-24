---
title: Set a field's place by plot number, phone position or map - Plan
type: feat
date: 2026-12-24
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Set a field's place - Plan

## Goal Capsule

- **Objective:** the manager gives a field an exact point in a few seconds, and the worker drives to it.
- **Ticket:** board #55. No code before the owner's «да».
- **Screens as built:** `docs/screenshots/55/screens.png` (they replace the mockup).
- **After the owner's answers of 2026-12-24 (they override R1, R4, R5 and KTD7):** the voice note is
  recorded only inside the Mini App (never through the bot), and a text «как проехать» stays next to
  it; the worker gets whichever exists. The voice part is kept separate so it can be removed if it
  does not work on real phones. The customer name is hidden from the worker. The owner has said yes
  to merging and deploying the screens plus the voice note.
- **Voice as built:** the phone converts its recording to mono 16-bit WAV (Android and iPhone record
  different formats), the server stores it in `field_voices`, at most 90 s. The voice is not sent in
  bot messages.
- **One PR.**

## Product Contract

Revised after the owner's answer of 2026-12-24: "much simpler", the worker sees only the name and the point, and the manager adds a voice note about how to get there.

### Requirements

- R1. The field in the client card has two buttons for the manager: «Указать место» and «Записать голосовое».
- R2. «Указать место» opens the aerial photo; a tap sets the point. «Я сейчас здесь» and «№ участка» are small buttons on that map. No separate three-way choice.
- R3. One description line «place · crop» is filled in automatically in the viewer's language (ru, uk, es). The manager can correct it; typed text is not overwritten without asking. It replaces the separate «Адрес словами» input; a stored address is shown in this line as the manager's text.
- R4. The worker sees the field name, «Открыть карту» and, when there is one, «Как проехать» (the voice note). No address, description, crop or plot number, in the app and in bot messages. Without a saved point the button works as today (pasted link, else a map search by the stored address).
- R5. Voice note: recorded in the chat with the bot, one per field, a new one replaces it. The worker gets it with the «where to go» message and on «Как проехать».
- R6. With Catastro or SIGPAC unavailable, or a point they do not cover, the point is still saved, with a plain message.
- R7. A refused location permission or an inaccurate position gets a clear message; an inaccurate position is not saved.
- R8. No stored data is deleted or rewritten. Fields with only a pasted map link keep working.

### Assumptions (the owner's answer overrides them)

- Customer name on the worker's screen: asked in the plan question.
- A point wins over a pasted link.
- Province defaults to Valencia; other provinces can be chosen under «№ участка».

### Scope Boundaries

- No plot borders, area, irrigation or slope.
- No Basque Country or Navarra lookup (their cadastre is separate).

## Planning Contract

### External services (checked 2026-12-24, free, no key)

- Catastro `Consulta_DNPPP` (plot → place, crop text), `Consulta_CPMRC` (reference → point), `Consulta_RCCOOR` (point → plot), `ObtenerMunicipios`. Alzira 10/20 gives reference 46017A01000020, point 39.162178, -0.387316, «AGRIOS REGADÍO».
- SIGPAC `recinfobypoint` and `recinfoparc` give the land use code (`CI` for the test plot). Code lists: `codigossigpac/cod_uso_sigpac.json`, `cod_producto.json`.
- SIGPAC OGC `cultivo_declarado` is usable: filtering by provincia, municipio, poligono, parcela returns the declared product (206 naranjo, 209 mandarino, 213 caqui). It is empty for plots nobody declared, including the test plot.
- IGN PNOA WMTS gives the aerial tiles.
- Terms: IGN and SIGPAC data are CC BY 4.0 (attribution required); Catastro data is credited to D.G. del Catastro. Catastro blocks an IP that sends too many requests.

### Key Technical Decisions

- KTD1. **Lookups go through our server, only on the manager's action.** Manager-only endpoints, fixed hosts, short timeout, no automatic retry. Only coordinates or plot numbers are sent. Successful answers are cached in the database, so the same plot or point is not asked twice.
- KTD2. **The description is manager-only and separate from the address.** New nullable columns on `locations`: `place` (from Catastro), `crop` (source code), `description` (the manager's own text, shown instead of the automatic one). `lat` / `lon` exist. The crop name is rendered from the code in the viewer's language.
- KTD3. **Crop source order:** declared crop, then SIGPAC land use at the point, then Catastro's text. An unknown product code falls back to the land use.
- KTD4. **Map:** Leaflet copied into `webapp/vendor/` (the CSP allows own scripts only). Tiles load from `www.ign.es`, added to `img-src`. Telegram's vertical swipe is switched off while the map is open. Attribution on the map.
- KTD5. **Position:** `Telegram.WebApp.LocationManager`, then `navigator.geolocation`. Accuracy worse than 50 m is reported and not saved.
- KTD6. **Worker side:** the point is used for «Открыть карту» and in the bot message about today's place; worker responses and messages carry no `address`, `place`, `crop` or `description`. The address-search fallback is built on the server as a link.
- KTD7. **Voice goes through the bot, not the Mini App.** Microphone access inside the Telegram WebView is not promised by Telegram and is reported to re-prompt on Android (third-party reports; not tested on real phones). «Записать голосовое» makes the bot ask the manager for a voice message, remembers which field for a short time, and closes the app. Only the Telegram `file_id` is stored; the bot re-sends it with `sendVoice`.

## Implementation Units

### U1. Server: lookups and storage

- **Files:** `app/services/geo.py` (new), `app/routers/geo.py` (new), `app/routers/clients.py`, `app/models.py`, `app/schemas/__init__.py`, `migrations/versions/`, `app/i18n/`, `tests/test_geo.py` (new), `tests/fixtures/geo/` (recorded answers).
- **Test scenarios:** plot number gives point, place and citrus; missing plot; point inside and outside any plot; declared crop wins over land use; services time out → point still saved; repeated lookup hits the cache; worker gets 403; no personal data in outgoing URLs; bad coordinates rejected.

### U2. Screens

- **Dependencies:** U1.
- **Files:** `webapp/src/`, `webapp/i18n.json`, `webapp/styles.css`, `webapp/index.html`, built `webapp/app.js`, `webapp/vendor/leaflet/`, `app/headers.py`, `tests/browser/`.
- **Test scenarios:** all three ways fill the same fields; typed description is kept unless confirmed; unavailable services still allow save; refused and inaccurate position show messages; old link-only field unchanged.

### U3. Worker, voice and bot

- **Dependencies:** U1.
- **Files:** `app/routers/aggregates.py`, `app/routers/clients.py`, `app/bot/router.py`, `app/bot/telegram.py`, `app/bot/notifications.py`, `app/models.py`, `migrations/versions/`, `webapp/src/`, `tests/`.
- **Test scenarios:** button and bot message lead to the saved point; worker responses have no address, description, crop or plot data; a voice from the manager is attached to the asked field; a voice without a request, after the time limit, or from a worker is not attached; a new voice replaces the old one; only a worker assigned to the field gets it.

## Verification Contract

`venv\Scripts\python -m pytest -q` (with `BROWSER_TESTS=1` for browser scenarios), `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, green CI. After deploy: the Alzira 10/20 check on the site.

## Definition of Done

R1–R8 hold with tests, `STATUS.md` updated.
