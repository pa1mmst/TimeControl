    /* --- Доска #29: «Деньги» руководителя — по неделям --- */
    // Вверху календарь (59a_week_calendar.js), под ним показанная неделя: сколько отдать за неё
    // и люди. Нажатие на человека — его неделя и кнопки выплат (доска #32, #60).

    async function renderMoneyManager(body) {
        body.innerHTML = '<div id="payTable"></div>';
        showScreen('money');
        if (!state.users) {
            api.getUsers().then((u) => { state.users = u; }).catch(() => {});
        }
        await refreshMoneyTable();
    }

    // Три кнопки одним рядом над списком людей (доска #75): под тридцатью строками их не видно.
    // «Отчёты» раньше жили в ☰; теперь — отсюда, вкладка «Деньги» остаётся подсвеченной.
    function moneyActionsHtml() {
        const button = (action, label) => '<button type="button" class="btn btn--ghost" data-action="' +
            action + '">' + escapeHtml(label) + '</button>';
        return '<div class="money-actions">' + button('pay-advance-open', t('moneyGiveAdvance')) +
            button('given-open', t('givenTitle')) + button('open-reports', t('moneyOpenReports')) + '</div>';
    }

    // Строка человека: имя и сумма именно за эту неделю; подробности и выплата — по нажатию.
    // inRest — в «Остальных»: там же видно, что за другие недели человеку ещё не отдано.
    function payRowHtml(r, inRest) {
        const w = state.payWeekData;
        const past = w.week_end < todayIso();
        const mark = r.state === 'due' && !past ? null
            : r.state !== 'none' ? calendarMark({ state: r.state }, past, false) : null;
        const other = inRest ? otherDue(r.owed_now, r.week_pay) : 0;
        // Доска #44: часы по 0 € и люди без ставки видны в списке (нажать — неделя человека).
        const warn = num(r.zero_hours)
            ? t('zeroHours', { h: fmtHoursNum(r.zero_hours) })
            : (!num(r.rate) && !r.is_manager ? t('rateNoneShort') : '');
        return '<div class="pay-item" data-name="' + escapeHtml(r.name) + '">' +
            '<button type="button" class="row-line row-line--btn pay-person" data-testid="pay-row"' +
            ' data-action="pay-week-person" data-user="' + escapeHtml(r.user_id) + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            (other > 0 ? '<span class="pay-person__sub warn-text" data-testid="pay-other">' +
                escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</span>' : '') +
            advanceLinesHtml(r, 'span', 'pay-person__sub muted') +
            (warn ? '<span class="pay-person__sub warn-text" data-testid="pay-norate">' +
                escapeHtml(warn) + '</span>' : '') + '</span>' +
            '<span class="pay-person__net">' +
            (r.state === 'none' ? '' : escapeHtml(fmtMoneyShort(r.amount))) +
            (mark ? '<small class="pay-person__state cal__money--' + mark.cls + '">' +
                escapeHtml(mark.text) + '</small>' : '') +
            '</span><span class="pay-person__go" aria-hidden="true">›</span></button></div>';
    }

    // Кнопки выплат (доска #66), одни в окне человека и в его карточке. week — «Выплачено»
    // у показанной недели, rest — остальные неотданные недели, у каждой своя, и «Выплатить всё».
    // p — строка «Денег» или неделя из карточки: {due, week_pay, owed_now}.
    function payButtons(userId, p, weekStart, startDay) {
        const user = ' data-user="' + escapeHtml(userId) + '"';
        const one = (start, cls) => '<button type="button" class="btn ' + cls + '" data-action="pay-one"' +
            user + ' data-week="' + escapeHtml(start) + '">' + escapeHtml(t('payMarkPaid')) + '</button>';
        const due = p.due || [];
        const others = due.filter((d) => d.week_start !== weekStart);
        const other = otherDue(p.owed_now, p.week_pay);
        let rest = other > 0 ? '<p class="week-other pay-due-head warn-text" data-testid="pay-other">' +
            escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</p>' : '';
        if (others.length) {
            rest += '<div class="pay-due">' + others.map((d) =>
                '<div class="pay-due__row" data-testid="pay-due-week">' +
                '<span class="pay-person__main"><span>' + escapeHtml(weekTitle(d.week_start, startDay)) +
                '</span><b>' + escapeHtml(fmtMoneyShort(d.pay)) + '</b></span>' +
                one(d.week_start, 'btn--outline btn-small') + '</div>').join('') + '</div>';
        }
        // «Всё» — кроме случая, когда это то же самое, что кнопка единственной недели.
        if (num(p.owed_now) > 0 && !(due.length === 1 && num(due[0].pay) === num(p.owed_now))) {
            rest += '<button type="button" class="btn btn--outline btn--block" data-action="pay-everything"' +
                user + '>' + escapeHtml(t('payEverything', { sum: fmtMoneyShort(p.owed_now) })) + '</button>';
        }
        return {
            week: num(p.week_pay) > 0 ? one(weekStart, 'btn--primary btn--block btn--big') : '',
            rest: rest
        };
    }

    // Неделя одного человека: что заработал, что взял, что отдать — и кнопки выплат.
    function openWeekPerson(userId) {
        const w = state.payWeekData;
        const r = (state.payRows || []).find((x) => x.user_id === userId);
        if (!w || !r) return;
        const user = ' data-user="' + escapeHtml(r.user_id) + '"';
        const pay = payButtons(r.user_id, r, w.week_start, w.start_day);
        const entry = r.state === 'none' ? null : { state: r.state, sum: r.amount };
        const days = daysKey('pay', w, r, r.user_id);
        let html = '<div class="week-head" data-testid="week-person">' +
            '<h3 class="sheet__title">' + escapeHtml(r.name) + '</h3>' +
            weekHeadHtml(w, entry, false, days) +
            weekStatusHtml(r) + '</div>' + weekFactsHtml(r, false, days);
        if (num(r.ahead) > 0) {
            html += '<p class="pay-note muted" data-testid="pay-ahead">' +
                escapeHtml(t('weekAhead', { sum: fmtMoneyShort(r.ahead) })) + '</p>';
        }
        html += pay.week + pay.rest;
        if (r.all_paid) html += allPaidHtml('pay-all-paid', r);
        html += '<button type="button" class="btn btn--ghost btn--block" data-action="pay-person"' + user + '>' +
            escapeHtml(t('openCard')) + '</button>' + sheetExitHtml('close');
        openSheet(html);
    }

    // Уходя из «Денег» (карточка человека) или перерисовывая их, запоминаем место.
    function savePayPlace() {
        const rest = $('#payTable .pay-rest');
        state.payPlace = { y: window.scrollY, rest: !!(rest && rest.open) };
    }

    function restorePayPlace() {
        const place = state.payPlace;
        if (!place || state.view !== 'money') return;
        state.payPlace = null;
        const rest = $('#payTable .pay-rest');
        if (rest && place.rest) rest.open = true;
        window.scrollTo(0, place.y);
    }

    // «Найти…»: прячет чужие строки, не перерисовывая список (курсор остаётся в поле).
    function filterPayRows() {
        const box = $('#payTable');
        if (!box) return;
        const q = String(state.payQuery || '').trim();
        let found = 0;
        box.querySelectorAll('.pay-item').forEach((el) => {
            const ok = matchesQuery(el.getAttribute('data-name'), q);
            el.hidden = !ok;
            if (ok) found++;
        });
        // совпадение может быть среди «остальных» — раскрываем их
        const rest = box.querySelector('.pay-rest');
        if (rest && q) rest.open = true;
        const none = box.querySelector('[data-testid="pay-none"]');
        if (none) none.hidden = !q || found > 0;
        // Ищут одного — кнопки «всем» не видно (доска #62). Место остаётся: поле поиска
        // не прыгает, пока в него печатают.
        const all = box.querySelector('.pay-all');
        if (all) all.classList.toggle('pay-all--off', !!q);
    }

    // Отдали деньги: amounts — сколько каждому, expected — «должны сейчас», что было на экране.
    // week — первый день недели, за которую платят; null — весь долг.
    // sheet — вопрос «Сколько отдали» про одного человека: если его не закрыли, пока шёл
    // запрос, вместо него снова окно человека, пока ему есть что отдать (доска #66).
    async function sendPay(rows, amounts, week, sheet, top) {
        const expected = {};
        rows.forEach((r) => { expected[r.user_id] = r.owed_now; });
        const body = { amounts: amounts, expected: expected };
        if (week) body.week = week;
        const scroll = window.scrollY;
        const view = state.view;
        try {
            await api.pay(body);
            if (!sheet && !cmdOnTop()) closeSheet();
            toast(t('payMarked'), 'success');
        } catch (err) {
            // Сумма изменилась или уже выплатили с другого телефона — показать свежее.
            if (!sheet && !cmdOnTop()) closeSheet();
            toast(err.message, 'error');
        }
        // Заплатили из карточки человека — перечитывается она, иначе «Деньги».
        await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        // Список недель длинный: остаёмся там же, где нажали.
        if (state.view === view) window.scrollTo(0, scroll);
        if (!sheet || !sheet.isConnected) return;
        const row = state.view === 'money' && (state.payRows || []).find((r) => r.user_id === rows[0].user_id);
        if (row && (row.due.length || otherDue(row.owed_now, 0))) {
            openWeekPerson(row.user_id);
            document.querySelector('#sheetRoot .sheet').scrollTop = top;
        } else closeSheet();
    }

    // Кому платят: открытая карточка человека или строка «Денег».
    function payTarget(userId) {
        if (state.view === 'user-summary') {
            const s = state.summary;
            return s && s.id === userId
                ? Object.assign({ user_id: s.id, name: s.name }, s.week) : null;
        }
        const row = (state.payRows || []).find((r) => r.user_id === userId);
        return row ? Object.assign({ start_day: state.payWeekData.start_day }, row) : null;
    }

    // Кому есть что отдать за показанную неделю.
    function payableRows() {
        return (state.payRows || []).filter((r) => num(r.week_pay) > 0);
    }

    // «Выплатить» одному: одна неделя (week) или весь долг; сумму можно уменьшить.
    function openPayOne(userId, week) {
        const row = payTarget(userId);
        if (!row) return;
        const due = (row.due || []).filter((d) => !week || d.week_start === week);
        const limit = week ? (due[0] || {}).pay : row.owed_now;
        if (!(num(limit) > 0)) return;
        const line = (label, sum) =>
            '<div class="pay-row"><span class="pay-row__label">' + escapeHtml(label) +
            '</span><span class="pay-row__sum">' + escapeHtml(fmtMoneyShort(sum)) + '</span></div>';
        // Где прокрутили окно человека: после отметки вернёмся к тому же месту списка.
        const win = document.querySelector('#sheetRoot .sheet');
        const top = win ? win.scrollTop : 0;
        // Весь долг может быть на копейку больше суммы недель (округление) — покажем отдельно.
        const rest = week ? 0 : Math.round(num(limit) * 100 - num(sumOf(due, 'pay')) * 100) / 100;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(row.name) + '</h3>' +
            due.map((d) => line(weekTitle(d.week_start, row.start_day), d.pay)).join('') +
            (rest > 0 ? line(t('payRounding'), rest) : '') +
            (!week && due.length + (rest > 0 ? 1 : 0) > 1 ? line(t('weekPayTotal'), limit) : '') +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payGiven')) + '</span>' +
            '<input type="text" id="payAmount" inputmode="decimal" autocomplete="off" value="' +
            escapeHtml(limit) + '"></label>' +
            '<p class="pay-note muted">' +
            escapeHtml(week ? t('payRestWeekNote') : t('payRestNote')) + '</p>' +
            '<p class="form-error" id="payError" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-testid="pay-give">' +
            escapeHtml(t('payGive', { sum: fmtMoneyShort(limit) })) + '</button>' + sheetExitHtml() +
            '</div>');
        const input = sheet.querySelector('#payAmount');
        const btn = sheet.querySelector('[data-testid="pay-give"]');
        const errBox = sheet.querySelector('#payError');
        input.addEventListener('input', () => {
            errBox.hidden = true;
            const v = parseDecimalInput(input.value);
            btn.textContent = t('payGive', { sum: fmtMoneyShort(v > 0 ? v : 0) });
        });
        btn.addEventListener('click', async () => {
            const v = parseDecimalInput(input.value);
            if (!(v > 0) || v > num(limit)) {
                errBox.textContent = t('payAmountError', { sum: fmtMoneyShort(limit) });
                errBox.hidden = false;
                return;
            }
            if (state.payMarking) return;
            state.payMarking = true;
            btn.disabled = true;
            sheet.querySelector('.sheet__exit').disabled = true;
            try {
                const amounts = {};
                amounts[row.user_id] = v.toFixed(2);
                await sendPay([row], amounts, week, sheet, top);
            } finally {
                state.payMarking = false;
            }
        });
    }

    // «Всем выплачено»: каждому — только показанная неделя, долг других недель остаётся.
    async function payAll(btn) {
        const rows = payableRows();
        if (!rows.length || state.payMarking || String(state.payQuery || '').trim()) return;
        const shown = state.payWeekData;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payWeekAllConfirm', {
                r: weekTitle(shown.week_start, shown.start_day), n: rows.length,
                sum: fmtMoneyShort(sumOf(rows, 'week_pay'))
            }));
            if (!ok) return;
            const amounts = {};
            rows.forEach((r) => { amounts[r.user_id] = r.week_pay; });
            await sendPay(rows, amounts, shown.week_start);
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function sumOf(rows, key) {
        return rows.reduce((sum, r) => sum + Math.round(num(r[key]) * 100), 0) / 100;
    }

    // Вверху «Денег» (доска #62): кнопка «всем выплачено» или, когда за неделю отдавать
    // уже нечего, отметка. Отметки нет, если никто не заработал, неделя только
    // «рассчитана» или есть расчёт с этой недели и позже, деньги по которому не отданы.
    function payAllHtml(w) {
        const rows = payableRows();
        if (rows.length) {
            return '<div class="pay-all"><button type="button" class="btn btn--primary btn--block btn--big" ' +
                'data-action="pay-all">' + escapeHtml(t('payWeekAll')) + '</button></div>';
        }
        const notGiven = (w.rows || []).some((r) => r.status === 'settled') ||
            (w.unpaid || []).some((u) => u.date >= w.week_start);
        if (!(num(w.totals.gross) > 0) || notGiven) return '';
        const notes = [];
        if (w.hours_missing) notes.push(t('weekPaidNoHours'));
        if (w.zero_rate) notes.push(t('weekPaidNoRate'));
        return '<div class="pay-done" data-testid="pay-all-done"><p class="pay-done__title">' +
            escapeHtml(w.is_current ? t('weekAllPaidThis')
                : t('weekAllPaid', { r: fmtWeekDays(w.week_start, w.week_end) })) + '</p>' +
            notes.map((n) => '<p class="warn-text">' + escapeHtml(n) + '</p>').join('') + '</div>';
    }

    function unpaidHtml(unpaid) {
        if (!unpaid.length) return '';
        return '<div class="card pay-unpaid" data-testid="pay-unpaid">' +
            '<div class="card-title">' + escapeHtml(t('payUnpaidTitle')) + '</div>' +
            unpaid.map((u, i) =>
                '<div class="pay-unpaid__row" data-testid="pay-unpaid-row">' +
                '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(u.name) + '</span>' +
                '<span class="pay-person__sub muted">' +
                escapeHtml(fmtDayMonth(u.date) + ' · ' + fmtMoneyShort(u.net)) + '</span></span>' +
                '<button type="button" class="btn btn--outline btn-small" data-action="pay-mark" data-row="' + i + '">' +
                escapeHtml(t('payMarkPaid')) + '</button></div>').join('') +
            '</div>';
    }

    // «Выплачено»: работник увидит это на своём экране.
    async function markPaid(index, btn) {
        const row = state.payWeekData && (state.payWeekData.unpaid || [])[index];
        if (!row || state.payMarking) return;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payMarkConfirm', {
                name: row.name, sum: fmtMoneyShort(row.net), d: fmtDayMonth(row.date)
            }));
            if (!ok) return;
            try {
                for (const id of row.ids) {
                    await api.setPayoutStatus(id, { status: 'paid', actor_id: state.user.id });
                }
                toast(t('payMarked'), 'success');
            } catch (err) {
                toast(err.message, 'error');
            }
            await refreshMoneyTable();
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function weekdayName(i) {
        // 1 января 2024 — понедельник
        const s = new Date(2024, 0, 1 + i).toLocaleDateString(localeTag(), { weekday: 'long' });
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    function weekStartHtml(current) {
        const opts = [0, 1, 2, 3, 4, 5, 6].map((i) =>
            '<option value="' + i + '"' + (i === current ? ' selected' : '') + '>' +
            escapeHtml(weekdayName(i)) + '</option>').join('');
        return '<label class="form-field week-start"><span class="form-label">' +
            escapeHtml(t('weekStartLabel')) + '</span>' +
            '<select id="weekStart" data-testid="week-start">' + opts + '</select></label>';
    }

    async function saveWeekStart(value) {
        try {
            await api.setWeekStart({ week_start: value });
            state.payWeek = null;
            state.payMonth = null;
            toast(t('weekStartSaved'), 'success');
        } catch (err) {
            toast(err.message, 'error');
        }
        await refreshMoneyTable();
    }

    // keep — нажали на неделю в календаре: прежний экран остаётся, пока не пришла новая,
    // иначе список мигает и прыгает. Кнопки выплат на это время не нажимаются.
    async function refreshMoneyTable(keep) {
        const box = $('#payTable');
        if (!box) return;
        const token = {};
        state.payToken = token;
        state.payRows = null;
        state.payWeekData = null;
        if (keep && box.querySelector('.cal')) box.setAttribute('aria-busy', 'true');
        else box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const w = await api.payWeeks(state.payWeek);
            if (state.payToken !== token) return;
            state.payWeekData = w;
            // Листали «слишком далеко» или неделя сдвинулась — запоминаем то, что показал сервер.
            state.payWeek = w.is_current ? null : w.week_start;
            const rows = w.rows || [];
            state.payRows = rows;
            const entry = calendarEntry(w.calendar, w.week_start);
            const other = sumOf((w.calendar || []).filter(
                (c) => c.state === 'due' && c.week_start !== w.week_start), 'sum');
            const active = rows.filter((r) => r.state !== 'none' || num(r.hours) || num(r.zero_hours));
            const rest = rows.filter((r) => active.indexOf(r) === -1);
            // Крупное число выплаченной недели — вместе с авансом: сколько его там, строкой ниже.
            // У кого за неделю нет часов, всё крупное число — сам аванс.
            const byAdvance = entry && entry.state === 'paid' ? sumOf(rows.filter((r) => r.state === 'paid')
                .map((r) => ({ v: num(r.gross) ? r.by_advance : r.amount })), 'v') : 0;
            let html = calendarHtml('pay', w, state.payMonth) +
                '<div class="week-head" data-testid="pay-total">' + weekHeadHtml(w, entry, false) +
                (byAdvance > 0 ? '<p class="week-head__note muted" data-testid="pay-advance-line">' +
                    escapeHtml(t('weekByAdvance', { sum: fmtMoneyShort(byAdvance) })) + '</p>' : '') +
                '</div>' + payAllHtml(w) +
                (other > 0 ? '<p class="week-other warn-text" data-testid="pay-debt-total">' +
                    escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</p>' : '');
            // Старые расчёты без отметки «выплачено» (до доски #27) — отметить, кому отдали.
            if (w.is_current) html += unpaidHtml(w.unpaid || []);
            html += moneyActionsHtml() + '<input type="search" class="search-field" id="paySearch" data-testid="pay-search"' +
                ' autocomplete="off" hidden placeholder="' + escapeHtml(t('searchPh')) + '">' +
                '<p class="screen-message" data-testid="pay-none" hidden>' +
                escapeHtml(t('searchNothing')) + '</p>';
            if (active.length) {
                html += '<div class="list pay-list" data-testid="pay-list">' +
                    active.map((r) => payRowHtml(r, false)).join('') + '</div>';
            }
            if (rest.length) {
                html += '<details class="pay-rest"><summary>' +
                    escapeHtml(t('moneyRest', { n: rest.length })) + '</summary>' +
                    '<div class="list pay-list">' + rest.map((r) => payRowHtml(r, true)).join('') +
                    '</div></details>';
            }
            html += weekStartHtml(w.start_day);
            box.removeAttribute('aria-busy');
            box.innerHTML = html;
            syncSearch('paySearch', rows.length, state.payQuery);
            box.querySelector('#paySearch').addEventListener('input', (ev) => {
                state.payQuery = ev.target.value;
                filterPayRows();
            });
            filterPayRows();
            restorePayPlace();
            box.querySelector('#weekStart').addEventListener('change', (ev) => {
                saveWeekStart(parseInt(ev.target.value, 10));
            });
        } catch (err) {
            if (state.payToken !== token) return;
            box.removeAttribute('aria-busy');
            // Неделя не загрузилась, а аванс, выплаты и отчёты открыть всё равно можно.
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' + moneyActionsHtml();
        }
    }

    async function openPayPerson(userId) {
        const fromRows = (state.payRows || []).find((r) => r.user_id === userId) || {};
        const u = (state.users || []).find((x) => x.id === userId) || {};
        const card = state.summary && state.summary.id === userId ? state.summary : {};
        const name = fromRows.name || card.name || u.name || '#' + userId;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(name) + '</h3>' +
            '<p class="muted" data-testid="person-rate"></p>' +
            '<div class="pay-row" data-testid="person-owed"><span class="pay-row__label">' +
            escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">…</span></div>' +
            '<div class="form">' +
            '<input type="hidden" id="advUser" value="' + escapeHtml(userId) + '">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advAmountLabel')) + '</span>' +
            '<input type="text" id="advAmount" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '" max="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' +
            escapeHtml(t('moneyGiveAdvance')) + '</button>' + sheetExitHtml() +
            '</div>');
        const amount = sheet.querySelector('#advAmount');
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        amount.addEventListener('input', () => {
            const v = parseDecimalInput(amount.value);
            btn.textContent = v > 0 ? t('advGiveSum', { sum: fmtMoneyShort(v) }) : t('moneyGiveAdvance');
        });
        try {
            // Должны сейчас — всегда по счёту, в каком бы периоде ни был экран.
            const s = await api.userSummary(userId);
            if (!document.body.contains(sheet)) return;
            const owedRow = sheet.querySelector('[data-testid="person-owed"]');
            sheet.querySelector('[data-testid="person-rate"]').textContent = [
                s.rate_missing ? (s.is_manager ? '' : t('rateNoneShort'))
                    : fmtMoneyShort(s.rate) + '/' + t('hoursUnit'),
                (s.inventory || []).length
                    ? t('moneyInventory') + ': ' + s.inventory.map(invLine).join(', ') : ''
            ].filter(Boolean).join(' · ');
            // Выдано вперёд — это не долг с минусом (доска #72), но видно до нового аванса.
            if (num(s.week.ahead) > 0) {
                owedRow.insertAdjacentHTML('afterend', '<p class="pay-note muted" data-testid="person-ahead">' +
                    escapeHtml(t('weekAhead', { sum: fmtMoneyShort(s.week.ahead) })) + '</p>');
            }
            if (s.week.all_paid) owedRow.outerHTML = allPaidHtml('person-owed', s.week);
            else {
                owedRow.querySelector('.pay-row__sum').textContent =
                    fmtMoneyShort(Math.max(num(s.to_pay_period), 0));
            }
        } catch (err) {
            sheet.querySelector('[data-testid="person-owed"] .pay-row__sum').textContent = '—';
        }
    }

    async function openAdvanceSheet() {
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
            if (cmdOnTop()) return;
        }
        const users = (state.users || []).filter((u) => u.is_active);
        // Кому — без выбора по умолчанию: раньше молча стоял первый по алфавиту.
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('moneyGiveAdvance')) + '</h3>' +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advWho')) + '</span>' +
            '<select id="advUser">' +
            '<option value="" disabled selected>' + escapeHtml(t('advWhoPick')) + '</option>' +
            users.map((u) => '<option value="' + escapeHtml(u.id) + '">' + escapeHtml(u.name) + '</option>').join('') +
            '</select></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advAmountLabel')) + '</span>' +
            '<input type="text" id="advAmount" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '" max="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' + escapeHtml(t('save')) + '</button>' +
            sheetExitHtml() +
            '</div>');
        return sheet;
    }

    // Ключ отправки аванса. Пока ответа нет (пропала связь), повтор с теми же человеком,
    // суммой и датой идёт с тем же ключом, и сервер не запишет аванс второй раз.
    // После ответа ключ забывается: следующий такой же аванс — новый.
    const ADV_PENDING_KEY = 'tc_adv_pending';

    function advPendingLoad() {
        if (!state.advPending) {
            try { state.advPending = JSON.parse(localStorage.getItem(ADV_PENDING_KEY) || '{}') || {}; }
            catch (e) { state.advPending = {}; }
        }
        return state.advPending;
    }

    function advPendingSave() {
        try { localStorage.setItem(ADV_PENDING_KEY, JSON.stringify(state.advPending)); }
        catch (e) { /* нет storage — ключ живёт, пока открыто приложение */ }
    }

    function advRequestId(sig) {
        const pending = advPendingLoad();
        if (!pending[sig]) {
            pending[sig] = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
            advPendingSave();
        }
        return pending[sig];
    }

    function advForget(sig) {
        delete advPendingLoad()[sig];
        advPendingSave();
    }

    async function createAdvance() {
        const sheet = document.querySelector('#sheetRoot .sheet');
        if (!sheet) return;
        const errBox = sheet.querySelector('#advError');
        const showErr = (msg) => { errBox.textContent = msg; errBox.hidden = false; };
        const userId = parseInt(sheet.querySelector('#advUser').value, 10);
        const amount = parseDecimalInput(sheet.querySelector('#advAmount').value);
        const date = sheet.querySelector('#advDate').value || todayIso();
        if (!userId) { showErr(t('advWhoError')); return; }
        if (!(amount > 0)) { showErr(t('advAmountError')); return; }
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        btn.disabled = true;
        const sig = [userId, amount.toFixed(2), date].join('|');
        const send = () => api.createAdvance({
            user_id: userId, amount: amount.toFixed(2),
            date: date, created_by: state.user.id, request_id: advRequestId(sig)
        });
        // Ключ, заведённый этой же формой, — повторное нажатие после ошибки. Ключ из
        // прошлой формы может значить и повтор, и ещё один такой же аванс.
        const fresh = !advPendingLoad()[sig];
        const key = advRequestId(sig);
        if (fresh) sheet.dataset.advOwn = key;
        try {
            let saved = await send();
            advForget(sig);
            if (saved.repeated && sheet.dataset.advOwn !== key) {
                const who = sheet.querySelector('#advUser');
                const name = who.options ? who.options[who.selectedIndex].text
                    : sheet.querySelector('.sheet__title').textContent;
                if (await askConfirm(t('advAgainConfirm', { name: name, sum: fmtMoneyShort(amount) }))) {
                    // Ключ второго аванса — тоже этой формы: его повтор не спрашивает снова.
                    sheet.dataset.advOwn = advRequestId(sig);
                    saved = await send();
                    advForget(sig);
                }
            }
            closeSheet();
            toast(saved.repeated ? t('advRepeated') : t('advSaved'), 'success');
            // аванс могли дать из карточки человека — обновляем то, что на экране
            await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        } catch (err) {
            // Сервер отказал по самим данным — аванс не записан, ключ не нужен. Без ответа,
            // при сбое или истёкшем входе прошлая отправка могла дойти: ключ остаётся.
            if ([400, 404, 409, 422].indexOf(err.status) !== -1) advForget(sig);
            btn.disabled = false;
            showErr(err.message);
        }
    }
