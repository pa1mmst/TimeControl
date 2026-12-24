"""Место поля по точке или номеру участка (доска #55). Только для руководителя."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.services import geo

router = APIRouter(prefix="/api/geo", tags=["geo"],
                   dependencies=[Depends(require_manager_dep)])


def _province(name: str) -> str:
    if name not in geo.PROVINCES:
        raise AppError(422, "err_geo_province")
    return name


@router.get("/provinces")
def provinces():
    return list(geo.PROVINCES)


@router.get("/towns")
def towns(province: str, db: Session = Depends(get_db)):
    try:
        return geo.towns(db, _province(province))
    except geo.GeoUnavailable:
        raise AppError(503, "err_geo_unavailable") from None


@router.get("/point")
def point(
    lat: float = Query(ge=-90, le=90, allow_inf_nan=False),
    lon: float = Query(ge=-180, le=180, allow_inf_nan=False),
    db: Session = Depends(get_db),
):
    return geo.by_point(db, lat, lon)


@router.get("/parcel")
def parcel(
    province: str,
    town: str = Query(min_length=1, max_length=80),
    polygon: int = Query(ge=1, le=99999),
    number: int = Query(ge=1, le=99999),
    db: Session = Depends(get_db),
):
    try:
        return geo.by_parcel(db, _province(province), town.strip(), polygon, number)
    except geo.ParcelNotFound:
        raise AppError(404, "err_geo_parcel") from None
    except geo.GeoUnavailable:
        raise AppError(503, "err_geo_unavailable") from None
