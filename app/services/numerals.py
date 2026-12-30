"""Числа словами → цифрами в тексте на перевод (доска #82): распознавалка голоса пишет «в семь»,
а проверка перевода видит только цифры (services/translate.mask).

Только количественные до 999, ru/uk/es. Порядковые («восьмого») и доли («полвосьмого») не трогаем.
"""
import re

# Именительный и косвенные отдельно: «двадцать восемь» — 28, а «без двадцати восемь» — нет.
_PLAIN = {
    1: "один одна одно одну uno una", 2: "два две дві dos", 3: "три tres",
    4: "четыре чотири cuatro", 5: "пять п'ять cinco", 6: "шесть шість seis", 7: "семь сім siete",
    8: "восемь вісім ocho", 9: "девять дев'ять nueve", 10: "десять diez",
    11: "одиннадцать одинадцять once", 12: "двенадцать дванадцять doce",
    13: "тринадцать тринадцять trece", 14: "четырнадцать чотирнадцять catorce",
    15: "пятнадцать п'ятнадцять quince", 16: "шестнадцать шістнадцять dieciséis dieciseis",
    17: "семнадцать сімнадцять diecisiete", 18: "восемнадцать вісімнадцять dieciocho",
    19: "девятнадцать дев'ятнадцять diecinueve", 20: "двадцать двадцять veinte",
    21: "veintiuno veintiuna veintiún", 22: "veintidós veintidos", 23: "veintitrés veintitres",
    24: "veinticuatro", 25: "veinticinco", 26: "veintiséis veintiseis", 27: "veintisiete",
    28: "veintiocho", 29: "veintinueve", 30: "тридцать тридцять treinta", 40: "сорок cuarenta",
    50: "пятьдесят п'ятдесят cincuenta", 60: "шестьдесят шістдесят sesenta",
    70: "семьдесят сімдесят setenta", 80: "восемьдесят вісімдесят ochenta",
    90: "девяносто дев'яносто noventa", 100: "сто cien ciento", 200: "двести двісті doscientos doscientas",
    300: "триста trescientos trescientas", 400: "четыреста чотириста cuatrocientos cuatrocientas",
    500: "пятьсот п'ятсот quinientos quinientas", 600: "шестьсот шістсот seiscientos seiscientas",
    700: "семьсот сімсот setecientos setecientas", 800: "восемьсот вісімсот ochocientos ochocientas",
    900: "девятьсот дев'ятсот novecientos novecientas",
}
_OBLIQUE = {  # «семью» нет: это и семья
    2: "двух двум двох двом", 3: "трех трем трьох трьом", 4: "четырех четырем чотирьох чотирьом",
    5: "пяти п'яти п'ятьох", 6: "шести шістьох", 7: "семи сімох", 8: "восьми вісьмох",
    9: "девяти дев'яти", 10: "десяти", 11: "одиннадцати одинадцяти", 12: "двенадцати дванадцяти",
    13: "тринадцати тринадцяти", 14: "четырнадцати чотирнадцяти", 15: "пятнадцати п'ятнадцяти",
    16: "шестнадцати шістнадцяти", 17: "семнадцати сімнадцяти", 18: "восемнадцати вісімнадцяти",
    19: "девятнадцати дев'ятнадцяти", 20: "двадцати двадцяти", 30: "тридцати тридцяти",
}
_VALUE = {form: (value, oblique) for oblique, table in enumerate((_PLAIN, _OBLIQUE))
          for value, forms in table.items() for form in forms.split()}
_WORD = re.compile(r"[^\W\d_]+(?:['’ʼ][^\W\d_]+)*")
# «Без десяти семь», «las ocho menos veinte»: в переводе эти числа меняются местами — не трогаем.
_MINUS = ("без", "menos")


def _key(word: str) -> str:
    return re.sub("[’ʼ]", "'", word.lower()).replace("ё", "е")


def _joins(total: int, value: int) -> bool:
    """«Сто двадцать пять» — одно число, «пять сорок» и «семь восемь» — два."""
    if total % 100 == 0:
        return value < 100
    return total % 10 == 0 and total % 100 >= 20 and value < 10


def spoken(text: str) -> list[tuple[int, int, str]]:
    """(начало, конец, «25») для каждого числа, написанного словами."""
    words = [(m.start(), m.end(), _key(m.group())) for m in _WORD.finditer(text)]
    found: list[tuple[int, int, int, str]] = []
    i = 0
    while i < len(words):
        start, end, word = words[i]
        before = words[i - 1][2] if i else ""
        i += 1
        if word not in _VALUE:
            continue
        total, case = _VALUE[word]
        while i < len(words):
            k = i + (words[i][2] == "y" and total % 100 >= 30)  # «treinta y cinco»
            value, same = _VALUE.get(words[k][2], (0, None)) if k < len(words) else (0, None)
            gap = text[end:words[k][0]].strip() if k < len(words) else ""
            if same != case or not _joins(total, value) or gap not in ("", "y"):
                break
            total, end, i = total + value, words[k][1], k + 1
        found.append((start, end, total, before))

    out, skipped = [], -2
    for n, (start, end, total, before) in enumerate(found):
        after_other = n > 0 and not text[found[n - 1][1]:start].strip()
        before_other = n + 1 < len(found) and not text[end:found[n + 1][0]].strip()
        if before in _MINUS or after_other and skipped == n - 1:
            skipped = n
        # Одно «один», «una» — чаще не число: «один из вас». В «seis uno dos» — цифра.
        elif total != 1 or after_other or before_other:
            out.append((start, end, str(total)))
    return out
