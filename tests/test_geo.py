"""Место поля из Catastro и SIGPAC (доска #55): записанные ответы, без живых служб."""
import json
from datetime import timedelta
from pathlib import Path

import httpx
import pytest

from app.db import SessionLocal
from app.models import AuditLog, Client, GeoCache, Location, User
from app.services import geo
from tests.conftest import init_for, make_init_data, seed_manager

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures" / "geo"
POINT = {"lat": 39.162178, "lon": -0.387316}
ALZIRA = {"province": "VALENCIA", "town": "ALZIRA", "polygon": 10, "number": 20}
TG_WORKER = 551001


def recorded(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class _Services:
    """Подмена httpx.get: по части адреса отдаёт записанный ответ и помнит запросы."""

    def __init__(self):
        self.calls = []
        self.answers = {
            "Consulta_DNPPP": "dnppp.json", "Consulta_CPMRC": "cpmrc.json",
            "Consulta_RCCOOR": "rccoor.json", "ObtenerMunicipios": "municipios.json",
            "recinfobypoint": "recpoint.json", "recinfoparc": "recparc.json",
            "cultivo_declarado": "cultivo_none.json",
        }
        self.down = ()

    def get(self, url, params=None, **kwargs):
        full = str(httpx.URL(url, params=params))
        self.calls.append(full)
        assert kwargs["timeout"] == geo.TIMEOUT and kwargs["follow_redirects"] is False
        request = httpx.Request("GET", full)
        if any(part in url for part in self.down):
            raise httpx.ConnectTimeout("нет ответа", request=request)
        name = next(v for k, v in self.answers.items() if k in url)
        return httpx.Response(200, json=recorded(name), request=request)


@pytest.fixture
def services(monkeypatch):
    fake = _Services()
    monkeypatch.setattr(geo.httpx, "get", fake.get)
    with SessionLocal() as db:
        db.query(GeoCache).delete()
        db.commit()
    return fake


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    with SessionLocal() as db:
        cl = Client(name="Antonio Secreto")
        db.add_all([cl, User(name="Ana", is_active=True, tg_id=TG_WORKER)])
        db.commit()
        loc = Location(client_id=cl.id, name="Campo 3")
        db.add(loc)
        db.commit()
        return {"boss": boss, "loc": loc.id, "url": f"/api/clients/{cl.id}/locations/{loc.id}"}


def _get(client, world, path, **params):
    return client.get("/api/geo/" + path, params=params, headers=init_for(world["boss"]))


def test_plot_number_gives_point_place_and_citrus(client, world, services):
    r = _get(client, world, "parcel", **ALZIRA)
    assert r.status_code == 200, r.text
    assert r.json() == {"lat": 39.162178, "lon": -0.387316, "crop": "citrus", "failed": False,
                        "place": "Pla de Corbera, Alzira (Valencia)"}
    assert any("/46/17/0/0/10/20.json" in url for url in services.calls)


def test_point_fills_the_same_and_is_asked_once(client, world, services):
    first = _get(client, world, "point", **POINT).json()
    assert first == {"place": "Pla de Corbera, Alzira (Valencia)", "crop": "citrus",
                     "failed": False}
    asked = len(services.calls)
    assert _get(client, world, "point", **POINT).json() == first
    assert len(services.calls) == asked  # второй раз — из базы


def test_stale_cache_is_asked_again(client, world, services):
    _get(client, world, "point", **POINT)
    with SessionLocal() as db:
        row = db.query(GeoCache).one()
        row.created_at -= geo.CACHE_TTL + timedelta(days=1)
        db.commit()
    asked = len(services.calls)
    _get(client, world, "point", **POINT)
    assert len(services.calls) == 2 * asked


def test_declared_crop_is_more_exact_than_land_use(client, world, services):
    spot = recorded("recpoint.json")[0]
    services.answers["cultivo_declarado"] = "cultivo_plot2.json"
    services.answers["Consulta_DNPPP"] = "dnppp_several.json"
    services.answers["recinfoparc"] = "recparc2.json"
    assert spot["uso_sigpac"] == "CI"
    r = _get(client, world, "parcel", **{**ALZIRA, "number": 2}).json()
    # на участке больше всего заявлено апельсинов (206), хотя есть и авокадо
    assert r["crop"] == "orange" and r["place"] == "Pla de Corbera, Alzira (Valencia)"


def test_point_uses_only_its_own_piece_of_the_plot(client, world, services):
    services.answers["cultivo_declarado"] = "cultivo_plot2.json"  # куски 2, 4–9
    assert _get(client, world, "point", **POINT).json()["crop"] == "citrus"  # кусок 1


def test_missing_plot(client, world, services):
    services.answers["Consulta_DNPPP"] = "dnppp_missing.json"
    r = _get(client, world, "parcel", **{**ALZIRA, "number": 99999})
    assert r.status_code == 404 and "не знает" in r.json()["detail"]
    assert len(services.calls) == 1  # без повторов


def test_point_outside_any_plot(client, world, services):
    services.answers["Consulta_RCCOOR"] = "rccoor_sea.json"
    services.answers["recinfobypoint"] = "recpoint_sea.json"
    r = _get(client, world, "point", lat=39.2, lon=0.2)
    assert r.json() == {"place": None, "crop": None, "failed": False}


def test_services_down_point_answers_and_field_is_still_saved(client, world, services):
    services.down = ("catastro", "sigpac")
    r = _get(client, world, "point", **POINT)
    assert r.status_code == 200 and r.json() == {"place": None, "crop": None, "failed": True}
    assert len(services.calls) == 2  # по одному разу каждую
    with SessionLocal() as db:
        assert db.query(GeoCache).count() == 0  # неудачу не запоминаем
    saved = client.patch(world["url"], json={**POINT, "place": None, "crop": None},
                         headers=init_for(world["boss"]))
    assert saved.status_code == 200 and saved.json()["lat"] == POINT["lat"]


def test_services_down_plot_number_says_so(client, world, services):
    services.down = ("catastro",)
    r = _get(client, world, "parcel", **ALZIRA)
    assert r.status_code == 503 and r.json()["detail"]
    assert _get(client, world, "towns", province="VALENCIA").status_code == 503


def test_sigpac_down_still_gives_the_point_and_catastro_crop(client, world, services):
    services.down = ("sigpac",)
    r = _get(client, world, "parcel", **ALZIRA).json()
    assert (r["lat"], r["crop"], r["failed"]) == (39.162178, "citrus", True)
    with SessionLocal() as db:
        assert db.query(GeoCache).count() == 0


@pytest.mark.parametrize("body", ["<html>", '{"oops": 1}', "[1]"])
def test_garbage_answer_is_unavailable_not_500(client, world, monkeypatch, body):
    monkeypatch.setattr(geo.httpx, "get", lambda url, **kw: httpx.Response(
        200, text=body, request=httpx.Request("GET", url)))
    r = _get(client, world, "point", lat=40.0, lon=-1.0)
    assert r.status_code == 200 and r.json()["failed"] is True
    assert _get(client, world, "parcel", **ALZIRA).status_code == 503


def test_towns_are_listed_and_cached(client, world, services):
    r = _get(client, world, "towns", province="VALENCIA")
    assert r.json() == ["ADEMUZ", "ALZIRA", "CARCAIXENT"]
    _get(client, world, "towns", province="VALENCIA")
    assert len(services.calls) == 1
    assert "VALENCIA" in _get(client, world, "provinces").json()


def test_only_coordinates_and_plot_numbers_leave_the_server(client, world, services):
    _get(client, world, "parcel", **ALZIRA)
    _get(client, world, "point", **POINT)
    sent = " ".join(services.calls)
    for private in ("Antonio", "Secreto", "Campo", "Ana", str(TG_WORKER)):
        assert private not in sent
    assert all(url.startswith((geo.CATASTRO, geo.SIGPAC)) for url in services.calls)


@pytest.mark.parametrize("path,params", [
    ("point", {"lat": 91, "lon": 0}), ("point", {"lat": "nan", "lon": 0}),
    ("parcel", {**ALZIRA, "province": "../x"}), ("parcel", {**ALZIRA, "polygon": 0}),
    ("towns", {"province": "NAVARRA"}),
])
def test_bad_input_never_reaches_the_services(client, world, services, path, params):
    assert _get(client, world, path, **params).status_code == 422
    assert services.calls == []


@pytest.mark.parametrize("path,params", [
    ("point", POINT), ("parcel", ALZIRA), ("provinces", {}), ("towns", {"province": "VALENCIA"})])
def test_worker_is_refused(client, world, services, path, params):
    r = client.get("/api/geo/" + path, params=params,
                   headers={"X-Telegram-Init-Data": make_init_data(TG_WORKER)})
    assert r.status_code == 403 and services.calls == []


@pytest.mark.parametrize("body", [
    {"lat": 39.1}, {"lon": -0.3}, {"lat": 39.1, "lon": None}, {"lat": 200, "lon": 0},
    {"lat": "inf", "lon": 0}, {"crop": "gold"}, {"note": "x" * 1001},
])
def test_bad_field_values_are_rejected(client, world, body):
    assert client.patch(world["url"], json=body,
                        headers=init_for(world["boss"])).status_code == 422


def test_saving_keeps_other_data_and_is_in_the_history(client, world):
    headers = init_for(world["boss"])
    client.patch(world["url"], json={"address": "Мой текст", "lat": None, "lon": None},
                 headers=headers)
    with SessionLocal() as db:
        db.query(AuditLog).delete()
        db.commit()
    r = client.patch(world["url"], json={
        **POINT, "place": "Pla de Corbera", "crop": "citrus", "note": " У колодца "},
                     headers=headers)
    assert r.status_code == 200, r.text
    assert (r.json()["address"], r.json()["note"]) == ("Мой текст", "У колодца")
    with SessionLocal() as db:
        fields = {a.field for a in db.query(AuditLog).filter_by(
            entity="locations", entity_id=world["loc"])}
    assert {"lat", "lon", "place", "crop", "note"} <= fields
    rows = client.get("/api/reports/changes", headers=headers).json()["items"]
    whats = [row["what"] for row in rows]
    # широта с долготой и место с культурой — по одной строке, а не по две
    assert sorted(whats) == ["Как проехать: Campo 3", "Место и культура: Campo 3",
                             "Точка на карте: Campo 3"]
    assert not any("citrus" in row["detail"] or "39.16" in row["detail"] for row in rows)


def test_every_crop_has_a_name_in_every_language():
    words = json.loads((ROOT / "webapp" / "i18n.json").read_text(encoding="utf-8"))
    for lang in ("ru", "uk", "es"):
        missing = sorted(k for k in geo.CROPS if "crop." + k not in words[lang])
        assert missing == [], (lang, missing)


@pytest.mark.parametrize("raw,shown", [
    ("PLA DE CORBERA, ALZIRA (VALENCIA)", "Pla de Corbera, Alzira (Valencia)"),
    ("LA PLANA, L'ALCUDIA (VALENCIA)", "La Plana, L'Alcudia (Valencia)"),
    ("EL PLA, ALCOY/ALCOI (ALICANTE)", "El Pla, Alcoy/Alcoi (Alicante)"),
])
def test_place_is_written_like_a_name(raw, shown):
    assert geo.title_place(raw) == shown


@pytest.mark.parametrize("ldt,shown", [
    ("Polígono 10 Parcela 20 PLA DE CORBERA. ALZIRA (VALENCIA)",
     "Pla de Corbera, Alzira (Valencia)"),
    ("PL POLIGONO 09 32 Polígono 9 Parcela 32 001600700YJ23H PLA DE CORBERA. ALZIRA (VALENCIA)",
     "Pla de Corbera, Alzira (Valencia)"),
    ("CL MAYOR 3 ALZIRA (VALENCIA)", "Cl Mayor 3 Alzira (Valencia)"),
])
def test_place_from_a_point_has_no_numbers_or_codes(ldt, shown):
    assert geo._ldt_place(ldt) == shown


def test_map_tiles_are_allowed_by_the_page_policy(client):
    policy = client.get("/app").headers["content-security-policy"]
    assert "img-src 'self' data: https://www.ign.es;" in policy
    assert "script-src 'self' https://telegram.org;" in policy
    for name in ("leaflet.js", "leaflet.css"):
        assert client.get("/app/static/vendor/leaflet/" + name).status_code == 200
