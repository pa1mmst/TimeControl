"""Сервер с выдуманными людьми для картинок ответов (доска #81). Код приложения не меняется.

    python docs/plans/81/serve.py <порт>      # вход: tg_id 555000111
"""
import os
import sys
from datetime import timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[2]), str(HERE.parent / "78" / "trial2")]
os.environ |= {"BOT_TOKEN": "12345:browser-test-token", "BOT_WEBHOOK_SECRET": "test", "ENV": "test",
               "BOT_USERNAME": "test_farm_bot"}
sys.argv, port = sys.argv[:1], int(sys.argv[1])

import run  # задаёт временную базу
import uvicorn

from app.db import Base, SessionLocal, engine
from app.main import app
from app.models import User

Base.metadata.create_all(engine)
with SessionLocal() as db:
    boss = run.seed(db)
    db.get(User, boss).tg_id = 555000111
    db.commit()
uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
