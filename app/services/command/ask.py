"""Разговор о фразе: модель ищет в копии данных, ответ проверяет этот код (доска #81)."""
from datetime import date

from sqlalchemy.orm import Session

from app.bot.i18n import t_plain
from app.models import User
from app.services.command import draft as d
from app.services.command import facts, model, prompt
from app.services.command.data import Snapshot
from app.services.payroll import get_week_start


class Talk:
    def __init__(self, db: Session, actor: User, today: date, text: str,
                 meant: list[tuple[str, int, str]] = ()):
        """meant — (вид, id, имя): кого человек выбрал, когда его спросили."""
        self.db, self.lang, self.today = db, actor.lang, today
        self.text, self.meant = text, meant
        self.system = prompt.system(db, today, get_week_start(db), actor.lang.value)
        self.looks = facts.Looks(lambda: Snapshot(db, today, actor.lang))
        # Имена, которые модель видела, с цифрами: «Поле 7» — не выдуманное число.
        self.known = [text, self.system[1], *(name for _, _, name in meant)]
        self.asked_to_look = False

    def look(self, sql: str) -> tuple[str, bool]:
        try:
            return self.looks.ask(sql)
        finally:
            self.db.rollback()  # между запросами идут секунды ожидания модели: базу не держим

    def judge(self, raw: str) -> str | None:
        """Чем плох ответ — словами для модели; None — годится."""
        draft, why = d.parse(raw)
        if draft is None:
            return f"The app cannot read this: {why}. Send the whole answer again as one JSON object."
        if draft.answer is None:
            return None
        if self._claims(draft, "" if draft.commands else self.text):
            if not draft.commands:
                return ("Nothing has been written: only commands write, after the manager's yes. If the phrase "
                        "asks to change something, send the commands and no answer.")
            return ("Nothing is written yet, and the screen shows the commands itself. Send the same JSON "
                    "with no answer. If the phrase also asked about something written earlier, keep that answer.")
        if new := self._strangers(draft):
            return ("These numbers in answer.text are in no lookup result: " + ", ".join(new)
                    + ". Get them with look (let SQL calculate) or leave them out. "
                    "Then send the whole JSON again.")
        if new := facts.foreign(draft.answer.text, self.looks.done, self.known, self.lang):
            return (f"answer.text must be only in {prompt.LANGS[self.lang.value]}. These words are not: "
                    + ", ".join(new) + ". Send the whole JSON again.")
        if not self.looks.done and not draft.commands:
            return ("You answered without look. If the answer states anything about the app's data, "
                    "look it up now. If it is only about what the app cannot do or where to do it, "
                    "send the same JSON again.")
        return None

    def _claims(self, draft: d.Draft, phrase: str) -> bool:
        return facts.claims(draft.answer.text, phrase, looked=bool(self.looks.done),
                            beside=bool(draft.commands))

    def _strangers(self, draft: d.Draft) -> list[str]:
        return facts.strangers(draft.answer.text, self.looks.done, self.known, self.today)

    def run(self) -> tuple[d.Draft, dict | None]:
        """(предложение модели, ответ с таблицей для экрана)."""
        # Ответ идёт секунды: базу на это время отпускаем.
        self.db.rollback()
        try:
            raw = model.propose(self.system, prompt.phrase(self.text, [
                f"{kind} {ref} = {name}" for kind, ref, name in self.meant]),
                look=self.look, judge=self.judge)
        finally:
            self.looks.close()
        draft = d.read(raw) or d.Draft(unclear=True)
        if draft.answer and self._claims(draft, self.text):
            draft.answer = None
        # Номера «из данных» — только те, что данные и правда вернули.
        there = self.looks.ids()
        draft.found = {kind: [x for x in ids if x in there] for kind, ids in draft.found.items()}
        draft.sure = {}
        for kind, ref, _ in self.meant:
            draft.sure.setdefault(kind, []).append(ref)
        return draft, None if draft.answer is None else self._shown(draft)

    def _shown(self, draft: d.Draft) -> dict:
        a, done = draft.answer, self.looks.done
        at = a.show if a.show and 0 < a.show <= len(done) else len(done)
        text, wrong = facts.said(a.text), bool(self._strangers(draft))
        table = facts.table(done[at - 1], self.lang, self.today, must=wrong) if done else None
        if wrong:
            # Модель дважды назвала число, которого в данных нет: показываем только данные.
            text = t_plain(self.lang, "cmd_answer_rows" if table else "cmd_answer_none")
        if not draft.commands and facts.ordered(self.text):
            text += "\n" + t_plain(self.lang, "cmd_answer_unwritten")  # что бы модель ни сказала
        return {"text": text, "table": table}
