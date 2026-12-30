"""«Написать людям» (доска #82). Только руководитель."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_manager_dep
from app.models import User
from app.schemas import Sendable
from app.services import announce

router = APIRouter(prefix="/api/messages", tags=["messages"])

TEXT_MAX = 1000  # то же в webapp/src/55a_announce.js
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_MAX)]


class MessageIn(BaseModel):
    to: Literal["all", "job", "person"]
    task_id: int | None = None
    user_id: int | None = None
    text: Text


class MessageSend(MessageIn, Sendable):
    seen: list[int] = Field(max_length=2000)  # кому показано «получат»


@router.get("/options")
def options(db: Session = Depends(get_db), actor: User = Depends(require_manager_dep)):
    return announce.options(db, actor)


@router.post("/preview")
def preview(body: MessageIn, db: Session = Depends(get_db),
            actor: User = Depends(require_manager_dep)):
    return announce.preview(db, actor, body.to, body.task_id, body.user_id, body.text)


@router.post("/send")
def send(body: MessageSend, db: Session = Depends(get_db),
         actor: User = Depends(require_manager_dep)):
    return announce.send(db, actor, body)
