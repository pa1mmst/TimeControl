"""Насколько имя из списка слышно во фразе (доска #78).

Модель выбирает номер, а здесь обычный код проверяет выбор: если во фразе так же хорошо
слышно другое имя («Ахмеду» — а Ахмедов двое), приложение спросит, а не угадает. Сравнение
по звучанию: распознавалка пишет «Хуану», а в списке «Juan». Ошибка в сторону «не похоже»
стоит одного лишнего вопроса, поэтому таблицы здесь простые.
"""
import re
import unicodedata
from difflib import SequenceMatcher

HEARD = 0.7    # с такой похожести слово считается этим именем
MARGIN = 0.1   # настолько соперник должен проигрывать, чтобы не спрашивать

_CYR = {
    "а": "a", "б": "b", "в": "b", "г": "g", "ґ": "g", "д": "d", "е": "e", "є": "e", "ё": "e",
    "ж": "h", "з": "s", "и": "i", "і": "i", "ї": "i", "й": "i", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h",
    "ц": "s", "ч": "ch", "ш": "sh", "щ": "sh", "ъ": "", "ы": "i", "ь": "", "э": "e",
    "ю": "iu", "я": "ia",
}
_LAT = [("ph", "f"), ("qu", "k"), ("ll", "l"), ("ck", "k"), ("sch", "sh"), ("j", "h"),
        ("y", "i"), ("w", "b"), ("v", "b"), ("q", "k"), ("x", "h"), ("z", "s"), ("ou", "u")]
# Начала слов: «поле три», «третье поле», «campo tres»
_NUMBERS = {
    "1": ("один", "одн", "перв", "перш", "uno", "primer"),
    "2": ("два", "две", "дві", "втор", "друг", "dos", "segund"),
    "3": ("три", "трет", "tres", "tercer"),
    "4": ("четыр", "четверт", "чотир", "cuatr", "cuart"),
    "5": ("пят", "п'ят", "cinco", "quint"),
    "6": ("шест", "шіст", "шост", "seis", "sext"),
    "7": ("сем", "седьм", "сім", "сьом", "siete", "septim", "séptim"),
    "8": ("восем", "восьм", "вісім", "ocho", "octav"),
    "9": ("девят", "дев'ят", "nueve", "noven"),
    "10": ("десят", "diez", "decim", "décim"),
}

# «El Idrissi», «La Loma»: артикль слышен в любой испанской фразе и именем не считается
_ARTICLES = {"el", "la", "los", "las", "de", "del"}
_AND = {"и", "й", "і", "та", "а", "y", "e", "con", "с", "з", "со", "із"}


def _digit(word: str) -> str | None:
    if word.isdigit():
        return str(int(word))
    return next((n for n, stems in _NUMBERS.items() for s in stems
                 if word.startswith(s) and len(word) - len(s) <= 3), None)


def _sound(word: str) -> str:
    """Как слово звучит, без падежного окончания: «Хуану» и «Juan» — «huan»."""
    word = unicodedata.normalize("NFC", word)
    cyr = any(ch in _CYR for ch in word)
    if cyr:
        out = "".join(_CYR.get(ch, ch) for ch in word)
    else:
        out = "".join(ch for ch in unicodedata.normalize("NFD", word)
                      if not unicodedata.combining(ch))
        for a, b in _LAT:
            out = out.replace(a, b)
        out = re.sub(r"c(?=[ei])", "s", out)
        out = re.sub(r"c(?!h)", "k", out)
    # «Rachid» по-французски — «Рашид»: ch и sh не различаем
    out = re.sub(r"(.)\1", r"\1", out.replace("ch", "sh"))
    return re.sub(r"(?<=..)[aeiou]+$", "", out)


def words(text: str) -> list[str]:
    return re.findall(r"[\w'’]+", text.replace("’", "'").lower())


def _alike(token: str, heard: list[str]) -> float:
    number = _digit(token) if token.isdigit() else None
    if number:
        return 1.0 if any(_digit(w) == number for w in heard) else 0.0
    sound = _sound(token)
    best = 0.0
    for w in map(_sound, heard):
        # «по» — это не начало слова «поле»: короткое слово сравнивается целиком
        if min(len(w), len(sound)) > 2 or w == sound:
            best = max(best, SequenceMatcher(None, sound, w).ratio())
    return best if best >= HEARD else 0.0


def said(name: str, heard: list[str]) -> float:
    """0 — имени во фразе не слышно; за каждое услышанное слово имени — до 1."""
    return max(places(name, heard), default=0.0)


def places(name: str, heard: list[str]) -> list[float]:
    """То же для каждого слова фразы: насколько имя слышно, если начать с него.

    Слова имени ищутся рядом: «Ахмед Бенали и Карим» — это не «Карим Бенали». Номер в
    названии обязателен: «на поле у Педро» — это не «Поле 3».
    """
    tokens = [w for w in words(name) if w not in _ARTICLES] or words(name)
    heard = [w for w in heard if w not in _ARTICLES] or heard
    if not tokens or not heard:
        return [0.0] * len(heard)
    n, found = len(tokens), []
    for i in range(len(heard)):
        windows = [heard[i:i + n]]
        # «ах мед»: распознавалка иногда рвёт незнакомое имя на два слова
        wide = heard[i:i + n + 1]
        windows += [[*wide[:k], wide[k] + wide[k + 1], *wide[k + 2:]] for k in range(len(wide) - 1)
                    if not _AND.intersection(wide[k:k + 2])]
        best = 0.0
        for x in windows:
            likes = {tok: _alike(tok, x) for tok in tokens}
            if all(like for tok, like in likes.items() if tok.isdigit()):
                best = max(best, sum(likes.values()))
        found.append(best)
    return found


def rivals(chosen: int, scores: dict[int, float]) -> list[int] | None:
    """Кого ещё могли иметь в виду. None — выбор модели слышен во фразе и он один."""
    mine = scores.get(chosen, 0.0)
    if mine <= 0:
        others = [i for i, s in scores.items() if s > 0]
    else:
        others = [i for i, s in scores.items() if i != chosen and s >= mine - MARGIN]
        if not others:
            return None
    return sorted(others, key=lambda i: -scores[i])
