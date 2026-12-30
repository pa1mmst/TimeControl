    /* ========================================================
     * Доска #60: неделя и деньги — понятно без объяснений.
     * Календарь месяца (строка — неделя, сбоку деньги) и блок «показанная неделя»:
     * у руководителя («Деньги»), у работника («Мои деньги») и в карточке человека.
     * Суммы и состояния приходят с сервера (calendar_of), здесь только показ.
     * ======================================================== */

    // Деньги для показа, везде одним видом (доска #75): копейки только когда они есть — «1 390 €», «12,50 €».
    // Пробел перед € неразрывный: на узком экране знак не уходит на другую строку.
    function fmtMoneyShort(v) {
        const cents = Math.round(num(v) * 100) % 100 !== 0;
        return num(v).toLocaleString(localeTag(), {
            minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0
        }) + '\u00a0€';
    }

    function dateOf(iso) { return new Date(iso + 'T00:00:00'); }

    function addDaysIso(iso, n) {
        const d = dateOf(iso);
        d.setDate(d.getDate() + n);
        return isoOf(d);
    }

    // «22 декабря», у чужого года — с годом (noYear — без него).
    function fmtDayMonth(iso, noYear) {
        if (!iso) return '';
        const opts = { day: 'numeric', month: 'long' };
        if (!noYear && iso.slice(0, 4) !== todayIso().slice(0, 4)) opts.year = 'numeric';
        return dateOf(iso).toLocaleDateString(localeTag(), opts).replace(/\s*г\.$|\s*р\.$/, '');
    }

    // «21 – 27 декабря», на стыке месяцев «28 декабря – 3 января». Год — только у недели,
    // целиком лежащей не в нынешнем году.
    function fmtWeekDays(a, b) {
        const now = todayIso().slice(0, 4);
        const noYear = a.slice(0, 4) === now || b.slice(0, 4) === now;
        const first = a.slice(0, 7) === b.slice(0, 7) ? String(dateOf(a).getDate()) : fmtDayMonth(a, noYear);
        return first + ' – ' + fmtDayMonth(b, noYear);
    }

    // Первый день недели, в которую попадает iso. startDay: 0 — понедельник … 6 — воскресенье.
    function weekStartIso(iso, startDay) {
        const monday0 = (dateOf(iso).getDay() + 6) % 7;
        return addDaysIso(iso, -((monday0 - startDay + 7) % 7));
    }

    // «Эта неделя», «Прошлая неделя», «3 недели назад».
    function weekName(start, startDay) {
        const n = Math.round((dateOf(weekStartIso(todayIso(), startDay)) - dateOf(start)) / 604800000);
        if (n <= 0) return t('weekThis');
        if (n === 1) return t('weekLast');
        const form = new Intl.PluralRules(localeTag()).select(n);
        if (form === 'one') return t('weeksAgoOne', { n: n });
        return form === 'few' ? t('weeksAgoFew', { n: n }) : t('weeksAgoMany', { n: n });
    }

    function weekTitle(start, startDay) {
        return t('weekTitle', {
            name: weekName(start, startDay), days: fmtWeekDays(start, addDaysIso(start, 6))
        });
    }

    function calendarEntry(calendar, start) {
        return (calendar || []).find((c) => c.week_start === start) || null;
    }

    // Подпись и цвет у строки календаря. mine — «Мои деньги» работника.
    function calendarMark(entry, past, mine) {
        if (entry.state === 'due') {
            return { text: mine ? t('calOwedMe') : (past ? t('calNotGiven') : t('calDue')),
                cls: past ? 'warn' : 'due' };
        }
        // Отдавать нечего — «выплачено» у всех, был аванс или нет (доска #72).
        if (entry.state === 'paid') return { text: t('calPaid'), cls: 'ok' };
        return { text: t('calSettled'), cls: 'muted' };
    }

    // Месяц, который показывать, пока его не листали: месяц выбранной недели.
    function calendarMonth(wk) {
        const end = addDaysIso(wk.week_start, 6);
        const today = todayIso();
        return (end < today ? end : today).slice(0, 7);
    }

    function monthName(month) {
        const d = dateOf(month + '-01');
        const s = d.toLocaleDateString(localeTag(), { month: 'long' });
        const year = month.slice(0, 4) === todayIso().slice(0, 4) ? '' : ' ' + month.slice(0, 4);
        return s.charAt(0).toUpperCase() + s.slice(1) + year;
    }

    function shiftMonth(month, n) {
        const d = dateOf(month + '-01');
        d.setMonth(d.getMonth() + n);
        return isoOf(d).slice(0, 7);
    }

    // kind: 'pay' — «Деньги» руководителя, 'my' — работника, 'card' — карточка человека.
    // wk — {week_start, start_day, first_week, calendar}; month — 'YYYY-MM' или null.
    function calendarHtml(kind, wk, month) {
        const shown = month || calendarMonth(wk);
        const today = todayIso();
        const startDay = wk.start_day;
        const firstWeek = wk.first_week < wk.week_start ? wk.first_week : wk.week_start;
        const nav = (to, label) => '<button type="button" class="cal__nav" data-action="cal-month"' +
            ' data-cal="' + kind + '" data-month="' + to + '" data-testid="cal-' +
            (to < shown ? 'prev' : 'next') + '">' + escapeHtml(label) + '</button>';
        const prev = shiftMonth(shown, -1);
        const next = shiftMonth(shown, 1);
        let html = '<div class="cal__head">' +
            '<span>' + (shown > firstWeek.slice(0, 7)
                ? nav(prev, '‹ ' + monthName(prev).toLowerCase()) : '') + '</span>' +
            '<span class="cal__title" data-testid="cal-title">' + escapeHtml(monthName(shown)) + '</span>' +
            '<span class="cal__right">' + (next <= today.slice(0, 7)
                ? nav(next, monthName(next).toLowerCase() + ' ›') : '') + '</span></div>';

        html += '<div class="cal__row cal__days" aria-hidden="true">';
        for (let i = 0; i < 7; i++) {
            // 1 января 2024 — понедельник
            const day = new Date(2024, 0, 1 + ((startDay + i) % 7));
            html += '<span>' + escapeHtml(day.toLocaleDateString(localeTag(), { weekday: 'short' })) + '</span>';
        }
        html += '</div>';

        const lastDay = addDaysIso(shiftMonth(shown, 1) + '-01', -1);
        for (let start = weekStartIso(shown + '-01', startDay); start <= lastDay; start = addDaysIso(start, 7)) {
            let days = '';
            for (let i = 0; i < 7; i++) {
                const day = addDaysIso(start, i);
                days += '<span class="cal__day' + (day.slice(0, 7) === shown ? '' : ' cal__day--off') +
                    (day === today ? ' cal__day--today' : '') + '">' + dateOf(day).getDate() + '</span>';
            }
            // Будущие недели и недели до первой записи не нажимаются.
            if (start > today || start < firstWeek) {
                html += '<div class="cal__row cal__row--none">' + days + '<span></span></div>';
                continue;
            }
            const entry = calendarEntry(wk.calendar, start);
            const mark = entry && calendarMark(entry, addDaysIso(start, 6) < today, kind === 'my');
            html += '<button type="button" class="cal__row' +
                (start === wk.week_start ? ' cal__row--on' : '') + '" data-action="cal-week" data-cal="' +
                kind + '" data-week="' + start + '" data-testid="cal-week"' +
                (start === wk.week_start ? ' aria-current="true"' : '') +
                ' aria-label="' + escapeHtml(fmtWeekDays(start, addDaysIso(start, 6)) +
                    (entry ? ': ' + fmtMoneyShort(entry.sum) + ' ' + mark.text : '')) + '">' + days +
                (entry
                    ? '<span class="cal__money cal__money--' + mark.cls + '"><b>' +
                      escapeHtml(fmtMoneyShort(entry.sum)) + '</b><small>' + escapeHtml(mark.text) +
                      '</small></span>'
                    : '<span></span>') + '</button>';
        }
        return '<div class="cal" data-testid="calendar" data-cal="' + kind + '">' + html + '</div>';
    }

    // Подпись крупной суммы показанной недели.
    function weekSumLabel(state, mine) {
        if (state === 'due') return mine ? t('sumOwedMe') : t('sumDue');
        return state === 'paid' ? t('sumPaid') : t('sumSettled');
    }

    // Где помнить, раскрыты ли дни: place — 'my', 'pay' (окно человека) или 'card'. Пустая
    // строка — дней нет, и на сумму не нажимают.
    function daysKey(place, wk, person, userId) {
        return (person.days || []).length ? place + '.days.' + userId + '.' + wk.week_start : '';
    }

    // «Эта неделя: 21 – 27 декабря» и самая крупная сумма — только за эту неделю. С ключом
    // days сумма — кнопка: под ней раскрывается, из каких дней она сложилась (доска #77).
    function weekHeadHtml(wk, entry, mine, days) {
        const sum = (tag) => '<' + tag + ' class="week-head__label">' +
            escapeHtml(weekSumLabel(entry.state, mine)) + '</' + tag + '>' +
            '<' + tag + ' class="week-head__big">' + escapeHtml(fmtMoneyShort(entry.sum)) + '</' + tag + '>';
        let html = '<h3 class="week-head__title" data-testid="pay-period">' +
            escapeHtml(weekTitle(wk.week_start, wk.start_day)) + '</h3>' +
            (entry ? '' : '<p class="week-head__label" data-testid="week-nothing">' +
                // Часы без ставки: денег нет, но сказать «ничего нет» нельзя.
                escapeHtml(num(wk.hours) || wk.zero_rate ? t('weekPaidNoRate') : t('weekNothing')) + '</p>');
        if (!days) return html + (entry ? sum('div') : '');
        const open = !!state.topics[days];
        return html + '<button type="button" class="week-sum" data-action="week-days" data-days="' +
            escapeHtml(days) + '" aria-expanded="' + open + '" data-testid="week-sum">' +
            (entry ? sum('span') : '') +
            '<span class="week-sum__more"><span class="week-sum__word">' +
            escapeHtml(open ? t('daysHide') : t('daysShow')) +
            '</span><span class="chev" aria-hidden="true"></span></span></button>';
    }

    // Раскрыть или свернуть дни, не перерисовывая экран.
    function toggleWeekDays(btn) {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        state.topics[btn.getAttribute('data-days')] = open;
        btn.setAttribute('aria-expanded', open);
        btn.querySelector('.week-sum__word').textContent = open ? t('daysHide') : t('daysShow');
        btn.closest('.week-head').nextElementSibling.hidden = !open;
    }

    // Статус недели одного человека словами.
    function weekStatusHtml(wk) {
        let text = '';
        let cls = 'muted';
        if (wk.state === 'due') { text = t('stNotPaid'); cls = 'warn'; }
        else if (wk.state === 'paid') {
            text = wk.paid_on ? t('weekStatusPaid', { d: fmtDayMonth(wk.paid_on) }) : t('stPaidNoDate');
            cls = 'ok';
        } else if (wk.state === 'settled') text = t('stSettled');
        return text ? '<p class="week-head__status week-head__status--' + cls + '" data-testid="pay-last">' +
            escapeHtml(text) + '</p>' + advanceLinesHtml(wk, 'p', 'week-head__note muted') : '';
    }

    // Аванс у выплаченной недели — подробность под «выплачено» (доска #72): сколько из
    // заработка им закрыто и, если аванс больше заработанного, на сколько.
    function advanceLinesHtml(wk, tag, cls) {
        if (wk.state !== 'paid') return '';
        const lines = [];
        if (num(wk.by_advance) > 0) lines.push(t('weekByAdvance', { sum: fmtMoneyShort(wk.by_advance) }));
        if (num(wk.over) > 0) {
            lines.push(t('weekAdvanceOver', {
                sum: fmtMoneyShort(wk.advances), over: fmtMoneyShort(wk.over)
            }));
        }
        return lines.map((line) => '<' + tag + ' class="' + cls + '" data-testid="pay-advance-line">' +
            escapeHtml(line) + '</' + tag + '>').join('');
    }

    // «Пн 21».
    function fmtWeekdayNum(iso) {
        const d = dateOf(iso);
        const name = d.toLocaleDateString(localeTag(), { weekday: 'short' });
        return name.charAt(0).toUpperCase() + name.slice(1) + ' ' + d.getDate();
    }

    // Мелко под днём: какие работы, если их несколько, и по какой ставке, если за неделю
    // ставки разные или часы без ставки.
    function dayNote(day, ratesDiffer) {
        const rate = (p) => num(p.rate)
            ? t('dayRate', { rate: fmtMoneyShort(p.rate) }) : t('dayRateNone');
        const parts = day.parts || [];
        if (!parts.length) return '';
        const sameRate = parts.every((p) => num(p.rate) === num(parts[0].rate));
        const texts = parts.length < 2 ? [] : parts.map((p) => {
            const twin = parts.filter((x) => x.title === p.title).length > 1;
            return p.title + (twin && p.place ? ' (' + p.place + ')' : '') + ' ' + fmtHoursUnit(p.hours) +
                (sameRate ? '' : ' ' + rate(p));
        });
        if (sameRate && (ratesDiffer || !num(parts[0].rate))) texts.push(rate(parts[0]));
        return texts.join(' · ');
    }

    // Из чего сложилась крупная сумма (доска #77): дни, «Заработано», а пока неделя не
    // выплачена — аванс, что уже отдали и остаток. Последняя строка равна крупной сумме.
    // Деньги дней считает сервер; здесь только копейки строк «аванс» и «отдали». Закрыто,
    // пока не нажали на сумму (days — тот же ключ, что у кнопки).
    function weekFactsHtml(wk, mine, days) {
        if (!days) return '';
        const row = (k, cls, cells) => '<div class="week-facts__row' + cls + '" data-testid="pay-' + k + '">' +
            cells + '</div>';
        const cell = (tag, text) => '<' + tag + '>' + escapeHtml(text) + '</' + tag + '>';
        const rates = new Set();
        wk.days.forEach((d) => (d.parts || []).forEach((p) => rates.add(num(p.rate))));
        let html = wk.days.map((d) => {
            const note = dayNote(d, rates.size > 1);
            return row('day', '', cell('span', fmtWeekdayNum(d.date)) + cell('span', fmtHoursUnit(d.hours)) +
                cell('b', fmtMoneyShort(d.sum)) + (note ? cell('small', note) : ''));
        }).join('');
        html += row('earned', ' week-facts__row--total', cell('span', t('moneyEarned')) +
            cell('span', fmtHoursUnit(wk.hours)) + cell('b', fmtMoneyShort(wk.gross)));

        // Выплачено — список кончается на «Заработано»: чем заплачено, сказано выше (#72).
        const cents = (v) => Math.round(num(v) * 100);
        const settled = wk.state === 'settled' && num(wk.net) > 0;
        const line = (k, label, sum) => row(k, ' week-facts__row--sum', cell('span', label) + cell('b', sum));
        if (wk.state === 'due' || settled) {
            // Долг: из этих дней вычтено только то, что аванс из них взял. Посчитано без
            // отметки: крупная сумма — заработок без всего аванса недели.
            const advance = settled ? wk.advances : wk.advance_netted;
            const given = settled ? 0 : cents(wk.gross) - cents(advance) - cents(wk.amount);
            let rest = '';
            if (num(advance)) rest += line('advances', t('factAdvance'), '− ' + fmtMoneyShort(advance));
            if (given > 0) {
                rest += line('given', mine ? t('factGivenMine') : t('factGiven'),
                    '− ' + fmtMoneyShort(given / 100));
            } else if (given < 0) {
                rest += line('before', t('daysOwedBefore'), '+ ' + fmtMoneyShort(-given / 100));
            }
            if (rest) {
                const label = settled ? t('sumSettled') : mine ? t('daysLeftMine') : t('daysLeft');
                html += rest + row('left', ' week-facts__row--sum week-facts__row--left',
                    cell('span', label) + cell('b', fmtMoneyShort(wk.amount)));
            }
        } else if (!num(wk.gross) && num(wk.advances)) {
            // Часы без ставки и аванс: крупная сумма — сам аванс.
            html += line('advances', t('factAdvance'), fmtMoneyShort(wk.advances));
        }
        return '<div class="week-facts" data-testid="week-facts"' + (state.topics[days] ? '' : ' hidden') +
            '>' + html + '</div>';
    }

    // Ни за одну неделю ничего не должны — сказано прямо (доска #72). Рядом — то, что в
    // это не вошло.
    function allPaidHtml(testid, wk) {
        return '<p class="all-paid" data-testid="' + testid + '">' + escapeHtml(t('allPaid')) + '</p>' +
            (wk.unrecorded ? '<p class="all-paid__note warn-text" data-testid="all-paid-note">' +
                escapeHtml(t('allPaidNoHours')) + '</p>' : '');
    }

    // Нажали на строку календаря или листнули месяц.
    // «За другие недели ещё не отдано» — не из-за копеек округления (сервер тоже считает
    // неделю с такими копейками выплаченной).
    function otherDue(owed, weekPay) {
        const sum = num(owed) - num(weekPay);
        return sum > 0.025 ? sum : 0;
    }

    function onCalendar(action, btn) {
        const kind = btn.getAttribute('data-cal');
        const wk = kind === 'pay' ? state.payWeekData
            : kind === 'my' ? (state.money && state.money.week) : (state.summary && state.summary.week);
        if (!wk) return;
        const month = btn.getAttribute('data-month');
        if (action === 'cal-month') {
            if (kind === 'pay') state.payMonth = month;
            else if (kind === 'my') state.myMonth = month;
            else state.cardMonth = month;
            // Меняется только сетка: выбранная неделя и суммы под ней остаются.
            btn.closest('.cal').outerHTML = calendarHtml(kind, wk, month);
            return;
        }
        const week = btn.getAttribute('data-week');
        // null — текущая: после полуночи воскресенья она сменится сама.
        const value = week === weekStartIso(todayIso(), wk.start_day) ? null : week;
        // Месяц остаётся тот, в котором нажали.
        const shown = (kind === 'pay' ? state.payMonth : kind === 'my' ? state.myMonth : state.cardMonth) ||
            calendarMonth(wk);
        if (kind === 'pay') {
            state.payWeek = value;
            state.payMonth = shown;
            refreshMoneyTable(true);
        } else if (kind === 'my') {
            state.myWeek = value;
            state.myMonth = shown;
            loadMyMoney();
        } else {
            state.cardWeek = value;
            state.cardMonth = shown;
            // Пока неделя не пришла, «Выплачено» у прежней не нажимается (доска #66).
            $('#userSummaryBody').setAttribute('aria-busy', 'true');
            refreshUserSummary();
        }
    }
