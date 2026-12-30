"""Объявление голосом (доска #82): «объяви всем …».

Ничего не шлёт и не записывает: называет, кому и что, а окно «Написать людям» показывает
получателей и переводы и отправляет после своей кнопки.
"""
import re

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
    """Текст сообщения выписывает из фразы модель, а числа проверяет код: «в 7» не должно
    стать «в 17». Нашлось число, которого не говорили, — отдаём фразу как она сказана,
    лишнее руководитель уберёт сам."""
    said = [*re.findall(r"\d+", phrase), *filter(None, map(names.digit, names.words(phrase)))]
    heard = {int(n) for n in said}
    return text if all(int(n) in heard for n in re.findall(r"\d+", text)) else phrase.strip()
