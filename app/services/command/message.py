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
сделай сделайте оголоси оголосіть напишіть повідом повідомте надішли зроби зробіть
anuncia di dile diles decid escribe escríbele escríbeles avisa avísale avísales manda haz
""".split())  # noqa: SIM905 — так список читается
_ADDRESS = frozenset("""
всем всех людям ребятам работникам рабочим объявление сообщение
всім усім хлопцям робітникам оголошення повідомлення
a al todos todas los las la el gente trabajadores un anuncio aviso mensaje
""".split())  # noqa: SIM905
# Эти слова стоят и после имени: «скажи Хуану, что …», «на сборе, пожалуйста».
_LINK = frozenset("что пожалуйста що будь ласка que por favor".split())  # noqa: SIM905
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
    same = same and _addressed(said[:cut], _plain(called), job)
    # «на поле 3, берите»: номер из названия отрезан вместе с обращением, только если после
    # него запятая или двоеточие — иначе это может быть «3 ящика».
    if not text or same and not (cut and said[cut - 1].isdigit() and cut not in names.breaks(phrase)):
        return text
    return phrase.strip()


def _addressed(head: list[str], name: list[str], job: bool) -> bool:
    """Всё отрезанное — обращение: приказ, «кому» и имя работы или человека в любом падеже.
    Имя сказано подряд и один раз, после него только приказ и «что»: в «людям на поливе полив
    отменяется» и «на сборе: по одному не заходить» дальше уже текст."""
    free = list(name)
    named = closed = False
    orders = 0
    for word in head:
        hit = None if closed else next((n for n in free if names._alike(n, word)), None)
        if hit:
            free.remove(hit)
            named = True
            continue
        closed = named
        if word in _ORDERS:
            orders += 1
        elif not (word in _LINK
                  or not named and (word in _ADDRESS or job and word in _JOB_ADDRESS)):
            return False
    # «на», «по», «работы» без имени работы — не обращение, а начало сообщения.
    return orders <= 1 and (named or not any(w in _JOB_ADDRESS for w in head))


def _plain(text: str) -> list[str]:
    return [w.replace("ё", "е") for w in names.words(text)]


def _called(p: Planner, task_id: int | None, user_id: int | None) -> str:
    """Как зовут работу и человека, которым пишут: это тоже обращение, а не сообщение."""
    return " ".join(p.all(kind)[ref].name
                    for kind, ref in (("job", task_id), ("person", user_id)) if ref)
