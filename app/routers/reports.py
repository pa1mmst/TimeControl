"""
Отчёты (SPEC п.19, п.27). Роутер тонкий (аудит, п.14): вся бизнес-логика —
в app/services/reports.py; здесь только HTTP: пути, парсеры и коды ошибок.
Ответы — словари: структуры разные, плодить схемы на каждый отчёт нет смысла.
"""
import re
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.bot import telegram
from app.bot.i18n import t_plain
from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.models import User
from app.schemas import ClientPdfIn, EsNameIn
from app.services import client_report as spanish
from app.services import client_report_pdf
from app.services.history import PAGE, changes
from app.services.payroll import money_json
from app.services.reports import (
    client_report,
    location_report,
    summary_report,
    task_report,
    user_report,
)

# Все отчёты — только для руководителя (аудит, п.1–3).
router = APIRouter(
    prefix="/api/reports",
    tags=["reports"],
    dependencies=[Depends(require_manager_dep)],
)


@router.get("/summary")
def report_summary(start: date, end: date, db: Session = Depends(get_db)):
    """Вкладка «Отчёты»: работы, часы и деньги за период; по людям, заказчикам, полям."""
    return money_json(summary_report(db, start, end))


@router.get("/changes")
def report_changes(
    before: int | None = None,
    limit: int = Query(PAGE, ge=1, le=200),
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """«Кто что менял»: журнал изменений словами, новое сверху."""
    return changes(db, actor.lang, before=before, limit=limit)


@router.get("/user/{user_id}")
def report_user(
    user_id: int,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
):
    """Сколько часов, за какие дни, где, сколько заработал, статус выплат."""
    data = user_report(db, user_id, start, end)
    if data is None:
        raise AppError(404, "err_worker_not_found")
    return data


@router.get("/task/{task_id}")
def report_task(task_id: int, db: Session = Depends(get_db)):
    """Кто назначен, группы/учётчики, часы по людям и всего (SPEC п.11)."""
    data = task_report(db, task_id)
    if data is None:
        raise AppError(404, "err_task_not_found")
    return data


@router.get("/location/{location_id}")
def report_location(
    location_id: int,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
):
    """Какие задания, какие люди, сколько часов на этом месте."""
    data = location_report(db, location_id, start, end)
    if data is None:
        raise AppError(404, "err_location_not_found")
    return data


@router.get("/client/{client_id}")
def report_client(
    client_id: int,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Все локации, задания, люди и общее число часов заказчика (SPEC п.18)."""
    data = client_report(db, client_id, start, end, actor.lang)
    if data is None:
        raise AppError(404, "err_client_not_found")
    return data


# ---------- Отчёт заказчику на испанском (доска #79) ----------

def _spanish(db: Session, client_id: int, start: date, end: date) -> tuple[dict, str]:
    if start > end:
        raise AppError(422, "err_report_dates")
    data = spanish.build(db, client_id, start, end)
    if data is None:
        raise AppError(404, "err_client_not_found")
    return data, spanish.as_text(data)


@router.get("/client-es/{client_id}")
def report_client_es(client_id: int, start: date, end: date, db: Session = Depends(get_db)):
    """Текст для заказчика — ровно тот, что уйдёт, и то, о чём предупредить руководителя."""
    data, text = _spanish(db, client_id, start, end)
    return {
        "client": data["client"],
        "text": text,
        "seen": spanish.digest(text),
        "total_hours": money_json(data["total"]),
        "names": data["names"],
        "missing": data["missing"],
    }


@router.put("/es-names")
def save_es_name(
    body: EsNameIn,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Как название пишется по-испански; повтор ничего не меняет."""
    spanish.save_name(db, actor.id, body.source, body.es, body.only_new)
    return {"ok": True}


@router.post("/client-es/{client_id}/pdf")
def send_client_pdf(
    client_id: int,
    body: ClientPdfIn,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """PDF приходит руководителю в чат с ботом: заказчику перешлёт он сам."""
    data, text = _spanish(db, client_id, body.start, body.end)
    if spanish.digest(text) != body.seen:
        raise AppError(409, "err_report_changed")
    if not text:
        raise AppError(409, "err_report_empty")
    safe = re.sub(r'[\\/:*?"<>|\s]+', " ", data["client_es"]).strip()[:60]
    sent = telegram.send_document(
        actor.tg_id, f"Informe {safe} {body.start} {body.end}.pdf",
        client_report_pdf.render(data),
        t_plain(actor.lang, "report_pdf_caption", name=data["client"]["name"]))
    if not sent:
        raise AppError(502, "err_report_pdf_failed")
    return {"ok": True}
