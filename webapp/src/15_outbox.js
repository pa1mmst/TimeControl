    /* ========================================================
     * 5c. Доска #46: часы руководителя сначала кладутся в телефон, потом
     *     отправляются. Нет связи или устарел вход — ждут и уходят сами; повтор
     *     не создаёт вторую запись (сервер сверяет то, что было на экране).
     *     Отказ по самим данным остаётся в списке, пока руководитель не уберёт;
     *     так же — кого «Всем по», дошедшее позже, оставило как было (note).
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
    // Ещё не отправленные: без отказа (error) и без замечания об отправленном (note).
    function outboxWaiting() { return outboxMine().filter((x) => !x.error && !x.note); }
    function outboxRemove(id) { outboxWrite(outboxAll().filter((it) => it.id !== id)); }
    function outboxMark(id, patch) {
        outboxWrite(outboxAll().map((it) => (it.id === id ? Object.assign({}, it, patch) : it)));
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
        // 'entry' — экран «Часы за работу»: все записи человека за этот день
        const entries = await api.request('/work-entries?user_id=' + entry_id(b.user_id) +
            '&date_from=' + b.work_date + '&date_to=' + b.work_date,
            { quiet: true, timeout: SEND_TIMEOUT_MS });
        const mine = entries.find((e) => e.task_id === b.task_id);
        if (mine && num(mine.hours) === num(b.hours)) return {}; // записано: ответ тогда не дошёл
        const refuse = (message) => { const err = new Error(message); err.status = 409; throw err; };
        if (num(mine && mine.hours) !== num(b.was)) {
            refuse(t('alreadyEntered', { n: fmtHoursNum(mine && mine.hours) }));
        }
        // Пока отправка ждала, человеку записали часы на другой работе: день не удваиваем.
        const other = entries.reduce((sum, e) => (e.task_id === b.task_id ? sum : sum + num(e.hours)), 0);
        if (num(b.hours) > 0 && other > num(b.other)) refuse(t('otherJobHours', { n: fmtHoursNum(other) }));
        if (mine) {
            return post('/work-entries/' + entry_id(mine.id),
                { hours: b.hours, reason: b.reason, was: String(num(mine.hours)) }, 'PATCH');
        }
        return post('/work-entries', {
            task_id: b.task_id, work_date: b.work_date, hours: b.hours, user_id: b.user_id
        });
    }

    // Часы человека за день на других работах — как их знает телефон (вместе с неотправленным).
    function otherHours(date, taskId, userId, entries) {
        const byTask = {};
        entries.forEach((e) => {
            if (e.user_id === userId && e.work_date === date) byTask[e.task_id] = num(e.hours);
        });
        outboxWaiting().forEach((op) => {
            const b = op.body;
            if (b.work_date === date && (op.kind === 'job' ? userId in b.seen : b.user_id === userId)) {
                byTask[b.task_id] = num(b.hours);
            }
        });
        delete byTask[taskId];
        return Object.keys(byTask).reduce((sum, k) => sum + byTask[k], 0);
    }

    // День «Сегодня» / «Вчера» в виде записей — для otherHours.
    function dayEntriesOf(day) {
        const out = [];
        (day.jobs || []).forEach((j) => j.people.forEach((p) => out.push({
            user_id: p.user_id, task_id: j.task_id, work_date: day.date, hours: p.hours })));
        return out;
    }

    // Одна отправка за раз, по порядку записи. Ответ — id -> {item, res} отправленных.
    function outboxFlush() {
        if (!outboxRun) outboxRun = outboxLoop().finally(() => { outboxRun = null; });
        return outboxRun;
    }

    async function outboxLoop() {
        const sent = {};
        for (;;) {
            const it = outboxWaiting()[0];
            if (!it) break;
            try {
                const res = await outboxSend(it);
                sent[it.id] = { item: it, res: res };
                // «Всем по», дошедшее позже: кого оставили как было — не теряется вместе с тостом.
                const note = it.kind === 'job' && !outboxFresh.has(it.id) ? jobNotes(res) : '';
                if (note) outboxMark(it.id, { note: note });
                else outboxRemove(it.id);
            } catch (err) {
                if (outboxStops(err)) break;
                outboxMark(it.id, { error: err.message });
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
        if (state.sessionExpired) return outboxMem ? t('outboxNotKept') : t('outboxSavedExpired');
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
        const before = state.user && isManager() ? outboxWaiting().length : 0;
        if (!before) return false;
        const sent = Object.values(await outboxFlush());
        if (sent.length) {
            toast(t('outboxSent', { n: sent.length }), 'success');
            state.tasks = null;
        }
        return outboxWaiting().length < before;
    }

    // Что ещё ждёт по этой работе за этот день.
    function pendingFor(date, taskId) {
        return outboxWaiting().filter((x) => x.body.work_date === date && x.body.task_id === taskId);
    }

    // Строка человека на «Сегодня» после одной ждущей отправки — так же, как решит сервер.
    // other — часы этого человека за день на других работах.
    function applyOp(p, op, other) {
        const b = op.body;
        if (op.kind === 'job') {
            if (!(p.user_id in b.seen) || p.own || p.off) return p;
            if (num(p.hours) !== num(b.seen[p.user_id]) && num(p.hours) !== num(b.hours)) return p;
            // часы на другой работе «Всем по» не пишет (окошко со всеми полями — пишет, доска #57)
            if (!b.whole_day && !num(p.hours) && other > 0) return p;
            // больше 24 ч за день не пишет никто
            if (num(b.hours) > num(p.hours) && other + num(b.hours) > 24) return p;
            return Object.assign({}, p, { hours: b.hours, pending: true });
        }
        if (b.user_id !== p.user_id) return p;
        const off = !num(b.hours);
        return Object.assign({}, p, { hours: b.hours, own: !off, off: off, pending: true });
    }

    // Отправка op поверх списка работ дня.
    function applyToJobs(jobs, op) {
        const other = (uid) => jobs.reduce((sum, j) => (j.task_id === op.body.task_id ? sum
            : j.people.reduce((s, p) => (p.user_id === uid ? s + num(p.hours) : s), sum)), 0);
        return jobs.map((j) => (j.task_id !== op.body.task_id ? j
            : Object.assign({}, j, { people: j.people.map((p) => applyOp(p, op, other(p.user_id))) })));
    }

    // День (сегодня или вчера) вместе с тем, что ещё не отправлено.
    function dayShown(day) {
        const ops = outboxWaiting().filter((x) => x.body.work_date === day.date);
        if (!ops.length) return day;
        const jobs = ops.reduce(applyToJobs, day.jobs || []);
        // «Часы записаны» — на всех полях человека, а не на одном из них.
        const filled = {};
        let total = 0;
        jobs.forEach((j) => j.people.filter((p) => !p.off).forEach((p) => {
            total += num(p.hours);
            filled[p.user_id] = filled[p.user_id] !== false && num(p.hours) > 0;
        }));
        return Object.assign({}, day, { jobs: jobs, hours_total: total, people_count: Object.keys(filled).length,
            with_hours: Object.keys(filled).filter((id) => filled[id]).length });
    }

    // which: today, yesterday или дата прошлого дня: открытого из забытых (доска #61) или
    // последнего рабочего (доска #71).
    function dayOf(which) {
        if (which === 'today' || which === 'yesterday') return dayShown(state.day[which]);
        const past = [state.dayPast, state.day.last_day].find((x) => x && x.date === which);
        return dayShown(past || { date: which, jobs: [] });
    }

    // Перечитать день после отправки. Связь пропала снова — отправленное оставляем на экране.
    async function dayReload(out) {
        try {
            await dayRefresh();
        } catch (err) {
            out.sent.forEach((s) => {
                const res = s.res || {};
                const left = new Set((res.kept || []).concat(res.over || []).map((k) => k.user_id));
                [state.day.today, state.day.yesterday, state.day.last_day, state.dayPast]
                    .concat(state.day.late).forEach((day) => {
                    if (!day || day.date !== s.item.body.work_date) return;
                    day.jobs = applyToJobs(day.jobs, s.item).map((j) => Object.assign({}, j, {
                        people: j.people.map((p) => (left.has(p.user_id) && p.pending
                            ? Object.assign({}, p, { hours: null, pending: false })
                            : Object.assign(p, { pending: false })))
                    }));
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
        const noted = items.filter((x) => x.note).length;
        bar.hidden = !items.length;
        bar.classList.toggle('app-bar--warn', !!(failed || noted));
        if (items.length) {
            bar.textContent = failed ? t('outboxBarFailed', { n: failed })
                : noted ? t('outboxBarNote') : t('outboxBar', { n: items.length });
        }
    }

    function openOutbox() {
        const items = outboxMine();
        const row = (it) => {
            const l = it.label || {};
            return '<div class="outbox-row" data-testid="outbox-row">' +
                '<b>' + escapeHtml([l.who || t('outboxAll'), fmtHoursUnit(l.h)].join(' — ')) + '</b>' +
                '<span class="muted with-mark">' + (l.job ? jobMark(l.job) : '') + '<span>' +
                escapeHtml([l.job, fmtDateHuman(it.body.work_date)].filter(Boolean).join(' · ')) + '</span></span>' +
                (it.error
                    ? '<span class="warn-text">' + escapeHtml(t('outboxRefused', { why: it.error })) + '</span>'
                    : it.note
                        ? '<span class="warn-text">' + escapeHtml(it.note) + '</span>'
                        : '<span class="muted">' + escapeHtml(t('notSentMark')) + '</span>') +
                '<button type="button" class="btn btn-small" data-outbox-remove="' + escapeHtml(it.id) + '"' +
                (it.note ? ' data-outbox-seen' : '') + '>' +
                escapeHtml(it.note ? t('outboxSeen') : t('outboxRemove')) + '</button></div>';
        };
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('outboxTitle')) + '</h3>' +
            (items.length ? items.map(row).join('')
                : '<p class="muted">' + escapeHtml(t('outboxEmpty')) + '</p>') +
            '<div class="sheet__actions">' +
            (items.some((x) => !x.note && !x.error) ? '<button type="button" class="btn btn--primary btn--block" data-outbox-send>' +
                escapeHtml(t('outboxSendNow')) + '</button>' : '') +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button></div>');
        sheet.addEventListener('click', async (ev) => {
            const remove = ev.target.closest('[data-outbox-remove]');
            if (remove) {
                if (!remove.hasAttribute('data-outbox-seen') &&
                    !(await askConfirm(t('outboxRemoveConfirm')))) return;
                outboxRemove(remove.getAttribute('data-outbox-remove'));
                closeSheet();
                await refreshShown();
                return;
            }
            const send = ev.target.closest('[data-outbox-send]');
            if (!send) return;
            send.disabled = true;
            await outboxSync();
            closeSheet();
            if (outboxWaiting().length) toast(outboxSavedText(), 'error');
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

    // Открытая шторка — одна «форма»: повтор из неё точно повтор, из другой — может и нет.
    function formNow() {
        const sheet = document.querySelector('#sheetRoot .sheet');
        if (!sheet) return '';
        if (!sheet.dataset.sendForm) sheet.dataset.sendForm = newId();
        return sheet.dataset.sendForm;
    }

    function keyFromOtherForm(scope) {
        const rec = keysLoad()[keyScope(scope)];
        return !!rec && (!rec.form || rec.form !== formNow()); // без шторки — не угадываем
    }

    async function sendOnce(scope, send) {
        const all = keysLoad();
        const k = keyScope(scope);
        if (!all[k]) { all[k] = { id: newId(), at: Date.now(), form: formNow() }; keysSave(all); }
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

    // То же для отправки без ключа: повтор ей не страшен, а набранное терять нельзя.
    function draftSet(scope, values) {
        const all = keysLoad();
        all[keyScope(scope)] = { at: Date.now(), draft: values };
        keysSave(all);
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

    // Набрано на экране и ещё никуда не сохранено.
    function hasTyped() {
        return Array.from(document.querySelectorAll(
            '.screen:not([hidden]) input, .screen:not([hidden]) textarea, #sheetRoot input, #sheetRoot textarea'))
            .some((el) => ['text', 'tel', 'number', 'textarea'].indexOf(el.type) !== -1 &&
                el.offsetParent !== null && el.value.trim() !== '' &&
                (el.value !== el.defaultValue || el.classList.contains('he-input')));
    }

    async function closeApp() {
        if (hasTyped() && !(await askConfirm(t('closeUnsaved')))) return;
        if (tg && typeof tg.close === 'function') tg.close();
    }

    // Показанное загружено не сегодня — под «Сегодня» его не оставляем.
    function isOld(loadedOn) { return !!loadedOn && loadedOn !== todayIso(); }

    const DAY_VIEWS = ['manager-dash', 'day-hours', 'day-new', 'day-people'];

    // Не обновилось — то, что осталось со вчера, убираем из «Сегодня».
    function dropOldDay() {
        if (isOld(state.dayAt) && DAY_VIEWS.indexOf(state.view) !== -1) renderManagerDash();
    }

    // Перечитать открытый экран руководителя. Без связи на нём остаётся то, что было.
    async function refreshShown() {
        if (!isManager()) return;
        const view = state.view;
        // «Сегодня, 22 декабря» на следующий день — уже неправда; дату сами не меняем.
        if (view === 'hours-entry') heDateLabel();
        const sheetOpen = () => !!$('#sheetRoot').innerHTML;
        try {
            // Проба связи и входа; заодно свежие «сегодня» и зона.
            state.user = await api.request('/users/me', { quiet: true, timeout: SEND_TIMEOUT_MS });
        } catch (err) {
            dropOldDay();
            return;
        }
        if (state.view !== view) return;
        renderScreenDates();
        try {
            if (DAY_VIEWS.indexOf(view) !== -1) {
                const newDay = isOld(state.dayAt);
                const placed = view === 'day-people' && !newDay ? dayPickPlaced() : null;
                await dayRefresh();
                if (placed && state.view === view) dayPickSync(placed);
                if (state.view !== view || (sheetOpen() && !newDay)) return;
                if (view === 'manager-dash') renderManagerDash();
                else if (view === 'day-hours') renderDayHours();
                else if (view === 'day-new') { if (state.dayNew.failed) loadDayNewFields(); else renderDayNew(); }
                else renderDayPeople();
                return;
            }
            // Открытую шторку и формы с набранным не перерисовываем.
            if (sheetOpen()) return;
            // Во вкладке «Люди» прежние списки остаются, пока не придут свежие: на соседнем сегменте
            // и в поиске иначе «Пока никого нет».
            if (view !== 'team') state.users = state.clients = null;
            state.tasks = null;
            // Место на экране сохраняем: эти загрузки прокручивают к началу.
            const y = window.scrollY;
            const wrap = $('#matrixBody .matrix-wrap');
            const x = wrap ? wrap.scrollLeft : 0;
            const backTo = () => { if (state.view === view) window.scrollTo(0, y); };
            if (view === 'tasks') { await loadTasks(); backTo(); }
            else if (view === 'money') { await refreshMoneyTable(); backTo(); }
            else if (view === 'team') {
                // Людей — на любом сегменте: при переключении на «Люди» они не перечитываются.
                await fetchPeople();
                if (state.teamTab === 'clients') { state.clients = await api.getClients(); renderClients(); }
                else if (state.teamTab === 'inventory') await refreshInventory();
            } else if (view === 'matrix') {
                await openMatrix(state.matrixTaskId);
                backTo();
                const now = $('#matrixBody .matrix-wrap');
                if (now) now.scrollLeft = x;
            }
            else if (view === 'user-summary') await refreshUserSummary();
        } catch (err) { dropOldDay(); /* иначе тихо: на экране остаётся то, что было */ }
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
            if (!isManager()) return;
            outboxSync().then((sent) => { if (sent) refreshShown(); });
        });
        setInterval(() => {
            if (document.visibilityState !== 'visible' || !isManager()) return;
            if (outboxWaiting().length) outboxSync().then((sent) => { if (sent) refreshShown(); });
            // приложение на экране пережило полночь
            if (state.view === 'hours-entry') heDateLabel();
            if (isOld(state.dayAt) && DAY_VIEWS.indexOf(state.view) !== -1) refreshShown();
        }, OUTBOX_RETRY_MS);
    }

