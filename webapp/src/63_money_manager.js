    /* --- Доска #29: «Деньги» руководителя — по неделям --- */
    // Экран открывается на текущей неделе, стрелки листают прошлые (дальше текущей нельзя).
    // Сервер (/api/payroll/weeks) отдаёт по человеку неделю, долг за прошлые недели и список
    // недель с долгом; платить можно одну неделю или весь долг (доска #32).
    function addDaysIso(iso, n) {
        const d = new Date(iso + 'T00:00:00');
        d.setDate(d.getDate() + n);
        return isoOf(d);
    }

    // «21–27 дек», на стыке месяцев «28 дек – 3 янв», на стыке лет — с годами.
    function fmtWeekRange(a, b) {
        try {
            const da = new Date(a + 'T00:00:00');
            const db = new Date(b + 'T00:00:00');
            const mon = (d) => d.toLocaleDateString(localeTag(), { month: 'short' }).replace(/\.$/, '');
            const crossYear = da.getFullYear() !== db.getFullYear();
            const withYear = crossYear || db.getFullYear() !== Number(todayIso().slice(0, 4));
            const end = db.getDate() + ' ' + mon(db) + (withYear ? ' ' + db.getFullYear() : '');
            if (!crossYear && da.getMonth() === db.getMonth()) return da.getDate() + '–' + end;
            return da.getDate() + ' ' + mon(da) + (crossYear ? ' ' + da.getFullYear() : '') + ' – ' + end;
        } catch (e) { return a + ' – ' + b; }
    }

    function weekLabel(w) {
        return t('weekLabel', { r: fmtWeekRange(w.week_start, w.week_end) });
    }

    // Стрелки ‹ › и подпись «Неделя 21–27 дек». action — что делает нажатие.
    function weekNavHtml(w, action) {
        const prevOff = w.week_start <= w.first_week;
        return '<div class="week-nav" data-testid="week-nav">' +
            '<button type="button" class="week-nav__btn" data-action="' + action + '" data-dir="-1"' +
            ' data-testid="week-prev" aria-label="' + escapeHtml(t('weekPrev')) + '"' +
            (prevOff ? ' disabled' : '') + '>‹</button>' +
            '<div class="week-nav__title"><span class="week-nav__label" data-testid="pay-period">' +
            escapeHtml(weekLabel(w)) + '</span>' +
            (w.is_current ? '<span class="week-nav__sub muted">' + escapeHtml(t('weekThis')) + '</span>' : '') +
            '</div>' +
            '<button type="button" class="week-nav__btn" data-action="' + action + '" data-dir="1"' +
            ' data-testid="week-next" aria-label="' + escapeHtml(t('weekNext')) + '"' +
            (w.is_current ? ' disabled' : '') + '>›</button></div>';
    }

    function fmtDdMm(iso) {
        return iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) : '';
    }

    // «выплачено 22.12» / «ожидает» / «рассчитано» / «закрыта авансом»; пустая неделя — без статуса.
    function weekStatusText(r) {
        if (r.status === 'paid' && r.paid_on) return t('weekStatusPaid', { d: fmtDdMm(r.paid_on) });
        if (r.status === 'none') return '';
        return t('weekStatus.' + (r.status === 'paid' ? 'settled' : r.status));
    }

    function signedMoney(v) {
        return (num(v) > 0 ? '+' : '') + fmtMoney(v);
    }

    async function renderMoneyManager(body) {
        body.innerHTML =
            '<div id="payTable"></div>' +
            // Отчёты раньше жили в ☰; теперь — отсюда, вкладка «Деньги» остаётся подсвеченной
            '<button class="btn btn--ghost btn--block money-reports" data-action="open-reports">' +
            escapeHtml(t('moneyOpenReports')) + ' ›</button>';
        showScreen('money');
        if (!state.users) {
            api.getUsers().then((u) => { state.users = u; }).catch(() => {});
        }
        await refreshMoneyTable();
    }

    function stepPayWeek(dir) {
        const w = state.payWeekData;
        if (!w) return;
        state.payWeek = addDaysIso(w.week_start, dir * 7);
        refreshMoneyTable();
    }

    // Под человеком — недели с долгом, у каждой «Выплатить эту неделю», и «Выплатить всё».
    // На прошлой неделе (‹ ›) из недель видна только она.
    function payButtonsHtml(r) {
        const w = state.payWeekData;
        const due = (r.due || []).filter((d) => w.is_current || d.week_start === w.week_start);
        const user = ' data-user="' + escapeHtml(r.user_id) + '"';
        let html = due.map((d) =>
            '<div class="pay-week" data-testid="pay-week-row">' +
            '<span class="pay-week__text">' + escapeHtml(weekLabel(d) + ' · ' + fmtMoney(d.pay)) +
            ' <span class="muted">· ' + escapeHtml(t('weekStatus.waiting')) + '</span></span>' +
            '<button type="button" class="btn btn--outline btn--block pay-one" data-action="pay-one"' +
            user + ' data-week="' + escapeHtml(d.week_start) + '">' +
            escapeHtml(t('payWeekOne')) + '</button></div>').join('');
        // «Всё» — кроме случая, когда это то же самое, что единственная кнопка недели.
        if (num(r.owed_now) > 0 && !(due.length === 1 && num(due[0].pay) === num(r.owed_now))) {
            html += '<button type="button" class="btn btn--ghost btn--block pay-one"' +
                ' data-action="pay-everything"' + user + '>' +
                escapeHtml(t('payEverything', { sum: fmtMoney(r.owed_now) })) + '</button>';
        }
        return html;
    }

    // Строка человека: «4 ч · 50,00 € − 20,00 €» за неделю, справа сколько платить:
    // на текущей неделе — вместе с долгом, на прошлой — только за неё.
    function payRowHtml(r) {
        let sub = fmtHoursUnit(r.hours) + ' · ' + fmtMoney(r.gross);
        if (num(r.advances)) sub += ' − ' + fmtMoney(r.advances);
        const notes = [];
        if (num(r.debt_before) > 0) notes.push(t('weekDebtNote', { sum: fmtMoney(r.debt_before) }));
        // «ожидает» написано в строке самой недели ниже.
        const st = r.status === 'waiting' ? '' : weekStatusText(r);
        if (st) notes.push(st);
        if (num(r.ahead) > 0) notes.push(t('weekAhead', { sum: fmtMoney(r.ahead) }));
        // Доска #44: часы по 0 € и люди без ставки видны в списке (нажать — карточка).
        const warn = num(r.zero_hours)
            ? t('zeroHours', { h: fmtHoursUnit(r.zero_hours) })
            : (!num(r.rate) && !r.is_manager ? t('rateNoneShort') : '');
        return '<div class="pay-item" data-name="' + escapeHtml(r.name) + '">' +
            '<button class="row-line row-line--btn pay-person" data-testid="pay-row"' +
            ' data-action="pay-person" data-user="' + escapeHtml(r.user_id) + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            '<span class="pay-person__sub muted">' + escapeHtml(sub) + '</span>' +
            (notes.length
                ? '<span class="pay-person__sub pay-person__notes" data-testid="pay-notes">' +
                  escapeHtml(notes.join(' · ')) + '</span>' : '') +
            (warn ? '<span class="pay-person__sub warn-text" data-testid="pay-norate">' +
                escapeHtml(warn) + '</span>' : '') + '</span>' +
            '<span class="pay-person__net">' +
            escapeHtml(fmtMoney(state.payWeekData.is_current ? r.to_pay : r.week_pay)) + '</span></button>' +
            payButtonsHtml(r) + '</div>';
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
    async function sendPay(rows, amounts, week) {
        const expected = {};
        rows.forEach((r) => { expected[r.user_id] = r.owed_now; });
        const body = { amounts: amounts, expected: expected };
        if (week) body.week = week;
        const scroll = window.scrollY;
        try {
            await api.pay(body);
            closeSheet();
            toast(t('payMarked'), 'success');
        } catch (err) {
            // Сумма изменилась или уже выплатили с другого телефона — показать свежее.
            closeSheet();
            toast(err.message, 'error');
        }
        await refreshMoneyTable();
        // Список недель длинный: остаёмся там же, где нажали.
        if (state.view === 'money') window.scrollTo(0, scroll);
    }

    // Кому есть что отдать за показанную неделю.
    function payableRows() {
        return (state.payRows || []).filter((r) => num(r.week_pay) > 0);
    }

    // «Выплатить» одному: одна неделя (week) или весь долг; сумму можно уменьшить.
    function openPayOne(userId, week) {
        const row = (state.payRows || []).find((r) => r.user_id === userId);
        if (!row) return;
        const due = (row.due || []).filter((d) => !week || d.week_start === week);
        const limit = week ? (due[0] || {}).pay : row.owed_now;
        if (!(num(limit) > 0)) return;
        const line = (label, sum) =>
            '<div class="pay-row"><span class="pay-row__label">' + escapeHtml(label) +
            '</span><span class="pay-row__sum">' + escapeHtml(fmtMoney(sum)) + '</span></div>';
        // Весь долг может быть на копейку больше суммы недель (округление) — покажем отдельно.
        const rest = week ? 0 : Math.round(num(limit) * 100 - num(sumOf(due, 'pay')) * 100) / 100;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(row.name) + '</h3>' +
            due.map((d) => line(weekLabel(d), d.pay)).join('') +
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
            escapeHtml(t('payGive', { sum: fmtMoney(limit) })) + '</button>' + sheetExitHtml() +
            '</div>');
        const input = sheet.querySelector('#payAmount');
        const btn = sheet.querySelector('[data-testid="pay-give"]');
        const errBox = sheet.querySelector('#payError');
        input.addEventListener('input', () => {
            errBox.hidden = true;
            const v = parseDecimalInput(input.value);
            btn.textContent = t('payGive', { sum: fmtMoney(v > 0 ? v : 0) });
        });
        btn.addEventListener('click', async () => {
            const v = parseDecimalInput(input.value);
            if (!(v > 0) || v > num(limit)) {
                errBox.textContent = t('payAmountError', { sum: fmtMoney(limit) });
                errBox.hidden = false;
                return;
            }
            if (state.payMarking) return;
            state.payMarking = true;
            btn.disabled = true;
            try {
                const amounts = {};
                amounts[row.user_id] = v.toFixed(2);
                await sendPay([row], amounts, week);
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
                r: weekLabel(shown), n: rows.length, sum: fmtMoney(sumOf(rows, 'week_pay'))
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
        const range = fmtWeekRange(w.week_start, w.week_end);
        const rows = payableRows();
        if (rows.length) {
            return '<div class="pay-all"><button type="button" class="btn btn--primary btn--block btn--big" ' +
                'data-action="pay-all">' +
                escapeHtml(t('payWeekAll', { r: range, sum: fmtMoney(sumOf(rows, 'week_pay')) })) +
                '</button></div>';
        }
        const notGiven = (w.rows || []).some((r) => r.status === 'settled') ||
            (w.unpaid || []).some((u) => u.date >= w.week_start);
        if (!(num(w.totals.gross) > 0) || notGiven) return '';
        const notes = [];
        if (w.hours_missing) notes.push(t('weekPaidNoHours'));
        if (w.zero_rate) notes.push(t('weekPaidNoRate'));
        return '<div class="pay-done" data-testid="pay-all-done"><p class="pay-done__title">' +
            escapeHtml(w.is_current ? t('weekAllPaidThis') : t('weekAllPaid', { r: range })) + '</p>' +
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
                escapeHtml(fmtDateHuman(u.date) + ' · ' + fmtMoney(u.net)) + '</span></span>' +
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
                name: row.name, sum: fmtMoney(row.net), d: fmtDateHuman(row.date)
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
            toast(t('weekStartSaved'), 'success');
        } catch (err) {
            toast(err.message, 'error');
        }
        await refreshMoneyTable();
    }

    async function refreshMoneyTable() {
        const box = $('#payTable');
        if (!box) return;
        const token = {};
        state.payToken = token;
        state.payRows = null;
        state.payWeekData = null;
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const w = await api.payWeeks(state.payWeek);
            if (state.payToken !== token) return;
            state.payWeekData = w;
            // Листали «слишком далеко» или неделя сдвинулась — запоминаем то, что показал сервер.
            state.payWeek = w.is_current ? null : w.week_start;
            const rows = w.rows || [];
            state.payRows = rows;
            const totals = w.totals;
            const active = rows.filter((r) => r.open || num(r.to_pay));
            const rest = rows.filter((r) => active.indexOf(r) === -1);
            let html = weekNavHtml(w, 'pay-week') +
                '<div class="pay-summary" data-testid="pay-total">' +
                '<div class="pay-summary__label">' +
                escapeHtml(w.is_current ? t('weekPayAll') : t('weekPayThis')) + '</div>' +
                '<div class="pay-summary__big">' +
                escapeHtml(fmtMoney(w.is_current ? totals.to_pay : totals.week_pay)) + '</div>' +
                '<div class="pay-summary__sub muted">' + escapeHtml(t('moneyTotalsLine', {
                    h: fmtHoursUnit(totals.hours), g: fmtMoney(totals.gross), a: fmtMoney(totals.advances)
                })) + '</div>' +
                (w.is_current && num(totals.debt_before) > 0
                    ? '<div class="pay-summary__sub muted" data-testid="pay-debt-total">' +
                      escapeHtml(t('weekDebtTotal', { sum: fmtMoney(totals.debt_before) })) + '</div>'
                    : '') + '</div>' + payAllHtml(w);
            // Старые расчёты без отметки «выплачено» (до доски #27) — отметить, кому отдали.
            if (w.is_current) html += unpaidHtml(w.unpaid || []);
            html += '<input type="search" class="search-field" id="paySearch" data-testid="pay-search"' +
                ' autocomplete="off" hidden placeholder="' + escapeHtml(t('searchPh')) + '">' +
                '<p class="screen-message" data-testid="pay-none" hidden>' +
                escapeHtml(t('searchNothing')) + '</p>';
            if (active.length) {
                html += '<div class="list pay-list" data-testid="pay-list">' +
                    active.map(payRowHtml).join('') + '</div>';
            } else {
                html += '<p class="screen-message">' + escapeHtml(
                    w.is_current ? t('moneyNothingOwed') : t('weekNothing')) + '</p>';
            }
            if (rest.length) {
                html += '<details class="pay-rest"><summary>' +
                    escapeHtml(t('moneyRest', { n: rest.length })) + '</summary>' +
                    '<div class="list pay-list">' + rest.map(payRowHtml).join('') + '</div></details>';
            }
            html += '<div class="money-actions">' +
                '<button class="btn btn--ghost btn--block" data-action="pay-advance-open">' +
                escapeHtml(t('moneyGiveAdvance')) + '</button>' +
                '<button class="btn btn--ghost btn--block" data-action="given-open">' +
                escapeHtml(t('givenTitle')) + ' ›</button></div>' + weekStartHtml(w.start_day);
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
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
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
            btn.textContent = v > 0 ? t('advGiveSum', { sum: fmtMoney(v) }) : t('moneyGiveAdvance');
        });
        try {
            // Должны сейчас — всегда по счёту, в каком бы периоде ни был экран.
            const s = await api.userSummary(userId);
            if (!document.body.contains(sheet)) return;
            sheet.querySelector('[data-testid="person-rate"]').textContent =
                (s.rate_missing && !s.is_manager
                    ? t('rateNoneShort') : fmtMoney(s.rate) + '/' + t('hoursUnit')) +
                ((s.inventory || []).length ? ' · ' + t('moneyInventory') + ': ' +
                    s.inventory.map(invLine).join(', ') : '');
            sheet.querySelector('[data-testid="person-owed"] .pay-row__sum').textContent =
                fmtMoney(s.to_pay_period);
        } catch (err) {
            sheet.querySelector('[data-testid="person-owed"] .pay-row__sum').textContent = '—';
        }
    }

    async function openAdvanceSheet() {
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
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
                if (await askConfirm(t('advAgainConfirm', { name: name, sum: fmtMoney(amount) }))) {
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
