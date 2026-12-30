"""Перевод текстов руководителя (доска #82): числа и названия остаются, платим один раз.

Модель здесь не настоящая: тест подменяет model.ask и видит, что ей ушло.
"""
import json
import re

import anthropic
import pytest

from app.db import Base, SessionLocal, engine
from app.errors import AppError
from app.models import Client, Location, Task, TaskStatus, Translation, User
from app.services import translate
from app.services.command import model
from tests.conftest import seed_manager


@pytest.fixture
def key(tmp_path, monkeypatch):
    """Ключ на месте: перевод включён."""
    (tmp_path / "anthropic.key").write_text("test-key\n", encoding="utf-8")
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    return tmp_path


class Model:
    """Отвечает на любом языке самой же фразой с метками: change портит ответ."""

    def __init__(self):
        self.asked, self.change = [], lambda lang, text: f"{lang}: {text}"

    def __call__(self, system, content, max_tokens=0):
        self.asked.append(content)
        langs = re.findall(r"\b(ru|uk|es) \(", content)
        text = content.split('"""\n')[1].split('\n"""')[0]
        return json.dumps({lang: self.change(lang, text) for lang in langs}, ensure_ascii=False)


@pytest.fixture
def fake(key, monkeypatch):
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    boss = seed_manager()
    with SessionLocal() as db:
        db.add_all([User(name="Иван Петренко"), User(name="Ahmed Benali"), User(name="Мария")])
        client_ = Client(name="Pedro Ruiz")
        db.add(client_)
        db.flush()
        place = Location(name="Huerta 3", client_id=client_.id)
        db.add(place)
        db.add(Task(title="Обрезка", client_id=client_.id, created_by=boss["id"],
                    status=TaskStatus.active, locations=[place]))
        db.commit()
    double = Model()
    monkeypatch.setattr(model, "ask", double)
    return double


def test_numbers_and_names_never_reach_the_model_and_come_back_unchanged(fake):
    text = ("Завтра в 7:30 на Huerta 3, Обрезка у Pedro Ruiz. Ивану и Марии взять 2,5 кг, "
            "звонить Ahmed Benali +34 600 123 456 или 611 222 333.")
    out = translate.translate(text)
    sent = fake.asked[0]
    for secret in ("7:30", "Huerta", "Обрезка", "Pedro", "Ивану", "Марии", "2,5", "Ahmed",
                   "Benali", "600", "611"):
        assert secret not in sent, secret
    assert set(out) == {"ru", "uk", "es"}
    assert out["es"] == f"es: {text}"  # всё на своих местах


@pytest.mark.parametrize(("name", "written", "word"), [
    ("Надя", "Надо выйти пораньше", None),
    ("Маша", "Машину загрузить", None),
    ("Света", "Светло уже с утра", None),
    ("Олег", "Олень на дороге", None),
    ("Оля Коваль", "Позвоните Оле", "Оле"),
    ("Павел", "Отдайте ключи Павлу", "Павлу"),
    ("Сергей", "Спросите Сергея", "Сергея"),
    ("Юрий Чорний", "Машина у Чорного", "Чорного"),
    ("Юрий Чорний", "Позовите Юрия", "Юрия"),
    ("Мая", "Мой участок, мою сам, той дорогой", None),
    ("Аглая", "Передайте Аглае", "Аглае"),
    ("Ігор Гнатюк", "Напишіть Ігорю", "Ігорю"),
    ("Лазар", "Ключи у Лазаря", "Лазаря"),
])
def test_names_are_hidden_in_any_case_and_ordinary_words_are_not(fake, name, written, word):
    with SessionLocal() as db:
        db.add(User(name=name))
        db.commit()
    masked, values = translate.mask(written)
    assert values == ([word] if word else []), masked


def test_a_number_right_after_a_field_number_is_hidden_whole(fake):
    for written in ("На Huerta 3,5 кг", "На Huerta 3-5"):
        masked, values = translate.mask(written)
        assert translate.unmask(masked, values) == written, (masked, values)
    assert translate.mask("На Huerta 3, 5 кг")[1] == ["Huerta 3", "5"]


def test_a_work_name_written_as_an_ordinary_word_is_translated(fake):
    translate.translate("сегодня обрезка веток")
    assert "обрезка веток" in fake.asked[0]


@pytest.mark.parametrize("spoil", [
    lambda t: t.replace("⟨1⟩", ""),            # потеряла метку
    lambda t: t + " ⟨1⟩",                      # удвоила
    lambda t: t.replace("⟨1⟩", "⟨5⟩"),         # подменила
    lambda t: t.replace("⟨1⟩", "8"),           # вписала своё число
    lambda t: t + " 9",                        # добавила число
    lambda t: "",
])
def test_broken_translation_is_not_used_and_not_remembered(fake, spoil):
    fake.change = lambda lang, t: spoil(t) if lang == "es" else f"{lang}: {t}"
    out = translate.translate("Завтра в 7 у канала")
    assert "es" not in out and out["uk"] == "uk: Завтра в 7 у канала"
    with SessionLocal() as db:
        assert translate.lookup(db, "Завтра в 7 у канала", "es") is None
    fake.change = lambda lang, t: f"{lang}: {t}"
    assert translate.translate("Завтра в 7 у канала")["es"] == "es: Завтра в 7 у канала"
    assert "uk (" not in fake.asked[-1]  # удачный перевод второй раз не заказываем


def test_the_same_text_is_paid_once(fake):
    first = translate.translate("Возьмите перчатки")
    assert translate.translate("Возьмите перчатки", ["es"]) == {"es": first["es"]}
    assert translate.translate("  Возьмите перчатки  ") == first
    assert len(fake.asked) == 1


@pytest.mark.parametrize("answer", ["", "не понимаю", "[1]", '{"es": 5}'])
def test_an_answer_that_is_not_a_translation_gives_nothing(fake, monkeypatch, answer):
    monkeypatch.setattr(model, "ask", lambda *a, **k: answer)
    assert translate.translate("Возьмите перчатки") == {}


def test_model_failure_is_reported_and_no_key_means_no_call(fake, monkeypatch, tmp_path):
    def broken(**kw):
        raise anthropic.AnthropicError("сеть")
    monkeypatch.undo()  # настоящий model.ask, но без сети
    (tmp_path / "anthropic.key").write_text("test-key\n", encoding="utf-8")
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    monkeypatch.setattr(anthropic, "Anthropic", broken)
    with pytest.raises(AppError):
        translate.translate("Возьмите перчатки")
    (tmp_path / "anthropic.key").unlink()
    assert translate.translate("Возьмите перчатки") == {}
    with SessionLocal() as db:
        assert db.query(Translation).count() == 0


@pytest.mark.parametrize(("stored", "typed"), [
    ("Семён", "Семен"), ("Пётр Орлов", "Петр Орлов"), ("Мар'яна", "Мар’яна"), ("Ёлкин", "Елкину"),
])
def test_names_are_hidden_however_they_are_spelt(fake, stored, typed):
    with SessionLocal() as db:
        db.add(User(name=stored))
        db.commit()
    masked, values = translate.mask(f"{typed} принесёт ключи")
    assert masked == "⟨1⟩ принесёт ключи" and values == [typed]


def test_numbers_may_not_change_places(fake):
    assert translate.unmask("с ⟨2⟩ до ⟨1⟩", ["7", "8"]) is None
    # Имя переставить можно.
    assert translate.unmask("⟨2⟩, в ⟨1⟩", ["7", "Мария"]) == "Мария, в 7"
    # Два имени местами не меняются: иначе «Петру 2, Ивану 3» отдаст Ивану два.
    assert translate.unmask("⟨3⟩ ⟨2⟩, ⟨1⟩ ⟨4⟩", ["Петр", "2", "Иван", "3"]) is None


@pytest.mark.parametrize(("said", "values"), [
    ("завтра в семь у канала", ["7"]),
    ("работаем с семи до восьми", ["7", "8"]),
    ("возьмите двадцать пять ящиков", ["25"]),
    ("сто двадцать пять вёдер и двести", ["125", "200"]),
    ("семь восемь человек", ["7", "8"]),
    ("два-три человека", ["2", "3"]),
    ("в пять сорок", ["5", "40"]),
    ("завтра о сьомій, взяти п’ять відер", ["5"]),
    ("mañana a las siete, treinta y cinco cajas", ["7", "35"]),
    ("teléfono seis uno dos", ["6", "1", "2"]),
    ("один из вас, una caja, двадцать один ящик", ["21"]),
    ("без двадцати восемь у ворот", []),         # 7:40, а не 28; в переводе числа меняются местами
    ("семья, пятница, стол, сорока, трижды", []),
    ("на Поле Три в семь", ["Поле Три", "7"]),   # название из базы остаётся как есть
])
def test_numbers_written_as_words_are_checked_too(fake, said, values):
    with SessionLocal() as db:
        db.add(Location(name="Поле Три", client_id=db.query(Client).first().id))
        db.commit()
    assert translate.mask(said)[1] == values


def test_a_spoken_hour_comes_back_as_the_same_hour(fake):
    fake.change = lambda lang, t: t if lang == "ru" else f"{lang}: {t}"
    out = translate.translate("Завтра в семь у канала")
    assert "семь" not in fake.asked[0]
    assert out == {"ru": "Завтра в семь у канала", "uk": "uk: Завтра в 7 у канала",
                   "es": "es: Завтра в 7 у канала"}
    fake.change = lambda lang, t: t.replace("⟨1⟩", "ocho")  # модель подменила час словом
    assert translate.translate("Приходите в девять") == {}
