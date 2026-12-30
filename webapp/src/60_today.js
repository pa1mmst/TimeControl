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
        state.myMonth = null;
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

    // Вкладка работника: «Сегодня» перечитывается целиком, остальные открываются
    // сразу с тем, что уже есть, и тихо обновляются.
    function openWorkerTab(name) {
        if (name === 'today') return loadToday();
        state.myMonth = null; // календарь открывается на месяце выбранной недели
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
            $('#todayBody').innerHTML = html;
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
        $('#todayBody').innerHTML = todayJobsHtml();
        renderMyHours();
        renderMyMoney();
        showScreen('today');
    }

    function wkCard(html) { return '<div class="card wk-card">' + html + '</div>'; }
    // Работа — того же цвета и с тем же рисунком, что у руководителя (доска #74).
    function wkJobCard(title, html) {
        return '<div class="card wk-card ' + jobCls(title) + '">' + jobArtHtml(title) +
            '<div class="wk-job">' + escapeHtml(title) + '</div>' + html + '</div>';
    }
    function wkNote(text) { return wkCard('<div class="wk-note">' + escapeHtml(text) + '</div>'); }
    const WK_SKELETON = '<div class="skeleton skeleton--card"></div>';

    // Куда ехать, решает сервер (точка, ссылка или адрес); открываем только http/https.
    function mapHref(loc) {
        const url = String(loc.map_url || '').trim();
        return /^https?:\/\//i.test(url) ? url : '';
    }

    function todayJobsHtml() {
        const tasks = (state.meToday && state.meToday.tasks) || [];
        if (!tasks.length) {
            // «Ещё никого не расставили» и «расставили без вас» — разные вещи (доска #63).
            const planned = state.meToday && state.meToday.day_planned;
            return wkCard('<div class="wk-job" data-testid="no-work">' +
                escapeHtml(planned ? t('todayNoTasks') : t('todayNotPlaced')) + '</div>');
        }
        const fact = (label, valueHtml) =>
            '<div class="wk-fact"><span class="wk-label">' + escapeHtml(label) + '</span>' +
            valueHtml + '</div>';
        return tasks.map((tk) => {
            const fields = (tk.locations || []).map((loc) => {
                const href = mapHref(loc);
                return fact(t('todayField'),
                    '<span class="wk-strong">' + escapeHtml(loc.name) + '</span>') +
                    (href
                        ? '<a class="wk-map" data-action="open-map" target="_blank" rel="noopener" href="' +
                          escapeHtml(href) + '">' + PIN_ICON + escapeHtml(t('todayMap')) + '</a>'
                        : '') +
                    // «Как проехать»: голосовое, текст или оба — что есть (доска #55).
                    (loc.voice || loc.note ? fact(t('todayHowTo'),
                        (loc.voice ? voicePlayHtml(loc.id, loc.voice, t('voiceListen')) : '') +
                        (loc.note ? '<div class="wk-howto">' + escapeHtml(loc.note) + '</div>' : '') +
                        // Пометку перевели (доска #82): как написал руководитель — по нажатию.
                        (loc.note_original ? '<button type="button" class="btn btn-small" data-action="note-original" ' +
                            'aria-expanded="false" data-testid="note-original">' + escapeHtml(t('showOriginal')) +
                            '</button><div class="wk-howto" data-testid="note-original-text" hidden>' +
                            escapeHtml(loc.note_original) + '</div>' : '')) : '');
            }).join('');
            return wkJobCard(tk.title,
                // Часы, которые руководитель записал за сегодня (доска #30).
                (num(tk.my_hours_today) > 0
                    ? '<div class="wk-fact" data-testid="today-hours"><span class="wk-label">' +
                      escapeHtml(t('todayHoursLabel')) + '</span><span class="wk-strong">' +
                      escapeHtml(fmtHoursUnit(tk.my_hours_today)) + '</span></div>'
                    : '') +
                fields);
        }).join('');
    }

    function toggleOriginal(btn) {
        const text = btn.nextElementSibling;
        text.hidden = !text.hidden;
        btn.textContent = text.hidden ? t('showOriginal') : t('hideOriginal');
        btn.setAttribute('aria-expanded', String(!text.hidden));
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
        return '<div class="wk-row" data-testid="history-row">' +
            (r.task_title ? jobMark(r.task_title) : '') + '<div class="wk-row__main">' +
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
        // Доска #60: календарь, под ним показанная неделя и весь долг отдельной рамкой.
        const wk = m.week;
        const entry = wk.state === 'none' ? null : { state: wk.state, sum: wk.amount };
        const owed = Math.max(num(wk.owed_now), 0);
        // Доска #75: рамку с долгом не показываем, когда в ней та же сумма, что крупно сверху.
        const repeats = !!entry && entry.state === 'due' && num(entry.sum).toFixed(2) === owed.toFixed(2);
        const days = daysKey('my', wk, wk, 'me');
        slot.innerHTML = calendarHtml('my', wk, state.myMonth) +
            '<div class="week-head" data-testid="pay-topay">' + weekHeadHtml(wk, entry, true, days) +
            weekStatusHtml(wk) + '</div>' + weekFactsHtml(wk, true, days) +
            (wk.all_paid ? allPaidHtml('pay-owed', wk)
                : repeats ? '' : '<div class="week-total' + (owed > 0 ? ' week-total--due' : '') +
                  '" data-testid="pay-owed"><span>' + escapeHtml(t('owedMeNow')) + '</span><b>' +
                  escapeHtml(fmtMoneyShort(owed)) + '</b></div>') +
            (num(wk.ahead) > 0
                ? '<p class="wk-note" data-testid="pay-ahead">' +
                  escapeHtml(t('weekAhead', { sum: fmtMoneyShort(wk.ahead) })) + '</p>'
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

