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
    # «Сколько я должен Ахмеду и напиши ему…»: окно объявления закрыло бы ответ на вопрос.
    if p.draft.answer and not _ORDERS.intersection(names.words(p.phrase)[:2]):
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
# После них сообщение начинается и без запятой: «объяви всем что …».
_LINK = frozenset("что пожалуйста що будь ласка que por favor".split())  # noqa: SIM905
# «объявление на воротах не срывать» — тут это предмет, а не обращение: нужна запятая.
_NOTICES = frozenset("объявление сообщение оголошення повідомлення anuncio aviso mensaje".split())  # noqa: SIM905
_ADDRESS = frozenset("""
всем всех людям ребятам работникам рабочим
всім усім хлопцям робітникам
a al todos todas los las la el gente trabajadores un
""".split()) | _LINK | _NOTICES  # noqa: SIM905
# До имени это «кому», внутри имени («Recogida de naranjas») — часть имени.
_PREPOSITIONS = frozenset("на для по a de del".split())  # noqa: SIM905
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
    same = same and _addressed(said[:cut], _plain(called), job, cut in names.breaks(phrase))
    return text if same or not text else phrase.strip()


def _addressed(head: list[str], name: list[str], job: bool, stop: bool) -> bool:
    """Всё отрезанное — обращение: приказ, «кому» и имя работы или человека в любом падеже.
    Имя сказано подряд и один раз, после него «на», «по», «работы» — уже текст.

    Где обращение кончается, не всегда понятно («на сборе мандарины не трогать» при работе
    «Сбор мандаринов», «на поле три ящика не брать»). Тогда после отрезанного нужна запятая
    или двоеточие (stop) — или «что»."""
    free = list(name)
    named = closed = unsure = False
    orders = 0
    for word in head:
        hit = None
        if not closed and (named or word not in _PREPOSITIONS):
            hit = next((n for n in free if _same(n, word)), None)
        if hit:
            free.remove(hit)
            named = True
            unsure = unsure or names._sound(hit) != names._sound(word)
            continue
        closed = named
        if word in _ORDERS:
            orders += 1
        elif word in _ADDRESS or job and not named and word in _JOB_ADDRESS:
            unsure = unsure or named and word not in _LINK
        else:
            return False
    # «на», «по», «работы» без имени работы — не обращение, а начало сообщения.
    if orders > 1 or not named and any(w in _JOB_ADDRESS for w in head):
        return False
    unsure = unsure or bool(_NOTICES.intersection(head)) or any(
        w.isdigit() or w in _CARDINALS for w in head[-1:])
    return not unsure or stop or head[-1] in _LINK


def _same(name: str, word: str) -> bool:
    """Слово из названия. «На третьем поле» — это «Поле 3»; похожее на номер слово («семена»)
    звучит не как цифра, и `_addressed` отрежет его только перед запятой."""
    if name.isdigit():
        return names.digit(word) == str(int(name))
    return names._alike(name, word) > 0


def _plain(text: str) -> list[str]:
    return [w.replace("ё", "е") for w in names.words(text)]


def _called(p: Planner, task_id: int | None, user_id: int | None) -> str:
    """Как зовут работу и человека, которым пишут: это тоже обращение, а не сообщение."""
    return " ".join(p.all(kind)[ref].name
                    for kind, ref in (("job", task_id), ("person", user_id)) if ref)
