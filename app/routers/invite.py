"""
Вход по приглашению из Mini App (доска #24): человек ещё не в системе, поэтому
вместо require_actor проверяется только подпись initData.

Приложение не привязывает само: номер Telegram присылает боту отдельным
сообщением (WebApp.requestContact), и сверяет его webhook (app/bot/router.py).
"""
import json

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.auth import check_init_data
from app.bot.telegram import bot_username
from app.db import get_db
from app.services import invites

router = APIRouter(prefix="/api/invite", tags=["invite"])


def _signed(
    x_telegram_init_data: str = Header(..., alias="X-Telegram-Init-Data"),
) -> tuple[int, str]:
    """(tg_id, код из ссылки) — только из подписанных Telegram данных."""
    pairs = check_init_data(x_telegram_init_data)
    try:
        tg_id = int(json.loads(pairs["user"])["id"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(401, "Нет данных пользователя в initData")
    return tg_id, pairs.get("start_param", "")


@router.post("/open")
def open_invite(signed: tuple[int, str] = Depends(_signed), db: Session = Depends(get_db)):
    """Открыли приложение по приглашению: запомнить ссылку перед «Поделиться»."""
    tg_id, token = signed
    state = invites.open_in_app(db, tg_id=tg_id, token=token)
    bot_link = lang = None
    current = invites.opened_invite(db, tg_id) if state == "waiting" else None
    if current:
        invite = current[1]
        lang = invite.user.lang  # экран — на языке человека, не его Telegram
        # запасной путь для старого Telegram: тот же код в чате бота
        bot = bot_username()
        if bot:
            bot_link = f"https://t.me/{bot}?start={invite.token}"
    return {"state": state, "lang": lang, "bot_link": bot_link}


@router.get("/state")
def invite_state(signed: tuple[int, str] = Depends(_signed), db: Session = Depends(get_db)):
    """joined | waiting | wrong_phone | dead — приложение спрашивает после «Поделиться»."""
    return {"state": invites.app_state(db, signed[0])}
