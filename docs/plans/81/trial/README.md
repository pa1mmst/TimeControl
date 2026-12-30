# Проба #81

    PYTHONUTF8=1 venv/Scripts/python docs/plans/81/trial/run.py          # 67 новых фраз, около минуты
    PYTHONUTF8=1 venv/Scripts/python docs/plans/81/trial/run.py q02,s01  # только эти
    PYTHONUTF8=1 venv/Scripts/python docs/plans/81/trial/run.py старые   # 68 команд пробы #78

- `corpus.py` — фразы и что в ответе должно быть. Числа берутся у тех же функций, что считают экраны (`seed.truth`).
- `seed.py` — выдуманное хозяйство на временной базе; `haiku.py` — настоящая Haiku через вход Claude Code, без ключа API.
- `results/` — последние ответы. Вердикт ловит не всё: ответы надо читать глазами. «Сергей Мельник» вместо «Сергій
  Мельник» он считает ошибкой.
- `docs/plans/78/trial2/run.py` сам модель больше не зовёт: правила теперь состоят из двух частей. Его фразы гоняет
  `run.py старые`.
