#!/bin/bash
# Сервер с тестовыми данными для аудита вида. Из корня проекта:
#   AUDIT_OUT=<папка вне репозитория> PY=<python проекта> bash docs/design-audit-74/tools/up.sh <имя> <порт> [empty] [ru|es|uk]
# empty: база без работ; язык: на каком языке приложение у руководителя (он берётся из базы, не из телефона).
set -e
export PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1 BOT_TOKEN=12345:browser-test-token BOT_WEBHOOK_SECRET=test ENV=test
export BOT_USERNAME=test_farm_bot BOT_MAIN_APP=1 DATABASE_URL="sqlite:///$AUDIT_OUT/$1.db"
unset BOT_WEBHOOK_URL
PY=${PY:-venv/Scripts/python}
"$PY" docs/design-audit-74/tools/seed_big.py "${3:-full}" "${4:-ru}" > "$AUDIT_OUT/$1.json"
exec "$PY" -m uvicorn app.main:app --host 127.0.0.1 --port "$2" --log-level warning
