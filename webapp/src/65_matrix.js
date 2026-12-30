    /* ========================================================
     * 19e. ЭКРАН ЗАДАНИЯ «Часы по дням» (руководитель)
     * ======================================================== */
    const MATRIX_DAYS = 31; // сколько дней сразу; раньше — кнопкой (доска #50)

    // Как далеко от последнего дня стояла таблица: вернуться туда после правки ячейки.
    function saveMatrixPlace() {
        const wrap = document.querySelector('#matrixBody .matrix-wrap');
        if (wrap && state.matrixView) state.matrixView.fromEnd = wrap.scrollWidth - wrap.scrollLeft;
    }

    function showEarlierDays() {
        if (!state.matrixView || !state.matrixData) return;
        saveMatrixPlace();
        state.matrixView.days += MATRIX_DAYS;
        renderMatrix(state.matrixData.m, state.matrixData.task);
    }

    // Экран открывается у любого задания: без людей и ещё не начатое тоже можно
    // изменить и завершить (доска #45).
    async function openMatrix(taskId) {
        state.matrixTaskId = taskId;
        if (!state.matrixView || state.matrixView.id !== taskId) {
            state.matrixView = { id: taskId, days: MATRIX_DAYS, fromEnd: 0 };
        }
        const body = $('#matrixBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        $('#matrixTitle').textContent = '';
        showScreen('matrix');
        try {
            const [m, task] = await Promise.all([
                api.taskMatrix(taskId), api.request('/tasks/' + entry_id(taskId))
            ]);
            if (state.matrixTaskId !== taskId) return; // уже открыли другое задание
            state.detailTask = task;
            state.matrixData = { m: m, task: task };
            renderMatrix(m, task);
        } catch (err) {
            body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    function renderMatrix(m, task) {
        const body = $('#matrixBody');
        const view = state.matrixView;
        const dates = m.dates.slice(-view.days); // последние дни: их и смотрят
        const until = m.hours_until;
        const where = [(m.location_names || []).join(', '), m.client_name]
            .filter(Boolean).join(' · ');
        let table;
        if (m.rows.length && dates.length) {
            const head = '<tr><th></th>' + dates.map((d) =>
                '<th>' + escapeHtml(fmtDateHuman(d)) + '</th>').join('') + '</tr>';
            const rows = m.rows.map((r) =>
                '<tr><th>' + escapeHtml(r.name) + '</th>' +
                dates.map((d) => {
                    const v = r.cells[d];
                    const empty = v === null || v === undefined;
                    // Записанное поправить можно всегда, новое — пока принимаются часы.
                    const tap = !empty || (r.assigned && until && d <= until &&
                        (r.active || (r.left_on && d <= r.left_on)))
                        ? ' matrix-cell--tap" data-mx-user="' + r.user_id + '" data-mx-date="' + d
                        : '';
                    return empty
                        ? '<td class="matrix-cell matrix-cell--empty' + tap + '">·</td>'
                        : '<td class="matrix-cell' + tap + '">' + escapeHtml(fmtHoursNum(v)) + '</td>';
                }).join('') + '</tr>').join('');
            table = (dates.length < m.dates.length
                ? '<button type="button" class="btn btn--ghost btn-small" data-action="mx-earlier">' +
                  escapeHtml(t('matrixEarlier')) + '</button>' : '') +
                '<div class="matrix-wrap"><table class="matrix">' +
                '<thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>';
        } else {
            table = '<div class="empty"><div class="empty__text">' +
                escapeHtml(m.rows.length ? t('matrixNoDays') : t('matrixNoPeople')) + '</div></div>';
        }
        const done = task.status === 'done';
        const button = (cls, action, label, extra) => '<button class="btn btn--block ' + cls +
            '" data-action="' + action + '" data-id="' + task.id + '"' + (extra || '') + '>' +
            escapeHtml(t(label)) + '</button>';
        const canEnter = until && (task.assignments || []).length;
        // Название работы — в заголовке, с её цветом и рисунком; ниже не повторяется (доска #75).
        $('#matrixTitle').innerHTML = jobMark(m.title) + '<span>' + escapeHtml(m.title) + '</span>';
        body.innerHTML =
            (where ? '<div class="card-sub"><span>' + escapeHtml(where) + '</span></div>' : '') +
            (done ? '<p class="muted" data-testid="mx-done-note">' + escapeHtml(until
                ? t('taskDoneUntil', { d: fmtDateHuman(until) }) : t('taskDoneClosed')) + '</p>' : '') +
            table +
            '<div class="sheet__actions">' +
            (canEnter ? button('btn--primary he-save', 'mx-enter-hours', 'enterHours',
                done ? ' data-date="' + until + '"' : '') : '') +
            // Второй день на том же поле и добавить человека — отсюда же (доска #57).
            (!done && !(task.date_start > todayIso()) && !(task.date_end && task.date_end < todayIso())
                ? '<button class="btn btn--block btn--ghost" data-action="mx-people" data-id="' + task.id + '">' +
                  escapeHtml(t('taskPeopleToday')) + '</button>' : '') +
            (done ? button('btn--ghost', 'reopen-task', 'reopenTask') : '') +
            button('btn--ghost', 'edit-task', 'editTask') +
            (task.status === 'active' ? button('btn--ghost', 'mx-finish', 'finishTask') : '') +
            deleteTaskButtonHtml(task) +
            '</div>';
        const wrap = body.querySelector('.matrix-wrap');
        if (wrap) wrap.scrollLeft = wrap.scrollWidth - view.fromEnd;
    }

    // Завершение задания с экрана задания: подтверждение Telegram -> «Задания»
    function finishTaskFromScreen(taskId) {
        const msg = t('finishConfirm');
        const run = async (ok) => {
            if (!ok) return;
            try {
                await api.updateTask(taskId, { status: 'done' });
                toast(t('taskFinished'), 'success');
                state.tasks = null;
                await loadTasks();
            } catch (err) {
                toast(err.message, 'error');
            }
        };
        if (tg && typeof tg.showConfirm === 'function') tg.showConfirm(msg, run);
        else run(window.confirm(msg));
    }

