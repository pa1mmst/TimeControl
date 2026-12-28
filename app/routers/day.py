"""
День руководителя (доска #16): «Сегодня», расстановка утром, часы вечером.
Только руководитель. Логика — app/services/day.py.
"""
from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_manager_dep
from app.models import User
from app.schemas import CrewIn
from app.services import day as svc
from app.tz import today_local

router = APIRouter(prefix="/api/day", tags=["day"])


class AssignIn(BaseModel):
    work_date: date | None = None
    task_id: int
    user_ids: list[int] = Field(min_length=0, max_length=500)
    # set: на работе ровно эти люди; add: добавить к тем, кто уже там
    mode: Literal["set", "add"] = "set"


class UnassignIn(BaseModel):
    work_date: date | None = None
    task_id: int
    user_id: int


class CopyIn(BaseModel):
    work_date: date | None = None
    task_id: int


class JobHoursIn(BaseModel):
    work_date: date | None = None
    task_id: int
    hours: Decimal = Field(gt=0, le=24, decimal_places=2)
    # Что было на экране: user_id -> часы (None — пусто). Отправка из телефона может дойти
    # позже (доска #46): кому этого не показывали или у кого уже другое — не трогаем.
    seen: dict[int, Decimal | None] | None = None
    seen_other: dict[int, Decimal] | None = None
    whole_day: bool = False  # окошко показало все поля дня (доска #57)


class PersonHoursIn(BaseModel):
    work_date: date | None = None
    task_id: int
    user_id: int
    # 0 = «не работал(а)»
    hours: Decimal = Field(ge=0, le=24, decimal_places=2)
    # Что было на экране (None — пусто); не прислали — не сверяем (доска #46).
    seen: Decimal | None = None
    seen_other: Decimal | None = None  # его часы на других работах, как на экране


class Written(BaseModel):
    task_id: int
    work_date: date


class AskFinishedIn(BaseModel):
    jobs: list[Written] = Field(min_length=1, max_length=500)


class KeepOpenIn(BaseModel):
    task_ids: list[int] = Field(min_length=1, max_length=500)


@router.get("")
def get_day(
    work_date: date | None = None,
    db: Session = Depends(get_db),
    manager: User = Depends(require_manager_dep),
):
    return svc.day_view(db, work_date or today_local())


@router.post("/assign")
def assign(body: AssignIn, db: Session = Depends(get_db),
           manager: User = Depends(require_manager_dep)):
    return svc.assign(db, actor=manager, d=body.work_date or today_local(),
                      task_id=body.task_id, user_ids=body.user_ids, mode=body.mode)


@router.post("/unassign")
def unassign(body: UnassignIn, db: Session = Depends(get_db),
             manager: User = Depends(require_manager_dep)):
    return svc.unassign(db, actor=manager, d=body.work_date or today_local(),
                        task_id=body.task_id, user_id=body.user_id)


@router.post("/job")
def send_crew(body: CrewIn, db: Session = Depends(get_db),
              manager: User = Depends(require_manager_dep)):
    return svc.send_crew(db, actor=manager, d=body.work_date or today_local(), data=body)


@router.post("/copy")
def copy_job(body: CopyIn, db: Session = Depends(get_db),
             manager: User = Depends(require_manager_dep)):
    return svc.copy_job(db, actor=manager, d=body.work_date or today_local(),
                        task_id=body.task_id)


@router.post("/hours")
def job_hours(body: JobHoursIn, db: Session = Depends(get_db),
              manager: User = Depends(require_manager_dep)):
    return svc.job_hours(db, actor=manager, d=body.work_date or today_local(),
                         task_id=body.task_id, hours=body.hours, seen=body.seen,
                         seen_other=body.seen_other, whole_day=body.whole_day)


@router.post("/person-hours")
def person_hours(body: PersonHoursIn, db: Session = Depends(get_db),
                 manager: User = Depends(require_manager_dep)):
    check = {"seen": body.seen} if "seen" in body.model_fields_set else {}
    return svc.person_hours(db, actor=manager, d=body.work_date or today_local(),
                            task_id=body.task_id, user_id=body.user_id, hours=body.hours,
                            seen_other=body.seen_other, **check)


@router.post("/ask-finished")
def ask_finished(body: AskFinishedIn, db: Session = Depends(get_db),
                 manager: User = Depends(require_manager_dep)):
    return svc.ask_finished(db, [(j.task_id, j.work_date) for j in body.jobs])


@router.post("/keep-open")
def keep_open(body: KeepOpenIn, db: Session = Depends(get_db),
              manager: User = Depends(require_manager_dep)):
    return svc.keep_open(db, actor=manager, task_ids=body.task_ids)
