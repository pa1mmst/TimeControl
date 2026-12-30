"""Единый словарь (ТЗ 11.11.2026, этап 1, п. 4.1): в интерфейсе и в боте нет старых слов.

Проверяются русские тексты, которые реально видит пользователь:
- значения ключей словаря Mini App (webapp/i18n.json), которые код (webapp/src/*.js,
  index.html) запрашивает литералом t('...'), через data-i18n или динамическим префиксом;
- видимый текст index.html;
- тексты бота app/i18n/ru.json.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = "".join(p.read_text(encoding="utf-8")
              for p in sorted((ROOT / "webapp" / "src").glob("*.js")))
INDEX = (ROOT / "webapp" / "index.html").read_text(encoding="utf-8")
APP_RU = json.loads((ROOT / "webapp" / "i18n.json").read_text(encoding="utf-8"))["ru"]
BOT_RU = json.loads((ROOT / "app" / "i18n" / "ru.json").read_text(encoding="utf-8"))

# Старое слово -> каким должно быть (для сообщения об ошибке).
OLD_TERMS = {
    r"[Сс]отрудник": "Люди (список), роль: Работник",
    r"\bКоманд(а|е|у|ы|ой)\b": "Люди",
    r"[Нн]ачислен": "Заработано",
    r"\bФОТ\b": "Заработано / К выплате",
    r"[Мм]не причитается": "К выплате",
    r"[Вв]вести часы": "Записать часы",
    r"[Бб]ез часов": "Не отметился",
    r"[Сс]егодня не отмечено": "Сегодня часов нет",
    r"[Мм]атриц": "Часы по дням",
    r"[Пп]редпросмотр": "Проверить расчёт",
    r"[Зз]акрыть период": "Закрыть расчёт",
    r"[Уу]чётчик": "роли нет (решение владельца 15.11.2026)",
    r"[Сс]водк": "Деньги / Отчёты",
    r"[Уу]част(ок|к)": "Поле (владелец, доска #19)",
    r"[Лл]окаци": "Поле (владелец, доска #19)",
    r"[Зз]адани": "Работа (доска #75)",
    r"\b[Оо]тда(л|ть|но|нн|ны|ва)": "Выплатить (владелец, доска #75: «отдали» — не по-русски)",
}

# То же для украинского и испанского (доска #19: «Поле» — uk «поле», es «campo»).
OLD_TERMS_OTHER = {
    "uk": {r"[Дд]ілянк": "поле", r"[Лл]окаці": "поле", r"[Зз]авдан": "робота", r"[Вв]ідда(л|т|н|в)": "виплатити",
           r"\bКоманд(а|і|у|и|ою)\b": "Люди"},
    "es": {r"[Pp]arcela": "campo", r"[Uu]bicaci": "campo", r"\b[Tt]areas?\b": "trabajo", r"\bEquipo\b": "Personas"},
}


def _used_ru_texts() -> dict[str, str]:
    used = set(re.findall(r"\bt\('([A-Za-z0-9_.]+)'", SRC))
    used |= set(re.findall(r'data-i18n(?:-placeholder|-label)?="([A-Za-z0-9_.]+)"', SRC + INDEX))
    dynamic_prefixes = set(re.findall(r"\bt\('([A-Za-z0-9_]+\.)'\s*\+", SRC))
    texts = {k: v for k, v in APP_RU.items()
             if k in used or any(k.startswith(p) for p in dynamic_prefixes)}
    assert texts, "не найдено ни одного используемого ключа — сломан разбор исходников"
    return texts


def _visible_html_text() -> str:
    s = re.sub(r"<!--.*?-->", " ", INDEX, flags=re.DOTALL)
    s = re.sub(r"<(script|style)\b.*?</\1>", " ", s, flags=re.DOTALL)
    return re.sub(r"<[^>]+>", " ", s)


def _hits(texts: dict[str, str]) -> list[str]:
    out = []
    for key, text in texts.items():
        for pattern, should in OLD_TERMS.items():
            if re.search(pattern, text):
                out.append(f"{key}: «{text}» — нужно: {should}")
    return out


def test_app_dictionary_uses_new_terms():
    assert _hits(_used_ru_texts()) == []


def test_index_html_uses_new_terms():
    assert _hits({"index.html": _visible_html_text()}) == []


def test_bot_texts_use_new_terms():
    assert _hits(BOT_RU) == []


def test_field_word_in_uk_and_es():
    """«Участок» / «локация» стали «Поле» во всех языках: и в Mini App, и в боте."""
    app_all = json.loads((ROOT / "webapp" / "i18n.json").read_text(encoding="utf-8"))
    used = _used_ru_texts().keys()
    out = []
    for lang, terms in OLD_TERMS_OTHER.items():
        bot = json.loads((ROOT / "app" / "i18n" / f"{lang}.json").read_text(encoding="utf-8"))
        texts = {f"app {k}": v for k, v in app_all[lang].items() if k in used}
        texts.update({f"bot {k}": v for k, v in bot.items()})
        for key, text in texts.items():
            for pattern, should in terms.items():
                if re.search(pattern, text):
                    out.append(f"{lang} {key}: «{text}» — нужно: {should}")
    assert out == []
