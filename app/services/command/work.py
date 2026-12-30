"""Голосом: часы, кто где работает, сами работы (доска #78)."""
from collections import Counter
from datetime import date
from decimal import Decimal

from sqlalchemy import select

from app.limits import MAX_DAY_HOURS, check_hours_date
from app.models import Client, Task, TaskStatus, User
from app.schemas import CrewIn
from app.services import day as day_service
from app.services import removal
from app.services.command import draft as d
from app.services.command.plan import Planner, Step, Thing, handles, same_text
from app.services.ended import takes_hours, worked_on
from app.services.forgotten import without_hours

ZERO = Decimal(0)


# ---------- часы ----------

def _job_of_day(p: Planner, i: int, ref: int | None, day: date, who: list[Thing]) -> Thing:
    """Названная работа; из похожих — та, где эти люди в этот день и стоят."""
    here = {j.ref for w in who for j in p.jobs_of(w.ref, day)} if who else set(p.board(day))
    return p.one("job", ref, i, narrow=lambda ids: [x for x in ids if x in here],
                 unheard=bool(who))


def _now(p: Planner, day: date, who: int | str, job: Thing) -> Decimal | None:
    new = p.hours.get((day, who), {})
    if job.ref in new:
        return new[job.ref]
    row = p.board(day).get(job.ref, {"people": {}})["people"].get(who)
    return None if row is None else row["hours"]


def _elsewhere(p: Planner, day: date, who: int | str, job: Thing) -> Decimal:
    hours = {ref: x["people"][who]["hours"] or ZERO
             for ref, x in p.board(day).items() if who in x["people"]}
    hours |= p.hours.get((day, who), {})
    return sum((h for ref, h in hours.items() if ref != job.ref), ZERO)


@handles("hours")
def hours(p: Planner, c: d.Hours, i: int) -> None:
    day = c.day or p.today
    check_hours_date(day)
    named = [] if c.everyone else p.people(c, i)
    job = None if c.job is None else _job_of_day(p, i, c.job, day, named)
    value = p.number(i, "hours", c.hours, p.t("cmd_q_hours"), unit=p.t("cmd_h"), zero=True,
                     about=named)
    if value > MAX_DAY_HOURS:
        raise p.stop("cmd_no_over_day", h=value)
    pairs: list[tuple[Thing, Thing]] = []
    notes: list[str] = []
    if c.everyone:
        pairs, notes = _everyone(p, c, i, day, job)
    else:
        for w in named:
            pairs.append((w, job or _where(p, i, w, day, named)))
    by_job: dict[int | str, list[Thing]] = {}
    jobs = {j.ref: j for _, j in pairs}
    for w, j in pairs:
        by_job.setdefault(j.ref, []).append(w)
    before = len(p.steps)
    for ref, people in by_job.items():
        if f"{i}.{ref}" not in p.skip:
            _write(p, i, jobs[ref], people, day, value, everyone=c.everyone)
            if len(by_job) > 1:
                p.steps[-1].cmd = f"{i}.{ref}"
    if notes and len(p.steps) > before:
        p.steps[-1].notes += notes


def _where(p: Planner, i: int, w: Thing, day: date, named: list[Thing]) -> Thing:
    """Работу не назвали: та, на которой человек в этот день. Нет или несколько — вопрос."""
    jobs = p.jobs_of(w.ref, day)
    if len(jobs) == 1:
        return jobs[0]
    if jobs:
        return p.choose(f"c{i}.job.{w.ref}", i, "job",
                        p.t("cmd_q_job_which", name=w.name), among=jobs)
    there = [x for x in p.all("job").values() if takes_hours(p.db, x.row, day)]
    return p.choose(f"c{i}.job", i, "job", p.t(
        "cmd_q_job_nowhere", name=", ".join(x.name for x in named if not p.jobs_of(x.ref, day)),
        day=p.day_name(day)), among=there)


def _everyone(p: Planner, c: d.Hours, i: int, day: date, job: Thing | None):
    """«Всем»: кто в этот день на работах, без названных в той же фразе отдельно."""
    apart = p.but(c, i)
    for k, other in enumerate(p.draft.commands):
        if k != i and k not in p.skip and isinstance(other, d.Hours) and not other.everyone \
                and (other.day or p.today) == day \
                and (None in (c.job, other.job) or p.job_ref(i) == p.job_ref(k)):
            apart |= {p.one("person", r, k).ref for r in other.people if r not in p.lost}
    board = p.board(day)
    new = {ref for when, ref, _ in p.placed if when == day}
    here = [p.all("person").get(uid) or Thing(uid, row["name"], row=row)
            for uid, row in {u: r for x in board.values() for u, r in x["people"].items()}.items()]
    here += [t for t in p.workers() if t.ref in new and t.ref not in {h.ref for h in here}]
    here = sorted((w for w in here if w.ref not in apart), key=lambda w: w.name.lower())
    pairs, twice = [], []
    for w in here:
        jobs = p.jobs_of(w.ref, day)
        if job is not None:
            if job.ref in {j.ref for j in jobs}:
                pairs.append((w, job))
        elif len(jobs) == 1:
            pairs.append((w, jobs[0]))
        elif jobs:
            twice.append(w.name)
    if not pairs:
        raise p.stop("cmd_no_nobody_day", day=p.day_name(day))
    return pairs, [p.t("cmd_note_twice", names=", ".join(twice))] if twice else []


def _write(p: Planner, i: int, job: Thing, people: list[Thing], day: date, value: Decimal,
           *, everyone: bool) -> None:
    s = p.step(i, job=job)
    s.notes.append(p.day_name(day))
    if not job.new and not takes_hours(p.db, job.row, day):
        s.stop = p.t("cmd_no_job_day", day=p.day_name(day))
        return
    shown = p.t("cmd_hours", h=value) if value else p.t("cmd_absent")
    write: list[tuple[Thing, Decimal | None, Decimal]] = []
    for w in people:
        now, other = _now(p, day, w.ref, job), _elsewhere(p, day, w.ref, job)
        was = p.t("cmd_hours", h=now) if now else ""
        user = None if w.new else p.db.get(User, w.ref)
        if (now or ZERO) == value and (now or value):
            s.row(w.name, shown, note=p.t("cmd_note_same"), off=True)
        elif everyone and now:
            s.row(w.name, was, note=p.t("cmd_note_kept"), off=True)
        elif other + value > MAX_DAY_HOURS:
            s.row(w.name, shown, note=p.t("cmd_no_over_day", h=other + value), off=True)
        elif user and not worked_on(p.db, user, day):
            s.row(w.name, shown, note=p.t("err_worker_not_found_or_inactive"), off=True)
        else:
            note = p.t("cmd_note_other_hours", h=other, total=other + value) if other and value else ""
            s.row(w.name, shown, was=was, note=note, big=True)
            write.append((w, now, other))
            p.hours.setdefault((day, w.ref), {})[job.ref] = value
            p.money.add(w.ref)
    poor = [w.name for w, _, _ in write if value and not w.new and w.ref in p.all("person")
            and not p.all("person")[w.ref].row.hourly_rate]
    if poor:
        s.notes.append(p.t("cmd_note_no_rate", names=", ".join(poor)))
    placed = p.board(day).get(job.ref, {"people": {}})["people"]
    # Всей бригаде — тем же запросом, что «Всем по N ч»: один на всех, а не по одному.
    group = [x for x in write if everyone and value and not x[1]
             and placed.get(x[0].ref, {}).get("placed")]
    if len(group) > 1:
        s.call("POST", "/api/day/hours", {
            "work_date": day.isoformat(), "task_id": job.ref, "hours": str(value),
            "seen": {str(w.ref): None if now is None else str(now) for w, now, _ in group},
            "seen_other": {str(w.ref): str(other) for w, _, other in group}, "whole_day": True})
        write = [x for x in write if x not in group]
    for w, now, other in write:
        s.call("POST", "/api/day/person-hours", {
            "work_date": day.isoformat(), "task_id": job.ref, "user_id": w.ref,
            "hours": str(value), "seen": None if now is None else str(now),
            "seen_other": str(other)}, who=w.name)


# ---------- кто где работает ----------

@handles("assign")
def assign(p: Planner, c: d.Assign, i: int) -> None:
    day = c.day or p.today
    people = p.people(c, i)
    job, title, client, field = _job_to_go(p, c, i, day)
    s = p.step(i)
    s.notes.append(p.day_name(day))
    ids = [w.ref for w in people]
    if job is None:
        s.notes.append(p.t("cmd_note_new_job"))
        ref = f"$c{i}"
        job = Thing(ref, title, field.name if field else client.name)
        s.at(job)
        s.call("POST", "/api/day/job", {
            "work_date": day.isoformat(), "title": title, "client_id": client.ref,
            "location_id": field.ref if field else None, "user_ids": ids},
            save=ref, field_="task_id")
    else:
        s.at(job)
        # Назвали по имени — это уже не «те же, что вчера», и «без него» не об этой работе.
        p.copied -= {(day, w, job.ref) for w in ids}
        ids = [w for w in ids if job.ref not in {j.ref for j in p.jobs_of(w, day)}]
        if ids:
            s.call("POST", "/api/day/assign", {
                "work_date": day.isoformat(), "task_id": job.ref, "user_ids": ids,
                "mode": "add"})
    for w in people:
        elsewhere = [j for j in p.jobs_of(w.ref, day) if j.ref != job.ref]
        if w.ref not in ids:
            s.row(w.name, note=p.t("cmd_note_there"), off=True)
            continue
        s.row(w.name, note=p.t("cmd_note_also", jobs="; ".join(
            f"{j.name}, {j.sub}" for j in elsewhere)) if elsewhere else "")
        p.place(day, w.ref, job)


def _job_to_go(p: Planner, c: d.Assign, i: int, day: date):
    """(работа, None…) — уже есть; (None, название, заказчик, поле) — заведётся новая."""
    going = {ref: x for ref, x in p.all("job").items() if day_service.runs_on(x.row, day)}
    if c.job is not None:
        job = p.one("job", c.job, i, narrow=lambda ids: [x for x in ids if x in going])
        if job.ref not in going:
            raise p.stop("err_job_not_on_date")
        return job, None, None, None
    field = None if c.field is None else p.one("field", c.field, i)
    client = field.owner if field else None if c.client is None else p.one("client", c.client, i)
    title = c.title
    if field and not title:
        there = [x for x in going.values() if field.ref in {f.id for f in x.row.locations}]
        if there:
            return (there[0] if len(there) == 1 else p.choose(
                f"c{i}.job", i, "job", p.t("cmd_q_job"), among=there)), None, None, None
    title = p.text(i, "title", title, p.t("cmd_q_title"),
                   day_service.day_view(p.db, p.today)["recent_titles"])
    same = [x for x in going.values() if same_text(x.name, title)]
    if field is None and client is None:
        if same:
            return p.choose(f"c{i}.job", i, "job", p.t("cmd_q_job"), among=same), None, None, None
        field = p.choose(f"c{i}.field", i, "field", p.t("cmd_q_field"))
    elif field is None and not client.new and client.row.locations:
        field = p.choose(f"c{i}.field", i, "field", p.t("cmd_q_field"),
                         among=[f for f in p.all("field").values() if f.owner.ref == client.ref])
    client = field.owner if field else client
    if not client.new and not (field and field.new):
        found = day_service.field_job(p.db, CrewIn(
            title=title, client_id=client.ref, location_id=field.ref if field else None,
            user_ids=[p.actor.id]), day)
        if found:
            return p.job_thing(found), None, None, None
    return None, title, client, field


@handles("unassign")
def unassign(p: Planner, c: d.Unassign, i: int) -> None:
    day = c.day or p.today
    named = [] if c.everyone else p.people(c, i)
    job = None if c.job is None else _job_of_day(p, i, c.job, day, named)
    if c.everyone:
        here = p.board(day).values() if job is None else [
            x for ref, x in p.board(day).items() if ref == job.ref]
        ids = {uid for x in here for uid, row in x["people"].items() if row["placed"]}
        named = p.people(c, i, lambda: [w for w in p.all("person").values() if w.ref in ids])
        if not named:
            raise p.stop("cmd_no_nobody_day", day=p.day_name(day))
    s = p.step(i, job=job)
    s.notes.append(p.day_name(day))
    for w in named:
        stays: list[Thing] = []
        # Поставили этой же фразой («те же, только без Ахмеда») — тоже есть откуда снять. Но «Ахмеда
        # на полив и сними» — снять с прежней работы, а «остальных сними» — не о нём.
        now = {j.ref for when, ref, j in p.placed if (when, ref) == (day, w.ref) and not c.everyone
               and (job is not None or (day, w.ref, j.ref) in p.copied)}
        jobs = [j for j in p.jobs_of(w.ref, day) if j.ref in now
                or p.board(day).get(j.ref, {}).get("people", {}).get(w.ref, {}).get("placed")]
        if job is not None:
            jobs = [j for j in jobs if j.ref == job.ref]
        elif not c.everyone and any(j.ref in now for j in jobs):
            # «Те же, только без него» — со всех этих работ; где стоял и раньше, видно в строке.
            stays, jobs = [j for j in jobs if j.ref not in now], [j for j in jobs if j.ref in now]
        elif len(jobs) > 1 and not c.everyone:
            jobs = [p.choose(f"c{i}.job.{w.ref}", i, "job",
                             p.t("cmd_q_job_which", name=w.name), among=jobs)]
        if not jobs:
            s.row(w.name, note=p.t("cmd_note_not_there"), off=True)
        for j in jobs:
            wrote = _now(p, day, w.ref, j)
            s.row(w.name, "" if job else f"{j.name}, {j.sub}",
                  note=p.t("cmd_note_hours_stay", h=wrote) if wrote else p.t(
                      "cmd_note_stays", jobs="; ".join(f"{x.name}, {x.sub}" for x in stays))
                  if stays else "")
            s.call("POST", "/api/day/unassign", {
                "work_date": day.isoformat(), "task_id": j.ref, "user_id": w.ref}, who=w.name)
            if not wrote:  # с часами человек на этой работе остаётся
                p.removed.add((day, w.ref, j.ref))


@handles("repeat")
def repeat(p: Planner, c: d.Repeat, i: int) -> None:
    day = c.day or p.today
    if c.job is None:
        ids = [j["task_id"] for j in day_service.day_view(p.db, day)["again"]["jobs"]]
        jobs = [p.all("job")[x] for x in ids if x in p.all("job")]
    else:
        jobs = [p.one("job", c.job, i)]
    if not jobs:
        raise p.stop("cmd_no_repeat")
    for job in jobs:
        if f"{i}.{job.ref}" in p.skip:
            continue
        if not day_service.runs_on(job.row, day):
            raise p.stop("err_job_not_on_date")
        people = day_service.last_people(p.db, day, job.ref)
        if not people:
            raise p.stop("err_nothing_to_copy")
        s = p.step(i, job=job)
        if len(jobs) > 1:
            s.cmd = f"{i}.{job.ref}"
        s.notes.append(p.day_name(day))
        for u in people:
            there = job.ref in {j.ref for j in p.jobs_of(u.id, day)}
            note = p.t("cmd_note_there") if there else "" if u.is_active else p.t("cmd_note_left")
            s.row(u.name, note=note, off=bool(note))
        if not all(r["off"] for r in s.rows):
            s.call("POST", "/api/day/copy", {"work_date": day.isoformat(), "task_id": job.ref})
            for u in people:
                # Кого эта же фраза поставила сюда сама, тот не «такой же, как вчера».
                if u.is_active and (day, u.id, job) not in p.placed:
                    p.place(day, u.id, job)
                    p.copied.add((day, u.id, job.ref))


# ---------- сама работа ----------

@handles("job_edit")
def job_edit(p: Planner, c: d.JobEdit, i: int) -> None:
    job = p.one("job", c.job, i)
    task: Task = job.row
    refs = [*([] if c.field is None else [c.field]), *c.fields]
    places = list({f.ref: f for f in (p.one("field", ref, i) for ref in refs)}.values())
    if len({f.owner.ref for f in places}) > 1:
        raise p.stop("cmd_no_two_clients")
    client = places[0].owner if places else None if c.client is None \
        else p.one("client", c.client, i)
    s = p.step(i, job=job)
    body: dict = {}

    def change(key: str, label: str, old, new, shown: str, was: str = "") -> None:
        if old == new:
            s.row(p.t(label), shown, note=p.t("cmd_note_same"), off=True)
            return
        s.row(p.t(label), shown, was=was)
        body[key] = new.isoformat() if isinstance(new, date) else new

    if c.title:
        change("title", "cmd_title", task.title, " ".join(c.title.split()), c.title, task.title)
    if c.note:
        change("description", "cmd_note", task.description, c.note, c.note,
               task.description or "")
    if c.start:
        change("date_start", "cmd_start", task.date_start, c.start, p.day_name(c.start),
               p.day_name(task.date_start) if task.date_start else "")
    if c.end:
        change("date_end", "cmd_end", task.date_end, c.end, p.day_name(c.end),
               p.day_name(task.date_end) if task.date_end else "")
    start, end = c.start or task.date_start, c.end or task.date_end
    if (c.start or c.end) and start and end and end < start:
        raise p.stop("err_date_end_before_start")
    if client is not None and client.ref != task.client_id:
        change("client_id", "cmd_client", task.client_id, client.ref, client.name,
               p.db.get(Client, task.client_id).name)
        # Поле — у прежнего заказчика: сервер снимет его с работы. Выбрать новое или показать.
        fields = [f for f in p.all("field").values() if f.owner.ref == client.ref]
        if not places and fields and "field" not in c.clear:
            places = [p.choose(f"c{i}.field", i, "field", p.t("cmd_q_field"), among=fields)]
        elif not places and task.locations:
            s.row(p.t("cmd_field"), p.t("cmd_none"), was=", ".join(f.name for f in task.locations))
    if places:
        change("location_ids", "cmd_field", [f.id for f in task.locations], [f.ref for f in places],
               ", ".join(f.name for f in places), ", ".join(f.name for f in task.locations))
    _erase(p, s, task, c, body)
    if c.done is not None:
        _finish(p, s, task, c.done, body)
    if not s.rows:
        raise p.stop("cmd_no_change")
    if body:
        s.call("PATCH", f"/api/tasks/{job.ref}", body)


def _erase(p: Planner, s: Step, task: Task, c: d.JobEdit, body: dict) -> None:
    now = {"note": ("description", "cmd_note", task.description or ""),
           "start": ("date_start", "cmd_start", task.date_start and p.day_name(task.date_start)),
           "end": ("date_end", "cmd_end", task.date_end and p.day_name(task.date_end)),
           "field": ("location_ids", "cmd_field", ", ".join(f.name for f in task.locations))}
    for what in dict.fromkeys(c.clear):
        key, label, was = now[what]
        if was and key not in body:
            s.row(p.t(label), p.t("cmd_none"), was=was)
            body[key] = [] if what == "field" else None


@handles("job_delete")
def job_delete(p: Planner, c: d.JobDelete, i: int) -> None:
    job = p.one("job", c.job, i)
    if removal.has_hours(p.db, job.row):
        raise p.stop("err_task_has_hours")
    s = p.step(i)
    s.gone = True
    s.row(job.name, note=job.sub, big=True)
    crew = [a.user.name for a in job.row.assignments]
    s.notes.append(p.t("cmd_note_job_crew", names=", ".join(crew)) if crew
                   else p.t("cmd_note_job_nobody"))
    s.call("DELETE", f"/api/tasks/{job.ref}?seen={removal.seen(p.db, job.row)}")


@handles("job_keep")
def job_keep(p: Planner, c: d.JobKeep, i: int) -> None:
    job = p.one("job", c.job, i)
    if job.row.status != TaskStatus.active:
        raise p.stop("cmd_no_job_finished")
    s = p.step(i, job=job)
    s.notes.append(p.t("cmd_note_keep"))
    s.call("POST", "/api/day/keep-open", {"task_ids": [job.ref]})


def _finish(p: Planner, s: Step, task: Task, done: bool, body: dict) -> None:
    status = TaskStatus.done if done else TaskStatus.active
    shown = p.t("cmd_done" if done else "cmd_open")
    if task.status == status:
        s.row(p.t("cmd_status"), shown, note=p.t("cmd_note_same"), off=True)
        return
    s.row(p.t("cmd_status"), shown)
    body["status"] = status.value
    if done:
        written = {(day, who) for (day, who), jobs in p.hours.items() if task.id in jobs}
        since = p.db.scalar(select(Task.date_start).where(Task.id == task.id)) or p.today
        late = Counter(r.user.name for r in without_hours(p.db, since, p.today)
                       if r.task_id == task.id and (r.work_date, r.user_id) not in written)
        if late:
            s.notes.append(p.t("cmd_note_late", names=", ".join(late)))
