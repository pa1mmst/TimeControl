"""Приглашения по ссылке (доска #24).

Ссылка сама по себе никого не привязывает (владелец, Telegram 20.12.2026):
открыть приложение может только тот аккаунт, номер которого совпал с номером,
записанным руководителем. Ссылка `t.me/<бот>?startapp=<код>` открывает
приложение, оно просит «Поделиться» номером, и Telegram присылает контакт
боту. Без главного Mini App (или на старом Telegram) — `?start=<код>` и та же
кнопка в чате бота. Здесь запоминается, кто какую ссылку открыл.

Ссылка одноразовая, живёт INVITE_DAYS дней, её можно отменить и выпустить
заново. У человека не больше одной неиспользованной и неотменённой ссылки
(частичный уникальный индекс в БД).
"""
import re
import secrets
from datetime import UTC, datetime, timedelta

import segno
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import (
    AccessRequest,
    AccessRequestStatus,
    Invite,
    InviteOpening,
    User,
)
from app.services.audit import log_change

INVITE_DAYS = 7
# Сколько последних цифр номера сравниваем (страна пишется по-разному).
PHONE_DIGITS = 9


def now_utc() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def phone_digits(phone: str | None) -> str:
    return "".join(ch for ch in phone or "" if ch.isdigit())


def _drop_trunk_zero(digits: str) -> str:
    """«+380 067 …» — частая запись: домашний 0 после кода Украины лишний."""
    if digits.startswith("3800") and len(digits) == 13:
        return "380" + digits[4:]
    return digits


def _has_country_code(digits: str) -> bool:
    """Код Украины или Испании набран без «+»: таких длинных домашних номеров нет."""
    return ((len(digits) == 12 and digits.startswith("380"))
            or (len(digits) == 13 and digits.startswith("3800"))
            or (len(digits) == 11 and digits.startswith(("346", "347", "348", "349"))))


def international_digits(phone: str | None) -> str:
    """Цифры номера с кодом страны («+34…», «0034…», «380…») или "", если кода нет.

    «+» перед номером без кода («+067…», «+612 345 678») кодом не считается:
    код страны не начинается с 0 и номер с ним длиннее PHONE_DIGITS цифр.
    """
    digits = phone_digits(phone)
    # «+» перед первой цифрой: «(+34) …», «Tel. +34 …»
    plus = re.match(r"[^\d+]*\+", phone or "")
    if plus and not digits.startswith("0") and len(digits) > PHONE_DIGITS:
        return _drop_trunk_zero(digits)
    if digits.startswith("00"):
        return _drop_trunk_zero(digits[2:])
    if _has_country_code(digits):
        return _drop_trunk_zero(digits)
    return ""


def phones_match(written: str | None, telegram: str | None) -> bool:
    """Номер, записанный руководителем, и номер аккаунта Telegram — один и тот же?

    С кодом страны («+34…», «0034…») сравниваются все цифры: у испанских и
    украинских номеров бывают одинаковые последние девять. Без кода —
    последние PHONE_DIGITS цифр.
    """
    ours, theirs = phone_digits(written), phone_digits(telegram)
    if not ours or not theirs:
        return False
    full = international_digits(written)
    if full:
        return full == theirs
    return ours[-PHONE_DIGITS:] == theirs[-PHONE_DIGITS:]


def is_live(invite: Invite, at: datetime | None = None) -> bool:
    """Ссылку ещё можно использовать: не использована, не отменена, не просрочена."""
    return (invite.used_at is None and invite.revoked_at is None
            and invite.expires_at > (at or now_utc()))


def can_be_invited(user: User) -> bool:
    return user.is_active and not user.is_manager and user.tg_id is None


def qr_data_uri(link: str) -> str:
    """QR-код ссылки картинкой для <img>; белый фон читается и в тёмной теме."""
    return segno.make(link, error="m", micro=False).svg_data_uri(
        scale=6, border=4, dark="#000", light="#fff",
    )


def find_by_token(db: Session, token: str) -> Invite | None:
    return db.execute(select(Invite).where(Invite.token == token)).scalar_one_or_none()


def _pending(db: Session, user_id: int) -> Invite | None:
    """Неиспользованная и неотменённая ссылка человека (может быть просроченной)."""
    return db.execute(
        select(Invite).where(Invite.user_id == user_id,
                             Invite.used_at.is_(None),
                             Invite.revoked_at.is_(None))
    ).scalar_one_or_none()


def states(db: Session, users: list[User]) -> dict[int, str]:
    """user_id -> joined (вошёл) | invited | expired | none. Один запрос."""
    waiting = [u.id for u in users if u.tg_id is None]
    pending: dict[int, Invite] = {}
    if waiting:
        rows = db.execute(
            select(Invite).where(Invite.user_id.in_(waiting),
                                 Invite.used_at.is_(None),
                                 Invite.revoked_at.is_(None))
        ).scalars()
        pending = {i.user_id: i for i in rows}
    at = now_utc()
    out = {}
    for u in users:
        if u.tg_id is not None:
            out[u.id] = "joined"
        elif u.id in pending:
            out[u.id] = "invited" if is_live(pending[u.id], at) else "expired"
        else:
            out[u.id] = "none"
    return out


def check_can_invite(user: User) -> None:
    if not user.is_active:
        raise AppError(400, "err_invite_inactive")
    if user.is_manager:
        raise AppError(400, "err_invite_manager")
    if user.tg_id is not None:
        raise AppError(409, "err_invite_joined")
    if len(phone_digits(user.phone)) < PHONE_DIGITS:
        raise AppError(400, "err_invite_phone")


def get_or_create(db: Session, *, actor: User, user: User, renew: bool = False) -> Invite:
    """Действующая ссылка человека; новой она становится при renew или просрочке.

    Повторный вызов (двойное нажатие, второй телефон) отдаёт ту же ссылку.
    """
    check_can_invite(user)
    user_id = user.id
    current = _pending(db, user_id)
    if current is not None:
        if is_live(current) and not renew:
            return current
        current.revoked_at = now_utc()
        db.flush()
    created = now_utc()
    invite = Invite(
        user_id=user_id, token=secrets.token_urlsafe(16), created_by=actor.id,
        created_at=created, expires_at=created + timedelta(days=INVITE_DAYS),
    )
    db.add(invite)
    log_change(db, actor_id=actor.id, entity="users", entity_id=user_id,
               field="invite", old_value=None, new_value="created")
    try:
        db.commit()
    except IntegrityError:
        # Второй запрос успел раньше: отдаём его ссылку, а не 500.
        db.rollback()
        current = _pending(db, user_id)
        if current is None:
            raise AppError(409, "err_invite_conflict")
        return current
    return invite


def revoke(db: Session, *, actor: User, user: User) -> None:
    revoke_pending(db, actor=actor, user=user)
    db.commit()


def revoke_pending(db: Session, *, actor: User, user: User) -> None:
    """Отменить неиспользованную ссылку человека. Коммит делает вызывающий код."""
    res = db.execute(
        update(Invite)
        .where(Invite.user_id == user.id, Invite.used_at.is_(None),
               Invite.revoked_at.is_(None))
        .values(revoked_at=now_utc())
    )
    if res.rowcount:
        log_change(db, actor_id=actor.id, entity="users", entity_id=user.id,
                   field="invite", old_value="created", new_value="revoked")


def disconnect_telegram(db: Session, *, actor: User, user: User) -> None:
    """«Отключить Telegram»: вошёл не тот или человек сменил аккаунт."""
    if actor.id == user.id:
        raise AppError(400, "err_tg_off_self")
    if user.tg_id is None:
        return
    log_change(db, actor_id=actor.id, entity="users", entity_id=user.id,
               field="tg_id", old_value=user.tg_id, new_value=None)
    user.tg_id = None
    db.commit()


def forget_wrong_phone_notice(db: Session, *, user: User) -> None:
    """Номер в карточке исправили: о новом несовпадении сказать руководителю снова."""
    db.execute(
        update(InviteOpening)
        .where(InviteOpening.invite_id.in_(
            select(Invite.id).where(Invite.user_id == user.id)))
        .values(manager_told=False)
    )


def remember_opening(db: Session, *, tg_id: int, invite: Invite) -> None:
    """Этот Telegram открыл эту ссылку и сейчас пришлёт номер."""
    opening = db.get(InviteOpening, tg_id)
    if opening is None:
        db.add(InviteOpening(tg_id=tg_id, invite_id=invite.id))
    else:
        opening.wrong_phone = False  # новая попытка
        if opening.invite_id != invite.id:
            opening.invite_id = invite.id
            opening.manager_told = False
    try:
        db.commit()
    except IntegrityError:
        db.rollback()  # то же открытие пришло дважды — запись уже есть


def opened_invite(db: Session, tg_id: int) -> tuple[InviteOpening, Invite] | None:
    """Ещё действующая ссылка, которую открывал этот Telegram."""
    opening = db.get(InviteOpening, tg_id)
    if opening is None:
        return None
    invite = db.get(Invite, opening.invite_id)
    if invite is None or not is_live(invite) or not can_be_invited(invite.user):
        return None
    return opening, invite


def _has_account(db: Session, tg_id: int) -> bool:
    return db.execute(select(User.id).where(User.tg_id == tg_id)).first() is not None


def open_in_app(db: Session, *, tg_id: int, token: str) -> str:
    """Приложение открыл ещё не вошедший человек: joined | waiting | dead | none.

    token — код из ссылки (start_param); без него — ссылка, открытая раньше.
    """
    if _has_account(db, tg_id):
        return "joined"
    if token:
        invite = find_by_token(db, token)
        if invite is None or not is_live(invite) or not can_be_invited(invite.user):
            return "dead"
    else:
        opened = opened_invite(db, tg_id)
        if opened is None:
            return "none"
        invite = opened[1]
    remember_opening(db, tg_id=tg_id, invite=invite)
    return "waiting"


def app_state(db: Session, tg_id: int) -> str:
    """Что стало с номером, который приложение попросило прислать боту."""
    if _has_account(db, tg_id):
        return "joined"
    opened = opened_invite(db, tg_id)
    if opened is None:
        # webhook мог привязать человека между двумя запросами
        return "joined" if _has_account(db, tg_id) else "dead"
    return "wrong_phone" if opened[0].wrong_phone else "waiting"


def link_telegram(
    db: Session, *, user_id: int, tg_id: int, invite_id: int | None = None,
) -> bool:
    """Привязать Telegram к человеку (номер уже проверен). False — опоздали.

    С invite_id ссылка гасится условным UPDATE, поэтому сработать она может
    только один раз. Остальные ссылки человека после входа тоже не работают.
    """
    at = now_utc()
    used = {"used_at": at, "used_tg_id": tg_id}
    if invite_id is not None:
        res = db.execute(
            update(Invite)
            .where(Invite.id == invite_id, Invite.used_at.is_(None),
                   Invite.revoked_at.is_(None), Invite.expires_at > at)
            .values(**used)
        )
        if res.rowcount != 1:
            db.rollback()
            return False
    try:
        res = db.execute(
            update(User)
            .where(User.id == user_id, User.tg_id.is_(None), User.is_active.is_(True))
            .values(tg_id=tg_id)
        )
    except IntegrityError:  # этот Telegram уже у другого человека
        db.rollback()
        return False
    if res.rowcount != 1:
        db.rollback()
        return False
    db.execute(
        update(Invite)
        .where(Invite.user_id == user_id, Invite.used_at.is_(None),
               Invite.revoked_at.is_(None))
        .values(**used)
    )
    db.execute(delete(InviteOpening).where(InviteOpening.tg_id == tg_id))
    # Заявка этого Telegram больше не нужна: человек уже вошёл.
    db.execute(
        update(AccessRequest)
        .where(AccessRequest.tg_id == tg_id,
               AccessRequest.status == AccessRequestStatus.pending)
        .values(status=AccessRequestStatus.approved, decided_at=at)
    )
    log_change(db, actor_id=user_id, entity="users", entity_id=user_id,
               field="tg_id", old_value=None, new_value=tg_id,
               reason="invite" if invite_id is not None else "phone")
    db.commit()
    return True
