"""Голосовое «как проехать» (доска #55): запись, замена, удаление и кто может слушать."""
import io
import wave

import pytest

from app.db import SessionLocal
from app.models import Client, DayAssignment, FieldVoice, Location, Task, TaskAssignment, User
from app.services import voice
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TG_ANA, TG_BOB = 552001, 552002


def wav(seconds=2.0, rate=12000, channels=1, width=2, fill=0) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(channels)
        f.setsampwidth(width)
        f.setframerate(rate)
        f.writeframes(bytes([fill]) * (int(seconds * rate) * channels * width))
    return out.getvalue()


def _as(tg_id):
    return {"X-Telegram-Init-Data": make_init_data(tg_id)}


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    with SessionLocal() as db:
        client = Client(name="Antonio")
        ana = User(name="Ana", is_active=True, tg_id=TG_ANA)
        bob = User(name="Bob", is_active=True, tg_id=TG_BOB)
        db.add_all([client, ana, bob])
        db.flush()
        mine = Location(client_id=client.id, name="Campo 3")
        other = Location(client_id=client.id, name="Campo 4")
        job = Task(title="Recoger", client_id=client.id, status="active",
                   created_by=boss["id"], locations=[mine])
        db.add_all([other, job])
        db.flush()
        db.add(TaskAssignment(task_id=job.id, user_id=ana.id))
        db.add(DayAssignment(work_date=today_local(), user_id=ana.id, task_id=job.id,
                             created_by=boss["id"]))
        db.commit()
        return {"boss": boss, "client": client.id, "mine": mine.id, "other": other.id}


def _put(client, world, loc_id, data, headers=None):
    return client.put(f"/api/voice/{loc_id}", content=data, headers={
        "Content-Type": "audio/wav", **(headers or init_for(world["boss"]))})


def _field(client, world, loc_id):
    rows = client.get(f"/api/clients/{world['client']}/locations",
                      headers=init_for(world["boss"])).json()
    return next(row for row in rows if row["id"] == loc_id)


def test_1_record_listen_replace_and_delete(client, world):
    loc, boss = world["mine"], init_for(world["boss"])
    assert _field(client, world, loc)["voice"] is None
    first = _put(client, world, loc, wav(2))
    assert first.status_code == 200, first.text
    assert first.json()["seconds"] == 2
    # повтор после потерянного ответа — та же запись
    assert _put(client, world, loc, wav(2)).json() == first.json()
    second = _put(client, world, loc, wav(3, fill=1)).json()
    assert second["seconds"] == 3 and second["rev"] != first.json()["rev"]
    assert _field(client, world, loc)["voice"] == second
    heard = client.get(f"/api/voice/{loc}", headers=boss)
    assert heard.content == wav(3, fill=1) and heard.headers["content-type"] == "audio/wav"
    # пока смотрели прежнюю, записали новую: её не удаляем
    stale = client.delete(f"/api/voice/{loc}?rev={first.json()['rev']}", headers=boss)
    assert stale.status_code == 409 and stale.json()["detail"]
    assert client.delete(f"/api/voice/{loc}?rev={second['rev']}", headers=boss).status_code == 200
    assert client.delete(f"/api/voice/{loc}?rev={second['rev']}", headers=boss).status_code == 200
    assert client.get(f"/api/voice/{loc}", headers=boss).status_code == 404
    whats = [r["what"] for r in client.get("/api/reports/changes", headers=boss).json()["items"]]
    assert whats.count("Записал голосовое: Campo 3") == 2
    assert whats.count("Удалил голосовое: Campo 3") == 1


def test_2_worker_hears_only_the_fields_of_today(client, world):
    for loc in (world["mine"], world["other"]):
        assert _put(client, world, loc, wav(2)).status_code == 200
    job = client.get("/api/me/today", headers=_as(TG_ANA)).json()["tasks"][0]
    assert job["locations"][0]["voice"]["seconds"] == 2
    assert job["locations"][0]["id"] == world["mine"]
    assert client.get(f"/api/voice/{world['mine']}", headers=_as(TG_ANA)).content == wav(2)
    assert client.get(f"/api/voice/{world['other']}", headers=_as(TG_ANA)).status_code == 404
    assert client.get(f"/api/voice/{world['mine']}", headers=_as(TG_BOB)).status_code == 404
    assert client.get(f"/api/voice/{world['mine']}").status_code == 401


def test_3_worker_cannot_record_or_delete(client, world):
    loc = world["mine"]
    rev = _field(client, world, loc)["voice"]["rev"]
    assert _put(client, world, loc, wav(5), _as(TG_ANA)).status_code == 403
    assert client.delete(f"/api/voice/{loc}?rev={rev}", headers=_as(TG_ANA)).status_code == 403
    assert _field(client, world, loc)["voice"] == {"rev": rev, "seconds": 2}


@pytest.mark.parametrize("data,status", [
    (b"", 422), (b"not a sound" * 100, 422), (wav(2)[:-100], 422), (wav(0.4), 422),
    (wav(2, channels=2), 422), (wav(2, width=1), 422), (wav(2, rate=44100), 422),
    (wav(voice.MAX_SECONDS + 5), 413), (b"0" * (voice.MAX_BYTES + 1), 413),
], ids=["empty", "junk", "cut", "short", "stereo", "8bit", "44k", "long", "huge"])
def test_4_only_a_short_mono_wav_is_stored(client, world, data, status):
    before = _field(client, world, world["mine"])["voice"]
    r = _put(client, world, world["mine"], data)
    assert r.status_code == status and isinstance(r.json()["detail"], str), r.text
    assert _field(client, world, world["mine"])["voice"] == before


def test_5_no_field_and_deleted_field(client, world):
    assert _put(client, world, 999999, wav(2)).status_code == 404
    r = client.delete(f"/api/clients/{world['client']}/locations/{world['other']}",
                      headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        assert [v.location_id for v in db.query(FieldVoice)] == [world["mine"]]


def test_6_page_may_play_the_recording(client):
    assert "media-src 'self' blob:;" in client.get("/app").headers["content-security-policy"]
