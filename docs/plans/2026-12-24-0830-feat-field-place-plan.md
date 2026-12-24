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
- **Mockup:** `docs/plans/55-mockup.png`.
- **One PR.**

## Product Contract

### Requirements

- R1. The field in the client card gets three ways to set the place: by plot number (province, municipio, polígono, parcela), «Я сейчас на поле», and a tap on an aerial photo. Manager only.
- R2. Each way ends the same: point on the map, coordinates, and a description «place · crop», e.g. «Pla de Corbera, Alzira (Valencia) · цитрусовые», in the viewer's language (ru, uk, es).
- R3. The manager can move the point and correct the description. A description he typed is not overwritten without asking.
- R4. The worker sees the field name, «Открыть карту» and the hand-typed address as today. No description, crop or plot number. «Открыть карту» opens exactly the saved point.
- R5. With Catastro or SIGPAC unavailable, or a point they do not cover, the point is still saved, with a plain message; the description is typed by hand.
- R6. A refused location permission or an inaccurate position gets a clear message; an inaccurate position is not saved.
- R7. Fields with only a pasted map link keep working.

### Assumptions (the owner's answer overrides them)

- The hand-typed «Адрес» stays as it is and stays visible to the worker.
- When a field has a point, it wins over a pasted link.
- Province defaults to Valencia; other provinces can be chosen.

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
- KTD6. **Worker side:** the point is used for «Открыть карту» and in the bot message about today's place; worker responses carry no `place`, `crop` or `description`.

## Implementation Units

### U1. Server: lookups and storage

- **Files:** `app/services/geo.py` (new), `app/routers/geo.py` (new), `app/routers/clients.py`, `app/models.py`, `app/schemas/__init__.py`, `migrations/versions/`, `app/i18n/`, `tests/test_geo.py` (new), `tests/fixtures/geo/` (recorded answers).
- **Test scenarios:** plot number gives point, place and citrus; missing plot; point inside and outside any plot; declared crop wins over land use; services time out → point still saved; repeated lookup hits the cache; worker gets 403; no personal data in outgoing URLs; bad coordinates rejected.

### U2. Screens

- **Dependencies:** U1.
- **Files:** `webapp/src/`, `webapp/i18n.json`, `webapp/styles.css`, `webapp/index.html`, built `webapp/app.js`, `webapp/vendor/leaflet/`, `app/headers.py`, `tests/browser/`.
- **Test scenarios:** all three ways fill the same fields; typed description is kept unless confirmed; unavailable services still allow save; refused and inaccurate position show messages; old link-only field unchanged.

### U3. Worker and bot

- **Dependencies:** U1.
- **Files:** `app/routers/aggregates.py`, `app/bot/notifications.py`, `webapp/src/`, `tests/`.
- **Test scenarios:** button and bot message lead to the saved point; worker responses have no description, crop or plot data.

## Verification Contract

`venv\Scripts\python -m pytest -q` (with `BROWSER_TESTS=1` for browser scenarios), `venv\Scripts\ruff check app tests`, `node --check webapp/app.js`, green CI. After deploy: the Alzira 10/20 check on the site.

## Definition of Done

R1–R7 hold with tests, `STATUS.md` updated.
