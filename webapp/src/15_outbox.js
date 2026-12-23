    /* ========================================================
     * 5c. Доска #46: часы руководителя сначала кладутся в телефон, потом
     *     отправляются. Нет связи или устарел вход — ждут и уходят сами; повтор
     *     не создаёт вторую запись (сервер сверяет то, что было на экране).
     *     Отказ по самим данным остаётся в списке, пока руководитель не уберёт.
     * ======================================================== */
    const OUTBOX_KEY = 'tc_outbox';
    const SEND_TIMEOUT_MS = 15000;
    const OUTBOX_RETRY_MS = 20000;
    let outboxMem = null;   // localStorage недоступен — очередь живёт, пока открыто приложение
    let outboxRun = null;
    const outboxFresh = new Set(); // только что нажатое и ещё не получившее ответ — в полоску не попадает

    function storeLoad(key, fallback) {
        try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
    }
    function storeSave(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }
    function newId() {
        return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
    }

    function outboxAll() {
        const items = outboxMem || storeLoad(OUTBOX_KEY, []);
        return Array.isArray(items) ? items : [];
    }
    function outboxWrite(items) {
        outboxMem = storeSave(OUTBOX_KEY, items) ? null : items;
        renderOutboxBar();
    }
    // Только свои: в телефоне мог до этого работать другой руководитель.
    function outboxMine() {
        const uid = state.user && state.user.id;
        return outboxAll().filter((it) => it.uid === uid);
    }
    function outboxRemove(id) { outboxWrite(outboxAll().filter((it) => it.id !== id)); }
    function outboxMark(id, error) {
        outboxWrite(outboxAll().map((it) => (it.id === id ? Object.assign({}, it, { error: error }) : it)));
    }

    // Нет ответа, устарел вход или сбой сервера — ждём. Остальное — отказ по самим данным.
    function outboxStops(err) {
        return !err.status || err.status === 401 || err.status >= 500;
    }

    async function outboxSend(it) {
        const b = it.body;
        const post = (path, body, method) => api.request(path,
            { method: method || 'POST', body: body, quiet: true, timeout: SEND_TIMEOUT_MS });
        if (it.kind === 'job') return post('/day/hours', b);
        if (it.kind === 'person') return post('/day/person-hours', b);
        // 'entry' — экран «Часы за работу»
        const entries = await api.request('/work-entries?task_id=' + entry_id(b.task_id),
            { quiet: true, timeout: SEND_TIMEOUT_MS });
        const mine = entries.find((e) => e.user_id === b.user_id && e.work_date === b.work_date);
        if (mine && num(mine.hours) === num(b.hours)) return {}; // записано: ответ тогда не дошёл
        if (num(mine && mine.hours) !== num(b.was)) {
            const err = new Error(t('alreadyEntered', { n: fmtHours(mine && mine.hours) }));
            err.status = 409;
            throw err;
        }
        if (mine) return post('/work-entries/' + entry_id(mine.id), { hours: b.hours, reason: b.reason }, 'PATCH');
        return post('/work-entries', {
            task_id: b.task_id, work_date: b.work_date, hours: b.hours, user_id: b.user_id
        });
    }

    // Одна отправка за раз, по порядку записи. Ответ — id -> {item, res} отправленных.
    function outboxFlush() {
        if (!outboxRun) outboxRun = outboxLoop().finally(() => { outboxRun = null; });
        return outboxRun;
    }

    async function outboxLoop() {
        const sent = {};
        for (;;) {
            const it = outboxMine().find((x) => !x.error);
            if (!it) break;
            try {
                sent[it.id] = { item: it, res: await outboxSend(it) };
                outboxRemove(it.id);
            } catch (err) {
                if (outboxStops(err)) break;
                outboxMark(it.id, err.message);
            }
        }
        return sent;
    }

    // Отправка по нажатию. ops: [{kind, body, label}]. Отказ по только что нажатому
    // в списке не копится: руководитель видит его сразу.
    async function outboxSubmit(ops) {
        const items = ops.map((op) => Object.assign({ id: newId(), uid: state.user.id }, op));
        items.forEach((it) => outboxFresh.add(it.id));
        outboxWrite(outboxAll().concat(items));
        let done;
        try {
            done = await outboxFlush();
        } finally {
            items.forEach((it) => outboxFresh.delete(it.id));
            renderOutboxBar();
        }
        const out = { sent: [], refused: [], queued: 0 };
        const left = outboxAll();
        items.forEach((item) => {
            const it = left.find((x) => x.id === item.id);
            if (!it) out.sent.push(done[item.id] || { item: item, res: {} });
            else if (it.error) { out.refused.push(it); outboxRemove(it.id); }
            else out.queued++;
        });
        return out;
    }

    function outboxSavedText() {
        if (state.sessionExpired) return t('outboxSavedExpired');
        return outboxMem ? t('outboxKeepOpen') : t('outboxSaved');
    }

    // Что «Всем по N» оставило как было — по ответу сервера.
    function jobNotes(res) {
        const kept = ((res && res.kept) || []).map((k) =>
            k.hours !== null && k.hours !== undefined ? k.name + ' ' + fmtHoursUnit(num(k.hours)) : k.name);
        return [kept.length ? t('dayKeptOwn', { names: kept.join(', ') }) : '',
            ((res && res.over) || []).length
                ? t('dayOverLimit', { names: res.over.map((o) => o.name).join(', ') }) : ''
        ].filter(Boolean).join('. ');
    }

    // Фоновая отправка: появилась сеть, приложение снова на экране, таймер.
    async function outboxSync() {
        renderOutboxBar();
        if (!state.user || !isManager() || !outboxMine().some((x) => !x.error)) return false;
        const sent = Object.values(await outboxFlush());
        if (!sent.length) return false;
        const notes = sent.map((s) => jobNotes(s.res)).filter(Boolean);
        toast([t('outboxSent', { n: sent.length })].concat(notes).join('. '), 'success');
        state.tasks = null;
        return true;
    }

    // Что ещё ждёт по этой работе за этот день.
    function pendingFor(date, taskId) {
        return outboxMine().filter((x) => !x.error && x.body.work_date === date && x.body.task_id === taskId);
    }

    // Строка человека на «Сегодня» после одной ждущей отправки — так же, как решит сервер.
    function applyOp(p, op) {
        const b = op.body;
        if (op.kind === 'job') {
            if (!(p.user_id in b.seen) || p.own) return p;
            if (num(p.hours) !== num(b.seen[p.user_id]) && num(p.hours) !== num(b.hours)) return p;
            return Object.assign({}, p, { hours: b.hours, pending: true });
        }
        if (b.user_id !== p.user_id) return p;
        return Object.assign({}, p, { hours: b.hours, own: num(b.hours) > 0, pending: true });
    }

    // День (сегодня или вчера) вместе с тем, что ещё не отправлено.
    function dayShown(day) {
        let changed = false;
        const jobs = (day.jobs || []).map((j) => {
            const ops = pendingFor(day.date, j.task_id);
            if (!ops.length) return j;
            changed = true;
            return Object.assign({}, j, { people: j.people.map((p) => ops.reduce(applyOp, p)) });
        });
        if (!changed) return day;
        const withHours = new Set();
        let total = 0;
        jobs.forEach((j) => j.people.forEach((p) => {
            if (num(p.hours) > 0) { withHours.add(p.user_id); total += num(p.hours); }
        }));
        return Object.assign({}, day, { jobs: jobs, with_hours: withHours.size, hours_total: total });
    }

    function dayOf(which) {
        return dayShown(which === 'yesterday' ? state.day.yesterday : state.day.today);
    }

    // Перечитать день после отправки. Связь пропала снова — отправленное оставляем на экране.
    async function dayReload(out) {
        try {
            await dayRefresh();
        } catch (err) {
            out.sent.forEach((s) => {
                [state.day.today, state.day.yesterday].forEach((day) => {
                    if (day.date !== s.item.body.work_date) return;
                    day.jobs.forEach((j) => {
                        if (j.task_id !== s.item.body.task_id) return;
                        j.people = j.people.map((p) => Object.assign(applyOp(p, s.item), { pending: false }));
                    });
                });
            });
        }
    }

    // Полоска «не отправлено» сверху любого экрана руководителя.
    function renderOutboxBar() {
        const bar = $('#outboxBar');
        if (!bar) return;
        const items = state.user && isManager()
            ? outboxMine().filter((x) => !outboxFresh.has(x.id)) : [];
        const failed = items.filter((x) => x.error).length;
        bar.hidden = !items.length;
        bar.classList.toggle('app-bar--warn', !!failed);
        if (items.length) {
            bar.textContent = failed ? t('outboxBarFailed', { n: failed })
                : t('outboxBar', { n: items.length });
        }
    }

    function openOutbox() {
        const items = outboxMine();
        const row = (it) => {
            const l = it.label || {};
            return '<div class="outbox-row" data-testid="outbox-row">' +
                '<b>' + escapeHtml([l.who || t('outboxAll'), fmtHoursUnit(l.h)].join(' — ')) + '</b>' +
                '<span class="muted">' + escapeHtml([l.job, fmtDateHuman(it.body.work_date)]
                    .filter(Boolean).join(' · ')) + '</span>' +
                (it.error
                    ? '<span class="warn-text">' + escapeHtml(t('outboxRefused', { why: it.error })) + '</span>'
                    : '<span class="muted">' + escapeHtml(t('notSentMark')) + '</span>') +
                '<button type="button" class="btn btn-small" data-outbox-remove="' + escapeHtml(it.id) + '">' +
                escapeHtml(t('outboxRemove')) + '</button></div>';
        };
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('outboxTitle')) + '</h3>' +
            (items.length ? items.map(row).join('')
                : '<p class="muted">' + escapeHtml(t('outboxEmpty')) + '</p>') +
            '<div class="sheet__actions">' +
            (items.length ? '<button type="button" class="btn btn--primary btn--block" data-outbox-send>' +
                escapeHtml(t('outboxSendNow')) + '</button>' : '') +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button></div>');
        sheet.addEventListener('click', async (ev) => {
            const remove = ev.target.closest('[data-outbox-remove]');
            if (remove) {
                if (!(await askConfirm(t('outboxRemoveConfirm')))) return;
                outboxRemove(remove.getAttribute('data-outbox-remove'));
                closeSheet();
                await refreshShown();
                return;
            }
            const send = ev.target.closest('[data-outbox-send]');
            if (!send) return;
            send.disabled = true;
            // «Отправить сейчас» пробует и отклонённые ещё раз
            outboxWrite(outboxAll().map((it) => Object.assign({}, it, { error: undefined })));
            await outboxSync();
            closeSheet();
            if (outboxMine().length) toast(outboxSavedText(), 'error');
            await refreshShown();
        });
    }

    /* ========================================================
     * 5d. Ключ отправки (доска #46): повтор после потерянного ответа сервер не
     *     записывает второй раз. Ключ формы живёт до ответа вместе с набранным —
     *     и после того, как приложение закрыли и открыли снова.
     * ======================================================== */
    const KEYS_KEY = 'tc_send_keys';
    const KEY_LIFE_MS = 24 * 3600e3;
    let keysMem = null;

    function keysLoad() {
        const all = keysMem || storeLoad(KEYS_KEY, {});
        Object.keys(all).forEach((k) => { if (Date.now() - all[k].at > KEY_LIFE_MS) delete all[k]; });
        return all;
    }
    function keysSave(all) { keysMem = storeSave(KEYS_KEY, all) ? null : all; }
    function keyScope(scope) { return (state.user ? state.user.id : 0) + '|' + scope; }

    function keyDrop(scope) {
        const all = keysLoad();
        delete all[keyScope(scope)];
        keysSave(all);
    }

    async function sendOnce(scope, send) {
        const all = keysLoad();
        const k = keyScope(scope);
        if (!all[k]) { all[k] = { id: newId(), at: Date.now() }; keysSave(all); }
        try {
            const res = await send(all[k].id);
            keyDrop(scope);
            return res;
        } catch (err) {
            // Отказ по самим данным — ничего не записано. Без ответа, при сбое или
            // устаревшем входе прошлая отправка могла дойти: ключ остаётся.
            if ([400, 403, 404, 409, 422].indexOf(err.status) !== -1) keyDrop(scope);
            throw err;
        }
    }

    // Набранное в форме, которая не дошла до сервера; отказ по данным его не хранит.
    function draftKeep(scope, values) {
        const all = keysLoad();
        const k = keyScope(scope);
        if (!all[k]) return;
        all[k].draft = values;
        keysSave(all);
    }
    function draftOf(scope) {
        const rec = keysLoad()[keyScope(scope)];
        return (rec && rec.draft) || null;
    }

    /* ========================================================
     * 5e. Доска #46: долго открытое приложение и возвращение в него.
     * ======================================================== */
    // Вход Telegram устарел: сказать простыми словами, что делать. Набранное на экране
    // не трогаем; часы уже лежат в телефоне.
    function sessionExpired() {
        state.sessionExpired = true;
        const bar = $('#sessionBar');
        if (bar) bar.hidden = false;
        const retry = $('#btnRetry');
        if (retry) retry.hidden = true; // перезагрузка страницы нового входа не даёт
    }

    function closeApp() {
        if (tg && typeof tg.close === 'function') tg.close();
    }

    // Показанное загружено не сегодня — под «Сегодня» его не оставляем.
    function isOld(loadedOn) { return !!loadedOn && loadedOn !== todayIso(); }

    // Перечитать открытый экран руководителя. Без связи на нём остаётся то, что было.
    async function refreshShown() {
        if (!isManager()) return;
        const view = state.view;
        const sheetOpen = () => !!$('#sheetRoot').innerHTML;
        try {
            // Проба связи и входа; заодно свежие «сегодня» и зона.
            state.user = await api.request('/users/me', { quiet: true, timeout: SEND_TIMEOUT_MS });
        } catch (err) {
            // Не обновилось — то, что осталось со вчера, убираем из «Сегодня».
            if (isOld(state.dayAt) && ['manager-dash', 'day-hours', 'day-job', 'day-people'].indexOf(state.view) !== -1) {
                renderManagerDash();
            }
            return;
        }
        if (state.view !== view) return;
        renderScreenDates();
        try {
            if (['manager-dash', 'day-hours', 'day-job', 'day-people'].indexOf(view) !== -1) {
                await dayRefresh();
                if (state.view !== view || sheetOpen()) return;
                if (view === 'manager-dash') renderManagerDash();
                else if (view === 'day-hours') renderDayHours();
                else if (view === 'day-job') renderDayJob();
                else renderDayPeople();
                return;
            }
            // Открытую шторку и формы с набранным не перерисовываем.
            if (sheetOpen()) return;
            state.users = null;
            state.clients = null;
            state.tasks = null;
            if (view === 'tasks') await loadTasks();
            else if (view === 'money') {
                const y = window.scrollY;
                await refreshMoneyTable();
                window.scrollTo(0, y);
            } else if (view === 'team') {
                if (state.teamTab === 'clients') { state.clients = await api.getClients(); renderClients(); }
                else if (state.teamTab === 'inventory') await refreshInventory();
                else await fetchPeople();
            } else if (view === 'matrix') await openMatrix(state.matrixTaskId);
            else if (view === 'user-summary') await refreshUserSummary();
        } catch (err) { /* тихо: на экране остаётся то, что было */ }
    }

    async function onAppShown() {
        if (document.visibilityState !== 'visible' || !state.user) return;
        if (!isManager()) { await refreshWorkerOnShow(); return; }
        await outboxSync();
        await refreshShown();
    }

    // Один раз за запуск: сеть появилась, приложение снова на экране, таймер очереди.
    function watchApp() {
        if (state.watching) return;
        state.watching = true;
        document.addEventListener('visibilitychange', onAppShown);
        if (tg && typeof tg.onEvent === 'function') tg.onEvent('activated', onAppShown);
        window.addEventListener('online', () => {
            if (!isManager()) { syncQueue(); return; }
            outboxSync().then((sent) => { if (sent) refreshShown(); });
        });
        setInterval(() => {
            if (document.visibilityState !== 'visible' || !isManager()) return;
            if (!outboxMine().some((x) => !x.error)) return;
            outboxSync().then((sent) => { if (sent) refreshShown(); });
        }, OUTBOX_RETRY_MS);
    }

