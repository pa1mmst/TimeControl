"""
Место поля из испанских официальных баз (доска #55): Catastro и SIGPAC.

Наружу уходят только координаты или номер участка, без имён. Запрос делается, только
когда руководитель сам что-то выбрал; повторов нет (Catastro блокирует адрес, который
спрашивает слишком часто), удачный ответ хранится в базе и второй раз не спрашивается.

Условия: снимки IGN и данные SIGPAC — CC BY 4.0, источник Catastro — D.G. del Catastro;
подпись стоит на карте (webapp/src/57_map.js).
"""
import json
import logging
import re
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.models import GeoCache

log = logging.getLogger(__name__)

CATASTRO = "https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero"
SIGPAC = "https://sigpac-hubcloud.es"
TIMEOUT = 6.0                          # секунд на один запрос
CACHE_TTL = timedelta(days=180)        # заявленные культуры меняются раз в год

# Названия — как их пишет сам Catastro. Страны Басков и Наварры у него нет.
PROVINCES = (
    "A CORUÑA", "ALACANT", "ALBACETE", "ALMERIA", "ASTURIAS", "AVILA", "BADAJOZ",
    "BARCELONA", "BURGOS", "CACERES", "CADIZ", "CANTABRIA", "CASTELLO", "CEUTA",
    "CIUDAD REAL", "CORDOBA", "CUENCA", "GIRONA", "GRANADA", "GUADALAJARA", "HUELVA",
    "HUESCA", "ILLES BALEARS", "JAEN", "LA RIOJA", "LAS PALMAS", "LEON", "LLEIDA", "LUGO",
    "MADRID", "MALAGA", "MELILLA", "MURCIA", "OURENSE", "PALENCIA", "PONTEVEDRA",
    "S.C. TENERIFE", "SALAMANCA", "SEGOVIA", "SEVILLA", "SORIA", "TARRAGONA", "TERUEL",
    "TOLEDO", "VALENCIA", "VALLADOLID", "ZAMORA", "ZARAGOZA",
)

# Культуры — наши ключи: названия на языке человека даёт приложение (t('crop.<ключ>')).
# Код продукта, который заявили на субсидию (SIGPAC cod_producto).
_PRODUCTS = {
    1: "wheat", 3: "wheat", 325: "wheat", 4: "corn", 326: "corn", 5: "barley",
    20: "fallow", 21: "fallow", 23: "fallow", 24: "fallow", 25: "fallow", 33: "sunflower",
    60: "alfalfa", 80: "rice", 99: "potato", 101: "olive", 103: "grape", 221: "grape",
    104: "almond", 105: "peach", 106: "nectarine", 107: "apricot", 108: "pear",
    109: "apple", 110: "cherry", 111: "plum", 506: "plum", 112: "walnut", 113: "fruit",
    122: "carob", 124: "pistachio", 152: "pepper", 153: "melon", 155: "lettuce",
    156: "watermelon", 157: "onion", 164: "artichoke", 193: "vegetables", 197: "tomato",
    198: "tomato", 206: "orange", 356: "orange", 435: "orange", 207: "lemon",
    432: "lemon", 434: "lemon", 208: "grapefruit", 209: "mandarin", 210: "mandarin",
    1005: "mandarin", 1009: "mandarin", 1010: "mandarin", 212: "kiwi", 604: "kiwi",
    213: "persimmon", 214: "loquat", 217: "pomegranate", 218: "fig", 343: "avocado",
    941: "citrus",
}
# Использование участка по SIGPAC. Дороги, дома, лес и пастбища культуры не называют.
_USES = {
    "CI": "citrus", "CF": "citrus", "CS": "citrus", "CV": "citrus", "OC": "citrus",
    "FY": "fruit", "FF": "fruit", "FS": "nuts", "FL": "nuts", "FV": "nuts",
    "OV": "olive", "OF": "olive", "VI": "vine", "VF": "vine", "VO": "vine",
    "TA": "arable", "TH": "vegetables", "IV": "greenhouse",
}
# Слова из описания культуры в Catastro — когда SIGPAC не ответил.
_CATASTRO_WORDS = (
    ("AGRIOS", "citrus"), ("FRUTAL", "fruit"), ("OLIV", "olive"), ("VIÑA", "vine"),
    ("ALMENDRO", "almond"), ("ALGARROBO", "carob"), ("ARROZ", "rice"),
    ("HUERTA", "vegetables"),
)

CROPS = frozenset(_PRODUCTS.values()) | frozenset(_USES.values()) | {
    key for _, key in _CATASTRO_WORDS}


class GeoUnavailable(Exception):
    """Служба не ответила или ответила непонятно."""


class ParcelNotFound(Exception):
    """Catastro такого участка не знает."""


# ---------- разбор ----------

_SMALL = {"de", "del", "la", "las", "el", "los", "y", "i", "en", "les", "dels"}


def title_place(text: str) -> str:
    """«PLA DE CORBERA, ALZIRA (VALENCIA)» → «Pla de Corbera, Alzira (Valencia)»."""
    out, first = [], True
    for token in re.split(r"(\s+|[(),/.\-])", text.strip().lower()):
        if not token:
            continue
        if not token[0].isalpha():
            out.append(token)
            if token.strip() in (",", "(", "/", "."):
                first = True
            continue
        if token.startswith(("l'", "d'")) and len(token) > 2:
            token = (token[0].upper() if first else token[0]) + "'" + token[2:].capitalize()
        elif first or token not in _SMALL:
            token = token[0].upper() + token[1:]
        out.append(token)
        first = False
    return "".join(out)


def _ldt_place(ldt: str) -> str | None:
    """«Polígono 10 Parcela 20 PLA DE CORBERA. ALZIRA (VALENCIA)» → место без номеров.

    У участка с постройкой перед номерами и после них бывают служебные коды:
    «PL POLIGONO 09 32 Polígono 9 Parcela 32 001600700YJ23H PLA DE CORBERA. …».
    """
    text = re.split(r"Pol[ií]gono\s+\d+\s+Parcela\s+\d+", ldt, flags=re.IGNORECASE)[-1]
    text = re.sub(r"^\s*(?=\S*\d)[0-9A-Z]{10,}\b", "", text)
    head, dot, tail = text.strip().rpartition(". ")
    text = f"{head}, {tail}" if dot else tail
    return title_place(text) if text else None


def _dt_place(dt: dict) -> str | None:
    """Место из разобранного адреса Catastro: урочище, муниципалитет (провинция)."""
    locs = dt.get("locs") or {}
    rural = (locs.get("lors") or {}).get("lorus") or \
        ((locs.get("lous") or {}).get("lourb") or {}).get("lorus") or {}
    town = dt.get("nm") or ""
    if dt.get("np"):
        town = f"{town} ({dt['np']})"
    text = ", ".join(x for x in (rural.get("npa"), town) if x)
    return title_place(text) if text else None


def _catastro_crop(description: str) -> str | None:
    upper = description.upper()
    return next((key for word, key in _CATASTRO_WORDS if word in upper), None)


# ---------- запросы ----------

def _get_json(url: str, params: dict | None = None):
    """Один запрос без повторов. Всё, что не разобралось, — GeoUnavailable."""
    try:
        response = httpx.get(url, params=params, timeout=TIMEOUT, follow_redirects=False)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("geo: %s не ответил: %s", url, type(exc).__name__)
        raise GeoUnavailable from exc


def _catastro(service: str, method: str, params: dict) -> dict:
    data = _get_json(f"{CATASTRO}/{service}.svc/json/{method}", params)
    result = data.get(f"{method}Result") if isinstance(data, dict) else None
    if result is None and isinstance(data, dict):
        # Callejero отвечает под другим именем: consulta_dnpppResult и подобные.
        result = next((v for k, v in data.items() if k.startswith("consulta_")), None)
    if not isinstance(result, dict):
        raise GeoUnavailable
    return result


def _catastro_parcel(province: str, town: str, polygon: int, parcel: int):
    """(ссылка участка, место, культура). ParcelNotFound — такого нет."""
    result = _catastro("COVCCallejero", "Consulta_DNPPP", {
        "Provincia": province, "Municipio": town, "Poligono": polygon, "Parcela": parcel})
    if result.get("lerr"):
        raise ParcelNotFound
    try:
        if "bico" in result:
            bi = result["bico"]["bi"]
            rc, dt = bi["idbi"]["rc"], bi["dt"]
            crops = [x.get("dspr", {}).get("dcc", "") for x in result["bico"].get("lspr") or []]
        else:  # на участке несколько объектов (дом и земля)
            first = result["lrcdnp"]["rcdnp"][0]
            rc, dt, crops = first["rc"], first["dt"], []
        reference = rc["pc1"] + rc["pc2"]
    except (KeyError, IndexError, TypeError) as exc:
        raise GeoUnavailable from exc
    crop = next((c for c in map(_catastro_crop, crops) if c), None)
    return reference, _dt_place(dt), crop


def _catastro_point(reference: str) -> tuple[float, float]:
    """Середина участка: (широта, долгота)."""
    result = _catastro("COVCCoordenadas", "Consulta_CPMRC", {
        "Provincia": "", "Municipio": "", "SRS": "EPSG:4326", "RefCat": reference})
    try:
        geo = result["coordenadas"]["coord"][0]["geo"]
        return round(float(geo["ycen"]), 6), round(float(geo["xcen"]), 6)
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise GeoUnavailable from exc


def _catastro_at(lat: float, lon: float) -> str | None:
    """Место в этой точке; None — участка тут нет (море, дорога, Баскония, Наварра)."""
    result = _catastro("COVCCoordenadas", "Consulta_RCCOOR", {
        "CoorX": lon, "CoorY": lat, "SRS": "EPSG:4326"})
    try:
        return _ldt_place(result["coordenadas"]["coord"][0]["ldt"])
    except (KeyError, IndexError, TypeError):
        return None


def _recintos(url: str) -> list[dict]:
    data = _get_json(url)
    if not isinstance(data, list) or not all(isinstance(r, dict) for r in data):
        raise GeoUnavailable
    return data


_KEYS = ("provincia", "municipio", "agregado", "zona", "poligono", "parcela")


def _declared(recinto: dict) -> list[dict]:
    """Что заявили на субсидию на этом участке (все его куски)."""
    params = {key: recinto[key] for key in _KEYS}
    data = _get_json(f"{SIGPAC}/ogcapi/collections/cultivo_declarado/items",
                     {**params, "f": "json", "skipGeometry": "true", "limit": 200})
    if not isinstance(data, dict) or not isinstance(data.get("features"), list):
        raise GeoUnavailable
    return [f.get("properties") or {} for f in data["features"]]


def _declared_crop(rows: list[dict], recinto: int | None = None) -> str | None:
    """Самая большая по площади заявленная культура участка (или одного его куска)."""
    areas: dict[str, float] = {}
    for row in rows:
        key = _PRODUCTS.get(row.get("parc_producto"))
        if key and (recinto is None or row.get("recinto") == recinto):
            areas[key] = areas.get(key, 0) + (row.get("parc_supcult") or 0)
    return max(areas, key=areas.get) if areas else None


def _use_crop(recintos: list[dict]) -> str | None:
    areas: dict[str, float] = {}
    for r in recintos:
        key = _USES.get(r.get("uso_sigpac"))
        if key:
            areas[key] = areas.get(key, 0) + (r.get("superficie") or 0)
    return max(areas, key=areas.get) if areas else None


# ---------- кэш ----------

def _cached(db: Session, key: str):
    row = db.get(GeoCache, key)
    if row is None or row.created_at < _now() - CACHE_TTL:
        return None
    return json.loads(row.value)


def _remember(db: Session, key: str, value) -> None:
    row = insert(GeoCache).values(key=key, value=json.dumps(value, ensure_ascii=False),
                                  created_at=_now())
    db.execute(row.on_conflict_do_update(
        index_elements=["key"],
        set_={"value": row.excluded.value, "created_at": row.excluded.created_at}))
    db.commit()


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


# ---------- что спрашивает приложение ----------

def towns(db: Session, province: str) -> list[str]:
    """Муниципалитеты провинции. GeoUnavailable — список не получен."""
    key = f"towns:{province}"
    if (found := _cached(db, key)) is not None:
        return found
    result = _catastro("COVCCallejero", "ObtenerMunicipios",
                       {"Provincia": province, "Municipio": ""})
    try:
        names = sorted(m["nm"] for m in result["municipiero"]["muni"])
    except (KeyError, TypeError) as exc:
        raise GeoUnavailable from exc
    _remember(db, key, names)
    return names


def by_point(db: Session, lat: float, lon: float) -> dict:
    """Место и культура в точке. failed — какая-то служба не ответила: ответ неполный."""
    lat, lon = round(lat, 6), round(lon, 6)
    key = f"point:{lat:.6f},{lon:.6f}"
    if (found := _cached(db, key)) is not None:
        return found
    failed = False
    place = crop = None
    try:
        place = _catastro_at(lat, lon)
    except GeoUnavailable:
        failed = True
    try:
        here = _recintos(f"{SIGPAC}/servicioconsultassigpac/query/recinfobypoint/4326/"
                         f"{lon:.6f}/{lat:.6f}.json")
        if here:
            spot = here[0]
            crop = _use_crop([spot])
            if all(k in spot for k in (*_KEYS, "recinto")):
                # заявленная культура точнее вида участка: сначала она
                crop = _declared_crop(_declared(spot), spot["recinto"]) or crop
    except GeoUnavailable:
        failed = True
    answer = {"place": place, "crop": crop, "failed": failed}
    if not failed:
        _remember(db, key, answer)
    return answer


def by_parcel(db: Session, province: str, town: str, polygon: int, parcel: int) -> dict:
    """Участок по номеру: середина участка, место, культура.

    ParcelNotFound — такого нет; GeoUnavailable — Catastro не ответил (без него нет точки).
    """
    key = f"parcel:{province}|{town.upper()}|{polygon}|{parcel}"
    if (found := _cached(db, key)) is not None:
        return found
    reference, place, crop = _catastro_parcel(province, town, polygon, parcel)
    lat, lon = _catastro_point(reference)
    failed = False
    try:
        # Коды провинции и муниципалитета SIGPAC — первые пять знаков ссылки Catastro.
        pieces = _recintos(f"{SIGPAC}/servicioconsultassigpac/query/recinfoparc/"
                           f"{int(reference[:2])}/{int(reference[2:5])}/0/0/{polygon}/{parcel}.json")
        if pieces and all(k in pieces[0] for k in _KEYS):
            crop = _declared_crop(_declared(pieces[0])) or _use_crop(pieces) or crop
        else:
            crop = _use_crop(pieces) or crop
    except (GeoUnavailable, ValueError):
        failed = True
    answer = {"lat": lat, "lon": lon, "place": place, "crop": crop, "failed": failed}
    if not failed:
        _remember(db, key, answer)
    return answer
