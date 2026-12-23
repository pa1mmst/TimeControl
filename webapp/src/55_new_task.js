    /* ========================================================
     * 13. Форма «Новое задание»
     * ======================================================== */
    function ntError(message) {
        const el = $('#ntError');
        el.textContent = message || '';
        el.hidden = !message;
    }

    function chipHtml(kind, id, name, on) {
        return '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" data-chip="' + kind + '" data-id="' + id + '">' + escapeHtml(name) + '</button>';
    }

    function chipIds(kind) {
        return Array.from(document.querySelectorAll(
            '#ntLocations [data-chip="' + kind + '"], #ntWorkers [data-chip="' + kind + '"]'
        )).filter((c) => c.classList.contains('chip--on'))
            .map((c) => parseInt(c.getAttribute('data-id'), 10));
    }

    // forDay: «＋ Новая работа» из «Какая работа?» — люди выбираются следующим шагом,
    // поэтому поле «Люди» спрятано, а после создания открывается «Кто едет?».
    async function openNewTask(forDay) {
        state.ntForDay = !!forDay;
        $('#ntWorkersField').hidden = state.ntForDay;
        ntError('');
        showScreen('new-task');
        // Форма каждый раз пустая; набранное возвращается только после сбоя отправки.
        const draft = draftOf('form:task');
        $('#ntTitle').value = draft ? draft.title : '';
        $('#ntDescr').value = draft ? draft.descr : '';
        $('#ntDateStart').value = todayIso();
        $('#ntMultiDay').checked = false;
        $('#ntDateEndField').hidden = true;
        $('#ntDateEnd').value = '';
        try {
            const [clients, users] = await Promise.all([
                state.clients || api.getClients(),
                state.users || api.getUsers()
            ]);
            state.clients = clients;
            state.users = users;
            $('#ntClient').innerHTML = '<option value="" disabled selected>' +
                escapeHtml(t('taskNeedsClient')) + '</option>' +
                clients.map((c) =>
                    '<option value="' + c.id + '">' + escapeHtml(c.name) + '</option>').join('');
            const active = (users || []).filter((u) => u.is_active);
            $('#ntWorkers').innerHTML = active.length
                ? active.map((u) => chipHtml('worker', u.id, u.name, false)).join('')
                : '<p class="screen-message">' + escapeHtml(t('noWorkers')) + '</p>';
            showLocationsPick();
            if (draft) await ntRestore(draft);
        } catch (err) {
            ntError(err.message);
        }
    }

    async function ntRestore(draft) {
        $('#ntDateStart').value = draft.date;
        $('#ntMultiDay').checked = draft.multi;
        $('#ntDateEndField').hidden = !draft.multi;
        $('#ntDateEnd').value = draft.end;
        const tick = (kind, ids) => ids.forEach((id) => {
            const chip = document.querySelector('#screenNewTask [data-chip="' + kind + '"][data-id="' + id + '"]');
            if (chip) chip.classList.add('chip--on');
        });
        tick('worker', draft.workers);
        if (draft.client) {
            $('#ntClient').value = draft.client;
            await onClientChange();
            tick('location', draft.locations);
        }
    }

    // Поле локаций видно сразу, с подсказкой, откуда они берутся.
    function showLocationsPick() {
        $('#ntLocationsField').hidden = false;
        $('#ntLocations').innerHTML = '<p class="muted">' + escapeHtml(t('ntLocationsPick')) + '</p>';
    }

    async function onClientChange() {
        const clientId = parseInt($('#ntClient').value, 10);
        if (!clientId) { showLocationsPick(); return; }
        try {
            const locations = await api.request('/clients/' + clientId + '/locations');
            $('#ntLocationsField').hidden = false;
            $('#ntLocations').innerHTML = locations.length
                ? locations.map((l) => chipHtml('location', l.id, l.name, false)).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
        } catch (err) {
            ntError(err.message);
        }
    }

    async function submitNewTask(event) {
        event.preventDefault();
        ntError('');
        const title = $('#ntTitle').value.trim();
        const clientId = parseInt($('#ntClient').value, 10);
        if (!title) { ntError(t('taskNeedsTitle')); return; }
        if (!clientId) { ntError(t('taskNeedsClient')); return; }

        const locationIds = chipIds('location');
        const workerIds = chipIds('worker');

        const btn = $('#ntSubmit');
        btn.disabled = true;
        btn.textContent = t('saving');
        const draft = {
            title: $('#ntTitle').value, descr: $('#ntDescr').value, client: $('#ntClient').value,
            locations: locationIds, workers: workerIds, date: $('#ntDateStart').value,
            multi: $('#ntMultiDay').checked, end: $('#ntDateEnd').value
        };
        try {
            const multi = $('#ntMultiDay').checked;
            const dateStart = $('#ntDateStart').value || null;
            const dateEnd = multi ? ($('#ntDateEnd').value || null) : null;
            const task = await api.createTask({
                title: title,
                description: $('#ntDescr').value.trim() || null,
                client_id: clientId,
                location_ids: locationIds,
                date_start: dateStart,
                date_end: dateEnd,
                status: 'active',
                created_by: state.user.id,
                user_ids: state.ntForDay ? [] : workerIds
            });
            state.tasks = null;
            $('#ntTitle').value = '';
            $('#ntDescr').value = '';
            btn.disabled = false;
            btn.textContent = t('create');
            if (state.ntForDay) {
                state.ntForDay = false;
                state.navStack = state.navStack.filter((n) => n !== 'new-task');
                toast(t('taskCreated'), 'success');
                try { await dayRefresh(); } catch (err) { goBackHome(); return; }
                openDayPeople(task.id);
                return;
            }
            toast(t('taskCreated'), 'success');
            goBackHome();
        } catch (err) {
            draftKeep('form:task', draft);
            btn.disabled = false;
            btn.textContent = t('create');
            ntError(err.message);
        }
    }

