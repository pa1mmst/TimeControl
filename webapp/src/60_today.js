    /* ========================================================
     * 19a. СЕГОДНЯ (только работник; у руководителя — дашборд, 64_dash.js)
     * ======================================================== */
    async function loadToday() {
        showScreen('loading');
        try {
            state.meToday = await api.meToday();
            // v5: деньги для карточки «К выплате» (не блокирует экран)
            api.meMoney().then((m) => {
                state.money = m;
                if (state.view === 'today') renderTodayPayCard();
            }).catch(() => {});
            renderToday();
        } catch (err) { renderError(err.message); }
    }

    function renderToday() {
        const data = state.meToday;
        const body = $('#todayBody');
        if (!data || !data.tasks || !data.tasks.length) {
            body.innerHTML = '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('todayNoTasks')) + '</div></div>' +
                '<button class="btn btn--ghost btn--block" data-action="open-history">' +
                escapeHtml(t('allHistory')) + ' ›</button>';
            showScreen('today');
            return;
        }

        // --- карточки заданий на сегодня ---
        const cards = data.tasks.map((tk) => {
            const entered = num(tk.my_hours_today) > 0;
            const others = (tk.workers || []).filter((w) =>
                !(state.user && w.user_id === state.user.id)).map((w) => w.name);
            const coworkers = others.length
                ? '<div class="today-coworkers" data-testid="coworkers">' +
                  escapeHtml(t('todayCoworkers', { names: others.join(', ') })) + '</div>'
                : '';
            // Исправить записанные часы может только руководитель — у работника плашка.
            const action = entered
                ? '<div class="today-done today-done--plaque" data-testid="today-done">✓ ' +
                  escapeHtml(t('todayEntered', { n: fmtHours(tk.my_hours_today) })) + '</div>' +
                  '<p class="today-done__hint">' + escapeHtml(t('todayFixByManager')) + '</p>'
                : '<button class="btn btn--primary btn--block card__enter" data-action="enter-hours" data-id="' + tk.id + '">' +
                  escapeHtml(t('todayEnterHours')) + '</button>';
            return '<div class="card">' +
                '<div class="card-title">' + escapeHtml(tk.title) + '</div>' +
                '<div class="card-sub"><span>' +
                [tk.client_name, (tk.location_names || []).join(', ')]
                    .filter(Boolean).map(escapeHtml).join(' · ') + '</span></div>' +
                coworkers +
                action +
                '</div>';
        }).join('');

        body.innerHTML = hintsHtml() + '<div class="list">' + cards + '</div>' +
            '<div id="todayPayCard"></div>' +
            '<p class="card-sub" id="offlineBanner" hidden style="margin:8px 0"></p>' +
            '<h3 class="sheet__h3">' + escapeHtml(t('todayHistoryTitle')) + '</h3>' +
            '<div id="todayHistList"><div class="skeleton skeleton--card"></div></div>' +
            '<button class="btn btn--ghost btn--block" data-action="open-history">' +
            escapeHtml(t('allHistory')) + ' ›</button>';

        renderTodayPayCard();
        renderOfflineBanner();
        loadTodayHistory();
        showScreen('today');
    }

    /* --- v5: карточка «К выплате» на главном экране работника --- */
    function renderTodayPayCard() {
        const slot = $('#todayPayCard');
        if (!slot) return;
        const m = state.money;
        if (!m) { slot.innerHTML = ''; return; }
        // Суммы — за открытый период (с последнего расчёта), а не за месяц:
        // подпись говорит ровно это.
        const row = (k, label, v) =>
            '<div class="pay-row" data-testid="pay-' + k + '"><span class="pay-row__label">' +
            escapeHtml(label) + '</span><span class="pay-row__sum">' +
            escapeHtml(fmtMoney(v)) + '</span></div>';
        slot.innerHTML =
            '<div class="card card--tap" data-action="open-money" role="button" tabindex="0">' +
            '<div class="card-sub"><span>' + escapeHtml(t('payCardNow')) + '</span></div>' +
            '<div class="muted pay-period" data-testid="pay-period">' +
            escapeHtml(openPeriodText(m.period_start)) + '</div>' +
            row('earned', t('payRowEarned'), m.earned) +
            row('advances', t('payRowAdvances'), m.advances) +
            row('topay', t('payRowToPay'), m.to_pay) +
            (num(m.to_pay) < 0
                ? '<div class="pay-note" data-testid="pay-negative-note">' +
                  escapeHtml(t('payNegativeNote', { sum: fmtMoney(Math.abs(num(m.to_pay))) })) + '</div>'
                : '') +
            // Часы и авансы задним числом в закрытом расчёте переходят в этот (доска #11).
            (num(m.carried)
                ? '<div class="pay-note" data-testid="pay-carried">' +
                  escapeHtml(t('moneyCarriedNote', { sum: (num(m.carried) > 0 ? '+' : '') + fmtMoney(m.carried) })) +
                  '</div>'
                : '') +
            '</div>';
    }

    function historyRowHtml(r) {
        const text = [fmtDateHuman(r.date), r.task_title, r.location, fmtHoursUnit(r.hours)]
            .filter(Boolean).join(' · ');
        return '<div class="history-row-wrap"><div class="history-row" data-testid="history-row">' +
            escapeHtml(text) + '</div>' +
            (r.corrected
                ? '<div class="history-row__note" title="' + escapeHtml(r.corrected_reason || '') + '">' +
                  escapeHtml(t('histCorrected')) + '</div>'
                : '') + '</div>';
    }

    /* --- v5: последние ~5 записей истории на главном экране --- */
    async function loadTodayHistory() {
        const box = $('#todayHistList');
        if (!box) return;
        try {
            const rows = await api.meHistory();
            const recent = rows.slice(0, 5);
            if (!recent.length) {
                box.innerHTML = '<p class="screen-message">' +
                    escapeHtml(t('histEmpty')) + '</p>';
                return;
            }
            box.innerHTML = recent.map(historyRowHtml).join('');
        } catch (err) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

