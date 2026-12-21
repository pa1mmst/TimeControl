    /* ========================================================
     * 19a. ЭКРАН РАБОТНИКА (только работник; у руководителя — дашборд, 64_dash.js)
     *      Доска #27: четыре вкладки внизу, той же панелью, что у руководителя —
     *      «Сегодня», «Часы», «Деньги», «Инвентарь».
     *      Часы пишет руководитель; работник ничего не вводит.
     * ======================================================== */
    const HOURS_FIRST = 5;  // строк часов сразу
    const HOURS_MORE = 10;  // сколько добавляет «Показать раньше»

    async function loadToday() {
        showScreen('loading');
        try {
            state.meToday = await api.meToday();
        } catch (err) {
            if (state.view === 'loading') renderError(err.message);
            return;
        }
        // Пока грузилось, человек открыл другую вкладку — не перебрасываем его обратно.
        if (state.view !== 'loading') return;
        state.meHist = null;
        state.money = null;
        state.meHistError = '';
        state.moneyError = '';
        state.histShown = HOURS_FIRST;
        renderToday();
        loadWorkerData();
    }

    // Часы и деньги догружаются сами и не задерживают экран. Уже показанное
    // при обновлении не пропадает, пока не пришло новое.
    function loadWorkerData() {
        // seq: ответ от прошлого захода не должен затереть свежий.
        const seq = ++state.workerSeq;
        api.meHistory().then((rows) => {
            if (seq !== state.workerSeq) return;
            state.meHist = rows;
            state.meHistError = '';
            renderMyHours();
        }).catch((err) => {
            if (seq !== state.workerSeq || state.meHist) return;
            state.meHistError = err.message;
            renderMyHours();
        });
        api.meMoney().then((m) => {
            if (seq !== state.workerSeq) return;
            state.money = m;
            state.moneyError = '';
            renderMyMoney();
        }).catch((err) => {
            if (seq !== state.workerSeq || state.money) return;
            state.moneyError = err.message;
            renderMyMoney();
        });
    }

    // Вкладка работника: «Сегодня» перечитывается целиком, остальные открываются
    // сразу с тем, что уже есть, и тихо обновляются.
    function openWorkerTab(name) {
        if (name === 'today') return loadToday();
        renderMyHours();
        renderMyMoney();
        showScreen(name);
        loadWorkerData();
        return null;
    }

    // Приложение открыли снова (Telegram держит его свёрнутым): без нажатий подтянуть
    // свежее — часы, которые руководитель записал, пока оно было закрыто (доска #30).
    async function refreshWorkerOnShow() {
        if (document.visibilityState !== 'visible' || isManager()) return;
        if (['today', 'my-hours', 'my-money', 'my-items'].indexOf(state.view) === -1) return;
        try {
            const fresh = await api.meToday();
            if (['today', 'my-hours', 'my-money', 'my-items'].indexOf(state.view) === -1) return;
            state.meToday = fresh;
            $('#todayBody').innerHTML =
                '<p class="wk-offline" id="offlineBanner" hidden></p>' + todayJobsHtml();
            renderOfflineBanner();
        } catch (err) {
            return; // тихо: на экране остаётся то, что было
        }
        loadWorkerData();
    }

    function renderToday() {
        $('#todayBody').innerHTML =
            '<p class="wk-offline" id="offlineBanner" hidden></p>' + todayJobsHtml();
        renderMyHours();
        renderMyMoney();
        renderOfflineBanner();
        showScreen('today');
    }

    function wkCard(html) { return '<div class="card wk-card">' + html + '</div>'; }
    function wkNote(text) { return wkCard('<div class="wk-note">' + escapeHtml(text) + '</div>'); }
    const WK_SKELETON = '<div class="skeleton skeleton--card"></div>';

    // Ссылка на карту: своя (только http/https), иначе поиск по адресу.
    function mapHref(loc) {
        const url = String(loc.map_url || '').trim();
        if (/^https?:\/\//i.test(url)) return url;
        const address = String(loc.address || '').trim();
        return address
            ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)
            : '';
    }

    function todayJobsHtml() {
        const tasks = (state.meToday && state.meToday.tasks) || [];
        if (!tasks.length) {
            return wkCard('<div class="wk-job" data-testid="no-work">' +
                escapeHtml(t('todayNoTasks')) + '</div>');
        }
        const fact = (label, valueHtml) =>
            '<div class="wk-fact"><span class="wk-label">' + escapeHtml(label) + '</span>' +
            valueHtml + '</div>';
        return tasks.map((tk) => {
            const fields = (tk.locations || []).map((loc) => {
                const href = mapHref(loc);
                return fact(t('todayField'),
                    '<span class="wk-strong">' + escapeHtml(loc.name) + '</span>' +
                    (loc.address ? '<div>' + escapeHtml(loc.address) + '</div>' : '')) +
                    (href
                        ? '<a class="wk-map" data-action="open-map" target="_blank" rel="noopener" href="' +
                          escapeHtml(href) + '">📍 ' + escapeHtml(t('todayMap')) + '</a>'
                        : '');
            }).join('');
            return wkCard('<div class="wk-job">' + escapeHtml(tk.title) + '</div>' +
                // Часы, которые руководитель записал за сегодня (доска #30).
                (num(tk.my_hours_today) > 0
                    ? '<div class="wk-fact" data-testid="today-hours"><span class="wk-label">' +
                      escapeHtml(t('todayHoursLabel')) + '</span><span class="wk-strong">' +
                      escapeHtml(fmtHoursUnit(tk.my_hours_today)) + '</span></div>'
                    : '') +
                (tk.client_name
                    ? fact(t('todayCustomer'),
                        '<span class="wk-strong">' + escapeHtml(tk.client_name) + '</span>')
                    : '') +
                fields);
        }).join('');
    }

    // «сб, 19 декабря»
    function fmtDayLong(iso) {
        return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(),
            { weekday: 'short', day: 'numeric', month: 'long' });
    }

    // «1 декабря»
    function fmtDayMonth(iso) {
        return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(),
            { day: 'numeric', month: 'long' });
    }

    function hoursRowHtml(r) {
        // «Было» сервер отдаёт только если часы сейчас другие (руководитель исправил).
        const changed = r.hours_was === null || r.hours_was === undefined ? ''
            : '<div class="wk-changed" data-testid="hours-changed">' +
              escapeHtml(t('hoursChanged', {
                  was: fmtHoursUnit(r.hours_was), now: fmtHoursUnit(r.hours)
              })) + '</div>';
        return '<div class="wk-row" data-testid="history-row"><div>' +
            '<div class="wk-day">' + escapeHtml(fmtDayLong(r.date)) + '</div>' +
            '<div class="wk-place">' + escapeHtml(r.location || r.task_title || '') + '</div>' +
            changed + '</div>' +
            '<div class="wk-num">' + escapeHtml(fmtHoursUnit(r.hours)) + '</div></div>';
    }

    function renderMyHours() {
        const box = $('#myHours');
        if (!box) return;
        const rows = state.meHist;
        if (state.meHistError) box.innerHTML = wkNote(state.meHistError);
        else if (!rows) box.innerHTML = WK_SKELETON;
        else if (!rows.length) box.innerHTML = wkNote(t('myHoursEmpty'));
        else {
            box.innerHTML = wkCard(rows.slice(0, state.histShown).map(hoursRowHtml).join('') +
                (rows.length > state.histShown
                    ? '<button type="button" class="btn btn--outline btn--block wk-older" data-action="more-hours">' +
                      escapeHtml(t('showOlder')) + '</button>'
                    : ''));
        }
    }

    function showMoreHours() {
        state.histShown += HOURS_MORE;
        renderMyHours();
    }

    // Деньги и вещи на руках приходят одним ответом (/me/money).
    function renderMyMoney() {
        const slot = $('#todayPayCard');
        const items = $('#myItems');
        if (!slot || !items) return;
        const m = state.money;
        if (state.moneyError || !m) {
            const html = state.moneyError ? wkNote(state.moneyError) : WK_SKELETON;
            slot.innerHTML = html;
            items.innerHTML = html;
            return;
        }
        // Суммы — за открытый период (с последнего расчёта), а не за месяц.
        // Без расчётов сервер отдаёт 1970-01-01 («за всё время»).
        // Сразу после выплаты открытый период начинается завтра — подпись не нужна.
        const period = !m.period_start || m.period_start < '2000-01-01' ? t('periodAll')
            : m.period_start > todayIso() ? ''
                : t('paySince', { d: fmtDayMonth(m.period_start) });
        const row = (k, label, value) =>
            '<div class="wk-row" data-testid="pay-' + k + '"><span>' + escapeHtml(label) +
            '</span><span class="wk-num wk-num--sm">' + escapeHtml(value) + '</span></div>';
        const lp = m.last_payout;
        slot.innerHTML = wkCard(
            '<div class="wk-topay" data-testid="pay-topay">' +
            '<span class="wk-label">' + escapeHtml(t('payRowToPay')) + '</span>' +
            '<span class="wk-sum' + (num(m.to_pay) < 0 ? ' wk-sum--minus' : '') + '">' +
            escapeHtml(fmtMoney(m.to_pay)) + '</span>' +
            '<span class="wk-label" data-testid="pay-period">' + escapeHtml(period) + '</span></div>' +
            row('earned', t('payRowEarned'), fmtMoney(m.earned)) +
            row('advances', t('payRowAdvances'),
                (num(m.advances) > 0 ? '−' : '') + fmtMoney(m.advances)) +
            (num(m.to_pay) < 0
                ? '<div class="wk-note" data-testid="pay-negative-note">' +
                  escapeHtml(t('payNegativeNote', { sum: fmtMoney(Math.abs(num(m.to_pay))) })) + '</div>'
                : '') +
            // Часы и авансы задним числом в закрытом расчёте переходят в этот (доска #11).
            (num(m.carried)
                ? '<div class="wk-note" data-testid="pay-carried">' +
                  escapeHtml(t('moneyCarriedNote', { sum: (num(m.carried) > 0 ? '+' : '') + fmtMoney(m.carried) })) +
                  '</div>'
                : '') +
            // Ноль и минус никто не выдаёт: статуса «выплачено / нет» у них нет.
            (lp && num(lp.amount) > 0
                ? '<div class="wk-status" data-testid="pay-last">' +
                  escapeHtml(t('payLast', { d: fmtDayMonth(lp.date) })) + ':<br><b>' +
                  escapeHtml(fmtMoney(lp.amount) + ' · ' + t('payout.' + lp.status) +
                      (lp.status === 'paid' ? ' ✓' : '')) +
                  '</b></div>'
                : ''));
        const inventory = m.inventory || [];
        items.innerHTML = inventory.length
            ? wkCard(inventory.map((i) =>
                '<div class="wk-row" data-testid="my-item"><span>' + escapeHtml(i.name) + '</span>' +
                '<span class="wk-num wk-num--sm">' + escapeHtml(t('invPcs', { n: i.qty })) +
                '</span></div>').join(''))
            : wkNote(t('moneyNoInventory'));
    }

