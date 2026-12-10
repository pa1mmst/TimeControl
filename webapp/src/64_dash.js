    /* ========================================================
     * 19d. v4: ДАШБОРД РУКОВОДИТЕЛЯ
     * ======================================================== */
    async function loadManagerDash() {
        showScreen('loading');
        try {
            state.dash = await api.dashboardToday();
            renderManagerDash();
        } catch (err) { renderError(err.message); }
    }

    function sortTasksByTitle(tasks) {
        return (tasks || []).slice().sort((x, y) =>
            String(x.title).localeCompare(String(y.title), 'ru'));
    }

    // Доска #11, шаг 3: кто сегодня с часами. Человек «отметился», если у него есть
    // часы хотя бы на одном из сегодняшних заданий; «Остальным по 8 ч» пишет только
    // тем, у кого часов нет нигде (на другом задании человек мог отработать день).
    function dashPeopleHours(d) {
        const total = {};
        (d.tasks || []).forEach((tk) => (tk.workers || []).forEach((w) => {
            total[w.user_id] = (total[w.user_id] || 0) + num(w.hours_today);
        }));
        return total;
    }

    function dashRestTargets(d, taskId) {
        const tk = (d.tasks || []).find((x) => x.id === taskId);
        if (!tk) return [];
        const total = dashPeopleHours(d);
        return (tk.workers || []).filter((w) => !(total[w.user_id] > 0));
    }

    const DASH_REST_HOURS = 8;
    const DASH_ROWS = 4;

    function renderManagerDash() {
        const d = state.dash;
        const body = $('#managerDashBody');
        if (!d) { showScreen('manager-dash'); return; }
        const tasks = sortTasksByTitle(d.tasks);
        const total = dashPeopleHours(d);
        const ids = Object.keys(total);
        const checked = ids.filter((id) => total[id] > 0).length;
        state.dashOpen = state.dashOpen || {};

        const tiles = '<div class="dash-tiles" data-testid="dash-summary">' +
            '<div class="dash-tile"><b data-testid="dash-checked">' +
            escapeHtml(t('dashOfTotal', { b: checked, a: ids.length })) + '</b><span>' +
            escapeHtml(t('dashCheckedLabel')) + '</span></div>' +
            '<div class="dash-tile"><b data-testid="dash-hours">' +
            escapeHtml(fmtHoursUnit(d.hours_today)) + '</b><span>' +
            escapeHtml(t('dashHoursLabel')) + '</span></div></div>';

        const cards = tasks.map((tk) => {
            const workers = tk.workers || [];
            const onTask = workers.filter((w) => num(w.hours_today) > 0);
            const missing = workers.filter((w) => !(total[w.user_id] > 0));
            const taskHours = onTask.reduce((s, w) => s + num(w.hours_today), 0);
            const where = [tk.client_name, (tk.location_names || []).join(', ')]
                .filter(Boolean).map(escapeHtml).join(' · ');
            const count = escapeHtml(t('dashOfTotal', { b: onTask.length, a: workers.length }));
            // Все с часами (здесь или на другом задании): одна строка, нажатие — экран задания.
            if (workers.length && !missing.length) {
                return '<div class="card card--tap dash-task dash-task--done" data-testid="dash-task" data-dash-task="' +
                    tk.id + '" data-task-id="' + tk.id + '" role="button" tabindex="0">' +
                    '<div class="dash-task__head"><div class="card-title">' + escapeHtml(tk.title) + '</div>' +
                    '<span class="dash-task__ok" aria-hidden="true">✓</span></div>' +
                    '<div class="card-sub"><span>' + count + ' · ' +
                    escapeHtml(fmtHoursUnit(taskHours)) + (where ? ' · ' + where : '') + '</span></div></div>';
            }
            const open = !!state.dashOpen[tk.id];
            const shown = open ? workers : workers.slice(0, DASH_ROWS);
            const rows = shown.map((w) => {
                const mine = num(w.hours_today);
                let pill;
                if (mine > 0) {
                    pill = '<span class="pill pill--ok">' + escapeHtml(fmtHoursUnit(mine)) + '</span>';
                } else if (total[w.user_id] > 0) {
                    pill = '<span class="pill pill--other">' +
                        escapeHtml(t('dashElsewhere', { h: fmtHoursUnit(total[w.user_id]) })) + '</span>';
                } else {
                    pill = '<span class="pill pill--none">' + escapeHtml(t('dashNone')) + '</span>';
                }
                return '<button type="button" class="dash-row" data-testid="dash-row" data-action="dash-person" ' +
                    'data-task="' + tk.id + '" data-user="' + w.user_id + '">' +
                    '<span class="dash-row__name">' + escapeHtml(w.name) + '</span>' + pill + '</button>';
            }).join('');
            const more = workers.length > shown.length
                ? '<button type="button" class="dash-row dash-row--more" data-action="dash-more" data-task="' +
                  tk.id + '">' + escapeHtml(t('dashMore', { n: workers.length - shown.length })) +
                  '<span aria-hidden="true">›</span></button>'
                : '';
            const rest = missing.length
                ? '<button type="button" class="btn btn--primary btn--block dash-rest" data-testid="dash-rest" ' +
                  'data-action="dash-rest" data-task="' + tk.id + '">' +
                  escapeHtml(t('dashRest', { h: fmtHoursUnit(DASH_REST_HOURS) })) + '</button>'
                : '';
            // Экран задания открывает заголовок, а не вся карточка: внутри неё свои кнопки.
            return '<div class="card dash-task" data-testid="dash-task" data-dash-task="' + tk.id + '">' +
                '<div class="dash-task__open" data-task-id="' + tk.id + '" role="button" tabindex="0">' +
                '<div class="dash-task__head"><div class="card-title">' + escapeHtml(tk.title) + '</div>' +
                '<span class="dash-task__count">' + count + '</span></div>' +
                (where ? '<div class="card-sub"><span>' + where + '</span></div>' : '') + '</div>' +
                (workers.length
                    ? '<div class="dash-rows">' + rows + more + '</div>'
                    : '<p class="muted dash-nobody">' + escapeHtml(t('dashNobody')) + '</p>') +
                rest + '</div>';
        }).join('');

        body.innerHTML = hintsHtml() + tiles +
            '<div class="list">' + (cards || '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('dashNoTasksToday')) + '</div></div>') + '</div>';
        // Перерисовка на том же экране («Ещё N», конец «Остальным») не прокручивает
        // наверх и не закрывает открытую шторку.
        if (state.view !== 'manager-dash') showScreen('manager-dash');
    }

    // Нажатие на человека в задании: без часов на этом задании — шторка «Записать часы»
    // с этим заданием; с часами — экран часов задания на этого человека (правка с причиной).
    function openDashPerson(taskId, userId) {
        const d = state.dash;
        if (!d) return;
        const tk = (d.tasks || []).find((x) => x.id === taskId);
        const w = tk && (tk.workers || []).find((x) => x.user_id === userId);
        if (!w) return;
        if (dashRestBusy || dashJustRested()) return;
        if (num(w.hours_today) > 0) openHoursEntry(taskId, { userId: userId, date: d.date });
        else openEnterForSheet(userId, taskId);
    }

    // «Остальным по 8 ч»: одно нажатие. Сначала свежий дашборд (кто-то мог отметиться,
    // пока экран был открыт), потом запись тем, у кого часов сегодня нет нигде.
    // Чужие записи не трогаем: 409 «уже есть запись» пропускаем.
    // Кнопку не делаем disabled: нажатие по выключенной кнопке Chrome отдаёт карточке
    // под ней, и второе нажатие двойного тапа открыло бы экран задания.
    // Ошибка по одному человеку (409 «запись уже есть», человек снят с задания или
    // деактивирован) не останавливает запись остальным; сеть или сервер — останавливает.
    let dashRestBusy = false;
    let dashRestEndedAt = 0;
    async function dashRest(taskId, btn) {
        if (dashRestBusy || dashJustRested()) return;
        dashRestBusy = true;
        document.querySelectorAll('[data-action="dash-rest"]').forEach((b) => b.setAttribute('aria-busy', 'true'));
        let written = 0;
        let skipped = null;
        let failed = null;
        try {
            const fresh = await api.dashboardToday();
            state.dash = fresh;
            for (const w of dashRestTargets(fresh, taskId)) {
                try {
                    await api.createEntry({
                        task_id: taskId, work_date: fresh.date || todayIso(),
                        hours: DASH_REST_HOURS.toFixed(2), user_id: w.user_id
                    });
                    written += 1;
                } catch (err) {
                    // 409 «запись уже есть» — человек отметился сам, это не ошибка.
                    if (err.status === 409) continue;
                    if (err.status >= 400 && err.status < 500) skipped = err;
                    else { failed = err; break; }
                }
            }
        } catch (err) { failed = err; }
        try { state.dash = await api.dashboardToday(); } catch (e) { /* покажем то, что есть */ }
        state.tasks = null;
        dashRestBusy = false;
        dashRestEndedAt = Date.now();
        if (state.view === 'manager-dash') renderManagerDash();
        const done = written
            ? t('dashRestDone', { h: fmtHoursUnit(DASH_REST_HOURS), n: written }) : '';
        const bad = failed || (!written && skipped);
        if (bad) toast((done ? done + ' ' : '') + (bad.message || t('error')), 'error');
        else if (written) toast(done, 'success');
        else toast(t('dashRestNobody'));
    }

    // Второе нажатие двойного тапа сразу после «Остальным» не должно открыть экран
    // задания (карточка к этому моменту уже свёрнута в одну строку).
    function dashJustRested() { return Date.now() - dashRestEndedAt < 700; }

    // «Записать часы» за человека: часы сегодня на выбранное задание.
    function openEnterForSheet(userId, onlyTaskId) {
        const d = state.dash;
        if (!d) return;
        const tasks = sortTasksByTitle(d.tasks).filter((tk) =>
            (!onlyTaskId || tk.id === onlyTaskId) &&
            (tk.workers || []).some((w) => w.user_id === userId));
        if (!tasks.length) return;
        const who = tasks[0].workers.find((w) => w.user_id === userId);
        let taskId = tasks[0].id;
        let picked = '';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('enterForTitle', { name: who.name })) + '</h3>' +
            (tasks.length > 1
                ? '<div class="chip-row" id="efTasks">' + tasks.map((tk, i) =>
                    '<button type="button" class="chip' + (i === 0 ? ' chip--on' : '') +
                    '" data-ef-task="' + tk.id + '">' + escapeHtml(tk.title) + '</button>').join('') + '</div>'
                : '<p class="muted">' + escapeHtml(tasks[0].title) + '</p>') +
            '<div class="he-quick" id="whQuick">' +
            ['4', '6', '8', '10', '12'].map((v) =>
                '<button type="button" class="chip" data-wh="' + v + '">' + v + '</button>').join('') +
            '<button type="button" class="chip" data-wh="more">' + escapeHtml(t('hoursMore')) + '</button>' +
            '</div>' +
            '<div class="form-field" id="whCustomField" hidden>' +
            '<span class="form-label">' + escapeHtml(t('hoursCustom')) + '</span>' +
            '<input type="text" id="whCustom" inputmode="decimal" placeholder="—"></div>' +
            '<p class="form-error" id="whError" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block" id="whSave" disabled>' +
            escapeHtml(t('save')) + '</button>');
        const errEl = sheet.querySelector('#whError');
        const customField = sheet.querySelector('#whCustomField');
        const custom = sheet.querySelector('#whCustom');
        const save = sheet.querySelector('#whSave');
        const value = () => {
            const raw = customField.hidden ? picked : custom.value.trim().replace(',', '.');
            return raw === '' ? 0 : parseFloat(raw);
        };
        const efTasks = sheet.querySelector('#efTasks');
        if (efTasks) efTasks.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-ef-task]');
            if (!b) return;
            taskId = parseInt(b.getAttribute('data-ef-task'), 10);
            efTasks.querySelectorAll('.chip').forEach((c) => c.classList.toggle('chip--on', c === b));
        });
        sheet.querySelector('#whQuick').addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-wh]');
            if (!chip) return;
            const v = chip.getAttribute('data-wh');
            if (v === 'more') {
                customField.hidden = false;
                custom.focus();
            } else {
                customField.hidden = true;
                picked = v;
                custom.value = v;
            }
            sheet.querySelectorAll('#whQuick .chip').forEach((c) =>
                c.classList.toggle('chip--on', c.getAttribute('data-wh') === v && v !== 'more'));
            save.disabled = !(value() > 0);
        });
        custom.addEventListener('input', () => { save.disabled = !(value() > 0); });
        save.addEventListener('click', async () => {
            errEl.hidden = true;
            const hours = value();
            if (!(hours > 0 && hours <= 24)) {
                errEl.textContent = t('hoursBad');
                errEl.hidden = false;
                return;
            }
            save.disabled = true;
            try {
                await api.createEntry({
                    task_id: taskId, work_date: d.date || todayIso(),
                    hours: hours.toFixed(2), user_id: userId
                });
                closeSheet();
                toast(t('recorded'), 'success');
                state.tasks = null;
                state.dash = await api.dashboardToday();
                renderManagerDash();
            } catch (err) {
                errEl.textContent = err.message || t('error');
                errEl.hidden = false;
                save.disabled = false;
            }
        });
    }

