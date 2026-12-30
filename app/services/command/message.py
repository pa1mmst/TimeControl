"""Объявление голосом (доска #82): «объяви всем …».

Ничего не шлёт и не записывает: называет, кому и что, а окно «Написать людям» показывает
получателей и переводы и отправляет после своей кнопки.
"""
from app.services.command import draft as d
from app.services.command import names
from app.services.command.plan import Planner, handles


@handles("announce")
def announce(p: Planner, c: d.Announce, i: int) -> None:
    # Вместе с записью часов или денег не разобрать: у них своё «Да», у объявления своё.
    if len([x for k, x in enumerate(p.draft.commands) if k not in p.skip]) > 1:
        raise p.stop("cmd_announce_alone")
    to = c.to or ("person" if c.person is not None else "job" if c.job is not None else None)
    task_id = p.one("job", c.job, i).ref if to == "job" else None
    user_id = p.one("person", c.person, i).ref if to == "person" else None
    p.message = {"to": to, "task_id": task_id, "user_id": user_id,
                 "text": _checked((c.text or "").strip(), p.phrase)}


def _checked(text: str, phrase: str) -> str:
    """Текст сообщения выписывает из фразы модель, а проверяет код: это должен быть конец
    сказанного слово в слово («объяви всем: …»), число словом можно записать цифрой. Иначе
    «в 7» могло бы стать «в 17», а «с 7 до 8» — «с 8 до 7»: тогда отдаём фразу как она
    сказана, лишнее руководитель уберёт сам."""
    said, written = _plain(phrase), _plain(text)
    cut = len(said) - len(written)
    same = cut >= 0 and all(w == s or w.isdigit() and names.digit(s) == str(int(w))
                            for s, w in zip(said[cut:], written, strict=True))
    # Перед куском стоит число — значит, кусок начали с середины («7:30» → «30»).
    if not text or same and not (cut and said[cut - 1].isdigit()):
        return text
    return phrase.strip()


def _plain(text: str) -> list[str]:
    return [w.replace("ё", "е") for w in names.words(text)]
