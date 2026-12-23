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
            state.meTodayAt = todayIso();
        } catch (err) {
            if (state.view !== 'loading') return;
            // Без связи — то, что уже загружено сегодня; вчерашнее под «Сегодня» не остаётся.
            if (state.meToday && !isOld(state.meTodayAt)) renderToday();
            else renderError(err.message);
            return;
        }
        // Пока грузилось, человек открыл другую вкладку — не перебрасываем его обратно.
        if (state.view !== 'loading') return;
        state.meHist = null;
        state.money = null;
        state.myWeek = null;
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
        loadMyMoney();
    }

    // Деньги за показанную неделю; листание недель грузит только их, часы не трогает.
    function loadMyMoney() {
        const seq = ++state.moneySeq;
        api.meMoney(state.myWeek).then((m) => {
            if (seq !== state.moneySeq) return;
            state.money = m;
            state.moneyError = '';
            renderMyMoney();
        }).catch((err) => {
            if (seq !== state.moneySeq) return;
            if (state.money) {
                // Не загрузилась другая неделя — остаёмся на показанной.
                const wk = state.money.week;
                state.myWeek = wk && !wk.is_current ? wk.week_start : null;
                toast(err.message, 'error');
                return;
            }
            state.moneyError = err.message;
            renderMyMoney();
        });
    }

    // Шаг считается от недели, которую уже запросили: два быстрых нажатия — две недели.
    function stepMyWeek(dir) {
        const wk = state.money && state.money.week;
        if (!wk) return;
        state.myWeek = addDaysIso(state.myWeek || wk.week_start, dir * 7);
        loadMyMoney();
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
        const show = (html) => {
            renderScreenDates();
            $('#todayBody').innerHTML =
                '<p class="wk-offline" id="offlineBanner" hidden></p>' + html;
            renderOfflineBanner();
        };
        try {
            const fresh = await api.meToday();
            if (['today', 'my-hours', 'my-money', 'my-items'].indexOf(state.view) === -1) return;
            state.meToday = fresh;
            state.meTodayAt = todayIso();
            show(todayJobsHtml());
        } catch (err) {
            // Тихо остаётся то, что было, — кроме вчерашнего под «Сегодня» (доска #46).
            if (isOld(state.meTodayAt)) show(wkNote(t('offlineOld')));
            return;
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
                          escapeHtml(href) + '">' + PIN_ICON + escapeHtml(t('todayMap')) + '</a>'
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
        // Доска #29: деньги по неделям. Неделя — со стрелками, долг за прошлые недели
        // отдельной строкой, ниже — прошлые недели со статусом.
        const wk = m.week;
        const row = (k, label, value) =>
            '<div class="wk-row" data-testid="pay-' + k + '"><span>' + escapeHtml(label) +
            '</span><span class="wk-num wk-num--sm">' + escapeHtml(value) + '</span></div>';
        const st = weekStatusText(wk);
        const history = wk.history || [];
        slot.innerHTML = wkCard(
            weekNavHtml(wk, 'wk-week') +
            '<div class="wk-topay" data-testid="pay-topay">' +
            '<span class="wk-label">' + escapeHtml(t('payRowToPay')) + '</span>' +
            '<span class="wk-sum">' + escapeHtml(fmtMoney(wk.to_pay)) + '</span></div>' +
            row('earned', t('payRowEarned'), fmtMoney(wk.gross)) +
            row('advances', t('payRowAdvances'),
                (num(wk.advances) > 0 ? '−' : '') + fmtMoney(wk.advances)) +
            (num(wk.debt_before) > 0 ? row('debt', t('weekDebtRow'), fmtMoney(wk.debt_before)) : '') +
            (num(wk.ahead) > 0
                ? '<div class="wk-note" data-testid="pay-ahead">' +
                  escapeHtml(t('weekAhead', { sum: fmtMoney(wk.ahead) })) + '</div>'
                : '') +
            (st ? '<div class="wk-status" data-testid="pay-last"><b>' + escapeHtml(st) +
                  (wk.status === 'paid' ? ' ✓' : '') + '</b></div>' : '')) +
            (history.length
                ? '<div class="card wk-card" data-testid="pay-history">' +
                  '<div class="card-title">' + escapeHtml(t('weekHistoryTitle')) + '</div>' +
                  history.map((h) =>
                      '<div class="wk-row" data-testid="pay-history-row"><span>' +
                      escapeHtml(fmtWeekRange(h.start, h.end)) + '<br><span class="muted">' +
                      escapeHtml(weekStatusText(h)) + '</span></span>' +
                      '<span class="wk-num wk-num--sm">' + escapeHtml(fmtMoney(h.net)) +
                      '</span></div>').join('') + '</div>'
                : '') +
            // Доска #43: что отдали — выплаты и авансы, отменённые зачёркнуты.
            ((m.payments || []).length
                ? '<div class="card wk-card" data-testid="my-payments">' +
                  '<div class="card-title">' + escapeHtml(t('givenTitleMine')) + '</div>' +
                  m.payments.map((p) => givenRowHtml(p, {})).join('') + '</div>'
                : '');
        const inventory = m.inventory || [];
        items.innerHTML = inventory.length
            ? wkCard(inventory.map((i) =>
                '<div class="wk-row" data-testid="my-item"><span>' + escapeHtml(i.name) + '</span>' +
                '<span class="wk-num wk-num--sm">' + escapeHtml(t('invPcs', { n: i.qty })) +
                '</span></div>').join(''))
            : wkNote(t('moneyNoInventory'));
    }

