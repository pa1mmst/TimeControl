    /* --- Доска #11, шаг 2: «Деньги» руководителя — список людей, «должны сейчас» --- */
    // Период: 'since' — сколько должны сейчас (счёт с поправками задним числом,
    // /api/payroll/owed); 'month' и 'custom' — отчёт за даты (/api/payroll/preview).
    function payPeriodBounds(kind) {
        if (kind === 'custom') {
            const c = state.payCustom || [monthRange()[0], todayIso()];
            return c[0] <= c[1] ? c : [c[1], c[0]];
        }
        return monthRange();
    }

    function fmtPayPeriod(a, b) {
        const opt = { day: 'numeric', month: 'short' };
        const optY = { day: 'numeric', month: 'short', year: 'numeric' };
        try {
            const da = new Date(a + 'T00:00:00');
            const db = new Date(b + 'T00:00:00');
            const sameYear = da.getFullYear() === db.getFullYear();
            return da.toLocaleDateString(localeTag(), sameYear ? opt : optY) + ' – ' +
                db.toLocaleDateString(localeTag(), optY);
        } catch (e) { return a + ' – ' + b; }
    }

    function signedMoney(v) {
        return (num(v) > 0 ? '+' : '') + fmtMoney(v);
    }

    async function renderMoneyManager(body) {
        if (['since', 'month', 'custom'].indexOf(state.payPeriod) === -1) state.payPeriod = 'since';
        const kinds = [['since', t('moneyPeriodSinceClose')], ['month', t('moneyPeriodMonth')],
            ['custom', t('moneyPeriodCustom')]];
        body.innerHTML =
            '<div class="segment money-period">' +
            kinds.map((k) =>
                '<button class="segment__btn' + (state.payPeriod === k[0] ? ' is-active' : '') +
                '" data-period="' + k[0] + '">' + escapeHtml(k[1]) + '</button>').join('') +
            '</div>' +
            '<div id="payCustom"></div>' +
            '<div class="money-period__dates muted" data-testid="pay-period"></div>' +
            '<div id="payTable"></div>' +
            // Отчёты раньше жили в ☰; теперь — отсюда, вкладка «Деньги» остаётся подсвеченной
            '<button class="btn btn--ghost btn--block money-reports" data-action="open-reports">' +
            escapeHtml(t('moneyOpenReports')) + ' ›</button>';
        body.querySelectorAll('[data-period]').forEach((b) => {
            b.addEventListener('click', () => {
                state.payPeriod = b.getAttribute('data-period');
                body.querySelectorAll('[data-period]').forEach((x) => {
                    x.classList.toggle('is-active', x === b);
                });
                refreshMoneyTable();
            });
        });
        showScreen('money');
        if (!state.users) {
            api.getUsers().then((u) => { state.users = u; }).catch(() => {});
        }
        await refreshMoneyTable();
    }

    function renderPayCustom() {
        const box = $('#payCustom');
        if (!box) return;
        if (state.payPeriod !== 'custom') { box.innerHTML = ''; return; }
        const [a, b] = payPeriodBounds('custom');
        box.innerHTML =
            '<div class="form-row">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payStart')) + '</span>' +
            '<input type="date" id="payFrom" value="' + a + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payEnd')) + '</span>' +
            '<input type="date" id="payTo" value="' + b + '"></label>' +
            '</div>';
        box.querySelectorAll('input').forEach((inp) => {
            inp.addEventListener('change', () => {
                const from = $('#payFrom').value;
                const to = $('#payTo').value;
                if (!from || !to) return;
                state.payCustom = [from, to];
                refreshMoneyTable({ keepCustom: true });
            });
        });
    }

    // Строка человека: «4 ч · 50,00 € − 20,00 €», справа сколько должны; на счёте
    // «с последнего расчёта» под ней — «Выплатить» (доска #27).
    function payRowHtml(r) {
        let sub = fmtHoursUnit(r.hours) + ' · ' + fmtMoney(r.gross);
        if (num(r.advances_total)) sub += ' − ' + fmtMoney(r.advances_total);
        if (num(r.carried)) sub += ' · ' + t('moneyCarried', { sum: signedMoney(r.carried) });
        const pay = state.payPeriod === 'since' && num(r.net) > 0
            ? '<button type="button" class="btn btn--outline btn--block pay-one" data-action="pay-one"' +
              ' data-user="' + escapeHtml(r.user_id) + '">' + escapeHtml(t('payOne')) + '</button>'
            : '';
        return '<div class="pay-item"><button class="row-line row-line--btn pay-person" data-testid="pay-row"' +
            ' data-action="pay-person" data-user="' + escapeHtml(r.user_id) + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            '<span class="pay-person__sub muted">' + escapeHtml(sub) + '</span></span>' +
            '<span class="pay-person__net">' + escapeHtml(fmtMoney(r.net)) + '</span></button>' +
            pay + '</div>';
    }

    // Отдали деньги: amounts — сколько каждому, expected — сколько было на экране.
    async function sendPay(rows, amounts) {
        const expected = {};
        rows.forEach((r) => { expected[r.user_id] = r.net; });
        try {
            await api.pay({ amounts: amounts, expected: expected });
            closeSheet();
            toast(t('payMarked'), 'success');
        } catch (err) {
            // Сумма изменилась или уже выплатили с другого телефона — показать свежее.
            closeSheet();
            toast(err.message, 'error');
        }
        await refreshMoneyTable({ keepCustom: true });
    }

    function payableRows() {
        return ((state.payOwed && state.payOwed.rows) || []).filter((r) => num(r.net) > 0);
    }

    // «Выплатить» одному: сумма уже вписана, её можно уменьшить.
    function openPayOne(userId) {
        const row = payableRows().find((r) => r.user_id === userId);
        if (!row) return;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(row.name) + '</h3>' +
            '<div class="pay-row"><span class="pay-row__label">' + escapeHtml(t('personOwedNow')) +
            '</span><span class="pay-row__sum">' + escapeHtml(fmtMoney(row.net)) + '</span></div>' +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payGiven')) + '</span>' +
            '<input type="number" id="payAmount" min="0.01" step="0.01" inputmode="decimal" value="' +
            escapeHtml(row.net) + '"></label>' +
            '<p class="pay-note muted">' + escapeHtml(t('payRestNote')) + '</p>' +
            '<p class="form-error" id="payError" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-testid="pay-give">' +
            escapeHtml(t('payGive', { sum: fmtMoney(row.net) })) + '</button>' +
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
            if (!(v > 0) || v > num(row.net)) {
                errBox.textContent = t('payAmountError', { sum: fmtMoney(row.net) });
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

    // «Отметить всем»: каждому, кому должны, — вся сумма.
    async function payAll(btn) {
        const rows = payableRows();
        if (!rows.length || state.payMarking) return;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payAllConfirm', {
                n: rows.length, sum: fmtMoney(sumNet(rows))
            }));
            if (!ok) return;
            const amounts = {};
            rows.forEach((r) => { amounts[r.user_id] = r.net; });
            await sendPay(rows, amounts);
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function sumNet(rows) {
        return rows.reduce((sum, r) => sum + Math.round(num(r.net) * 100), 0) / 100;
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
        const row = state.payOwed && (state.payOwed.unpaid || [])[index];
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
            await refreshMoneyTable({ keepCustom: true });
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    async function refreshMoneyTable(opts) {
        const box = $('#payTable');
        if (!box) return;
        const kind = state.payPeriod;
        if (!(opts && opts.keepCustom)) renderPayCustom();
        const label = $('#screenMoney [data-testid="pay-period"]');
        const token = {};
        state.payToken = token;
        state.payRows = null;
        state.payOwed = null;
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            let rows, totals, head, extra = '', range = null;
            if (kind === 'since') {
                const o = await api.payOwed();
                if (state.payToken !== token) return;
                state.payOwed = o;
                rows = o.rows || [];
                totals = o.totals;
                range = [o.period_start, o.today];
                // Сразу после закрытия открытый период начинается завтра: «…: с 11 дек.».
                if (label) label.textContent = !o.period_start ? t('periodAll')
                    : o.period_start <= o.today ? fmtPayPeriod(o.period_start, o.today)
                        : t('periodSince', { d: fmtDateHuman(o.period_start) });
                head = t('moneyOwedAll');
                if (o.last_close) {
                    extra = '<div class="pay-summary__closed" data-testid="pay-closed">' +
                        escapeHtml(t('moneyLastClose', {
                            d: fmtDateHuman(o.last_close.date), sum: fmtMoney(o.last_close.net)
                        })) + '</div>';
                }
            } else {
                range = payPeriodBounds(kind);
                if (label) label.textContent = fmtPayPeriod(range[0], range[1]);
                rows = await api.payPreview(range[0], range[1]) || [];
                if (state.payToken !== token) return;
                // Итога за период /payroll/preview не отдаёт — складываем готовые суммы по людям.
                totals = { hours: 0, gross: 0, advances_total: 0, net: 0 };
                rows.forEach((r) => {
                    totals.hours += num(r.hours); totals.gross += num(r.gross);
                    totals.advances_total += num(r.advances_total); totals.net += num(r.net);
                });
                head = t('moneyForPeriod');
            }
            state.payRows = rows;
            state.payRange = range;
            const active = rows.filter((r) => r.open === undefined || r.open || num(r.net));
            const rest = rows.filter((r) => active.indexOf(r) === -1);
            let html =
                '<div class="pay-summary" data-testid="pay-total">' +
                '<div class="pay-summary__label">' + escapeHtml(head) + '</div>' +
                '<div class="pay-summary__big">' + escapeHtml(fmtMoney(totals.net)) + '</div>' +
                '<div class="pay-summary__sub muted">' + escapeHtml(t('moneyTotalsLine', {
                    h: fmtHoursUnit(totals.hours), g: fmtMoney(totals.gross), a: fmtMoney(totals.advances_total)
                })) + '</div>' +
                (num(totals.carried)
                    ? '<div class="pay-summary__sub muted" data-testid="pay-carried">' +
                      escapeHtml(t('moneyCarriedNote', { sum: signedMoney(totals.carried) })) + '</div>'
                    : '') +
                extra + '</div>';
            // Расчёт закрыт — дальше руководитель отмечает, кому отдал деньги (доска #27).
            if (kind === 'since') html += unpaidHtml(state.payOwed.unpaid || []);
            if (active.length) {
                html += '<div class="list pay-list" data-testid="pay-list">' +
                    active.map(payRowHtml).join('') + '</div>';
            } else {
                html += '<p class="screen-message">' + escapeHtml(
                    kind === 'since' ? t('moneyNothingOwed') : t('moneyEmptyPeriod')) + '</p>';
            }
            if (rest.length) {
                html += '<details class="pay-rest"><summary>' +
                    escapeHtml(t('moneyRest', { n: rest.length })) + '</summary>' +
                    '<div class="list pay-list">' + rest.map(payRowHtml).join('') + '</div></details>';
            }
            html += '<div class="money-actions">';
            if (kind === 'since' && payableRows().length) {
                html += '<button class="btn btn--primary btn--block" data-action="pay-all">' +
                    escapeHtml(t('payAll', { sum: fmtMoney(sumNet(payableRows())) })) + '</button>';
            }
            html += '<button class="btn btn--ghost btn--block" data-action="pay-advance-open">' +
                escapeHtml(t('moneyGiveAdvance')) + '</button></div>';
            box.innerHTML = html;
        } catch (err) {
            if (state.payToken !== token) return;
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Карточка человека на «Деньгах»: сколько должны сейчас + аванс ему же.
    async function openPayPerson(userId) {
        const fromRows = (state.payRows || []).find((r) => r.user_id === userId) || {};
        const u = (state.users || []).find((x) => x.id === userId) || {};
        const name = fromRows.name || u.name || '#' + userId;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(name) + '</h3>' +
            '<p class="muted" data-testid="person-rate"></p>' +
            '<div class="pay-row" data-testid="person-owed"><span class="pay-row__label">' +
            escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">…</span></div>' +
            '<p class="pay-note muted" data-testid="person-carried" hidden></p>' +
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
            if (num(s.carried)) {
                const c = sheet.querySelector('[data-testid="person-carried"]');
                c.textContent = t('moneyCarriedNote', { sum: signedMoney(s.carried) });
                c.hidden = false;
            }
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
            await refreshMoneyTable({ keepCustom: true });
        } catch (err) {
            btn.disabled = false;
            showErr(err.message);
        }
    }
