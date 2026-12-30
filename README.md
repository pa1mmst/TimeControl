# TimeControl (AgroWork)

Учёт рабочих часов и выплат для сельхоз-бригад: сервер на FastAPI + SQLite,
Telegram-бот и Telegram Mini App.

Требования к системе: `SPEC.md`. Текущий план интерфейса: `TimeControl-Mini-App-v4-.md`.
Где мы сейчас и что дальше: **`STATUS.md`** (обновлять после каждого шага).

## Структура
- `app/` — сервер: `main.py` (точка входа), `models.py` (таблицы), `routers/` (API),
  `services/` (бизнес-логика: часы, выплаты, журнал), `bot/` (Telegram-бот), `i18n/` (ru/uk/es).
- `app/routers/aggregates.py` — сводные запросы для экранов Mini App v4.
- `app/routers/day.py` + `app/services/day.py` — день руководителя (`/api/day`): расстановка
  людей по работам на день (`day_assignments`, полей у человека за день бывает несколько),
  «Назначить работу» одним запросом, «Сегодня туда же», часы всем / одному / по полям.
- `app/routers/geo.py` + `app/services/geo.py` — место поля (доска #55): точка или номер участка →
  место и культура из Catastro и SIGPAC (ответы кэшируются в `geo_cache`). На карте
  (`webapp/src/57_map.js`, Leaflet лежит в `webapp/vendor/`) снимки IGN PNOA.
- `app/routers/voice.py` + `app/services/voice.py` + `webapp/src/58a_voice.js` — голосовое «как
  проехать» к полю (доска #55): телефон переводит запись в WAV, он лежит в таблице `field_voices`.
- `app/services/invites.py` — приглашение по ссылке и QR (`POST/DELETE /api/users/{id}/invite`,
  `DELETE /api/users/{id}/telegram`; таблицы `invites`, `invite_openings`). Ссылка
  `t.me/<бот>?startapp=<код>` открывает Mini App, тот просит «Поделиться» номером
  (`app/routers/invite.py`); сама ссылка не привязывает — пускает только Telegram с тем
  номером, что записал руководитель. Нужен главный Mini App бота (BotFather → Bot Settings →
  Configure Mini App, адрес `…/app`); без него ссылка `?start=<код>` ведёт в чат бота.
  QR рисует `segno`.
- `app/services/client_report.py` + `client_report_pdf.py` + `webapp/src/56a_client_report.js` —
  отчёт заказчику на испанском (доска #79): дни, люди, часы, без денег. Считается из часов, как
  «Отчёты»; испанские названия для записанных кириллицей лежат в `es_names`. Текст уходит ссылкой
  в Telegram или WhatsApp, PDF (`fpdf2`, шрифт в `app/fonts`) бот присылает руководителю.
- `webapp/` — Mini App (`index.html`, `app.js`, `styles.css`), отдаётся на `/` и `/app`.
  Исходники фронта — `webapp/src/*.js` (фрагменты одного IIFE по экранам, склеиваются
  по порядку имён) и `webapp/i18n.json` (тексты ru/uk/es). `webapp/app.js` из них
  собирается и лежит в git (его отдаёт сервер): **руками не править**, после правки
  исходников — `python tools/build_webapp.py`; `--check` (и тест
  `tests/test_frontend_build.py`) ловит несобранный app.js.
- `tests/` — pytest-тесты: `test_e2e.py` (сквозной сценарий, 43), `test_bot_flow.py` (поток
  доступа бота, 18), `test_me_401.py` (коды /api/users/me, 4), `test_authz.py` (авторизация
  401/403, 14). Общие фикстуры — `tests/conftest.py`.
- `tools/` — служебные скрипты: `build_webapp.py` (сборка `webapp/app.js`),
  `audit_probe_authz.py` (проба авторизации, запускается
  и напрямую, и из `test_authz.py` как subprocess), `backup_db.py` (бэкап SQLite),
  `demo_data.py` (демо-данные с обычными именами из набора в скрипте: `seed` / `reseed` / `status` / `remove [--dry-run]`;
  набор испанский: заказчики — люди с испанскими именами, культуры mandarinas / kiwis / kakis;
  прежний русский набор #12 тоже узнаётся, на проде его заменяет `reseed`;
  remove удаляет только демо и ничего не трогает, если к демо привязаны реальные данные),
  браузерные сценарии живут в `tests/browser/` (запуск: `BROWSER_TESTS=1 pytest tests/test_browser.py`).
- `docs/` — `screenshots/` (скриншоты интерфейса), `design/` (макет v5 и референсы).
- `_prompts/` — задания исполнителю по UI v3/v5 (история разработки).
- `deploy/` — примеры конфигурации продакшена (Caddyfile: rate-limit, security headers).
- `.github/` — CI (ruff → сборка фронта `--check` → pytest → pip-audit) и Dependabot (ежемесячные обновления зависимостей).
- `migrations/` — Alembic: `alembic upgrade head` создаёт/обновляет схему
  (baseline `6d41b18de2d6` + индексы/уникальность `af675026fb58` + расстановка по дням `b3c1d7e9f016` + инвентарь с количеством `c7d2e4a9b1f3` + приглашения `e5a1c9d3b7f2` + место поля `f2a9c6d1e4b8`); URL базы —
  из `app.db` (окружение), не из `alembic.ini`.
- `alembic.ini` — конфиг Alembic (пути скриптов; URL базы берётся из окружения).

## Запуск локально (Windows)
```
python -m venv venv
venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env          (и заполнить переменные)
venv\Scripts\python -m alembic upgrade head
venv\Scripts\uvicorn app.main:app --reload
```
Проверка: http://127.0.0.1:8000/health → `{"status":"ok"}`, Mini App: http://127.0.0.1:8000/app

## Переменные окружения (.env)
| Переменная | Зачем |
|---|---|
| `BOT_TOKEN` | токен Telegram-бота; без него бот и проверка входа из Telegram не работают |
| `BOT_WEBHOOK_URL` | публичный адрес для вебхука бота (без него вебхук не ставится; из него же берётся адрес Mini App для кнопки «Открыть приложение») |
| `BOT_USERNAME` | необязательно: имя бота для ссылок-приглашений; без него спрашивается у Telegram |
| `BOT_MAIN_APP` | необязательно: `1`/`0` — открывает ли ссылка сразу приложение; без него спрашивается у Telegram |
| `BOT_WEBHOOK_SECRET` | секрет для проверки запросов от Telegram |
| `DATABASE_URL` / `DB_PATH` | база данных; по умолчанию `sqlite:///./agrowork.db` |

### Перевод для работников (доска #82)

Тот же ключ `anthropic.key` и тот же дневной предел запросов. Без ключа объявления и пометки уходят как
написаны. Новый язык: `Lang` в `app/models.py`, `LANGUAGES` в `app/services/translate.py`, `app/i18n`
и `annLang.*` в `webapp/i18n.json`.

### Голос: спросить и записать (доски #78, #81)
Круглая кнопка с микрофоном между вкладками появляется у руководителя, только когда в папке `VOICE_DIR` (по умолчанию
`~/timecontrol-voice`) лежат все файлы:
- `asr`, `en-ru-uk.tzf`, `en-es-it-pt.tzf`, `silero_vad.onnx` — распознавалка: `sh tools/asr/build.sh <папка>`
  (Linux или WSL; нужны git, gcc, cargo). Программа статическая, собранную папку можно скопировать на сервер;
- `anthropic.key` — ключ Anthropic одной строкой, `chmod 600`. В git, чат и журнал он не попадает;
- `anthropic.workspace` — только если ключ выдан на всю организацию: номер workspace (`wrkspc_…`, столбец ID на
  https://platform.claude.com/settings/workspaces). Без него такой ключ получает отказ 400.

Руководитель спрашивает о чём угодно в приложении или говорит, что сделать. Вопросы модель решает запросами к копии
данных в памяти (`app/services/command/data.py`): писать в неё нельзя, ключей и ссылок приглашений в ней нет. Записывается
только после «Да» и теми же запросами, что у кнопок.

Убрать файл с ключом — кнопка исчезнет, остальное работает как раньше. Предел фраз в день — `MAX_PER_DAY`
в `app/services/command/model.py`, предел денег — в кабинете Anthropic.

Уведомления бота отправляются асинхронно через пул потоков (аудит, п.28) —
HTTP-запрос не ждёт Telegram. При остановке сервера неотправленные уведомления
теряются (осознанно: уведомление не должно блокировать бизнес-операцию).

## Бэкапы
Ежедневный бэкап базы (аудит, п. 8):
- Windows: `venv\Scripts\python.exe tools\backup_db.py`
- Linux-сервер: `python3 tools/backup_db.py`

Что делает: online-бэкап SQLite через `src.backup` — без остановки приложения;
ротация хранит последние 30 копий в `backups/` рядом с базой.

Расписание:
- Планировщик задач Windows — ежедневно 03:00, действие как выше; ИЛИ
- crontab на сервере: `0 3 * * * cd /path/to/TimeControl && python3 tools/backup_db.py`

Восстановление: остановить приложение и скопировать файл бэкапа на место `DB_PATH`.

## Проверка
`check.bat` — запускает `pytest -q` (79 тестов на временной базе `_pytest_run.db`, сама
создаётся и игнорируется git), печатает `CHECK: OK` или `CHECK: FAILED`.
CI (GitHub Actions, `.github/workflows/ci.yml`) на каждый push: ruff → `build_webapp.py --check` → pytest → pip-audit,
отдельной задачей — браузерные сценарии.

Браузерные сценарии Mini App (`tests/test_browser.py`, `tests/browser/`): настоящий сервер
на свежей тестовой базе + Chromium через Playwright, Telegram подменён заглушкой.
Обычный `pytest` их пропускает. Запуск (нужен Node.js):
```
npm install --no-save playwright@1.63.0
npx playwright install chromium
set BROWSER_TESTS=1          (Linux/macOS: export BROWSER_TESTS=1)
pytest tests/test_browser.py -v
```
Сценарий с JS-ошибкой на странице считается упавшим. Боевую базу и `.env` тесты не читают.
**Ничего не коммитит и не пушит** — это делается вручную после просмотра изменений.

## Правила работы
- Один шаг плана = одно изменение = одна проверка = один коммит с понятным сообщением.
- После шага обновить `STATUS.md`.
- Базы (`*.db`), `.env`, вывод проверок и разовые скрипты в git не попадают (см. `.gitignore`).
