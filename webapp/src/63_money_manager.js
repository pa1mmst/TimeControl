    /* --- Доска #29: «Деньги» руководителя — по неделям --- */
    // Экран открывается на текущей неделе, стрелки листают прошлые (дальше текущей нельзя).
    // Сервер (/api/payroll/weeks) отдаёт по человеку неделю, долг за прошлые недели и
    // «к выплате» = неделя + долг; «Выплатить» платит показанную неделю вместе с долгом.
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

    // Строка человека: «4 ч · 50,00 € − 20,00 €» за неделю, справа сколько платить
    // (неделя + долг); под ней — «Выплатить» (доска #27).
    function payRowHtml(r) {
        let sub = fmtHoursUnit(r.hours) + ' · ' + fmtMoney(r.gross);
        if (num(r.advances)) sub += ' − ' + fmtMoney(r.advances);
        const notes = [];
        if (num(r.debt_before) > 0) notes.push(t('weekDebtNote', { sum: fmtMoney(r.debt_before) }));
        const st = weekStatusText(r);
        if (st) notes.push(st);
        if (num(r.ahead) > 0) notes.push(t('weekAhead', { sum: fmtMoney(r.ahead) }));
        const pay = num(r.to_pay) > 0
            ? '<button type="button" class="btn btn--outline btn--block pay-one" data-action="pay-one"' +
              ' data-user="' + escapeHtml(r.user_id) + '">' + escapeHtml(t('payOne')) + '</button>'
            : '';
        return '<div class="pay-item"><button class="row-line row-line--btn pay-person" data-testid="pay-row"' +
            ' data-action="pay-person" data-user="' + escapeHtml(r.user_id) + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            '<span class="pay-person__sub muted">' + escapeHtml(sub) + '</span>' +
            (notes.length
                ? '<span class="pay-person__sub pay-person__notes" data-testid="pay-notes">' +
                  escapeHtml(notes.join(' · ')) + '</span>' : '') + '</span>' +
            '<span class="pay-person__net">' + escapeHtml(fmtMoney(r.to_pay)) + '</span></button>' +
            pay + '</div>';
    }

    // Отдали деньги: amounts — сколько каждому, expected — «должны сейчас», что было на экране.
    async function sendPay(rows, amounts) {
        const expected = {};
        rows.forEach((r) => { expected[r.user_id] = r.owed_now; });
        try {
            await api.pay({ amounts: amounts, expected: expected });
            closeSheet();
            toast(t('payMarked'), 'success');
        } catch (err) {
            // Сумма изменилась или уже выплатили с другого телефона — показать свежее.
            closeSheet();
            toast(err.message, 'error');
        }
        await refreshMoneyTable();
    }

    function payableRows() {
        return ((state.payWeekData && state.payWeekData.rows) || []).filter((r) => num(r.to_pay) > 0);
    }

    // «Выплатить» одному: показанная неделя и долг за прошлые; сумму можно уменьшить.
    function openPayOne(userId) {
        const row = payableRows().find((r) => r.user_id === userId);
        if (!row) return;
        const line = (label, sum, extra) =>
            '<div class="pay-row"' + (extra || '') + '><span class="pay-row__label">' + escapeHtml(label) +
            '</span><span class="pay-row__sum">' + escapeHtml(fmtMoney(sum)) + '</span></div>';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(row.name) + '</h3>' +
            line(weekLabel(state.payWeekData), row.remaining) +
            (num(row.debt_before) > 0 ? line(t('weekDebtRow'), row.debt_before, ' data-testid="pay-debt"') : '') +
            line(t('weekPayTotal'), row.to_pay) +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payGiven')) + '</span>' +
            '<input type="number" id="payAmount" min="0.01" step="0.01" inputmode="decimal" value="' +
            escapeHtml(row.to_pay) + '"></label>' +
            '<p class="pay-note muted">' + escapeHtml(t('payRestNote')) + '</p>' +
            '<p class="form-error" id="payError" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-testid="pay-give">' +
            escapeHtml(t('payGive', { sum: fmtMoney(row.to_pay) })) + '</button>' +
            '</div>');
        const input = sheet.querySelector('#payAmount');
        const btn = sheet.querySelector('[data-testid="pay-give"]');
        const errBox = sheet.querySelector('#payError');
        input.addEventListener('input', () => {
            errBox.hidden = true;
            const v = parseFloat(input.value);
            btn.textContent = t('payGive', { sum: fmtMoney(v > 0 ? v : 0) });
        });
        btn.addEventListener('click', async () => {
            const v = Math.round(parseFloat(input.value) * 100) / 100;
            if (!(v > 0) || v > num(row.to_pay)) {
                errBox.textContent = t('payAmountError', { sum: fmtMoney(row.to_pay) });
                errBox.hidden = false;
                return;
            }
            if (state.payMarking) return;
            state.payMarking = true;
            btn.disabled = true;
            try {
                const amounts = {};
                amounts[row.user_id] = v.toFixed(2);
                await sendPay([row], amounts);
            } finally {
                state.payMarking = false;
            }
        });
    }

    // «Отметить всем»: каждому, кому должны, — показанная неделя и его долг за прошлые.
    async function payAll(btn) {
        const rows = payableRows();
        if (!rows.length || state.payMarking) return;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payAllConfirm', {
                n: rows.length, sum: fmtMoney(sumOf(rows, 'to_pay'))
            }));
            if (!ok) return;
            const amounts = {};
            rows.forEach((r) => { amounts[r.user_id] = r.to_pay; });
            await sendPay(rows, amounts);
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function sumOf(rows, key) {
        return rows.reduce((sum, r) => sum + Math.round(num(r[key]) * 100), 0) / 100;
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
                '<div class="pay-summary__label">' + escapeHtml(t('weekPayAll')) + '</div>' +
                '<div class="pay-summary__big">' + escapeHtml(fmtMoney(totals.to_pay)) + '</div>' +
                '<div class="pay-summary__sub muted">' + escapeHtml(t('moneyTotalsLine', {
                    h: fmtHoursUnit(totals.hours), g: fmtMoney(totals.gross), a: fmtMoney(totals.advances)
                })) + '</div>' +
                (num(totals.debt_before) > 0
                    ? '<div class="pay-summary__sub muted" data-testid="pay-debt-total">' +
                      escapeHtml(t('weekDebtTotal', { sum: fmtMoney(totals.debt_before) })) + '</div>'
                    : '') + '</div>';
            // Старые расчёты без отметки «выплачено» (до доски #27) — отметить, кому отдали.
            if (w.is_current) html += unpaidHtml(w.unpaid || []);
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
            html += '<div class="money-actions">';
            if (payableRows().length) {
                html += '<button class="btn btn--primary btn--block" data-action="pay-all">' +
                    escapeHtml(t('payAll', { sum: fmtMoney(sumOf(payableRows(), 'to_pay')) })) + '</button>';
            }
            html += '<button class="btn btn--ghost btn--block" data-action="pay-advance-open">' +
                escapeHtml(t('moneyGiveAdvance')) + '</button></div>' + weekStartHtml(w.start_day);
            box.innerHTML = html;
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
        const name = fromRows.name || u.name || '#' + userId;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(name) + '</h3>' +
            '<p class="muted" data-testid="person-rate"></p>' +
            '<div class="pay-row" data-testid="person-owed"><span class="pay-row__label">' +
            escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">…</span></div>' +
            '<div class="form">' +
            '<input type="hidden" id="advUser" value="' + escapeHtml(userId) + '">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advAmountLabel')) + '</span>' +
            '<input type="number" id="advAmount" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' +
            escapeHtml(t('moneyGiveAdvance')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="pay-person-card" data-user="' +
            escapeHtml(userId) + '">' + escapeHtml(t('personMore')) + ' ›</button>' +
            '</div>');
        const amount = sheet.querySelector('#advAmount');
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        amount.addEventListener('input', () => {
            const v = parseFloat(amount.value);
            btn.textContent = v > 0 ? t('advGiveSum', { sum: fmtMoney(v) }) : t('moneyGiveAdvance');
        });
        try {
            // Должны сейчас — всегда по счёту, в каком бы периоде ни был экран.
            const s = await api.userSummary(userId);
            if (!document.body.contains(sheet)) return;
            sheet.querySelector('[data-testid="person-rate"]').textContent =
                fmtMoney(s.rate) + '/' + t('hoursUnit') +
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
            '<input type="number" id="advAmount" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' + escapeHtml(t('save')) + '</button>' +
            '</div>');
        return sheet;
    }

    async function createAdvance() {
        const sheet = document.querySelector('#sheetRoot .sheet');
        if (!sheet) return;
        const errBox = sheet.querySelector('#advError');
        const showErr = (msg) => { errBox.textContent = msg; errBox.hidden = false; };
        const userId = parseInt(sheet.querySelector('#advUser').value, 10);
        const amount = parseFloat(sheet.querySelector('#advAmount').value);
        const date = sheet.querySelector('#advDate').value || todayIso();
        if (!userId) { showErr(t('advWhoError')); return; }
        if (!(amount > 0)) { showErr(t('advAmountError')); return; }
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        btn.disabled = true;
        try {
            await api.createAdvance({
                user_id: userId, amount: amount.toFixed(2),
                date: date, created_by: state.user.id
            });
            closeSheet();
            toast(t('advSaved'), 'success');
            await refreshMoneyTable();
        } catch (err) {
            btn.disabled = false;
            showErr(err.message);
        }
    }
