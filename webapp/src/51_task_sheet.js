    /* ========================================================
     * 11. Лист задания (bottom sheet, руководитель: открывается после
     *     ввода часов из списка заданий, см. navBack)
     * ======================================================== */
    function chipHtml(kind, id, name, on) {
        return '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" data-chip="' + kind + '" data-id="' + id + '">' + escapeHtml(name) + '</button>';
    }

    async function openTaskSheet(taskId) {
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' +
            sheetExitHtml('close'));
        try {
            const [task, summary] = await Promise.all([
                api.request('/tasks/' + entry_id(taskId)),
                api.taskSummary(taskId).catch(() => null)
            ]);
            state.detailTask = task;
            const canEnter = task.status === 'active';

            const workers = (task.assignments || []).map((a) => {
                const su = summary && summary.by_user.find(
                    (u) => u.user_id === a.user.id);
                return '<div class="row-line">' + avatarHtml(a.user.id, a.user.name) +
                    '<span class="row-line__name">' + escapeHtml(a.user.name) +
                    '</span>' +
                    (su ? '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(su.total_hours)) + '</span>' : '') +
                    '</div>';
            }).join('');

            const totalHours = summary ? summary.total_hours : 0;
            // Суммы по людям посчитал бэкенд; итога по заданию API не отдаёт — складываем.
            const totalEarned = summary
                ? summary.by_user.reduce((s, u) => s + num(u.total_amount), 0) : 0;

            const parts = [];
            if (task.client) parts.push(escapeHtml(task.client.name));
            if (task.locations && task.locations.length) {
                parts.push(task.locations.map((l) => escapeHtml(l.name)).join(', '));
            }

            const about =
                '<div class="card-sub"><span class="badge badge--' + escapeHtml(task.status) + '">' +
                escapeHtml(statusLabel(task.status)) + '</span></div>' +
                (parts.length ? '<div class="card-sub"><span>' + parts.join(' · ') + '</span></div>' : '') +
                ((task.date_start || task.date_end)
                    ? '<div class="card-sub"><span>' + escapeHtml(t('taskDates')) + ': ' +
                      escapeHtml(fmtDateRange(task.date_start, task.date_end)) + '</span></div>' : '') +
                (task.description ? '<div class="card-sub"><span>' + escapeHtml(task.description) + '</span></div>' : '');
            const crew =
                (workers || '<p class="screen-message">' + escapeHtml(t('empty')) + '</p>') +
                '<div class="sheet__totals">' +
                '<div class="row-line"><span>' + escapeHtml(t('totalHours')) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(totalHours)) + '</span></div>' +
                '<div class="row-line"><span>' + escapeHtml(t('totalEarned')) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(fmtMoney(totalEarned)) + '</span></div>' +
                '</div>' +
                (canEnter
                    ? '<button class="btn btn--primary btn--block he-save" data-action="enter-hours" data-id="' + task.id + '">' +
                      escapeHtml(t('enterHours')) + '</button>'
                    : '');

            // Две темы (доска #73): кто работает и сколько — и сама работа. Что делается
            // со всей работой (завершить, изменить, удалить) — под ними.
            const html =
                '<div class="card-title sheet__title">' + escapeHtml(task.title) + '</div>' +
                topicHtml({ key: 'job.crew', icon: 'people', title: t('topicCrew'), open: true,
                    sum: escapeHtml(peopleCount((task.assignments || []).length) +
                        (summary ? ' · ' + fmtHoursUnit(totalHours) : '')),
                    body: crew }) +
                topicHtml({ key: 'job.job', icon: 'job', title: t('topicJob'),
                    sum: parts.join(' · ') || escapeHtml(statusLabel(task.status)), clip: true, body: about }) +
                '<div class="sheet__actions">' +
                (canEnter
                    ? '<button class="btn btn--ghost btn--block" data-action="finish-task" data-id="' + task.id + '">' +
                      escapeHtml(t('finishTask')) + '</button>'
                    : '') +
                (task.status === 'done'
                    ? '<button class="btn btn--ghost btn--block" data-action="reopen-task" data-id="' + task.id + '">' +
                      escapeHtml(t('reopenTask')) + '</button>'
                    : '') +
                '<button class="btn btn--ghost btn--block" data-action="edit-task" data-id="' + task.id + '">' +
                escapeHtml(t('editTask')) + '</button>' +
                deleteTaskButtonHtml(task) +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>' +
                '</div>';
            sheet.innerHTML = html;
        } catch (err) {
            sheet.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>';
        }
    }

    // Доска #65: удалить можно работу, в которой нет ни одной записи часов (решает сервер).
    function deleteTaskButtonHtml(task) {
        return task.has_hours === false
            ? '<button type="button" class="btn btn--danger btn--block" data-action="delete-task" data-id="' +
              task.id + '" data-testid="task-delete">' + escapeHtml(t('taskDelete')) + '</button>'
            : '';
    }

    // Часы по этой работе, ещё не отправленные из этого телефона (кем бы ни записаны).
    function hoursWaitingFor(taskId) {
        return outboxAll().some((x) => !x.error && !x.note && x.body.task_id === taskId);
    }

    // Окно Telegram принимает не больше 256 знаков, поэтому длинные названия обрезаются.
    function taskDeleteAsk(task) {
        const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
        const fields = (task.locations || []).map((l) => l.name).join(', ');
        const people = (task.assignments || []).length;
        return [t('taskDeleteConfirm', { job: cut(task.title, 60) }),
            fields ? t('taskDeleteField', { field: cut(fields, 80) }) : '',
            people ? t('taskDeletePeople', { n: peopleCount(people) }) : t('taskDeleteNobody')
        ].filter(Boolean).join('\n').slice(0, 256);
    }

    async function deleteTask(taskId, btn) {
        if (hoursWaitingFor(taskId)) {
            toast(t('taskDeleteUnsent'), 'error');
            return;
        }
        const view = state.view;
        const inSheet = !!btn.closest('#sheetRoot');
        // Ушли с этой работы, пока ждали ответа, — экран под руками не меняем.
        const here = () => state.view === view && btn.isConnected;
        btn.disabled = true;
        try {
            const task = await api.readTask(taskId); // вопрос — о том, что в работе сейчас
            if (!here()) return;
            if (task.has_hours) {
                toast(t('taskDeleteHasHours'), 'error');
                await showTaskAgain(taskId, inSheet);
                return;
            }
            if (!(await askConfirm(taskDeleteAsk(task))) || !here()) return;
            if (hoursWaitingFor(taskId)) {
                toast(t('taskDeleteUnsent'), 'error');
                return;
            }
            await api.deleteTask(taskId, task.delete_seen);
            toast(t('taskDeleted'), 'success');
            state.tasks = null;
            if (here()) await leaveDeletedTask();
        } catch (err) {
            toast(err.message, 'error');
            if (!here()) return;
            if (err.status === 404) await leaveDeletedTask();       // удалили с другого телефона
            else if (err.status === 409) await showTaskAgain(taskId, inSheet);
        } finally {
            btn.disabled = false;
        }
    }

    async function showTaskAgain(taskId, inSheet) {
        if (inSheet) await openTaskSheet(taskId);
        else await openMatrix(taskId);
    }

    async function leaveDeletedTask() {
        if (state.view === 'matrix') return navBack();
        closeSheet();
        if (state.view === 'tasks') return loadTasks();
        if (state.view === 'manager-dash') return loadManagerDash();
        return goBackHome();
    }

    function finishTask(taskId) {
        openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('finishTask')) + '</div>' +
            '<p class="screen-message">' + escapeHtml(t('finishConfirm')) + '</p>' +
            '<div class="sheet__actions">' +
            '<button class="btn btn--primary btn--block" data-action="finish-task-yes" data-id="' + taskId + '">' +
            escapeHtml(t('finish')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) + '</button>' +
            '</div>');
    }

    async function doFinishTask(taskId) {
        try {
            await api.updateTask(taskId, { status: 'done' });
            toast(t('taskFinished'), 'success');
            closeSheet();
            state.tasks = null;
            if (state.view === 'manager-dash') loadManagerDash();
            else if (state.view === 'tasks') loadTasks();
            else goBackHome();
        } catch (err) {
            closeSheet();
            toast(err.message, 'error');
        }
    }

    async function reopenTask(taskId, btn) {
        btn.disabled = true;
        try {
            await api.updateTask(taskId, { status: 'active' });
            toast(t('taskReopened'), 'success');
            closeSheet();
            state.tasks = null;
            if (state.view === 'matrix') await openMatrix(taskId);
            else if (state.view === 'tasks') await loadTasks();
        } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
        }
    }

    async function editTaskSheet(taskId) {
        const task = state.detailTask;
        if (!task || task.id !== taskId) return;
        const sheet = openSheet(
            '<form id="taskEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskTitle')) + '</span>' +
            '<input type="text" id="teTitle" value="' + escapeHtml(task.title) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDescr')) + '</span>' +
            '<textarea id="teDescr" rows="2">' + escapeHtml(task.description || '') + '</textarea></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskClient')) + '</span>' +
            '<select id="teClient" disabled></select></label>' +
            '<p class="muted" id="teClientNote" hidden>' + escapeHtml(t('taskClientMoves')) + '</p>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('taskLocations')) + '</span>' +
            '<div class="chip-row" id="teLocations"></div></div>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDateStart')) + '</span>' +
            '<input type="date" id="teStart" value="' + escapeHtml(task.date_start || '') + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDateEnd')) + '</span>' +
            '<input type="date" id="teEnd" value="' + escapeHtml(task.date_end || '') + '"></label>' +
            '<p class="form-error" id="teError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            sheetExitHtml() +
            '</form>');
        const errEl = sheet.querySelector('#teError');
        const select = sheet.querySelector('#teClient');
        const box = sheet.querySelector('#teLocations');
        const chosen = new Set((task.locations || []).map((l) => l.id));
        // Поля отправляем только когда список показан: иначе сохранение их бы стёрло.
        let shownFor = null;
        const showLocations = async () => {
            const clientId = parseInt(select.value, 10);
            shownFor = null;
            box.innerHTML = '';
            try {
                const locations = await api.request('/clients/' + entry_id(clientId) + '/locations');
                if (parseInt(select.value, 10) !== clientId) return;
                box.innerHTML = locations.length
                    ? locations.map((l) => chipHtml('te-location', l.id, l.name, chosen.has(l.id))).join('')
                    : '<p class="muted">' + escapeHtml(t('noLocations')) + '</p>';
                shownFor = clientId;
            } catch (err) {
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        };
        select.addEventListener('change', () => {
            sheet.querySelector('#teClientNote').hidden =
                parseInt(select.value, 10) === task.client_id;
            showLocations();
        });
        sheet.querySelector('#taskEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            errEl.hidden = true;
            const submit = ev.target.querySelector('[type="submit"]');
            submit.disabled = true;
            const body = {
                title: sheet.querySelector('#teTitle').value.trim(),
                description: sheet.querySelector('#teDescr').value.trim() || null,
                date_start: sheet.querySelector('#teStart').value || null,
                date_end: sheet.querySelector('#teEnd').value || null
            };
            // Заказчика отправляем и пока его поля не загрузились (или не загрузятся).
            const clientId = select.disabled ? null : parseInt(select.value, 10);
            if (clientId) body.client_id = clientId;
            if (clientId && shownFor === clientId) {
                body.location_ids = Array.from(box.querySelectorAll('.chip--on'))
                    .map((c) => parseInt(c.getAttribute('data-id'), 10));
            }
            try {
                await api.updateTask(task.id, body);
                toast(t('saved'), 'success');
                closeSheet();
                state.tasks = null;
                if (state.view === 'matrix') await openMatrix(task.id);
                else await openTaskSheet(task.id);
            } catch (err) {
                submit.disabled = false;
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
        try {
            // Вместе с неактивными: заказчик этого задания мог быть отключён.
            const clients = await api.request('/clients?include_inactive=true');
            select.innerHTML = clients
                .filter((c) => c.is_active || c.id === task.client_id)
                .map((c) => '<option value="' + c.id + '"' + (c.id === task.client_id ? ' selected' : '') +
                    '>' + escapeHtml(c.name) + '</option>').join('');
            select.disabled = false;
            await showLocations();
        } catch (err) {
            errEl.textContent = err.message;
            errEl.hidden = false;
        }
    }

