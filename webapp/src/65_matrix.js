    /* ========================================================
     * 19e. ЭКРАН ЗАДАНИЯ «Часы по дням» (руководитель)
     * ======================================================== */
    // Экран открывается у любого задания: без людей и ещё не начатое тоже можно
    // изменить и завершить (доска #45).
    async function openMatrix(taskId) {
        state.matrixTaskId = taskId;
        const body = $('#matrixBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        showScreen('matrix');
        try {
            const [m, task] = await Promise.all([
                api.taskMatrix(taskId), api.request('/tasks/' + entry_id(taskId))
            ]);
            if (state.matrixTaskId !== taskId) return; // уже открыли другое задание
            state.detailTask = task;
            const until = m.hours_until;
            const where = [(m.location_names || []).join(', '), m.client_name]
                .filter(Boolean).join(' · ');
            let table;
            if (m.rows.length && m.dates.length) {
                const head = '<tr><th></th>' + m.dates.map((d) =>
                    '<th>' + escapeHtml(fmtDateHuman(d)) + '</th>').join('') + '</tr>';
                const rows = m.rows.map((r) =>
                    '<tr><th>' + escapeHtml(r.name) + '</th>' +
                    m.dates.map((d) => {
                        const v = r.cells[d];
                        const empty = v === null || v === undefined;
                        // Записанное поправить можно всегда, новое — пока принимаются часы.
                        const tap = !empty || (r.assigned && until && d <= until &&
                            (r.active || (r.left_on && d <= r.left_on)))
                            ? ' matrix-cell--tap" data-mx-user="' + r.user_id + '" data-mx-date="' + d
                            : '';
                        return empty
                            ? '<td class="matrix-cell matrix-cell--empty' + tap + '">·</td>'
                            : '<td class="matrix-cell' + tap + '">' + escapeHtml(fmtHours(v)) + '</td>';
                    }).join('') + '</tr>').join('');
                table = '<div class="matrix-wrap"><table class="matrix">' +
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
            body.innerHTML =
                '<p class="muted my-hours">' + escapeHtml(m.title) + '</p>' +
                (where ? '<p class="muted">' + escapeHtml(where) + '</p>' : '') +
                (done ? '<p class="muted" data-testid="mx-done-note">' + escapeHtml(until
                    ? t('taskDoneUntil', { d: fmtDateHuman(until) }) : t('taskDoneClosed')) + '</p>' : '') +
                table +
                '<div class="sheet__actions">' +
                (canEnter ? button('btn--primary he-save', 'mx-enter-hours', 'enterHours',
                    done ? ' data-date="' + until + '"' : '') : '') +
                (done ? button('btn--ghost', 'reopen-task', 'reopenTask') : '') +
                button('btn--ghost', 'edit-task', 'editTask') +
                (task.status === 'active' ? button('btn--ghost', 'mx-finish', 'finishTask') : '') +
                '</div>';
        } catch (err) {
            body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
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

