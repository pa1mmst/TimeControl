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
                 "text": _checked((c.text or "").strip(), p.phrase, _called(p, task_id, user_id),
                                  to == "job")}


# Что можно отрезать от начала фразы: обращение к приложению и «кому». Всё остальное —
# часть сообщения: без «не» приказ меняется на обратный.
# Приказ приложению в обращении один: в «скажи всем: передайте ключи» «передайте» — уже текст.
_ORDERS = frozenset("""
объяви объявите скажи скажите напиши напишите передай передайте сообщи сообщите отправь предупреди
оголоси оголосіть напишіть повідом повідомте надішли
anuncia di dile diles decid escribe escríbele escríbeles avisa avísale avísales manda
""".split())  # noqa: SIM905 — так список читается
_ADDRESS = frozenset("""
всем всех людям ребятам работникам рабочим что пожалуйста
всім усім хлопцям робітникам що будь ласка
a al todos todas que los las la el gente trabajadores por favor
""".split())  # noqa: SIM905
# Только когда пишут людям работы: «работы завтра не будет», «по одному не заходить» — текст.
_JOB_ADDRESS = frozenset("""
на для по бригаде бригады людей работе работы бригаді бригади роботі роботу de del cuadrilla trabajo
""".split())  # noqa: SIM905
# «7:30», «7,5», «12/03», «7-8»: знак между цифрами должен быть тот же, что в сказанном.
_COMPOUND = re.compile(r"\d+(?:[.:,/\-]\d+)+")
# Число словом — только само слово: «другое», «семян» — не числа.
_CARDINALS = {form: str(n) for n, forms in enumerate((
    "один одна одно одну uno una", "два две дві двух двох dos", "три трех трьох tres",
    "четыре четырех чотири чотирьох cuatro", "пять пяти п'ять п'яти cinco",
    "шесть шести шість шости seis", "семь семи сім сьоми siete",
    "восемь восьми вісім восьми ocho", "девять девяти дев'ять дев'яти nueve",
    "десять десяти diez"), start=1) for form in forms.split()}


def _checked(text: str, phrase: str, called: str, job: bool) -> str:
    """Текст сообщения выписывает из фразы модель, а проверяет код: это должен быть конец
    сказанного слово в слово, а отрезано только обращение («объяви всем: …»); число словом
    можно записать цифрой. Иначе «не приходите» могло бы стать «приходите», а «в 7» — «в 17»:
    тогда отдаём фразу как она сказана, лишнее руководитель уберёт сам."""
    said, written = _plain(phrase), _plain(text)
    cut = len(said) - len(written)
    same = cut >= 0 and all(w == s or w.isdigit() and _CARDINALS.get(s) == str(int(w))
                            for s, w in zip(said[cut:], written, strict=True))
    same = same and _COMPOUND.findall(text) == _COMPOUND.findall(phrase)
    if same:  # имя работы и человека в обращении — в любом падеже
        whom = {names._sound(w) for w in _plain(called)}
        allowed = _ORDERS | _ADDRESS | (_JOB_ADDRESS if job else set())
        same = (sum(w in _ORDERS for w in said[:cut]) <= 1
                and all(w in allowed or names._sound(w) in whom for w in said[:cut]))
    # Перед куском стоит число — значит, кусок начали с середины («7:30» → «30»).
    if not text or same and not (cut and said[cut - 1].isdigit()):
        return text
    return phrase.strip()


def _plain(text: str) -> list[str]:
    return [w.replace("ё", "е") for w in names.words(text)]


def _called(p: Planner, task_id: int | None, user_id: int | None) -> str:
    """Как зовут работу и человека, которым пишут: это тоже обращение, а не сообщение."""
    return " ".join(p.all(kind)[ref].name
                    for kind, ref in (("job", task_id), ("person", user_id)) if ref)
