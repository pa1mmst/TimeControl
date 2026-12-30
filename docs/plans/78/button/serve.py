"""Сервер с выдуманными людьми второй пробы (../trial2/run.py) для снимков кнопки (доска #78).

    python docs/plans/78/button/serve.py <порт>      # вход: tg_id 555000111
"""
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[3]), str(HERE.parent / "trial2")]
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
