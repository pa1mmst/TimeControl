    /* ========================================================
     * 7. API client (initData — единственный способ авторизации)
     * ======================================================== */
    function entry_id(value) {
        const n = parseInt(value, 10);
        if (!n || n < 1) throw new Error('bad id');
        return n;
    }

    const REQUEST_TIMEOUT_MS = 30000;

    const api = {
        async request(path, options) {
            options = options || {};
            const base = CONFIG.apiBase.replace(/\/+$/, '');
            const url = (path.indexOf('/work-entries') === 0)
                ? base.replace(/\/api$/, '') + path
                : base + path;
            // raw — файл как есть (голосовое, доска #55); blob — ответ файлом.
            const headers = { 'Content-Type': options.raw ? options.raw.type : 'application/json' };
            if (tg && tg.initData) headers['X-Telegram-Init-Data'] = tg.initData;
            if (options.headers) Object.assign(headers, options.headers);

            let response;
            let text;
            // Слабая связь «висит» без конца: через время это тоже «нет связи».
            const abort = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = abort && setTimeout(() => abort.abort(), options.timeout || REQUEST_TIMEOUT_MS);
            try {
                response = await fetch(url, {
                    method: options.method || 'GET',
                    headers: headers,
                    signal: abort ? abort.signal : undefined,
                    body: options.raw || (options.body !== undefined ? JSON.stringify(options.body) : undefined)
                });
                if (options.blob && response.ok) return await response.blob();
                text = await response.text();
            } catch (err) {
                if (!options.quiet) toastNetwork();
                throw new Error(t('network.error'));
            } finally {
                if (timer) clearTimeout(timer);
            }
            let data = null;
            if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
            if (!response.ok) {
                let detail = data && data.detail ? data.detail : 'HTTP ' + response.status;
                if (typeof detail !== 'string') detail = JSON.stringify(detail);
                const err = new Error(detail);
                err.data = data;
                // код ошибки от API (напр. 401 not_registered/deactivated)
                if (data && data.detail && typeof data.detail === 'object' && data.detail.code) {
                    err.code = data.detail.code;
                }
                err.status = response.status;
                if (response.status === 401 && response.headers.get('X-Auth') === 'expired') {
                    err.message = t('sessionExpired');
                    sessionExpired();
                }
                throw err;
            }
            return data;
        },
        getMe() { return this.request('/users/me'); },
        setLang(lang) {
            return this.request('/me/lang', { method: 'PATCH', body: { lang: lang } });
        },
        getTasks() { return this.request('/tasks?status=active'); },
        finishedTasks(query, limit) {
            return this.request('/tasks/finished?q=' + encodeURIComponent(query) + '&limit=' + limit);
        },
        readTask(taskId) {
            return this.request('/tasks/' + entry_id(taskId), { quiet: true });
        },
        deleteTask(taskId, seen) {
            return this.request('/tasks/' + entry_id(taskId) + '?seen=' + encodeURIComponent(seen),
                { method: 'DELETE', quiet: true });
        },
        getEntries(params) {
            return this.request('/work-entries' + (params ? '?' + params : ''));
        },
        getUsers() { return this.request('/users'); },
        // и те, кто больше не работает (для «Больше не работают» внизу «Людей»)
        getUsersAll() { return this.request('/users?include_inactive=true'); },
        deactivateUser(userId) {
            return this.request('/users/' + entry_id(userId), { method: 'DELETE' });
        },
        getClients() { return this.request('/clients'); },
        getInventory() { return this.request('/inventory'); },
        getPayouts() { return this.request('/payroll/payouts'); },
        // Создание и движение вещей: повтор после потерянного ответа — тот же ключ.
        once(scope, path, body) {
            return sendOnce(scope, (id) => this.request(path,
                { method: 'POST', body: Object.assign({}, body, { request_id: id }) }));
        },
        // одно нажатие: тот же повтор — это те же самые путь и данные
        onceSame(path, body) { return this.once(path + JSON.stringify(body), path, body); },
        // Склад: «уже записано» на ключ из прошлой шторки может значить и повтор,
        // и такое же движение ещё раз — спрашиваем человека.
        async askRepeat(scope, path, body, question) {
            const older = keyFromOtherForm(scope);
            const res = await this.once(scope, path, body);
            if (res.repeated && older && await askConfirm(t(question || 'moveAgainConfirm'))) {
                return this.once(scope, path, body);
            }
            return res;
        },
        moveSame(path, body) { return this.askRepeat(path + JSON.stringify(body), path, body); },
        createEntry(body) { return this.request('/work-entries', { method: 'POST', body: body }); },
        updateEntry(entryId, body) {
            return this.request('/work-entries/' + entry_id(entryId), { method: 'PATCH', body: body });
        },
        taskSummary(taskId) {
            return this.request('/work-entries/task/' + entry_id(taskId) + '/summary');
        },
        taskEntries(taskId) {
            return this.request('/work-entries?task_id=' + entry_id(taskId));
        },
        updateTask(taskId, body) {
            return this.request('/tasks/' + entry_id(taskId), { method: 'PATCH', body: body });
        },
        createUser(body) { return this.once('form:person', '/users', body); },
        // вход по приглашению: человек ещё не пользователь
        inviteOpen() { return this.request('/invite/open', { method: 'POST' }); },
        inviteState() { return this.request('/invite/state'); },
        createInvite(userId, renew) {
            return this.request('/users/' + entry_id(userId) + '/invite',
                { method: 'POST', body: { renew: !!renew } });
        },
        revokeInvite(userId) {
            return this.request('/users/' + entry_id(userId) + '/invite', { method: 'DELETE' });
        },
        disconnectTelegram(userId) {
            return this.request('/users/' + entry_id(userId) + '/telegram', { method: 'DELETE' });
        },
        updateUser(userId, body) {
            return this.request('/users/' + entry_id(userId), { method: 'PATCH', body: body });
        },
        recalcZeroRate(userId, body) {
            return this.request('/users/' + entry_id(userId) + '/recalc-zero-rate',
                { method: 'POST', body: body });
        },
        createClient(body) { return this.once('form:client', '/clients', body); },
        updateClient(clientId, body) {
            return this.request('/clients/' + entry_id(clientId), { method: 'PATCH', body: body });
        },
        createLocation(clientId, body) {
            return this.onceSame('/clients/' + entry_id(clientId) + '/locations', body);
        },
        saveVoice(locId, wav) {
            return this.request('/voice/' + entry_id(locId), { method: 'PUT', raw: wav, timeout: 120000, quiet: true });
        },
        getVoice(locId) {
            return this.request('/voice/' + entry_id(locId), { blob: true, timeout: 120000, quiet: true });
        },
        deleteVoice(locId, rev) {
            return this.request('/voice/' + entry_id(locId) + '?rev=' + rev, { method: 'DELETE' });
        },
        updateLocation(clientId, locationId, body) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId), { method: 'PATCH', body: body });
        },
        locationUse(clientId, locationId) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId) + '/use');
        },
        deleteLocation(clientId, locationId, seen) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId) + '?seen=' + encodeURIComponent(seen), { method: 'DELETE' });
        },
        // Место поля (доска #55): ошибки показывает сама карта, без всплывающих сообщений.
        geoPoint(lat, lon) { return this.request('/geo/point?lat=' + lat + '&lon=' + lon, { quiet: true }); },
        geoProvinces() { return this.request('/geo/provinces', { quiet: true }); },
        geoTowns(province) {
            return this.request('/geo/towns?province=' + encodeURIComponent(province), { quiet: true });
        },
        geoParcel(province, town, polygon, parcel) {
            return this.request('/geo/parcel?province=' + encodeURIComponent(province) +
                '&town=' + encodeURIComponent(town) + '&polygon=' + polygon + '&number=' + parcel,
                { quiet: true });
        },
        deleteItem(itemId) {
            return this.request('/inventory/' + entry_id(itemId), { method: 'DELETE' });
        },
        createItem(body) { return this.askRepeat('form:item', '/inventory', body); },
        giveItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/give', body);
        },
        returnItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/return', body);
        },
        restockItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/restock', body);
        },
        writeOffItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/write-off', body);
        },
        updateItem(itemId, body) {
            return this.request('/inventory/' + entry_id(itemId), { method: 'PATCH', body: body });
        },
        weekStart() { return this.request('/payroll/week-start'); },
        repSummary(start, end) { return this.request('/reports/summary?start=' + start + '&end=' + end); },
        repUser(userId, start, end) {
            return this.request('/reports/user/' + entry_id(userId) + '?start=' + start + '&end=' + end);
        },
        repClientEs(clientId, start, end) {
            return this.request('/reports/client-es/' + entry_id(clientId) + '?start=' + start + '&end=' + end);
        },
        // suggested — запомнить подсказку приложения: молча и не поверх набранного человеком
        saveEsName(source, es, suggested) {
            return this.request('/reports/es-names', { method: 'PUT',
                body: { source: source, es: es, only_new: !!suggested }, quiet: !!suggested });
        },
        // PDF приходит в чат с ботом; ждём, пока Telegram его примет
        sendClientPdf(clientId, body) {
            return this.request('/reports/client-es/' + entry_id(clientId) + '/pdf',
                { method: 'POST', body: body, timeout: 60000 });
        },
        repChanges(before) { return this.request('/reports/changes' + (before ? '?before=' + before : '')); },
        payPreview(start, end) {
            return this.request('/payroll/preview?start=' + start + '&end=' + end);
        },
        payWeeks(week) { return this.request('/payroll/weeks' + (week ? '?week=' + week : '')); },
        setWeekStart(body) { return this.request('/payroll/week-start', { method: 'PUT', body: body }); },
        setPayoutStatus(payoutId, body) {
            return this.request('/payroll/payouts/' + entry_id(payoutId), { method: 'PATCH', body: body });
        },
        pay(body) { return this.request('/payroll/pay', { method: 'POST', body: body }); },
        createAdvance(body) { return this.request('/payroll/advances', { method: 'POST', body: body }); },
        payHistory(userId, limit) {
            return this.request('/payroll/history?limit=' + limit + (userId ? '&user_id=' + entry_id(userId) : ''));
        },
        cancelPayout(id) { return this.request('/payroll/payouts/' + entry_id(id) + '/cancel', { method: 'POST' }); },
        cancelAdvance(id) { return this.request('/payroll/advances/' + entry_id(id) + '/cancel', { method: 'POST' }); },
        // --- v4: агрегатные эндпоинты ---
        meToday() { return this.request('/me/today'); },
        meHistory(from, to) {
            const p = [];
            if (from) p.push('date_from=' + from);
            if (to) p.push('date_to=' + to);
            return this.request('/me/history' + (p.length ? '?' + p.join('&') : ''));
        },
        meMoney(week) { return this.request('/me/money' + (week ? '?week=' + week : '')); },
        // День руководителя (доска #16)
        day(date) {
            return this.request('/day' + (date ? '?work_date=' + date : ''), { timeout: SEND_TIMEOUT_MS });
        },
        // Работа находится или создаётся вместе с расстановкой; повтор ничего не удваивает.
        dayJob(body) { return this.request('/day/job', { method: 'POST', body: body }); },
        dayAssign(body) { return this.request('/day/assign', { method: 'POST', body: body }); },
        dayCopy(body) { return this.request('/day/copy', { method: 'POST', body: body }); },
        // Доска #52: о каких из записанных работ спросить «Закончили?»; тихо — без связи не спрашиваем.
        dayAskFinished(jobs) {
            return this.request('/day/ask-finished',
                { method: 'POST', body: { jobs: jobs }, quiet: true, timeout: SEND_TIMEOUT_MS });
        },
        dayKeepOpen(taskIds) {
            return this.request('/day/keep-open', { method: 'POST', body: { task_ids: taskIds } });
        },
        taskMatrix(taskId) {
            return this.request('/tasks/' + entry_id(taskId) + '/matrix');
        },
        userSummary(userId, week) {
            return this.request('/users/' + entry_id(userId) + '/summary' + (week ? '?week=' + week : ''));
        }
    };

