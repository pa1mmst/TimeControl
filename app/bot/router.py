"""
Webhook бота: привязка аккаунта по номеру телефона (в том числе по
ссылке-приглашению, `/start <код>`) + аварийный ввод часов руководителя.

Часы пишет только руководитель (доска #48): на сообщения работника бот отвечает
этим и даёт кнопку приложения.

Сценарий ввода (руководитель без интернета в Mini App, SPEC п.22):
  - пишет боту число: "8" или "7.5" — часы за СЕГОДНЯ;
  - если у него ровно один вариант (одна группа, где он старший, или одно
    активное задание) — запись создаётся сразу;
  - если заданий несколько — бот присылает inline-кнопки (h:<task>:<hours>);
    формы "8 /t12" и "8 /g5" по-прежнему работают, но больше не предлагаются.
Вся бизнес-логика — сервисы модуля 5, здесь только разбор сообщений.
"""
import hmac
import html
import re
from datetime import UTC, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.bot.i18n import t, t_plain
from app.bot.notifications import TEXT_LIMIT, open_app_keyboard
from app.bot.telegram import WEBHOOK_SECRET, mini_app_url, send_message
from app.db import get_db
from app.errors import AppError
from app.models import (
    AccessRequest,
    AccessRequestStatus,
    SentOriginal,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskStatus,
    User,
)
from app.services import invites, returning
from app.services import work_entries as svc
from app.services.audit import log_change
from app.tz import today_local

router = APIRouter(prefix="/bot", tags=["bot"])

# "8", "7.5", "7,5", опционально с целью: "8 /g5" или "8 /t12"
HOURS_RE = re.compile(r"^(\d{1,2}(?:[.,]\d{1,2})?)(?:\s+/([gt])(\d+))?$")


# ---------- цели для записи часов ----------

def _reporter_groups(db: Session, user: User) -> list[TaskGroup]:
    return list(db.execute(
        select(TaskGroup)
        .join(Task, Task.id == TaskGroup.task_id)
        .where(TaskGroup.reporter_id == user.id,
               Task.status == TaskStatus.active)
    ).scalars().all())


def _own_tasks(db: Session, user: User) -> list[Task]:
    return list(db.execute(
        select(Task)
        .join(TaskAssignment, TaskAssignment.task_id == Task.id)
        .where(TaskAssignment.user_id == user.id,
               Task.status == TaskStatus.active)
    ).scalars().all())


def _save_group(db: Session, user: User, group: TaskGroup, hours: Decimal) -> str:
    task = db.get(Task, group.task_id)
    created, skipped = svc.create_group_entries(
        db, actor=user, group_id=group.id, work_date=today_local(), hours=hours,
    )
    text = t(user.lang, "saved_group", hours=hours, date=today_local(),
             task=task.title, created=len(created))
    for reason, key in (("already_has_entry", "saved_group_skipped"),
                        ("day_limit", "saved_group_over"),
                        ("inactive", "saved_group_inactive")):
        names = [db.get(User, s["user_id"]).name for s in skipped if s["reason"] == reason]
        if names:
            text += "\n" + t(user.lang, key, skipped=", ".join(names))
    return text


def _save_self(db: Session, user: User, task: Task, hours: Decimal) -> str:
    svc.create_entry(
        db, actor=user, task_id=task.id, work_date=today_local(), hours=hours,
    )
    return t(user.lang, "saved_self", hours=hours, date=today_local(),
             task=task.title)


def _hours_str(hours: Decimal) -> str:
    """Нормализованные часы для callback_data: 8 -> "8", 7.50 -> "7.5"."""
    return format(hours.normalize(), "f")


def _pick_task_reply(user: User, tasks: list[Task], hours: Decimal) -> dict:
    """Ответ с inline-кнопками: по кнопке на задание (callback h:<task>:<hours>)."""
    hs = _hours_str(hours)
    rows = []
    for tk in tasks:
        label = tk.title
        if len(tk.locations) == 1:
            label += " · " + tk.locations[0].name
        rows.append([{"text": label[:60], "callback_data": f"h:{tk.id}:{hs}"}])
    return {
        "text": t(user.lang, "pick_task", hours=hours),
        "reply_markup": {"inline_keyboard": rows},
    }


def _handle_hours(db: Session, user: User, text: str) -> str | dict:
    """Число от руководителя. Работника сюда не пускают (webhook)."""
    m = HOURS_RE.match(text)
    if not m:
        return {"text": t(user.lang, "hours_help"),
                "reply_markup": _open_app_keyboard(user.lang)}
    hours = Decimal(m.group(1).replace(",", "."))
    if not (0 < hours <= 24):
        return t(user.lang, "hours_bad_value")
    kind, target_id = m.group(2), m.group(3)

    groups = _reporter_groups(db, user)
    # свои задания минус те, где человек — учётчик группы (там group-ввод главнее)
    group_task_ids = {g.task_id for g in groups}
    own = [tk for tk in _own_tasks(db, user) if tk.id not in group_task_ids]

    try:
        if kind == "g":  # явная цель: группа
            group = next((g for g in groups if g.id == int(target_id)), None)
            if group is None:
                return t(user.lang, "target_not_found")
            return _save_group(db, user, group, hours)
        if kind == "t":  # явная цель: за себя
            task = next((tk for tk in own if tk.id == int(target_id)), None)
            if task is None:
                return t(user.lang, "target_not_found")
            return _save_self(db, user, task, hours)

        # цель не указана — определяем автоматически
        targets = len(groups) + len(own)
        if targets == 0:
            return t(user.lang, "no_active_work")
        if targets == 1:
            if groups:
                return _save_group(db, user, groups[0], hours)
            return _save_self(db, user, own[0], hours)

        # неоднозначно — личные задания показываем inline-кнопками
        # (группы/учётчик в интерфейсе больше не предлагаются)
        personal = _own_tasks(db, user)
        if personal:
            return _pick_task_reply(user, personal, hours)

        # только устаревший случай: одни группы — список команд
        lines = [t(user.lang, "choose_target", hours=hours)]
        for g in groups:
            task = db.get(Task, g.task_id)
            lines.append(t(user.lang, "target_group_line", hours=hours,
                           id=g.id, members=len(g.members), task=task.title))
        for tk in own:
            lines.append(t(user.lang, "target_self_line", hours=hours,
                           id=tk.id, task=tk.title))
        return "\n".join(lines)
    except AppError as e:
        db.rollback()  # запись занята до чтения (доска #65): отпускаем до ответа в Telegram
        return t(user.lang, "entry_error", detail=e.render(user.lang))


# ---------- привязка аккаунта по телефону и по приглашению ----------

# ответ бота: текст и клавиатура под ним (или None)
Reply = tuple[str, dict | None]


def _client_lang(from_user: dict) -> str:
    """Язык незнакомца — по языку его Telegram."""
    code = (from_user.get("language_code") or "ru")[:2]
    return code if code in ("ru", "uk", "es") else "ru"


def _user_by_tg(db: Session, tg_id: int) -> User | None:
    return db.execute(select(User).where(User.tg_id == tg_id)).scalar_one_or_none()


def _open_app_keyboard(lang) -> dict | None:
    return open_app_keyboard(lang, mini_app_url())


def _welcome(user: User) -> Reply:
    return t(user.lang, "linked_ok", name=user.name), _open_app_keyboard(user.lang)


def _tg_label(from_user: dict) -> str:
    """Как человек называется в Telegram — чтобы руководитель узнал его."""
    name = " ".join(p for p in (from_user.get("first_name"),
                                from_user.get("last_name")) if p) or "—"
    username = from_user.get("username")
    return f"{name} (@{username})" if username else name


def _tell_managers(db: Session, key: str, **kwargs) -> None:
    managers = db.execute(
        select(User).where(User.is_manager.is_(True), User.is_active.is_(True),
                           User.tg_id.is_not(None))
    ).scalars().all()
    for m in managers:
        send_message(m.tg_id, t(m.lang, key, **kwargs))


def _handle_invite_start(db: Session, tg_id: int, token: str, from_user: dict) -> Reply:
    """`/start <код>`: сама ссылка не привязывает — просим номер и помним код."""
    sender = _user_by_tg(db, tg_id)
    invite = invites.find_by_token(db, token)
    usable = (invite is not None and invites.is_live(invite)
              and invites.can_be_invited(invite.user))
    if sender is not None:
        if not sender.is_active:
            return t(sender.lang, "webapp_deactivated"), None
        if usable:  # чужая ссылка: не гасим, она ещё нужна хозяину
            return t(sender.lang, "invite_other_person", name=sender.name), None
        return (t(sender.lang, "already_linked", name=sender.name),
                _open_app_keyboard(sender.lang))
    if not usable:
        lang = _client_lang(from_user)
        return t(lang, "invite_dead"), _contact_keyboard(lang)
    lang = invite.user.lang
    invites.remember_opening(db, tg_id=tg_id, invite=invite)
    return t(lang, "invite_ask_contact"), _contact_keyboard(lang)


def _already_linked(user: User) -> Reply:
    if not user.is_active:
        return t(user.lang, "webapp_deactivated"), None
    return t(user.lang, "already_linked", name=user.name), None


def _handle_contact(db: Session, tg_id: int, contact: dict, from_user: dict) -> Reply:
    # Привязать можно только СВОЙ контакт
    if contact.get("user_id") != tg_id:
        return t(_client_lang(from_user), "contact_not_found"), None
    linked = _user_by_tg(db, tg_id)
    if linked is not None:  # второй раз тот же Telegram не привязываем
        return _already_linked(linked)

    incoming = contact.get("phone_number") or ""
    opened = invites.opened_invite(db, tg_id)
    if opened:
        invite = opened[1]
        person = invite.user
        if invites.phones_match(person.phone, incoming):
            if not invites.link_telegram(db, user_id=person.id, tg_id=tg_id,
                                         invite_id=invite.id):
                # тот же контакт пришёл дважды — первый уже привязал
                linked = _user_by_tg(db, tg_id)
                if linked is not None:
                    return _already_linked(linked)
                return t(_client_lang(from_user), "invite_dead"), None
            _tell_managers(db, "mgr_invite_joined", name=person.name,
                           tg_name=_tg_label(from_user))
            return _welcome(person)
    if incoming:
        waiting = db.execute(
            select(User).where(User.is_active.is_(True),
                               User.tg_id.is_(None),
                               User.phone.is_not(None))
        ).scalars().all()
        matches = [u for u in waiting if invites.phones_match(u.phone, incoming)]
        # номер с кодом страны точнее; без кода — только если подходит один человек
        sure = ([u for u in matches if invites.international_digits(u.phone)]
                or (matches if len(matches) == 1 else []))
        if sure and invites.link_telegram(db, user_id=sure[0].id, tg_id=tg_id):
            return _welcome(sure[0])
    if opened:
        # Пришли по приглашению, а номер не тот: не привязываем и не создаём заявку.
        opening, invite = opened
        person = invite.user
        lang = person.lang
        first = not opening.manager_told
        opening.wrong_phone = opening.manager_told = True
        db.commit()
        if first:
            _tell_managers(db, "mgr_invite_wrong_phone", name=person.name,
                           tg_name=_tg_label(from_user),
                           phone=contact.get("phone_number") or "—")
        return t(lang, "invite_wrong_phone"), None

    # Телефона нет среди users (или без кода страны подходят несколько) — поток заявки (SPEC §12/§28):
    # человек сам делится номером, руководитель одобряет.
    lang = _client_lang(from_user)
    name = (contact.get("first_name") or from_user.get("first_name")
            or from_user.get("username") or t(lang, "no_name"))
    phone = contact.get("phone_number") or ""

    linked = _user_by_tg(db, tg_id)  # пока разбирались, уже мог войти
    if linked is not None:
        return _already_linked(linked)
    # У одного Telegram одна строка заявки (tg_id уникален).
    req = db.execute(
        select(AccessRequest).where(AccessRequest.tg_id == tg_id)
    ).scalar_one_or_none()
    if req is None:
        req = AccessRequest(tg_id=tg_id, name=name, phone=phone, lang=lang)
        db.add(req)
    elif req.status == AccessRequestStatus.pending:
        return t(lang, "request_pending"), None
    else:
        # Отклоняли или одобряли раньше (потом Telegram отключили) — спрашиваем заново
        # (доска #48). Условный UPDATE: тот же контакт дважды — одна заявка.
        again = db.execute(
            update(AccessRequest)
            .where(AccessRequest.id == req.id,
                   AccessRequest.status != AccessRequestStatus.pending)
            .values(name=name, phone=phone, lang=lang,
                    status=AccessRequestStatus.pending, decided_at=None, decided_by=None)
        )
        if again.rowcount != 1:
            db.rollback()
            return t(lang, "request_pending"), None
    try:
        db.commit()
    except IntegrityError:  # тот же контакт пришёл дважды
        db.rollback()
        return t(lang, "request_pending"), None

    # уведомить всех активных руководителей с кнопками решения
    username = from_user.get("username")
    username_part = f"\nUsername: @{username}" if username else ""
    # Номер уволенного: кроме новой карточки предлагаем вернуть старую (доска #48).
    left = returning.left_with_phone(db, phone, invites.phones_match)
    old = left[0] if left else None
    managers = db.execute(
        select(User).where(User.is_manager.is_(True), User.is_active.is_(True))
    ).scalars().all()
    for m in managers:
        if m.tg_id:
            rows = [[
                {"text": t(m.lang, "approve_btn"),
                 "callback_data": f"acc:approve:{req.id}"},
                {"text": t(m.lang, "reject_btn"),
                 "callback_data": f"acc:reject:{req.id}"},
            ]]
            # t() сам экранирует значения: второй раз не надо
            text = t(m.lang, "mgr_new_request", name=name, phone=phone,
                     username=username_part)
            if old is not None:
                rows.insert(0, [{"text": t_plain(m.lang, "restore_btn", name=old.name),
                                 "callback_data": f"acc:restore:{req.id}:{old.id}"}])
                text += "\n\n" + t(m.lang, "mgr_request_left", name=old.name)
                if old.is_manager:
                    text += "\n" + t(m.lang, "mgr_left_was_manager")
            send_message(m.tg_id, text, reply_markup={"inline_keyboard": rows})
    return t(lang, "request_sent"), None


def _contact_keyboard(lang) -> dict:
    return {
        "keyboard": [[{"text": t(lang, "contact_button"), "request_contact": True}]],
        "resize_keyboard": True,
        "one_time_keyboard": True,
    }


# ---------- заявки на доступ: решение руководителя ----------

PICK_RE = re.compile(r"^h:(\d{1,12}):(\d{1,2}(?:\.\d{1,2})?)$")


def _handle_pick_callback(db: Session, cbq: dict, data: str) -> None:
    """Кнопка выбора задания (callback_data h:<task_id>:<hours>)."""
    from_tg = cbq["from"]["id"]
    user = db.execute(
        select(User).where(User.tg_id == from_tg, User.is_active.is_(True))
    ).scalar_one_or_none()
    if user is None:
        return
    chat_id = (cbq.get("message") or {}).get("chat", {}).get("id", from_tg)
    if not user.is_manager:  # кнопка из старого сообщения бота
        _answer_callback(cbq, t_plain(user.lang, "hours_by_manager"))
        send_message(chat_id, t(user.lang, "hours_by_manager"),
                     reply_markup=_open_app_keyboard(user.lang))
        return

    m = PICK_RE.match(data)
    hours = Decimal(m.group(2)) if m else Decimal(0)
    task = None
    if m and 0 < hours <= 24:
        task_id = int(m.group(1))
        task = next((tk for tk in _own_tasks(db, user) if tk.id == task_id), None)
    if task is None:
        text = t(user.lang, "pick_stale")
    else:
        try:
            svc.create_entry(db, actor=user, task_id=task.id,
                             work_date=today_local(), hours=hours)
            text = t(user.lang, "saved_pick", hours=hours, task=task.title)
        except AppError as e:
            db.rollback()  # не держим запись, пока ждём ответа Telegram (доска #65)
            text = t(user.lang, "entry_error", detail=e.render(user.lang))
    _answer_callback(cbq, html.unescape(text)[:200])
    send_message(chat_id, text)


ORIGINAL_RE = re.compile(r"^orig:(\d{1,12})$")


def _handle_original(db: Session, cbq: dict, data: str) -> None:
    """Кнопка «Оригинал» под переводом (доска #82): только тому, кому это было отправлено."""
    from_tg = cbq["from"]["id"]
    user = db.execute(
        select(User).where(User.tg_id == from_tg, User.is_active.is_(True))
    ).scalar_one_or_none()
    m = ORIGINAL_RE.match(data)
    row = db.get(SentOriginal, int(m.group(1))) if m else None
    if user is not None and row is not None and str(user.id) in row.recipients.split(","):
        for at in range(0, len(row.text), TEXT_LIMIT):
            send_message(from_tg, html.escape(row.text[at:at + TEXT_LIMIT], quote=False))
    _answer_callback(cbq, "")


def _callback_lang(db: Session, cbq: dict) -> str:
    """Язык ответа на кнопку: язык известного пользователя, иначе язык клиента Telegram."""
    frm = cbq.get("from") or {}
    user = db.execute(select(User).where(User.tg_id == frm.get("id"))).scalar_one_or_none()
    if user is not None:
        return user.lang.value
    code = (frm.get("language_code") or "ru")[:2]
    return code if code in ("ru", "uk", "es") else "ru"


def _decide(db: Session, req: AccessRequest, manager: User,
            status: AccessRequestStatus) -> bool:
    """Решить заявку, пока она ждёт: из двух одновременных нажатий проходит одно.

    Условный UPDATE открывает пишущую транзакцию; commit делает вызывающий код.
    """
    res = db.execute(
        update(AccessRequest)
        .where(AccessRequest.id == req.id,
               AccessRequest.status == AccessRequestStatus.pending)
        .values(status=status, decided_at=datetime.now(UTC).replace(tzinfo=None),
                decided_by=manager.id)
    )
    return res.rowcount == 1


def _handle_callback(db: Session, cbq: dict) -> None:
    """Inline-кнопки «Одобрить/Отклонить» у заявки (callback_data acc:approve:<id>)."""
    data = cbq.get("data") or ""
    if data.startswith("orig:"):
        _handle_original(db, cbq, data)
        return
    if data.startswith("h:"):
        _handle_pick_callback(db, cbq, data)
        return
    parts = data.split(":")
    if len(parts) < 3 or parts[0] != "acc":
        return
    action, req_id = parts[1], parts[2]
    # acc:approve:<заявка>, acc:reject:<заявка>, acc:restore:<заявка>:<человек>
    want = {"approve": 3, "reject": 3, "restore": 4}.get(action)
    if len(parts) != want or not all(p.isdigit() for p in parts[2:]):
        return

    from_tg = cbq["from"]["id"]
    manager = db.execute(
        select(User).where(User.tg_id == from_tg, User.is_manager.is_(True),
                           User.is_active.is_(True))
    ).scalar_one_or_none()
    if manager is None:
        _answer_callback(cbq, t(_callback_lang(db, cbq), "cb_manager_only"))
        return

    req = db.get(AccessRequest, int(req_id))
    if req is None or req.status != AccessRequestStatus.pending:
        _answer_callback(cbq, t(manager.lang, "cb_already_processed"))
        return

    if _user_by_tg(db, req.tg_id) is not None:
        # этот Telegram уже вошёл другим путём — решать нечего
        _decide(db, req, manager, AccessRequestStatus.approved)
        db.commit()  # и когда решил другой: не держать запись, пока отвечаем Telegram
        _answer_callback(cbq, t(manager.lang, "cb_already_processed"))
        return

    verdict = (AccessRequestStatus.rejected if action == "reject"
               else AccessRequestStatus.approved)
    if not _decide(db, req, manager, verdict):
        db.rollback()
        _answer_callback(cbq, t(manager.lang, "cb_already_processed"))
        return

    if action == "restore":
        _restore_old_card(db, cbq, manager, req, int(parts[3]))
    elif action == "approve":
        user = User(
            tg_id=req.tg_id, name=req.name, phone=req.phone,
            lang=req.lang, is_active=True, is_manager=False,
        )
        db.add(user)
        db.flush()
        log_change(db, actor_id=manager.id, entity="users", entity_id=user.id,
                   field="created", old_value=None, new_value=user.name)
        db.commit()
        _answer_callback(cbq, t(manager.lang, "cb_approved"))
        send_message(req.tg_id, t(req.lang, "approved_ok"),
                     reply_markup=_open_app_keyboard(req.lang))
        # Ставки у нового человека нет: сразу просим её, иначе часы пойдут по 0 € (доска #44).
        text = t(manager.lang, "mgr_approved_confirm", name=req.name, phone=req.phone)
        url = mini_app_url()
        button = {"text": t(manager.lang, "set_rate_btn"), "web_app": {"url": f"{url}?rate={user.id}"}}
        markup = {"inline_keyboard": [[button]]} if url else None
        send_message(from_tg, text + "\n" + t(manager.lang, "mgr_set_rate"), reply_markup=markup)
    else:
        db.commit()
        _answer_callback(cbq, t(manager.lang, "cb_rejected"))
        send_message(req.tg_id, t(req.lang, "rejected_info"))
        send_message(
            from_tg,
            t(manager.lang, "mgr_rejected_confirm", name=req.name, phone=req.phone),
        )


def _restore_old_card(db: Session, cbq: dict, manager: User, req: AccessRequest,
                      user_id: int) -> None:
    """Кнопка «Вернуть»: заявка достаётся старой карточке, новая не создаётся."""
    person = db.get(User, user_id)
    if not returning.can_restore_for(person, req.phone):
        db.rollback()  # заявка остаётся нерешённой
        _answer_callback(cbq, t_plain(manager.lang, "cb_cannot_restore"))
        return
    returning.restore(db, actor=manager, user=person, tg_id=req.tg_id)
    try:
        db.commit()
    except IntegrityError:  # этот Telegram только что вошёл другим путём
        db.rollback()
        _answer_callback(cbq, t_plain(manager.lang, "cb_already_processed"))
        return
    _answer_callback(cbq, t_plain(manager.lang, "cb_restored"))
    send_message(person.tg_id, t(person.lang, "approved_ok"),
                 reply_markup=_open_app_keyboard(person.lang))
    send_message(cbq["from"]["id"], t(manager.lang, "mgr_restored", name=person.name))


def _answer_callback(cbq: dict, text: str) -> None:
    """answerCallbackQuery — всплывающий ответ на нажатие кнопки."""
    import httpx

    from app.bot.telegram import BOT_TOKEN
    if not BOT_TOKEN:
        return
    try:
        httpx.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/answerCallbackQuery",
            json={"callback_query_id": cbq["id"], "text": text},
            timeout=10,
        )
    except httpx.HTTPError:
        pass  # ответ на кнопку не критичен


# ---------- webhook ----------

def _check_secret(
    secret: str | None = Header(None, alias="X-Telegram-Bot-Api-Secret-Token"),
) -> None:
    if not WEBHOOK_SECRET:
        # Секрет не настроен — webhook не должен работать вообще (аудит, п.4).
        raise HTTPException(503, "webhook не настроен")
    # Сравниваем байты: на строке не из ASCII compare_digest падает (доска #48).
    if not hmac.compare_digest((secret or "").encode(), WEBHOOK_SECRET.encode()):
        raise HTTPException(403, "bad secret")


async def _signed_update(request: Request, _: None = Depends(_check_secret)) -> dict:
    """Тело читаем только после секрета: чужой запрос получает 403, что бы в нём ни было."""
    try:
        update_ = await request.json()
    except ValueError:
        raise HTTPException(422, "bad update") from None
    if not isinstance(update_, dict):
        raise HTTPException(422, "bad update")
    return update_


@router.post("/webhook")
def telegram_webhook(
    update: dict = Depends(_signed_update),
    db: Session = Depends(get_db),
):
    msg = update.get("message")
    cbq = update.get("callback_query")
    if cbq:
        _handle_callback(db, cbq)
        return {"ok": True}
    if not msg:
        return {"ok": True}  # другие типы апдейтов игнорируем
    chat_id = msg["chat"]["id"]
    tg_id = msg["from"]["id"]

    forwarded = msg.get("forward_origin") or msg.get("forward_date")
    if msg.get("contact") and forwarded and _user_by_tg(db, tg_id) is None:
        # пересланная визитка может нести старый номер: нужна кнопка «Поделиться»
        lang = _client_lang(msg["from"])
        send_message(chat_id, t(lang, "ask_contact"), reply_markup=_contact_keyboard(lang))
        return {"ok": True}
    if msg.get("contact"):
        reply, markup = _handle_contact(db, tg_id, msg["contact"], msg["from"])
        send_message(chat_id, reply, reply_markup=markup)
        return {"ok": True}

    text = (msg.get("text") or "").strip()
    command, _, payload = text.partition(" ")
    if command == "/start" and payload.strip():
        reply, markup = _handle_invite_start(db, tg_id, payload.strip(), msg["from"])
        send_message(chat_id, reply, reply_markup=markup)
        return {"ok": True}

    user = db.execute(
        select(User).where(User.tg_id == tg_id, User.is_active.is_(True))
    ).scalar_one_or_none()

    if user is None:
        # незнакомец: просим телефон (язык пока неизвестен — по языку клиента TG)
        lang = _client_lang(msg["from"])
        send_message(chat_id, t(lang, "ask_contact"),
                     reply_markup=_contact_keyboard(lang))
        return {"ok": True}

    if text.startswith("/start"):
        send_message(chat_id, t(user.lang, "already_linked", name=user.name),
                     reply_markup=_open_app_keyboard(user.lang))
    elif not user.is_manager:
        send_message(chat_id, t(user.lang, "hours_by_manager"),
                     reply_markup=_open_app_keyboard(user.lang))
    else:
        reply = _handle_hours(db, user, text)
        if isinstance(reply, dict):
            send_message(chat_id, reply["text"], reply_markup=reply["reply_markup"])
        else:
            send_message(chat_id, reply)
    return {"ok": True}
