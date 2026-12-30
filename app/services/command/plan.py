"""Из предложенного моделью — то, что увидит человек перед «Да» (доска #78).

Ничего не записывает. Для каждой команды — либо вопрос (имя или число не ясны: угадывать
нельзя), либо шаг: что изменится, «было → станет», почему что-то нельзя, и запросы, которые
приложение отправит после «Да». Запросы — те же, что у ручного ввода: права, границы, повторы
и журнал проверяют они, а здесь проверки заранее, чтобы человек узнал об отказе до «Да».

Номер новой записи ещё неизвестен: в запросе вместо него «$c0», приложение подставит то, что
вернул запрос с save. Обработчики команд — work, people, money, things.
"""
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from difflib import SequenceMatcher
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.bot.i18n import fmt_money, t_plain
from app.errors import AppError
from app.models import (
    Client,
    InventoryHolding,
    InventoryItem,
    Location,
    Task,
    TaskStatus,
    User,
)
from app.services import day as day_service
from app.services import payroll
from app.services.command import draft as d
from app.services.command import names
from app.services.command.prompt import known_jobs
from app.services.ended import left_days
from app.tz import today_local

MAX_TEXT = 1000
NAME = re.compile(r"(?<=[\w,;:] )(?!Telegram|WhatsApp)[A-ZÁÉÍÓÚÑА-ЯЁІЇЄҐ][^\W\d_]{2,}")
# «Всем, кто вчера работал»: людей назвали не именами, и найти их модель должна была сама.
# «Все» — только с запятой («все, у кого…»): «выплати Кариму все» — это «всё».
GROUP = re.compile(
    r"\b(?:всем|всех|все(?=,? (?:кто|у кого|кому))|каждо\w*|тем|тех|тому|той|кто|кого|кому|остальн\w*|обоим|обеим|"
    r"сам(?:ому|ой|ого)|люд\w*|ребят\w*|рабоч\w*|работник\w*|работавш\w*|бригад\w*|"
    r"усі|всі|усім|всім|усіх|всіх|кожн\w*|тим|тих|тій|хто|кого|решт\w*|інш\w*|обом|робітник\w*|працівник\w*|"
    r"tod[oa]s|cada|quien\w*|(?:al?|los|las|el|la) que|demás|rest[oa]\w*|otr[oa]s|ambos|gente|trabajador\w*|equipo|"
    r"cuadrilla)\b", re.IGNORECASE)
# «Отмени последний аванс»: запись назвали не именем.
RECORD = re.compile(r"\b(?:последн|вчера|сегодня|недел|останн|вчора|учора|сьогодн|тижн|últim|ayer|hoy|seman)",
                    re.IGNORECASE)
# «Кроме Ахмеда», «с Ахмедом», «на Рождество», «в Валенсии»: это не тот, кому.
NOT_TO = re.compile(
    r"\b(?i:кроме|крім|окрім|excepto|salvo|menos)\b[^,.;:!?]*|"
    r"\b(?i:с|со|без|у|на|в|во|через|за|от|з|із|зі|від|con|sin|en|por|desde|del?)\s+\w+"
    r"(?:\s+[A-ZÁÉÍÓÚÑА-ЯЁІЇЄҐ]\w+)*")
MONEY = ("advance", "pay", "cancel_money")
SURE = 0.8  # похожесть, с которой слово и с маленькой буквы — точно имя: «юсафу» — Youssef
MAX_NAME = 100  # длиннее — не имя: сравнивать по звуку незачем


def same_text(a: str, b: str) -> bool:
    return day_service.title_key(a) == day_service.title_key(b)


class Stop(Exception):
    """Команду записать нельзя; текст — причина для человека."""


class Wait(Exception):
    """Сначала ответ человека: вопрос уже добавлен."""


@dataclass(frozen=True)
class Thing:
    """Человек, работа, предмет, заказчик или поле: из базы (row) или новое из этой фразы."""
    ref: int | str          # id или «$c0»
    name: str
    sub: str = ""
    row: Any = None
    owner: "Thing | None" = None  # у нового поля — его заказчик

    @property
    def new(self) -> bool:
        return self.row is None


@dataclass
class Step:
    cmd: int | str  # что убирает кнопка «Убрать»: команду или одну из её работ («0.7»)
    type: str
    title: str
    sub: str = ""
    job: str = ""  # название работы: рядом с ним приложение рисует её значок
    rows: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    stop: str | None = None
    calls: list[dict] = field(default_factory=list)
    gone: bool = False  # удаляет насовсем: приложение покажет это крупно и спросит «Удалить?»

    def at(self, job: Thing) -> None:
        self.job, self.sub = job.name, job.sub

    def row(self, name: str, value: str = "", *, was: str = "", note: str = "",
            big: bool = False, off: bool = False) -> None:
        """off — этой строки записано не будет; причина в note."""
        self.rows.append({"name": name, "value": value, "was": was, "note": note,
                          "big": big, "off": off})

    def call(self, method: str, path: str, body: dict | None = None, *,
             save: str | None = None, field_: str = "id", who: str = "") -> None:
        """who — о ком запрос: если часть не запишется, приложение назовёт, кто именно."""
        call: dict = {"method": method, "path": path, "body": body, "who": who}
        if save:
            call["save"] = {"as": save, "field": field_}
        self.calls.append(call)


Handler = Callable[["Planner", Any, int], None]
HANDLERS: dict[str, Handler] = {}
# Новое создаётся первым: на него ссылаются остальные команды той же фразы.
FIRST = ("client_new", "field_new", "person_new", "item_new")


def handles(kind: str):
    def add(fn: Handler) -> Handler:
        HANDLERS[kind] = fn
        return fn
    return add


# О ком команда бывает и после того, как человек ушёл.
GONE_TOO = ("pay", "cancel_money", "hours", "recalc_zero", "mark_paid", "return", "write_off",
            "person_back")
# Кого или что эти команды стирают или отключают, должно быть названо словами: «нашла в записях» мало.
SAID_ONLY = ("job_delete", "field_delete", "voice_delete", "item_delete", "person_off", "telegram_off",
             "invite_cancel")
# Экран → чей номер ему нужен.
SCREEN_OF = {"job": "job", "person": "person", "invite": "person", "payments": "person",
             "client": "client", "client_report": "client", "item": "item"}


def name_of(db: Session, kind: str, ref: int) -> str | None:
    model = {"person": User, "job": Task, "item": InventoryItem, "client": Client,
             "field": Location}[kind]
    row = db.get(model, ref)
    if row is None or getattr(row, "deleted_at", None) is not None:
        return None
    return row.title if kind == "job" else row.name


class Planner:
    def __init__(self, db: Session, actor: User, draft: d.Draft, *, text: str, key: str,
                 answers: dict[str, Any], skip: Iterable[int | str] = ()):
        self.db, self.actor, self.lang = db, actor, actor.lang
        self.draft, self.answers, self.skip = draft, answers, set(skip)
        self.phrase = text
        self.key = key                      # ключ фразы: из него ключи отправки
        self.said = names.words(text, lower=False)
        self.meant: set[int] = set()  # кого человек выбрал в ответах
        self.heard = names.words(text)
        self.stops = names.breaks(text)
        self.today = today_local()
        self.steps: list[Step] = []
        self.questions: list[dict] = []
        self.made: dict[int, tuple[str, Thing]] = {}  # номер новой записи -> (вид, что это)
        self.unknown = {u.ref: u for u in draft.unknown}
        self.lists: dict[str, dict[int, Thing]] = {}
        self.boards: dict[date, dict] = {}
        self.placed: list[tuple[date, int | str, Thing]] = []  # расставлены этой же фразой
        self.copied: set[tuple[date, int | str, int | str]] = set()  # из них — «те же, что вчера»
        self.hours: dict[tuple[date, int | str], dict[int | str, Decimal]] = {}
        self.stock: dict[tuple[int | str, int | str | None], int] = {}
        self.removed: set[tuple[date, int | str, int | str]] = set()  # сняты этой же фразой
        self.money: set[int | str] = set()  # у кого эта фраза меняет счёт
        self.lost: dict[int, str] = {}      # новое, которое завести нельзя: номер -> имя
        self.without: list[str] = []        # кого из-за этого в команде не будет
        self._left_rows: list[Thing] | None = None
        self.gone: dict[int, Thing] = {}    # кто больше не работает, но для этой команды годится
        self.looked_up = False              # в команде есть те, кого выбрали по записям
        self.message: dict | None = None    # объявление: открыть окно «Написать людям» (#82)

    # ---------- итог ----------

    def run(self) -> dict:
        def turn(i: int) -> tuple[int, float]:
            c = self.draft.commands[i]
            if c.type in FIRST:
                return FIRST.index(c.type), i
            # «Без Ахмеда, а остальные те же»: сначала поставить всех, потом снять. Но если до «тех же»
            # этим людям пишут часы там же или ставят их обратно, порядок остаётся, как сказано.
            after, job, busy = i, self.job_ref(i), set()
            job = None if job is not None and job < 0 and any(
                x.type == "repeat" for x in self.draft.commands) else job
            if c.type == "unassign" and not c.everyone:
                for k, x in enumerate(self.draft.commands[i + 1:], i + 1):
                    if k in self.skip or x.type not in ("hours", "assign", "repeat") \
                            or (x.day or self.today) != (c.day or self.today):
                        continue
                    there = self.job_ref(k)
                    if x.type == "repeat" and there is not None and there < 0:
                        there = None  # какая это работа, ещё не ясно: может быть и та же
                    if x.type == "repeat":
                        if (there is None or there not in busy) and (
                                job == there or None in (job, there)):
                            after = k + 0.5
                    elif self._who(c.people) & self._who(x.people) or x.everyone \
                            and not self._who(c.people) <= self._who(x.but):
                        if x.type == "hours" and there is None or x.type == "assign" and job == there:
                            break
                        if x.type == "hours":
                            busy.add(there)
            return len(FIRST), after

        # Вопрос о тёзках раньше остального: после ответа модель спросят заново, и всё сказанное
        # про команды пришлось бы отвечать второй раз.
        self._asked_about()
        if self.questions:
            return {"status": "ask", "questions": self.questions, "steps": [], "resend": True}
        order = sorted(range(len(self.draft.commands)), key=turn)
        for i in order:
            c = self.draft.commands[i]
            if i in self.skip:
                continue
            before = len(self.steps)
            self.without = []
            self.looked_up = False
            self.gone = {}
            try:
                self.gone = self._gone_for(c)
                HANDLERS[c.type](self, c, i)
                if self.without and len(self.steps) > before:
                    self.steps[before].notes.append(
                        self.t("cmd_note_without", names=", ".join(self.without)))
                if self.looked_up and len(self.steps) > before:
                    self.steps[before].notes.append(self.t("cmd_note_found"))
            except Wait:
                del self.steps[before:]
            except (Stop, AppError) as why:
                del self.steps[before:]
                text = why.render(self.lang) if isinstance(why, AppError) else str(why)
                self.steps.append(Step(i, c.type, self.t(f"cmd_do_{c.type}"), stop=text))
                if c.type in FIRST and c.ref not in self.made:
                    self.lost[c.ref] = c.name or ""
        self.gone = {x.ref: x for x in self._left() if x.ref in self.meant}
        if self.questions:
            return {"status": "ask", "questions": self.questions, "steps": [], "resend": False}
        if self.message:  # здесь ничего не пишется: людям шлёт окно «Написать людям»
            return {"status": "announce", "questions": [], "steps": [], "announce": self.message}
        status = "check" if any(s.calls for s in self.steps) else "nothing" if self.steps \
            else "answer" if self.draft.answer else "unclear"
        extra = self._unheeded() if self.steps else ""
        return {"status": status, "open": self._open(), "questions": [], "steps": [vars(s) for s in self.steps],
                "warn": self.t("cmd_note_heard", heard=extra) if extra else ""}

    def _asked_about(self) -> None:
        """В вопросе имя подходит двоим — спросить, о ком он, а не отвечать про другого.

        Отвечает на него модель: после «кто это?» её спрашивают снова (resend).
        """
        answer = self.draft.answer
        for u in self.draft.unknown:
            if u.ref in self._mentioned(u.kind) or self.draft.sure.get(u.kind):
                continue  # о ней спросит её команда, или человек уже выбрал
            if u.options or answer is None and not self.draft.commands:
                try:
                    self.one(u.kind, u.ref, -1)
                except (Wait, Stop):
                    continue
        if answer is None or self.questions:
            return
        self.gone = {x.ref: x for x in self._left()}
        for kind in ("person", "client"):
            named = {a.id for a in answer.about if a.kind == kind}
            meant = named | self._mentioned(kind)
            scores = self._scores(kind, self.heard)
            for ref in named & set(scores) - set(self.draft.sure.get(kind, ())):
                if not scores[ref]:
                    continue  # этого имени во фразе нет: его нашла модель («кому больше всех?»)
                doubt = [o for o in names.rivals(ref, scores) or [] if o not in meant
                         and not self._told_apart(kind, ref, o, self.heard)
                         # Тёзка, который больше не работает, — только если его слышно полнее.
                         and (o not in self.gone or ref in self.gone
                              or scores[o] > scores[ref] + names.MARGIN)]
                if doubt:
                    try:
                        self.choose(f"s.{kind}.{ref}", -1, kind, self.t(f"cmd_q_{kind}"),
                                    [ref, *doubt])
                    except Wait:
                        return

    def _open(self) -> dict | None:
        """Экран под ответом: только существующий и с номером, если он без него не открывается."""
        a = self.draft.answer
        o = a and (a.open or self._open_about(a))
        if not o:
            return None
        out = {"screen": o.screen, "id": o.id, "name": "", "day": o.day and o.day.isoformat(),
               "until": o.until and o.until.isoformat()}
        if o.screen in ("today", "day") and o.day:
            # Прошлый день — его окном; сегодня и то, что впереди, видно на самом «Сегодня».
            out["screen"] = "day" if o.day < self.today else "today"
        elif o.screen in ("money", "person") and o.day:
            # Экраны открываются на неделе, а не на дне; текущая — как обычно, без номера.
            ws = payroll.get_week_start(self.db)
            week = payroll.week_start_of(o.day, ws)
            out["day"] = week.isoformat() if week < payroll.week_start_of(self.today, ws) else None
        kind = SCREEN_OF.get(o.screen)
        if o.id is not None and o.id < 0:  # «заведи Карима и пригласи»: номер появится после «Да»
            made = self.made.get(o.id)
            if not made or made[0] != kind or not self.steps:
                return None
            return out | {"id": made[1].ref, "name": made[1].name}
        if kind:
            name = None if o.id is None else name_of(self.db, kind, o.id)
            if name is None and o.screen != "payments":
                return None
            out["name"] = name or ""
        return out if out["screen"] != "day" or o.day else None

    def _open_about(self, answer: d.Answer) -> d.Open | None:
        """Экран модель не назвала, а спросили об одном человеке, работе или вещи — открыть их."""
        if len(answer.about) != 1 or answer.about[0].kind not in SCREEN_OF:
            return None
        return d.Open(screen=answer.about[0].kind, id=answer.about[0].id)

    # ---------- тексты ----------

    def t(self, key: str, **params) -> str:
        return t_plain(self.lang, key, **params)

    def euro(self, amount: Decimal) -> str:
        return fmt_money(self.lang, amount)

    def stop(self, key: str, **params) -> Stop:
        return Stop(self.t(key, **params))

    def day_name(self, day: date) -> str:
        near = {0: "cmd_today", -1: "cmd_yesterday", 1: "cmd_tomorrow"}.get(
            (day - self.today).days)
        return self.t(near, d=day) if near else self.t("cmd_day", d=day, year=day.year) \
            if day.year != self.today.year else self.t("cmd_date", d=day)

    def step(self, i: int, sub: str = "", job: Thing | None = None) -> Step:
        kind = self.draft.commands[i].type
        s = Step(i, kind, self.t(f"cmd_do_{kind}"), sub)
        if job is not None:
            s.at(job)
        self.steps.append(s)
        return s

    def sent(self, i: int, *more) -> str:
        """Ключ отправки: тот же при повторном «Да», другой у каждой записи."""
        return "-".join([self.key, str(i), *map(str, more)])[:64]

    # ---------- вопросы ----------

    def ask(self, qid: str, i: int, kind: str, text: str, **more) -> Wait:
        asked = next((q for q in self.questions if q["id"] == qid), None)
        if asked is None:
            self.questions.append({"id": qid, "cmd": i, "kind": kind, "text": text, **more})
        elif kind == "one":
            # Об одном и том же спросили две команды, и второй годится ещё кто-то: предложить и его.
            old, n, first = asked["options"], asked["likely"], more["likely"]
            ids = {o["id"] for o in old}
            near, far = ([o for o in part if o["id"] not in ids]
                         for part in (more["options"][:first], more["options"][first:]))
            asked.update(options=old[:n] + near + old[n:] + far, likely=n + len(near))
        return Wait()

    def _options(self, found: Iterable[Thing]) -> list[dict]:
        return [{"id": x.ref, "label": x.name, "sub": x.sub} for x in found]

    def choose(self, qid: str, i: int, kind: str, text: str, likely: Iterable[int] = (),
               among: Iterable[Thing] | None = None, multi: bool = False):
        """Ответ человека из списка; likely — кого показать первыми. Нет ответа — спросить."""
        pool = {x.ref: x for x in (self.all(kind).values() if among is None else among)}
        got = self.answers.get(qid)
        if multi and isinstance(got, list) and got and all(g in pool for g in got):
            found = [pool[g] for g in dict.fromkeys(got)]
        elif not multi and isinstance(got, int | str) and got in pool:
            found = pool[got]
        else:
            found = None
        if found is not None:
            if kind == "person":
                self.meant |= {x.ref for x in (found if multi else [found])}
            return found
        if not pool:
            raise self.stop(f"cmd_no_{kind}")
        first = [pool[x] for x in likely if x in pool]
        rest = [x for x in pool.values() if x not in first]
        raise self.ask(qid, i, "many" if multi else "one", text, of=kind,
                       options=self._options(first + rest), likely=len(first))

    def number(self, i: int, name: str, value: Decimal | int | None, text: str, *,
               unit: str = "", zero: bool = False, whole: bool = False,
               about: Iterable[Thing] = ()) -> Decimal:
        """Число из фразы, а не сказали или не расслышали — из ответа. about — о ком вопрос."""
        qid = f"c{i}.{name}"
        if qid in self.answers:
            try:
                value = Decimal(str(self.answers[qid]).replace(",", ".").strip())
                bad = (not value.is_finite() or value < 0 or value != round(value, 2)
                       or (whole and value != int(value)))
            except InvalidOperation:
                bad = True
            value = None if bad else value
        if value is None or (not value and not zero):
            raise self.ask(qid, i, "number", text, unit=unit, whole=whole,
                           about=", ".join(x.name for x in about))
        return Decimal(value)

    def text(self, i: int, name: str, value: str | None, question: str,
             options: Iterable[str] = (), phone: bool = False) -> str:
        qid = f"c{i}.{name}"
        got = self.answers.get(qid)
        value = " ".join((got if isinstance(got, str) else value or "").split())[:MAX_TEXT]
        if not value:
            raise self.ask(qid, i, "phone" if phone else "text", question,
                           options=[{"id": o, "label": o, "sub": ""} for o in options])
        return value

    # ---------- списки ----------

    def all(self, kind: str) -> dict[int, Thing]:
        if kind not in self.lists:
            self.lists[kind] = {x.ref: x for x in getattr(self, f"_all_{kind}")()}
        if kind == "person" and self.gone:
            return self.lists[kind] | self.gone
        return self.lists[kind]

    def _left(self) -> list[Thing]:
        """Кто больше не работает. В списках модели их нет: услышит имя сам этот код."""
        if self._left_rows is None:
            users = self.db.scalars(select(User).where(User.is_active.is_(False)))
            self._left_rows = [Thing(u.id, u.name, self.t("cmd_note_left"), u)
                               for u in sorted(users, key=lambda u: u.name.lower())]
        return self._left_rows

    def _gone_for(self, c) -> dict[int, Thing]:
        """Ушедшие, о ком эта команда может быть, — те же, кого показывает ручной ввод: кому
        должны, чью выплату отменить, кому дописать часы за дни, когда ещё работал."""
        left = self._left() if c.type in GONE_TOO else []
        if left and c.type == "pay":
            owed = payroll.owed_by_user(self.db, self.today)
            left = [x for x in left if x.ref in owed and owed[x.ref]["net"] > 0]
        elif left and c.type == "cancel_money":
            paid = {g["user_id"] for g in payroll.given_history(self.db, None, 10_000)["items"]
                    if not g["cancelled_at"]}
            left = [x for x in left if x.ref in paid]
        elif left and c.type == "recalc_zero":
            zero = payroll.zero_rate_hours(self.db, [x.ref for x in left])
            left = [x for x in left if x.ref in zero]
        elif left and c.type == "mark_paid":
            unpaid = {g["user_id"] for g in payroll.unpaid_payouts(self.db)}
            left = [x for x in left if x.ref in unpaid]
        elif left and c.type in ("return", "write_off"):
            holds = set(self.db.scalars(select(InventoryHolding.user_id)))
            left = [x for x in left if x.ref in holds]
        elif left and c.type == "hours":
            until = left_days(self.db, [x.row for x in left])
            left = [x for x in left if x.ref in until and (c.day or self.today) <= until[x.ref]]
        return {x.ref: x for x in left}

    def _all_person(self):
        users = self.db.scalars(select(User).where(User.is_active.is_(True)))
        return [Thing(u.id, u.name, row=u) for u in sorted(users, key=lambda u: u.name.lower())]

    def _all_job(self):
        jobs = known_jobs(self.db, self.today)
        # Давно законченная, которую модель нашла в данных: её тоже можно открыть снова.
        old = {*self.draft.found.get("job", ()), *self.draft.sure.get("job", ())} - {t.id for t in jobs}
        jobs += self.db.scalars(select(Task).where(
            Task.id.in_(old), Task.deleted_at.is_(None), Task.status == TaskStatus.done))
        return [self.job_thing(t) for t in jobs]

    def _all_item(self):
        items = self.db.scalars(select(InventoryItem))
        return [Thing(x.id, x.name, self.t("cmd_in_stock", n=x.stock), x)
                for x in sorted(items, key=lambda x: x.name.lower())]

    def _all_client(self):
        rows = self.db.scalars(select(Client).options(selectinload(Client.locations))
                               .where(Client.is_active.is_(True)))
        return [Thing(c.id, c.name, row=c) for c in sorted(rows, key=lambda c: c.name.lower())]

    def _all_field(self):
        return [Thing(loc.id, loc.name, c.name, loc, c) for c in self.all("client").values()
                for loc in sorted(c.row.locations, key=lambda x: x.name.lower())]

    def job_thing(self, task: Task) -> Thing:
        where = ", ".join(loc.name for loc in task.locations) or task.client.name
        if task.status == TaskStatus.done:
            where = f"{where} · {self.t('cmd_finished')}"
        return Thing(task.id, task.title, where, task)

    # ---------- кого и что имели в виду ----------

    def _places(self, job: Thing) -> list[str]:
        # «Полив теперь на Пинаре»: поле названо как новое, а не как примета работы.
        moved_to = self._mentioned("field")
        return [loc.name for loc in job.row.locations if loc.id not in moved_to] \
            or [job.row.client.name]

    def _answered(self, ref: int) -> int | None:
        """Кого человек назвал, когда о ref спросили: ответ один на всю фразу."""
        if ref < 0 and (ref not in self.unknown or self.unknown[ref].kind != "person"):
            return None  # «r-1» — это про работу или вещь, а не про человека
        got = self.answers.get(f"r{ref}" if ref < 0 else f"s.person.{ref}")
        return got if isinstance(got, int) else None

    def job_ref(self, i: int) -> int | None:
        """Работа команды с учётом ответа: «какая работа?» — «Обрезка» — это уже Обрезка."""
        ref = getattr(self.draft.commands[i], "job", None)
        if ref is None:
            return None
        got = (self.answers.get(q) for q in (f"r{ref}", f"s.job.{ref}", f"c{i}.job.{ref}"))
        return next((x for x in got if isinstance(x, int)), ref)

    def _who(self, refs: Iterable[int]) -> set[int]:
        return {self._answered(r) or r for r in refs}

    def _left_picked(self, ref: int) -> Thing | None:
        """Человек ответил «это тот, кто больше не работает», а этой команде он не подходит.

        Ушедший, которого ни одна команда фразы не предлагала, — не ответ.
        """
        got = self._answered(ref)
        if got is None or got in self.all("person"):
            return None
        return next((x for x in self._left() if x.ref == got and any(
            got in self._gone_for(c) for c in self.draft.commands)), None)

    def _heard_for(self, ref: int) -> list[str]:
        """Фраза для проверки этого человека: без слов, которыми назвали других в ней же."""
        mine = self.all("person")[ref].name
        return names.without_taken(mine, self._others(ref), self.heard, self.stops)

    def _others(self, ref: int) -> list[str]:
        """Кого ещё назвали в этой фразе."""
        mine = self.all("person")[ref].name
        # Кого выбрал человек, тот и назван, а не тот, кого взяла модель.
        picked = self._who(r for r in self._mentioned("person") if r != ref)
        everyone = self.all("person") | {x.ref: x for x in self._left()}
        others = [everyone[r].name for r in picked - {ref} if r in everyone]
        # Модель могла дать его и номером, и словами — если во фразе он назван один раз.
        once = names.once(mine, self.heard)
        others += [u.heard[:MAX_NAME] for u in self.draft.unknown if u.kind == "person"
                   and not (once and names.whole(mine, u.heard))]
        others += [c.name[:MAX_NAME] for c in self.draft.commands
                   if isinstance(c, d.PersonNew) and c.name]
        return others

    def _scores(self, kind: str, heard: list[str]) -> dict[int, float]:
        def score(x: Thing) -> float:
            mine = names.said(x.name, heard)
            return mine if kind != "job" else mine + max(
                names.said(p, self.heard) for p in self._places(x))
        return {ref: score(x) for ref, x in self.all(kind).items()}

    def _told_apart(self, kind: str, ref: int, other: int, heard: list[str]) -> bool:
        """Во фразе есть место, где слышно именно ref, а не other: other, если и слышен, то отдельно.

        «Четыре часа на обрезке и четыре на поливе» — это не сомнение между двумя работами,
        а «Мельнику аванс сто» с двумя Мельниками от модели — сомнение. Там, где ref слышно
        лучше всего, other должен быть слышен хуже — везде, а не где-нибудь: «Ахмеду Бенали и
        Кариму» — это «Бенали» Ахмеда, а не Карима.
        """
        one, two = self.all(kind)[ref], self.all(kind)[other]
        return names.better(one.name, two.name, heard) or kind == "job" and any(
            all(names.better(m, t, heard) for t in self._places(two)) for m in self._places(one))

    def _left_heard(self, ref: int, score: float, heard: list[str]) -> Thing | None:
        """Ушедший, которого в этом месте фразы слышно полнее, чем ref: «Рашиду Уали», а модель о
        нём не знает и взяла Рашида Хаддада."""
        mine, others = self.all("person")[ref].name, None
        for x in self._left():
            if x.ref in self.gone or names.said(x.name, heard) <= score + names.MARGIN \
                    or score and names.better(mine, x.name, heard):
                continue
            # «Ахмеду Бенали, Кариму» — это не «Карим Бенали»: слова другого человека не в счёт.
            others = self._others(ref) if others is None else others
            if names.together(x.name, names.without_taken(x.name, others, self.heard, self.stops),
                              self.stops, others):
                return x
        return None

    def _explained(self, there: Iterable[int]) -> list[float]:
        """По словам фразы: насколько слово похоже на то, что в командах уже есть.

        Имя объясняет только место, где его слышно лучше всего: «Кариму Сулимани сто, Ахмеду и
        Кариму по пятьдесят» — второй Карим другой. Хозяин поля или работы — если имя не стоит
        в ряду людей: «на обрезке у Педро», но не «Ахмеду, Педро и Хуану». Пометка — то место,
        откуда она взята.
        """
        asked: set[int] = set()  # непонятые имена, о которых приложение спросит
        said: list[tuple[str, bool]] = []
        known = [0.0] * len(self.heard)
        for c in self.draft.commands:
            note = names.words(getattr(c, "note", None) or "")
            for at, _, n in SequenceMatcher(None, self.heard, note, False).get_matching_blocks():
                known[at:at + n] = [1.0] * n
            said += [(getattr(c, f, None) or "", False) for f in ("name", "title")]
            for f in ("person", "giver", "job", "item", "client", "field"):
                asked.add(getattr(c, f, None))
            asked |= {*getattr(c, "people", ()), *getattr(c, "but", ())}
        said += [(u.heard, False) for u in self.draft.unknown if u.ref in asked]
        crew = [self.all("person")[r].name for r in there if r in self.all("person")]
        said += [(name, False) for name in crew]
        named = [any(x) for x in zip(known, *(names.by_word(name, self.heard) for name in crew),
                                     strict=True)]
        for kind in ("job", "item", "client", "field"):
            for x in (self.all(kind).get(r) for r in self._mentioned(kind)):
                if x is not None:
                    said.append((x.name, False))
                    if kind == "job":
                        said += [(n, True) for n in (*self._places(x), x.row.client.name)]
                    elif kind == "field":
                        said.append((x.owner.name, True))
        for name, aside in said:
            in_row = False  # имя стоит в ряду людей, а не при работе
            likes = names.by_word(name[:MAX_NAME], self.heard, best=True)
            for at, like in enumerate(likes):
                if not at or not likes[at - 1]:
                    in_row = not at or self.heard[at - 1] in names.AND or named[at - 1]
                if like and not (aside and in_row):
                    known[at] = max(known[at], like)
        return known

    def _unexplained(self, kind: str, ref: int, known: list[float]) -> list[int]:
        """Слова, похожие на это имя, которые в этой фразе не значат ничего другого."""
        likes = names.by_word(self.all(kind)[ref].name, self.heard)
        return [at for at, like in enumerate(likes) if like and known[at] < like - names.MARGIN]

    def _apart(self, kind: str, ref: int) -> bool:
        """Похожее слово — не повод сомневаться в том, кого назвали рядом. О пропущенном
        человеке предупредит _unheeded, остальное — если слово уже понято иначе."""
        return kind == "person" or kind != "job" and not self._unexplained(
            kind, ref, self._explained(self._mentioned("person")))

    def _unheeded(self) -> str:
        """Имена, которые во фразе слышно, а отдельно про них в записи ничего нет.

        Модель могла пропустить человека. Это предупреждение, а не вопрос: кому и сколько
        запишется, на экране видно, а слово бывает и не именем («al riego» и Али).
        """
        there = self._mentioned("person") | self.meant
        known = self._explained(there)
        # Кого поняли по невнятному слову, рядом с тем и другого слышно не лучше.
        heard = [max(names.by_word(self.all("person")[r].name, self.heard), default=0)
                 for r in there if r in self.all("person")]
        weakest = min((h for h in heard if h), default=1.0) - names.MARGIN
        found: dict[int, str] = {}
        for ref, x in self.all("person").items():
            likes = names.by_word(x.name, self.heard)
            lost = [] if ref in there else self._unexplained("person", ref, known)
            whole = names.places(x.name, self.heard) if lost else []
            for at in lost:  # больше 1 — рядом слышно и имя, и фамилию: довольно и невнятных
                if whole[at] > 1 and at + 1 in lost \
                        or names.clear(self.heard[at], likes[at], weakest):
                    found[at] = self.said[at]
        # «Рашиду Уали сто, Рашиду Хаддаду пятьдесят»: Уали больше не работает, и модель его не знает.
        crew = [self.all("person")[r].name for r in there if r in self.all("person")]
        for x in self._left():
            if x.ref not in there and names.together(x.name, self.heard, self.stops, crew):
                likes = names.by_word(x.name, self.heard, best=True)
                found |= {at: self.said[at] for at, like in enumerate(likes)
                          if known[at] < like - names.MARGIN
                          and names.clear(self.heard[at], like, weakest)}
        return ", ".join(f"«{found[at]}»" for at in sorted(found))

    def _word_of(self, kind: str, ref: int) -> str:
        """Слово фразы, в котором услышано это имя."""
        at = names.places(self.all(kind)[ref].name, self.heard)
        return self.said[at.index(max(at))] if any(at) else ""

    def _mentioned(self, kind: str) -> set[int]:
        out: set[int] = set()
        for c in self.draft.commands:
            if kind == "person":
                out |= {*getattr(c, "people", ()), *getattr(c, "but", ())}
                out |= {getattr(c, "person", None), getattr(c, "giver", None)}
            else:
                out.add(getattr(c, kind, None))
                out |= {*getattr(c, "fields", ())} if kind == "field" else set()
        if kind == "job":  # «какая работа?» — ответили: эта работа во фразе тоже названа
            out |= {self.job_ref(i) for i in range(len(self.draft.commands))}
        return out - {None}

    def one(self, kind: str, ref: int | None, i: int, name: str = "",
            narrow: Callable[[list[int]], list[int]] | None = None,
            unheard: bool = False) -> Thing:
        """Запись по номеру из команды. Непонятно или похоже на две — вопрос.

        narrow — что известно и без имени (где человек сегодня стоит): остался один
        подходящий — вопроса нет, человек увидит его перед «Да». unheard — этого довольно,
        даже если названия во фразе не слышно совсем.
        """
        ask = self.t(f"cmd_q_{kind}")
        if ref in self.draft.sure.get(kind, ()) and ref in self.all(kind):
            if kind == "person":
                self.meant.add(ref)
            return self.all(kind)[ref]
        if ref in self.lost:
            raise self.stop("cmd_no_without", name=self.lost[ref])
        if kind == "person" and ref is not None and (got := self._answered(ref)) is not None:
            if got in self.all("person"):
                self.meant.add(got)
                return self.all("person")[got]
            # «Рашиду выплати всё и дай аванс»: Рашид — тот, кто ушёл, и тёзке его аванс не нужен.
            if gone := self._left_picked(ref):
                raise Stop(f"{gone.name}: {gone.sub}")
        if ref is not None and ref < 0:
            if ref in self.made and self.made[ref][0] == kind:
                return self.made[ref][1]
            u = self.unknown.get(ref)
            if u is None or u.kind != kind:
                return self.choose(f"c{i}.{name or kind}.{ref}", i, kind, ask)
            likely = [o for o in u.options if o in self.all(kind)]
            if narrow and len(only := narrow(likely)) == 1:
                return self.all(kind)[only[0]]
            # Модель не нашла похожих, а по звуку они есть: показать первыми, но спросить.
            heard = names.words(u.heard)
            near = {x: names.said(self.all(kind)[x].name, heard) for x in self.all(kind)}
            likely += sorted((x for x, s in near.items() if s and x not in likely),
                             key=lambda x: -near[x])
            heard = " ".join(u.heard.split())
            return self.choose(f"r{ref}", i, kind,
                               self.t(f"cmd_q_{kind}_heard", heard=heard) if heard else ask, likely)
        if ref is None or ref not in self.all(kind):
            # Номер в имени вопроса: два непонятных имени в одной команде — два вопроса.
            return self.choose(f"c{i}.{name or kind}" + (f".{ref}" if ref else ""), i, kind, ask)
        phrase = self._heard_for(ref) if kind == "person" else self.heard
        scores = self._scores(kind, phrase)
        heard = scores[ref] > 0
        # «Всем, кому должны больше ста»: имени во фразе нет и не будет, его дали записи.
        if not heard and ref in self.draft.found.get(kind, ()) and i >= 0 \
                and self.draft.commands[i].type not in SAID_ONLY and not self._someone_else(kind, scores) \
                and not self._nobody_said(kind, self.draft.commands[i].type):
            self.looked_up = True
            return self.all(kind)[ref]
        others = names.rivals(ref, scores) or []
        named = self._mentioned(kind)  # их слышно по праву, если слышно отдельно
        others = [o for o in others if not (
            (o in named or heard and self._apart(kind, o))
            and (not heard or self._told_apart(kind, ref, o, phrase)))]
        if kind == "person" and (gone := self._left_heard(ref, scores[ref], phrase)):
            return self.choose(f"s.person.{ref}", i, kind, self.t(
                "cmd_q_person_heard", heard=f"{gone.name}, {gone.sub}"), [ref, *others])
        if heard and not others:
            return self.all(kind)[ref]
        if kind == "job":  # законченная работа не соперник идущей
            going = [o for o in others if self.all("job")[o].row.status == TaskStatus.active]
            if heard and self.all("job")[ref].row.status == TaskStatus.active and others \
                    and not going:
                return self.all("job")[ref]
            others = going or others
        # Слышно другую работу — место человека не довод: пусть ответит сам. Имя заказчика —
        # ещё не работа: им могли назвать самого человека.
        if unheard and not heard:
            unheard = not any(names.said(n, self.heard) for o in others for n in (
                self.all(kind)[o].name, *(loc.name for loc in self.all(kind)[o].row.locations)))
        if narrow and (heard or unheard) and len(only := narrow([ref, *others])) == 1:
            return self.all(kind)[only[0]]
        # Слово называем, когда сомнение в нём самом, а не в том, что рядом слышно ещё кого-то.
        word = self._word_of(kind, ref) if heard and not any(
            self._told_apart(kind, ref, o, phrase) for o in others) else ""
        return self.choose(f"s.{kind}.{ref}", i, kind, self.t(f"cmd_q_{kind}_heard", heard=word)
                           if word else ask, [ref, *others])

    def _nobody_said(self, kind: str, command: str) -> bool:
        """Деньги, а во фразе ни группы, ни записи: «Кариму аванс двадцать», Карима в приложении нет."""
        return kind == "person" and command in MONEY and not GROUP.search(self.phrase) \
            and not (command == "cancel_money" and RECORD.search(self.phrase))

    def _someone_else(self, kind: str, scores: dict[int, float]) -> bool:
        """Во фразе назван кто-то другой: «дай Кариму…», а модель «нашла в записях» Фатиму."""
        phrase = self.phrase
        if kind == "person" and GROUP.search(phrase):
            phrase = re.sub(r"\s+", " ", NOT_TO.sub(", ", phrase))
            scores = self._scores(kind, names.words(phrase))
        others = {x: s for x, s in scores.items() if s and x not in self._mentioned(kind)}
        if any(s >= SURE for s in others.values()):
            return True
        if kind != "person":
            return False
        # Слово с большой буквы не в начале: на чужое имя похоже больше, чем на всё остальное, или
        # ни на что не похоже. С маленькой так сверять нельзя: «больше» звучит почти как «Босс».
        staff = self.all("person")
        known = [x.name for k in ("job", "item", "client", "field") for x in self.all(k).values()]
        known += [staff[x].name for x in self._mentioned("person") if x in staff]
        known += [x.name for x in self._left()] + [c.name or "" for c in self.draft.commands if c.type in FIRST]
        for word in NAME.findall(phrase):
            heard = names.words(word)
            rest = max((names.said(n, heard) for n in known), default=0)
            if not rest or any(names.said(staff[x].name, heard) > rest for x in others):
                return True
        return False

    def people(self, c, i: int, pool: Callable[[], Iterable[Thing]] | None = None) -> list[Thing]:
        """Люди команды без повторов; everyone — pool() (по умолчанию все работники)."""
        if c.everyone:
            out = self.but(c, i)
            found = pool() if pool else self.workers()
            return [x for x in found if x.ref not in out]
        if not c.people:
            return self.choose(f"c{i}.people", i, "person", self.t("cmd_q_people"),
                               multi=True)
        self.without = [self.lost[r] for r in c.people if r in self.lost]
        refs = [r for r in c.people if r not in self.lost] or c.people
        return list({x.ref: x for x in (self.one("person", r, i) for r in refs)}.values())

    def but(self, c, i: int) -> set[int | str]:
        """«Все, кроме…»; ушедшего среди «всех» и так нет."""
        return {self.one("person", r, i).ref for r in c.but if not self._left_picked(r)}

    def workers(self) -> list[Thing]:
        """«Все»: работники и новые из этой фразы, без тех, кто в ней же уходит; руководителей —
        только по имени."""
        gone = {self.one("person", c.person, i).ref for i, c in enumerate(self.draft.commands)
                if isinstance(c, d.PersonOff) and i not in self.skip
                and not (c.person is not None and self._left_picked(c.person))}
        old = [x for x in self.all("person").values() if x.row.is_active and not x.row.is_manager
               and x.ref not in gone]
        return old + [x for kind, x in self.made.values() if kind == "person"]

    def add(self, kind: str, ref: int, thing: Thing) -> None:
        self.made[ref] = (kind, thing)

    # ---------- день ----------

    def board(self, day: date) -> dict[int, dict]:
        """Работы дня: id -> {thing, people: {user_id: строка экрана «Сегодня»}}."""
        if day not in self.boards:
            jobs = day_service.day_jobs(self.db, day)["jobs"]
            tasks = {t.id: t for t in self.db.scalars(
                select(Task).options(selectinload(Task.client), selectinload(Task.locations))
                .where(Task.id.in_([j["task_id"] for j in jobs])))}
            self.boards[day] = {
                j["task_id"]: {"job": self.job_thing(tasks[j["task_id"]]),
                               "people": {p["user_id"]: p for p in j["people"]}} for j in jobs}
        return self.boards[day]

    def jobs_of(self, who: int | str, day: date) -> list[Thing]:
        """Где человек в этот день: на экране «Сегодня» и по этой же фразе."""
        found = {x["job"].ref: x["job"] for x in self.board(day).values() if who in x["people"]}
        found |= {job.ref: job for when, ref, job in self.placed if (when, ref) == (day, who)}
        return [j for ref, j in found.items() if (day, who, ref) not in self.removed]

    def place(self, day: date, who: int | str, job: Thing) -> None:
        self.placed.append((day, who, job))
        self.removed.discard((day, who, job.ref))


# Обработчики записывают себя в HANDLERS при загрузке; им самим нужен этот файл.
from app.services.command import message, money, people, things, work  # noqa: F401
