"""
PDF отчёта заказчику (доска #79): тот же расчёт, что и текст (client_report.build).

Шрифт DejaVu лежит рядом (app/fonts, урезан до латиницы, греческого и кириллицы):
в непереведённых названиях может остаться кириллица.
"""
from pathlib import Path

from app.bot.i18n import fmt_number
from app.services.client_report import (
    day_es,
    job_es,
    people_es,
    period_es,
    total_es,
    workers_es,
)

_FONTS = Path(__file__).resolve().parent.parent / "fonts"


def render(report: dict) -> bytes:
    # Здесь, а не вверху файла: без пакета не открылся бы весь сайт, а не одна кнопка.
    from fpdf import FPDF

    pdf = FPDF(format="A4")
    pdf.set_margins(18, 16, 18)
    pdf.set_auto_page_break(True, margin=16)
    pdf.add_font("dejavu", "", str(_FONTS / "DejaVuSans.ttf"))
    pdf.add_font("dejavu", "B", str(_FONTS / "DejaVuSans-Bold.ttf"))
    pdf.add_page()

    def line(text: str, size: float = 10, style: str = "", indent: float = 0, align: str = "L"):
        pdf.set_font("dejavu", style, size)
        pdf.set_x(pdf.l_margin + indent)
        pdf.multi_cell(pdf.epw - indent, size * 0.48, text, align=align,
                       new_x="LMARGIN", new_y="NEXT")

    def rule(width: float, grey: int):
        pdf.set_draw_color(grey)
        pdf.set_line_width(width)
        pdf.line(pdf.l_margin, pdf.get_y(), pdf.w - pdf.r_margin, pdf.get_y())

    line("Informe de trabajo", 17, "B")
    pdf.ln(1)
    line(f"Cliente: {report['client_es']}", 11)
    line(period_es(report["start"], report["end"]), 11)
    line("Trabajos: " + ", ".join(report["jobs"]), 10)
    line("Parcelas: " + " · ".join(report["places"]), 10)
    pdf.ln(3)

    for day in report["days"]:
        # заголовок дня не остаётся один внизу листа
        if pdf.will_page_break(22):
            pdf.add_page()
        rule(0.2, 170)
        pdf.ln(1.5)
        total = f"{people_es(day['people'])}, {fmt_number(day['hours'])} h"
        pdf.set_font("dejavu", "B", 10.5)
        side = pdf.get_string_width(total) + 4
        pdf.cell(pdf.epw - side, 5, day_es(report, day["date"]))
        pdf.cell(side, 5, total, align="R", new_x="LMARGIN", new_y="NEXT")
        for job in day["jobs"]:
            line(job_es(job, day), 10)
            line(workers_es(job), 9, indent=4)
        pdf.ln(1.5)

    if pdf.will_page_break(12):
        pdf.add_page()
    rule(0.6, 20)
    pdf.ln(2)
    line(total_es(report["total"]), 13, "B", align="R")
    return bytes(pdf.output())
