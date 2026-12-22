# CLAUDE.md — инструкции для агентов в проекте TimeControl (AgroWork)

Этот файл читается в начале каждой сессии. Держать коротким: только то, что агенту
нужно знать всегда. Подробности — в README.md, SPEC.md, STATUS.md.

## Что это за проект
Учёт рабочих часов и выплат для сельхоз-бригад: FastAPI + SQLite (Alembic),
Telegram-бот и Telegram Mini App (`webapp/`). Языки интерфейса: ru / uk / es.
Владелец проекта не программист: общается через Telegram и проверяет планы, а не код.

## Где что лежит
- Требования: `SPEC.md`. Текущий план интерфейса: `TimeControl-Mini-App-v4-.md`.
- Где мы сейчас и что дальше: `STATUS.md` — обновлять после каждого шага.
- Найденные проблемы и их статус: `AUDIT.md`.
- Уроки прошлых задач: `docs/solutions/` — по файлу на урок, с YAML-заголовком
  (формат в `docs/solutions/README.md`); нужны при планировании, а также при правке
  или отладке области, о которой там есть урок.
- Планы задач: `docs/plans/`.

## Команды (Windows, из корня проекта)
- Тесты: `venv\Scripts\python -m pytest -q`
- Линтер: `venv\Scripts\ruff check app tests`
- Проверка JS: `node --check webapp/app.js`
- Запуск: `venv\Scripts\uvicorn app.main:app --reload` → http://127.0.0.1:8000/health
Задача считается готовой только когда тесты и ruff проходят (так же проверяет CI).

## Как работаем (compound engineering)
1. **План** — сначала план простым языком (что меняем, зачем, как проверим).
   Владелец утверждает план до начала кода.
2. **Работа** — в отдельной ветке или worktree, с тестами.
3. **Ревью** — автоматическое ревью перед коммитом.
4. **Закрепление** — урок задачи закрепляется по правилу ниже (тест, правило
   в CLAUDE.md или файл в `docs/solutions/`).
**Обязательно для каждой задачи с доски** (агенты работают сами, владелец один раз
утверждает план):
1. `/ce-plan` — короткий план простым языком отправить владельцу на утверждение
   (комментарием `## Decision needed` в тикете; ответ владельца приходит от пользователя
   `telegram` как `## Answer`) и закончить работу: тикет остаётся в своей колонке без исполнителя,
   в `external-block` его не переносить. В вопросе сказать, что «да» значит и «выложить на сайт»;
   для изменений вида дать ссылку на картинку или макет. Без «да» код не писать.
2. `/ce-work` — работа по утверждённому плану; ревью по `CODING_STANDARDS.md`
   (и `REVIEW.md`) входит в этот шаг.
3. `/ce-compound` — урок задачи по правилу ниже.

Опечатки и мелкие правки текста — без плана, сразу `/ce-work`.
**Одно «да» на задачу.** Мерж в `master` сразу деплоит прод, поэтому без «да» владельца в тикете
не мержить. «Да» на план уже разрешает мерж и выкладку: ревьюер проверяет PR, ждёт зелёный CI, мержит,
выкладывает и сверяет `/version` с новым коммитом, не спрашивая «мержить?» и «проверьте». В конце владелец
получает одно сообщение: что теперь на сайте и где смотреть.
- Правка без плана: один вопрос, перед мержем.
- Отдельно спросить, если результат заметно отличается от плана, если ревью нашло то, что решать
  владельцу, если удаляются или переписываются данные сверх плана, если нужны деньги или пароль.

After a solved, verified problem, automatically invoke the `ce-compound` skill with `mode:non-interactive` at the completion checkpoint when the work corrected a wrong belief about how something behaves: an approach that failed, a review finding that exposed a real defect, or an assumption, document, or first diagnosis that turned out wrong. A naming, style, or preference change does not count. Work that went as first planned does not need it. Do not judge whether the lesson deserves a document: `ce-compound` decides whether it qualifies and what holds it (a test, a lint rule, a coding standard, or a learning), and writes nothing when nothing qualifies. Capture at the checkpoint so what it writes can ship in the PR that produced it, and only where the repository treats captured learnings as tracked, committed knowledge.

Write every report, summary, or handoff to the user through the `ce-noslop` skill. This applies when you are the top-level agent writing to the user, not when you are a subagent reporting to its caller. Do not apply it to code, config, verbatim quotes, or text the user asked to post as written.

## Правила проекта (выведены из прошлых этапов, см. STATUS.md и AUDIT.md)
- `CODING_STANDARDS.md` — правила кода (деньги, даты, гонки, доступ, аудит, тексты).
  Читать перед тем, как писать или проверять код; обновлять, когда изменение вводит
  новое правило или отменяет старое.
- `REVIEW.md` — как проводится ревью и что считается важной находкой. Читать перед ревью.
- `webapp/app.js` (более 3000 строк) не разбивать на модули без браузерных проверок —
  отложено сознательно из-за риска регрессий.

## Чего не делать без явного согласия владельца
Для задачи с доски «да» на план — это согласие на мерж PR и выкладку этой задачи (их делает ревьюер).
- Не деплоить и не подключаться к продакшен-серверу (ssh, git pull на сервере).
- Не пушить в ветку, с которой деплоится прод, и не мержить PR.
- Не читать и не менять `.env`, не выводить токены и секреты.
- Не удалять базы `*.db` и бэкапы.
