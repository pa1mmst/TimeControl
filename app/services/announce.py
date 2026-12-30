"""«Написать людям» (доска #82): объявление всем, людям одной работы или одному человеку —
каждому на языке его экрана.

preview показывает, кто получит и что; send шлёт ровно это. Модель спрашивает только
preview: send берёт переводы из кэша, поэтому уходит то, что человек видел.
"""
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bot.i18n import t
from app.bot.notifications import original_button
from app.bot.telegram import send_message
from app.errors import AppError
from app.models import DayAssignment, SentOriginal, Task, User
from app.services import once, translate
from app.tz import today_local


def _days() -> list:
    """«Люди одной работы» — кто поставлен на неё сегодня или завтра."""
    today = today_local()
    return [today, today + timedelta(days=1)]


def options(db: Session, actor: User) -> dict:
    jobs = db.execute(
        select(Task.id, Task.title, func.count(func.distinct(User.id)))
        .join(DayAssignment, DayAssignment.task_id == Task.id)
        .join(User, User.id == DayAssignment.user_id)
        .where(DayAssignment.work_date.in_(_days()), Task.deleted_at.is_(None),
               User.is_active.is_(True), User.id != actor.id)
        .group_by(Task.id).order_by(Task.title, Task.id)).all()
    people = db.scalars(select(User).where(User.is_active.is_(True), User.id != actor.id))
    return {
        "jobs": [{"id": i, "title": title, "count": count} for i, title, count in jobs],
        "people": [{"id": u.id, "name": u.name, "telegram": u.tg_id is not None}
                   for u in sorted(people, key=lambda u: u.name.lower())],
    }


def recipients(db: Session, actor: User, to: str, task_id: int | None,
               user_id: int | None) -> list[User]:
    """Действующие люди, кому это, без самого отправителя. Неясно кому — отказ, а не «всем»."""
    query = select(User).where(User.is_active.is_(True), User.id != actor.id)
    if to == "job":
        task = db.get(Task, task_id) if task_id else None
        if task is None or task.deleted_at is not None:
            raise AppError(404, "err_task_not_found")
        query = query.where(User.id.in_(select(DayAssignment.user_id).where(
            DayAssignment.task_id == task_id, DayAssignment.work_date.in_(_days()))))
    elif to == "person":
        query = query.where(User.id == user_id)
    found = sorted(db.scalars(query), key=lambda u: u.name.lower())
    if not found:
        raise AppError(422, "err_message_nobody")
    return found


def preview(db: Session, actor: User, to: str, task_id: int | None, user_id: int | None,
            text: str) -> dict:
    people = recipients(db, actor, to, task_id, user_id)
    reach = [(u.id, u.name, u.lang.value) for u in people if u.tg_id is not None]
    no_telegram = [u.name for u in people if u.tg_id is None]
    db.rollback()  # ответ модели идёт секунды: базу на это время отпускаем
    langs = {lang for _, _, lang in reach}
    try:
        translate.translate(text, langs)
    except AppError:  # модель не ответила: что уже переведено раньше, то и уйдёт
        pass
    # Читаем тот же кэш, что и send: показано ровно то, что отправится.
    done = {lang: found for lang in langs if (found := translate.lookup(db, text, lang))}
    groups = []
    for lang in translate.LANGUAGES:
        names = [name for _, name, code in reach if code == lang]
        if names:
            groups.append({"lang": lang, "text": done.get(lang, text),
                           "translated": lang in done, "names": names})
    return {"groups": groups, "no_telegram": no_telegram,
            "seen": sorted(i for i, _, _ in reach)}


def send(db: Session, actor: User, data) -> dict:
    """data — schemas.MessageSend. Повтор после потерянного ответа второй раз не шлёт."""
    if done := once.sent_before(db, data, SentOriginal):
        return {"sent": len(done.recipients.split(",")), "repeated": True}
    people = [u for u in recipients(db, actor, data.to, data.task_id, data.user_id)
              if u.tg_id is not None]
    ids = sorted(u.id for u in people)
    if not ids:
        raise AppError(422, "err_message_nobody")
    if ids != sorted(data.seen):  # пока смотрели, кого-то поставили или сняли
        raise AppError(409, "err_message_changed")
    row = SentOriginal(recipients=",".join(map(str, ids)), text=data.text, created_by=actor.id)
    db.add(row)
    db.flush()
    once.remember(db, data, SentOriginal, row.id)
    texts = {lang: translate.lookup(db, data.text, lang) or data.text
             for lang in {u.lang.value for u in people}}
    out = [(u.tg_id, u.lang, texts[u.lang.value]) for u in people]
    row_id = row.id
    if once.commit(db, data, SentOriginal):
        return {"sent": len(ids), "repeated": True}
    for chat_id, lang, body in out:
        markup = None if body == data.text else {"inline_keyboard": [[original_button(lang, row_id)]]}
        send_message(chat_id, t(lang, "announce", text=body), reply_markup=markup)
    return {"sent": len(out), "repeated": False}
