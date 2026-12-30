"""Спросить или сказать, что сделать (доска #78, #81). Только руководитель; здесь ничего не пишется:
в ответе — слова и строки из данных, вопросы или шаги с запросами, которые приложение отправит
после «Да» обычным путём."""
import secrets
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.models import User
from app.services import speech
from app.services.command import ask, model, plan, prompt
from app.services.command import draft as d
from app.tz import today_local

router = APIRouter(prefix="/api/command", tags=["command"])

Text = Annotated[str, Field(min_length=1, max_length=plan.MAX_TEXT)]


class Meant(BaseModel):
    kind: d.Kind
    id: d.Ref


class TextIn(BaseModel):
    """meant — кого человек выбрал, когда приложение спросило об имени из вопроса."""
    text: Text
    meant: list[Meant] = Field(default=[], max_length=20)


class CheckIn(BaseModel):
    """Фраза, что предложила модель, и ответы человека на вопросы."""
    text: Text
    key: str = Field(pattern=r"^[0-9a-f]{16}$")
    draft: d.Draft
    answers: dict[str, int | str | list[int | str]] = Field(default={}, max_length=200)
    skip: list[int | str] = Field(default=[], max_length=200)


def _ready() -> None:
    if not (speech.available() and model.available()):
        raise AppError(503, "err_command_off")


def _plan(db: Session, actor: User, draft: d.Draft, *, text: str, key: str,
          answers: dict[str, Any], skip: list[int | str]) -> dict:
    out = plan.Planner(db, actor, draft, text=text, key=key, answers=answers, skip=skip).run()
    return {"text": text, "key": key, "draft": draft.model_dump(mode="json", by_alias=True), **out}


def _understand(db: Session, actor: User, text: str, meant: list[Meant] = ()) -> dict:
    today = today_local()
    names = [(m.kind, m.id, plan.name_of(db, m.kind, m.id)) for m in meant]
    draft, answer = ask.Talk(db, actor, today, text, [x for x in names if x[2]]).run()
    db.refresh(actor)
    return _plan(db, actor, draft, text=text, key=secrets.token_hex(8), answers={}, skip=[]) \
        | ({"answer": answer} if answer else {})


@router.get("")
def status(actor: User = Depends(require_manager_dep)):
    """Показывать ли кнопку: распознавалка и ключ на месте."""
    on = speech.available() and model.available()
    if on:
        model.warm_up()
    return {"on": on}


@router.post("/listen")
def listen(data: bytes = Body(media_type="audio/wav"), db: Session = Depends(get_db),
           actor: User = Depends(require_manager_dep)):
    _ready()
    lang = actor.lang.value
    hints = prompt.hints(db, today_local())
    db.rollback()
    text = speech.recognize(data, lang, hints)[:plan.MAX_TEXT]
    if not text:
        raise AppError(422, "err_command_silence")
    return _understand(db, actor, text)


@router.post("/parse")
def parse(body: TextIn, db: Session = Depends(get_db),
          actor: User = Depends(require_manager_dep)):
    """Человек написал или поправил услышанное руками."""
    _ready()
    text = " ".join(body.text.split())
    if not text:
        raise AppError(422, "err_command_silence")
    return _understand(db, actor, text, body.meant)


@router.post("/check")
def check(body: CheckIn, db: Session = Depends(get_db),
          actor: User = Depends(require_manager_dep)):
    """Ответили на вопрос или убрали строку: тот же разбор без обращения к модели."""
    return _plan(db, actor, body.draft, text=body.text, key=body.key,
                 answers=body.answers, skip=body.skip)
