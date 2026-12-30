    /* ========================================================
     * 12. ЭКРАН «ЧАСЫ ЗА РАБОТУ» (полноэкранный; только руководитель,
     *     у работника ввод в bottom sheet, см. 13b)
     * ======================================================== */
    async function openHoursEntry(taskId, opts) {
        closeSheet();
        showScreen('hours-entry');
        $('#heError').hidden = true;
        $('#heReasonField').hidden = true;
        $('#heSame').checked = false;
        // Поле «всем одинаково» от прошлого раза убираем вместе с галочкой.
        const top = document.querySelector('.he-input-wrap--top');
        if (top) top.remove();
        $('#heSameHint').hidden = true;
        delete $('#hePeople').dataset.typedFor; // набранное в прошлый раз не переносим
        opts = opts || {};
        const heDay = opts.date || todayIso();
        $('#heDate').value = heDay;
        heDateLabel();
        $('#heTaskTitle').textContent = '...';

        try {
            state.heCtx = Object.assign({ onlyUser: opts.userId || null }, await heFetch(taskId, heDay));
            $('#heTaskTitle').innerHTML = jobHeadHtml(state.heCtx.task.title);
            renderHoursEntry();
        } catch (err) {
            $('#heError').textContent = err.message;
            $('#heError').hidden = false;
        }
    }

    async function heFetch(taskId, date) {
        const [task, entries, users, dayEntries] = await Promise.all([
            api.request('/tasks/' + entry_id(taskId)),
            api.taskEntries(taskId),
            api.getUsersAll(),
            heDayEntries(date).catch(() => null)
        ]);
        return {
            task: task, entries: entries, dayEntries: dayEntries,
            // доска #45: отключённым часы пишутся только за дни до отключения
            users: new Map(users.map((u) => [u.id, u])),
            // доска #44: кому часы запишутся по 0 €
            noRate: new Set(users.filter((u) => !num(u.hourly_rate)).map((u) => u.id))
        };
    }

    // Свежие записи под набранным (доска #78). Не прочиталось — остаётся как было.
    async function heRefresh() {
        const ctx = state.heCtx;
        if (!ctx || ctx.saving) return;
        try {
            const fresh = await heFetch(ctx.task.id, $('#heDate').value);
            if (state.heCtx !== ctx || ctx.saving) return;
            Object.assign(ctx, fresh);
            renderHoursEntry();
        } catch (err) { /* «Сохранить» всё равно сверит записи с сервером */ }
    }

    function heDateLabel() {
        const date = $('#heDate').value;
        $('#heDateBtn').textContent = (date === todayIso() ? t('today') + ', ' : '') + fmtDateHuman(date);
    }

    // Все записи за день по всем работам: видно, где человек уже записан.
    function heDayEntries(date) {
        return api.request('/work-entries?date_from=' + date + '&date_to=' + date,
            { quiet: true, timeout: SEND_TIMEOUT_MS }).then((list) => ({ date: date, list: list }));
    }

    // Другой день на экране: пока есть связь, читаем, где в этот день записаны люди.
    function heLoadDay(date) {
        const ctx = state.heCtx;
        if (ctx) heDayEntries(date).then((d) => { ctx.dayEntries = d; }, () => {});
    }

    // Что телефон знает о часах этого дня: прочитанное с сервера, иначе «Сегодня» / «Вчера».
    function heKnownEntries(ctx, date) {
        if (ctx.dayEntries && ctx.dayEntries.date === date) return ctx.dayEntries.list;
        const day = state.day && [state.day.today, state.day.yesterday].find((d) => d.date === date);
        return day ? dayEntriesOf(day) : [];
    }

    function renderHoursEntry() {
        const ctx = state.heCtx;
        if (!ctx) return;
        const same = $('#heSame').checked;
        const date = $('#heDate').value;
        const existing = heExisting(ctx, date);
        ctx.existing = existing;

        const people = hePeopleOn(ctx, date);
        const box = $('#hePeople');
        if (!people.length) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(t('empty')) + '</p>';
            return;
        }
        const sameVal = $('#heSameVal') ? parseDecimalInput($('#heSameVal').value) : 8;
        // Набранное переживает перерисовку (после частичной записи), но не смену дня.
        const key = ctx.task.id + '|' + date;
        const typed = {};
        if (box.dataset.typedFor === key) {
            box.querySelectorAll('.he-input').forEach((inp) => {
                typed[inp.getAttribute('data-user')] = inp.value;
            });
        }
        box.dataset.typedFor = key;
        box.innerHTML = people.map((u) => {
            const has = existing[u.id] !== undefined;
            const badge = has
                ? '<span class="badge badge--wait">' + escapeHtml(t('alreadyEntered', { n: fmtHoursNum(existing[u.id]) }) +
                    (heWaiting(ctx, date, u.id) ? ' · ' + t('notSentMark') : '')) + '</span>'
                : '';
            // «Всем одинаково» не трогает уже записанные часы: у таких людей
            // показываем их цифру, а не общую.
            const field = same
                ? '<span class="he-val he-val--grey"' + (has ? ' data-kept="1"' : '') + '>' +
                  escapeHtml(has ? fmtHoursNum(existing[u.id])
                      : hoursInRange(sameVal) ? fmtHoursNum(sameVal) : '—') + '</span>'
                : '<div class="he-input-wrap"><input class="he-input' +
                  (ctx.sel === u.id ? ' he-input--on' : '') + '" inputmode="decimal" ' +
                  'data-user="' + u.id + '" data-was="' + (has ? existing[u.id] : '') + '" ' +
                  'value="' + escapeHtml(typed[u.id] || '') + '" placeholder="—"><span class="he-unit">' + escapeHtml(t('hoursUnit')) + '</span></div>';
            return '<div class="row-line he-row">' +
                '<span class="row-line__name">' + escapeHtml(u.name) + badge +
                (ctx.noRate.has(u.id)
                    ? '<span class="badge badge--wait">' + escapeHtml(t('rateNoneShort')) + '</span>' : '') +
                '</span>' + field +
                '</div>';
        }).join('');
        updateSaveState();
    }

    // Кто на экране за этот день: назначенные на задание, кроме отключённых раньше
    // этого дня без часов за него (сервер им новые часы не запишет).
    function hePeopleOn(ctx, date) {
        const has = heExisting(ctx, date);
        const assigned = (ctx.task.assignments || []).map((a) => a.user);
        // Часы без назначения (старые данные) тоже можно поправить.
        const extra = Object.keys(has).map(Number)
            .filter((id) => !assigned.some((u) => u.id === id) && ctx.users.has(id))
            .map((id) => ctx.users.get(id));
        return assigned.concat(extra)
            .filter((u) => !ctx.onlyUser || u.id === ctx.onlyUser)
            .filter((u) => {
                const full = ctx.users.get(u.id);
                return !full || full.is_active || has[u.id] !== undefined ||
                    (!!full.left_on && date <= full.left_on);
            });
    }

    function heExisting(ctx, date) {
        const existing = {};
        (ctx.entries || []).forEach((e) => {
            if (e.work_date === date) existing[e.user_id] = num(e.hours);
        });
        // Часы, которые ещё не отправлены, на экране уже стоят (доска #46).
        pendingFor(date, ctx.task.id).forEach((op) => {
            if (op.kind !== 'job') { existing[op.body.user_id] = num(op.body.hours); return; }
            Object.keys(op.body.seen).forEach((uid) => {
                if (num(existing[uid]) === num(op.body.seen[uid])) existing[uid] = num(op.body.hours);
            });
        });
        return existing;
    }

    function heWaiting(ctx, date, userId) {
        return pendingFor(date, ctx.task.id).some((op) =>
            op.kind === 'job' ? userId in op.body.seen : op.body.user_id === userId);
    }

    function heValues() {
        const same = $('#heSame').checked;
        if (same) {
            const v = $('#heSameVal') ? parseDecimalInput($('#heSameVal').value) : 0;
            return { same: true, value: v };
        }
        const vals = {};
        document.querySelectorAll('#hePeople .he-input').forEach((inp) => {
            if (inp.value.trim() !== '') {
                vals[parseInt(inp.getAttribute('data-user'), 10)] = parseDecimalInput(inp.value);
            }
        });
        return { same: false, values: vals };
    }

    function heName(userId) {
        const u = state.heCtx.users.get(Number(userId));
        return u ? u.name : '#' + userId;
    }

    // Что исправить: текст про первое непонятное поле или null. Само поле помечается.
    function heBadInput() {
        let message = null;
        document.querySelectorAll('#screenHoursEntry .he-input').forEach((inp) => {
            const v = parseDecimalInput(inp.value);
            // 0 — «не работал(а)»: только там, где часы уже записаны.
            const zero = v === 0 && !!inp.getAttribute('data-was');
            const bad = inp.value.trim() !== '' && !hoursInRange(v) && !zero;
            inp.classList.toggle('he-input--bad', bad);
            if (bad && !message) {
                const uid = inp.getAttribute('data-user');
                message = (uid ? heName(uid) + ': ' : '') + t('hoursBad');
            }
        });
        return message;
    }

    function heHasChanges() {
        const ctx = state.heCtx;
        if (!ctx) return false;
        const v = heValues();
        if (v.same) return v.value > 0 && heSameTargets().length > 0;
        return Object.keys(v.values).some((uid) => {
            const was = ctx.existing[uid];
            return was === undefined || num(was) !== v.values[uid];
        });
    }

    // Кому «Всем одинаково» запишет часы: тем, кто на экране (с ячейки «Часы по дням» —
    // один человек), и у кого за этот день ещё нет записи.
    function heSameTargets() {
        const ctx = state.heCtx;
        if (!ctx) return [];
        return hePeopleOn(ctx, $('#heDate').value)
            .filter((u) => (ctx.existing || {})[u.id] === undefined);
    }

    function heNeedsReason() {
        const ctx = state.heCtx;
        if (!ctx) return false;
        const v = heValues();
        if (v.same) return false; // групповой ввод — только новые записи
        return Object.keys(v.values).some((uid) => {
            const was = ctx.existing[uid];
            return was !== undefined && num(was) !== v.values[uid];
        });
    }

    function updateSaveState() {
        const save = $('#heSave');
        const hint = $('#heHint');
        const reasonField = $('#heReasonField');
        const needReason = heNeedsReason();
        reasonField.hidden = !needReason;
        const bad = heBadInput();
        const hasAny = heHasChanges();
        const reasonOk = !needReason || $('#heReason').value.trim().length > 0;
        save.disabled = !!(state.heCtx && state.heCtx.saving) || !!bad || !(hasAny && reasonOk);
        const allDone = $('#heSame').checked && !heSameTargets().length;
        hint.textContent = bad || (save.disabled
            ? (allDone ? t('hoursSameAllDone')
                : hasAny ? t('hoursHintReason') : t('hoursHintEmpty'))
            : '');
    }

    // Отказ по одному человеку не останавливает остальных; общую причину не повторяем.
    function heFailText(failed) {
        // Часть отказов сервер уже подписал именем («Пётр: …») — второй раз не подписываем.
        return Array.from(failed, ([message, names]) =>
            names.length === 1 && message.indexOf(names[0] + ': ') === 0
                ? message : names.join(', ') + ': ' + message).join('; ');
    }

    async function submitHoursEntry() {
        const ctx = state.heCtx;
        if (!ctx || ctx.saving) return;
        const errEl = $('#heError');
        errEl.hidden = true;
        const date = $('#heDate').value;
        const reason = $('#heReason').value.trim() || null;
        const v = heValues();
        if (heBadInput()) { updateSaveState(); return; }
        const shown = ctx.existing || {};
        const btn = $('#heSave');
        ctx.saving = true;
        btn.disabled = true;

        try {
            // Перечитываем записи перед сохранением: прошлая попытка могла записать часть
            // людей, а ответ — не дойти. Без связи — по тому, что на экране.
            try {
                ctx.entries = await api.request('/work-entries?task_id=' + entry_id(ctx.task.id),
                    { quiet: true, timeout: SEND_TIMEOUT_MS });
                ctx.dayEntries = await heDayEntries(date);
            } catch (err) {
                if (!outboxStops(err)) throw err;
            }
            const now = heExisting(ctx, date);
            ctx.existing = now;
            const failed = new Map(); // текст отказа -> имена
            const fail = (uid, message) =>
                failed.set(message, (failed.get(message) || []).concat(heName(uid)));
            const ops = [];
            const add = (uid, hours, was) => ops.push({
                kind: 'entry',
                body: { task_id: ctx.task.id, work_date: date, user_id: uid,
                    hours: hours.toFixed(2), was: was === undefined ? null : was, reason: reason,
                    other: otherHours(date, ctx.task.id, uid, heKnownEntries(ctx, date)) },
                label: { job: ctx.task.title, who: heName(uid), h: hours }
            });
            if (v.same) {
                // Одна цифра тем, у кого за этот день ещё нет часов; уже записанные
                // не меняются (их правят по одному, с причиной).
                heSameTargets().forEach((u) => add(u.id, v.value));
            } else {
                Object.keys(v.values).map(Number).forEach((uid) => {
                    const hours = v.values[uid];
                    const was = now[uid];
                    if (was === hours) return;
                    // Пока экран был открыт, часы этому человеку записали или поменяли:
                    // молча не переписываем, сначала показываем.
                    if (was !== shown[uid]) fail(uid, t('alreadyEntered', { n: fmtHoursNum(was) }));
                    else if (was !== undefined && !reason) fail(uid, t('hoursHintReason'));
                    else add(uid, hours, was);
                });
            }
            const out = await outboxSubmit(ops);
            out.refused.forEach((it) => fail(it.body.user_id, it.error));
            state.tasks = null;
            // Доска #52: записанное запоминаем и тогда, когда часть людей не записалась.
            out.sent.forEach((s) => {
                if (num(s.item.body.hours) > 0) askNote(ctx.task.id, date, s.item.body.was === null);
            });
            if (failed.size) throw new Error(heFailText(failed));
            ctx.saving = false;
            if (out.queued) toast(outboxSavedText(), 'error');
            else toast(t('hoursSaved'), 'success');
            // Доска #52: о работе спрашиваем одновременно с возвратом, шторка задания ждёт ответа.
            const asking = askTake();
            let taskId = null;
            // Возврат туда, откуда пришли (экран задания или список); экран
            // перерисовывается и только потом, если нужно, открывается лист
            // задания — без гонки с showScreen -> closeSheet.
            const stack = state.navStack;
            if (stack[stack.length - 1] === 'hours-entry') {
                await navBack({ openTask: (id) => { taskId = id; } });
            } else { state.heCtx = null; await Promise.resolve(goBackHome()); }
            state.heCtx = null;
            const view = state.view;
            const ask = await asking;
            const under = taskId && state.view === view ? () => openTaskSheet(taskId) : null;
            if (!askShow(ask, view, under) && under && !$('#sheetRoot').innerHTML) under();
        } catch (err) {
            // Часть людей могла записаться: перечитываем записи и показываем, у кого
            // часы уже есть; набранное остаётся, «Сохранить» допишет остальных.
            ctx.saving = false;
            try { ctx.entries = await api.taskEntries(ctx.task.id); } catch (e) { /* покажем исходную ошибку */ }
            renderHoursEntry();
            errEl.textContent = err.message;
            errEl.hidden = false;
            updateSaveState();
        }
    }

