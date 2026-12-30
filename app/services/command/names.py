"""Насколько имя из списка слышно во фразе (доска #78).

Модель выбирает номер, а здесь обычный код проверяет выбор: если во фразе так же хорошо
слышно другое имя («Ахмеду» — а Ахмедов двое), приложение спросит, а не угадает. Сравнение
по звучанию: распознавалка пишет «Хуану», а в списке «Juan». Ошибка в сторону «не похоже»
стоит одного лишнего вопроса, поэтому таблицы здесь простые.
"""
import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache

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
AND = {"и", "й", "і", "та", "а", "y", "e", "con", "с", "з", "со", "із"}


def _digit(word: str) -> str | None:
    if word.isdigit():
        return str(int(word))
    return next((n for n, stems in _NUMBERS.items() for s in stems
                 if word.startswith(s) and len(word) - len(s) <= 3), None)


@lru_cache(4096)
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


def words(text: str, *, lower: bool = True) -> list[str]:
    found = re.findall(r"[\w'’]+", text.replace("’", "'"))
    return [w.lower() for w in found] if lower else found


@lru_cache(65536)
def _alike(token: str, word: str) -> float:
    number = _digit(token) if token.isdigit() else None
    if number:
        return float(_digit(word) == number)
    one, two = _sound(token), _sound(word)
    # «по» — это не начало слова «поле»: короткое слово сравнивается целиком
    if min(len(one), len(two)) <= 2 and one != two:
        return 0.0
    like = SequenceMatcher(None, one, two).ratio()
    return like if like >= HEARD else 0.0


def said(name: str, heard: list[str]) -> float:
    """0 — имени во фразе не слышно; за каждое услышанное слово имени — до 1."""
    return max(places(name, heard), default=0.0)


Hit = tuple[tuple[tuple[int, ...], float], ...]  # по словам имени: где услышано и насколько


def _hits(name: str, heard: list[str]) -> tuple[Hit, ...]:
    return _find(name, tuple(heard))


@lru_cache(4096)  # одну фразу сверяют со всей бригадой много раз: без этого — секунды
def _find(name: str, heard: tuple[str, ...]) -> tuple[Hit, ...]:
    """Окна фразы, где слышно имя: какие слова на него похожи и насколько.

    Слова имени ищутся рядом: «Ахмед Бенали и Карим» — это не «Карим Бенали». Номер в
    названии обязателен: «на поле у Педро» — это не «Поле 3».
    """
    tokens = [w for w in words(name) if w not in _ARTICLES] or words(name)
    spoken = [(w, (i,)) for i, w in enumerate(heard) if w not in _ARTICLES] or \
        [(w, (i,)) for i, w in enumerate(heard)]
    n = len(tokens)
    out: list[Hit] = []
    for k in range(len(spoken) if tokens else 0):
        windows = [spoken[k:k + n]]
        # «ах мед»: распознавалка иногда рвёт незнакомое имя на два слова
        wide = spoken[k:k + n + 1]
        for j in range(len(wide) - 1):
            (one, at), (two, then) = wide[j], wide[j + 1]
            both = max(_alike(tok, one + two) for tok in tokens)
            # «у Педро» — не порванное имя: «Педро» слышно и без «у»
            if not AND.intersection((one, two)) and both > max(
                    _alike(tok, w) for tok in tokens for w in (one, two)):
                windows.append([*wide[:j], (one + two, at + then), *wide[j + 2:]])
        for window in windows:
            # Одно сказанное слово — одно слово имени: «Марин» — это не «María Marín» дважды.
            pairs = sorted(((-_alike(tok, w), at, t) for t, tok in enumerate(tokens)
                            for w, at in window))
            hit: dict[int, tuple[tuple[int, ...], float]] = {}
            used: set[tuple[int, ...]] = set()
            for like, at, t in pairs:
                if like and t not in hit and at not in used:
                    hit[t] = (at, -like)
                    used.add(at)
            if hit and all(t in hit for t, tok in enumerate(tokens) if tok.isdigit()):
                out.append(tuple(hit[t] for t in sorted(hit)))
    return tuple(out)


def places(name: str, heard: list[str]) -> list[float]:
    """По словам фразы: насколько имя слышно, если первым из него услышано это слово."""
    found = [0.0] * len(heard)
    for hit in _hits(name, heard):
        first = min(at[0] for at, _ in hit)
        found[first] = max(found[first], sum(like for _, like in hit))
    return found


def clear(word: str, like: float, weakest: float) -> bool:
    """Так ясно ли слышно имя, чтобы предупредить, что модель его пропустила.

    Длинное слово похоже на чужое имя реже, и одна ошибка в нём простительна: «Мухаммеду» —
    Mohamed, а «ведра» — не Вера. «no» и «al» похожи на обрывок любого имени. weakest — сколько
    довольно в этой фразе: рядом имена поняли и по невнятному слову.
    """
    return len(word) > 2 and like >= min(0.85 if len(_sound(word)) >= 6 else 0.9, weakest)


def by_word(name: str, heard: list[str], *, best: bool = False) -> list[float]:
    """По словам фразы: насколько каждое похоже на слово имени. best — только там, где имя
    слышно лучше всего, целиком."""
    hits = [(sum(like for _, like in hit), hit) for hit in _hits(name, heard)]
    top = max((total for total, _ in hits), default=0.0)
    found = [0.0] * len(heard)
    for total, hit in hits:
        if not best or total >= top - MARGIN:
            for at, like in hit:
                for i in at:
                    found[i] = max(found[i], like)
    return found


def whole(name: str, text: str) -> bool:
    """В тексте слышно каждое слово имени."""
    tokens = [w for w in words(name) if w not in _ARTICLES] or words(name)
    return any(len(hit) == len(tokens) for hit in _hits(name, words(text)))


def together(name: str, heard: list[str], stops: set[int], others: list[str]) -> bool:
    """Имя слышно целиком. Запятая или «и» посередине делят его, только если одно из слов —
    ещё чьё-то: «Бенали, Кариму» — двое, а «Рашиду, Уали» — один, запятую поставила распознавалка.
    """
    tokens = [w for w in words(name) if w not in _ARTICLES] or words(name)
    for hit in _hits(name, heard):
        at = [i for where, _ in hit for i in where]
        broken = any(i in stops or heard[i] in AND for i in range(min(at) + 1, max(at) + 1))
        if len(hit) == len(tokens) and not (broken and any(
                said(other, [heard[i]]) for other in others for i in at)):
            return True
    return False


def once(name: str, heard: list[str]) -> bool:
    """Ни одно слово имени не сказано дважды: «Марии десять и Марии Ивановой тридцать» — двое."""
    return all(sum(_alike(tok, w) > 0 for w in heard) <= 1 for tok in words(name)
               if tok not in _ARTICLES)


def better(mine: str, theirs: str, heard: list[str]) -> bool:
    """Там, где mine слышно лучше всего, theirs слышно хуже — везде, а не где-нибудь."""
    a, b = places(mine, heard), places(theirs, heard)
    top = max(a, default=0.0)
    return top > 0 and all(x > y + MARGIN for x, y in zip(a, b, strict=True) if x >= top - MARGIN)


def breaks(text: str) -> set[int]:
    """Перед какими словами фразы стоит запятая или точка."""
    parts = re.split(r"[,;:.!?]+", text)
    ends = [len(words(part)) for part in parts]
    return {sum(ends[:i]) for i in range(1, len(ends))}


def without_taken(name: str, others: list[str], heard: list[str], stops: set[int]) -> list[str]:
    """Фраза, в которой нет слов из чужого имени: в «Кариму Бенали, Ахмеду» фамилия — Карима.

    Слово спорное, если входит и в это имя, и в другое, и оба сложены из нескольких слов. Оно у
    того, кто сказан подряд, без запятой или «и» посередине, потом — у кого имя раньше фамилии,
    потом — кого слышно полнее. Равны — ни у кого: лишний вопрос дешевле чужих денег.
    """
    def best(who: str) -> list[tuple[set[int], tuple[bool, bool, float]]]:
        found = []
        for hit in _hits(who, heard):
            at = [i for where, _ in hit for i in where]
            inside = range(min(at) + 1, max(at) + 1)
            whole = not any(i in stops or heard[i] in AND for i in inside)
            found.append((set(at), (whole, at == sorted(at), sum(like for _, like in hit))))
        top = max((rank[2] for _, rank in found), default=0.0)
        return [(at, rank) for at, rank in found if len(at) > 1 and rank[2] >= top - MARGIN]

    def beats(theirs: tuple[bool, bool, float], mine: tuple[bool, bool, float]) -> bool:
        if theirs[:2] != mine[:2]:
            return theirs[:2] > mine[:2]
        return theirs[2] >= mine[2] - MARGIN

    mine = best(name)
    rest = [hit for other in others for hit in best(other)]
    taken = {i for at, rank in mine for i in at if all(
        any(i in there and beats(theirs, r) for there, theirs in rest) for a, r in mine if i in a)}
    return ["" if i in taken else word for i, word in enumerate(heard)]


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
