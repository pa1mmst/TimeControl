"""Границы того, что сервер принимает в часах и деньгах (доска #42)."""
from datetime import date, timedelta
from decimal import Decimal

from app.errors import AppError
from app.tz import today_local

# Часы и авансы задним числом — не старше полугода: опечатка в годе (ровно год назад)
# в эту границу не проходит, а забытое за несколько месяцев записать можно.
MAX_BACKDATE_DAYS = 180
MAX_DAY_HOURS = Decimal(24)        # у одного человека за день по всем работам
MAX_RATE = Decimal(1000)           # € за час
MAX_AMOUNT = Decimal(100_000)      # € одним авансом


def check_not_too_old(d: date) -> None:
    if d < today_local() - timedelta(days=MAX_BACKDATE_DAYS):
        raise AppError(409, "err_date_too_old", days=MAX_BACKDATE_DAYS)


def check_hours_date(d: date) -> None:
    """Дата, за которую создают новые часы."""
    if d > today_local():
        raise AppError(409, "err_hours_future")
    check_not_too_old(d)


def check_rate_date(d: date) -> None:
    """С какого дня действует новая ставка: не из будущего и не старше полугода."""
    if d > today_local():
        raise AppError(409, "err_rate_future")
    check_not_too_old(d)


def check_advance_date(d: date) -> None:
    if d > today_local():
        raise AppError(409, "err_advance_future")
    check_not_too_old(d)
