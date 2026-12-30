    /* ========================================================
     * 14. ДЕНЬГИ РУКОВОДИТЕЛЯ: вкладки (Выплаты | Отчёты)
     * ======================================================== */
    async function loadReports(tab) {
        showScreen('reports');
        state.reportsTab = tab || 'payouts';
        document.querySelectorAll('#reportsSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-reports-tab') === state.reportsTab);
        });
        renderReportsBody();
    }

    function renderReportsBody() {
        const body = $('#reportsBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        if (state.reportsTab === 'payouts') renderPayoutsTab(body);
        else if (state.reportsTab === 'changes') renderChangesTab(body);
        else renderManagerSummary(body);
    }

    // Перечитать открытую вкладку за те же даты (доска #78).
    async function refreshReports() {
        if ($('#payData')) await refreshPayPreview();
        else if ($('#repData')) await refreshManagerSummary();
        else if (state.reportsTab === 'changes') renderReportsBody();
    }

    function periodPickerHtml(start, end) {
        return '<div class="form-row">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payStart')) + '</span>' +
            '<input type="date" id="repStart" value="' + start + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payEnd')) + '</span>' +
            '<input type="date" id="repEnd" value="' + end + '"></label>' +
            '</div>';
    }

    // Даты и пустое место под данные. Неделя — та же, что в «Деньгах» (доска #50).
    // false — пока грузили, открыли другую вкладку отчётов.
    async function renderPeriod(body, tab, rest) {
        try {
            const w = await api.weekStart();
            if (state.reportsTab !== tab) return false;
            body.innerHTML = periodPickerHtml(w.week_start, w.week_end) + rest;
            return true;
        } catch (err) {
            if (state.reportsTab === tab) {
                body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
            }
            return false;
        }
    }

    async function renderManagerSummary(body) {
        if (await renderPeriod(body, 'summary', '<div id="repData"></div>')) {
            await refreshManagerSummary();
        }
    }

    // Строка «название — часы»; длинное название переносится, а не обрезается.
    function repLineHtml(name, note, hours, job) {
        return '<div class="row-line">' + (job ? jobMark(job) : '') + '<span class="rep-name">' + escapeHtml(name) +
            (note ? '<span class="rep-note muted">' + escapeHtml(note) + '</span>' : '') + '</span>' +
            '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(hours)) + '</span></div>';
    }

    async function refreshManagerSummary() {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const box = $('#repData');
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const r = await api.repSummary(start, end);
            const mine = r.people.find((p) => p.user_id === state.user.id);
            const none = '<p class="screen-message">' + escapeHtml(t('repEmpty')) + '</p>';
            const stat = (value, label) => '<div class="stat"><span class="stat__value">' +
                escapeHtml(value) + '</span><span class="stat__label">' + escapeHtml(label) + '</span></div>';
            box.innerHTML =
                '<div class="stat-row stat-row--2">' +
                statCell(t('repTasksTotal'), r.jobs.total) +
                statCell(t('repTasksActive'), r.jobs.active) +
                statCell(t('repTasksDone'), r.jobs.done) +
                stat(fmtHoursUnit(r.hours), t('repHoursTotal')) +
                '</div>' +
                stat(fmtMoneyShort(r.gross), t('repPayroll')) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByWorker')) + '</h3>' +
                (r.people.length
                    ? '<div class="list">' + r.people.map((p) =>
                        '<button type="button" class="row-line row-line--btn" data-action="rep-person"' +
                        ' data-user="' + p.user_id + '"><span class="rep-name">' + escapeHtml(p.name) +
                        '</span><span class="row-line__meta">' + escapeHtml(fmtHoursUnit(p.hours)) +
                        '</span><span class="chev" aria-hidden="true">›</span></button>').join('') + '</div>'
                    : none) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByClient')) + '</h3>' +
                (r.clients.length
                    ? '<div class="list">' + r.clients.map((c) =>
                        '<button type="button" class="row-line row-line--btn" data-action="rep-client"' +
                        ' data-id="' + c.client_id + '" data-name="' + escapeHtml(c.name) + '">' +
                        '<span class="rep-name">' + escapeHtml(c.name) +
                        '</span><span class="row-line__meta">' + escapeHtml(fmtHoursUnit(c.hours)) +
                        '</span><span class="chev" aria-hidden="true">›</span></button>').join('') + '</div>'
                    : none) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByField')) + '</h3>' +
                (r.fields.length
                    ? r.fields.map((f) => repLineHtml(f.name || t('repNoField'),
                        [f.client_name, f.ids.length > 1 ? t('repSeveralFields') : '']
                            .filter(Boolean).join(' · '), f.hours)).join('')
                    : none) +
                (mine
                    ? '<p class="muted my-hours">' + escapeHtml(t('repMyHours', { n: fmtHoursNum(mine.hours) })) + '</p>'
                    : '');
        } catch (err) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Часы одного человека по дням за выбранные даты.
    async function openRepPerson(userId) {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const close = '<div class="sheet__actions"><button type="button" class="btn btn--ghost btn--block"' +
            ' data-action="close-sheet">' + escapeHtml(t('close')) + '</button></div>';
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' + close);
        try {
            const r = await api.repUser(userId, start, end);
            const days = r.days.filter((d) => num(d.hours) > 0).reverse();
            sheet.innerHTML = '<div data-testid="rep-person">' +
                '<div class="card-title sheet__title">' + escapeHtml(r.user.name) + '</div>' +
                '<p class="muted">' + escapeHtml(fmtDateRange(start, end) + ' · ' +
                    fmtHoursUnit(r.total_hours)) + '</p>' +
                (days.length
                    ? days.map((d) => repLineHtml(fmtDateHuman(d.date) + ' · ' + d.task,
                        d.location || '', d.hours, d.task)).join('')
                    : '<p class="screen-message">' + escapeHtml(t('repEmpty')) + '</p>') +
                close + '</div>';
        } catch (err) {
            sheet.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' + close;
        }
    }

    /* ---------- Кто что менял (доска #50) ---------- */
    async function renderChangesTab(body) {
        body.innerHTML = '<p class="muted">' + escapeHtml(t('changesTitle')) + '</p>' +
            '<div class="list" id="chData" data-testid="changes"></div>' +
            '<button type="button" class="btn btn--ghost btn--block" id="chMore" data-action="changes-more"' +
            ' hidden>' + escapeHtml(t('changesMore')) + '</button>';
        state.changesNext = null;
        await loadChanges();
    }

    async function loadChanges() {
        const list = $('#chData');
        const more = $('#chMore');
        if (!list || !more || more.disabled) return;
        more.disabled = true;
        try {
            const page = await api.repChanges(state.changesNext);
            if (!list.isConnected) return; // открыли другую вкладку
            const items = page.items.map((c) =>
                '<div class="card change"><div class="card-sub"><span>' +
                escapeHtml(c.when + ' · ' + c.who) + '</span></div>' +
                '<div class="change__what">' + escapeHtml(c.what) + '</div>' +
                (c.detail ? '<div class="change__detail">' + escapeHtml(c.detail) + '</div>' : '') +
                '</div>').join('');
            if (state.changesNext === null) {
                list.innerHTML = items || '<p class="screen-message">' + escapeHtml(t('changesEmpty')) + '</p>';
            } else list.insertAdjacentHTML('beforeend', items);
            state.changesNext = page.next;
            more.hidden = page.next === null;
        } catch (err) {
            if (state.changesNext === null) {
                list.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
            } else toast(err.message, 'error');
        } finally {
            more.disabled = false;
        }
    }

    /* ---------- Выплаты (вкладка, только руководитель) ---------- */
    function repPayRowHtml(r) {
        const key = 'rep.' + r.user_id;
        const open = !!state.topics[key];
        const ahead = num(r.owed_now) < 0; // выдано вперёд — словом, а не минусом
        const sum = fmtMoneyShort(Math.abs(num(r.owed_now)));
        const fact = (label, val) => '<div class="week-facts__row"><span>' + escapeHtml(label) +
            '</span><b>' + escapeHtml(val) + '</b></div>';
        return '<div class="pay-item rep-item' + (open ? ' is-open' : '') + '" data-testid="rep-pay">' +
            '<button type="button" class="row-line row-line--btn pay-person" data-action="fold" data-fold="' +
            key + '" aria-expanded="' + open + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            '<span class="pay-person__sub muted">' + escapeHtml(t('repRowSub',
                { h: fmtHoursUnit(r.hours), sum: fmtMoneyShort(r.gross) })) + '</span></span>' +
            '<span class="pay-person__net">' + escapeHtml(sum) +
            (ahead ? '<small class="pay-person__state warn-text">' + escapeHtml(t('repAhead')) + '</small>' : '') +
            '</span><span class="pay-person__go" aria-hidden="true">›</span></button>' +
            '<div class="fold__body week-facts"' + (open ? '' : ' hidden') + '>' +
            fact(t('moneyHours'), fmtHoursUnit(r.hours)) +
            fact(t('payRowEarned'), fmtMoneyShort(r.gross)) +
            fact(t('payRowAdvances'), fmtMoneyShort(r.advances_total)) +
            fact(t('repPaid'), fmtMoneyShort(r.paid)) +
            fact(ahead ? t('repAhead') : t('repToPayNow'), sum) + '</div></div>';
    }

    async function renderPayoutsTab(body) {
        // Доска #29: по умолчанию неделя; месяц и свои даты — выбором дат ниже.
        const shown = await renderPeriod(body, 'payouts',
            '<button class="btn btn--primary btn--block" data-action="pay-preview">' +
            escapeHtml(t('payPreview')) + '</button>' +
            '<div id="payData"></div>');
        if (shown) await refreshPayPreview();
    }

    async function refreshPayPreview() {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const box = $('#payData');
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const rows = await api.payPreview(start, end);
            if (!rows || !rows.length) {
                box.innerHTML = '<p class="screen-message">' + escapeHtml(t('payrollEmpty')) + '</p>';
                return;
            }
            // Доска #43: часы и суммы — за даты, «К выплате» — долг сейчас, как в «Деньгах».
            // Доска #75: у человека одна строка, остальное по нажатию.
            box.innerHTML = '<p class="pay-note muted rep-cols"><span>' + escapeHtml(t('repTapPerson')) +
                '</span><b>' + escapeHtml(t('repToPayNow')) + '</b></p><div class="list pay-list">' +
                rows.map(repPayRowHtml).join('') + '</div>';
        } catch (err) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

