    /* ========================================================
     * 10. Список заданий (вкладка руководителя)
     * ======================================================== */
    const DONE_PAGE = 30;   // «Завершённые» показываем порциями (доска #65)
    let doneTimer = null;

    async function loadTasks() {
        showScreen('tasks');
        // v5 §3.2: сегменты Активные | Завершённые
        if (!state.tasksSeg) state.tasksSeg = 'active';
        document.querySelectorAll('#tasksSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active',
                b.getAttribute('data-tasks-seg') === state.tasksSeg);
        });
        if (state.tasksSeg === 'done') return loadDone();
        syncSearch('tasksSearch', 0, '');
        try {
            const tasks = await api.getTasks();
            if (state.tasksSeg !== 'active') return;
            state.tasks = tasks;
            renderTasks();
        } catch (err) {
            if (state.tasksSeg !== 'active') return;
            setList('tasksList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    // Ответ, пришедший после нового набора в поиске или смены сегмента, отбрасывается.
    // typing — позвал поиск: до ответа на экране остаётся то, что было (иначе поле поиска
    // пропадало бы из-под пальцев, пока в нём стирают).
    async function loadDone(typing) {
        const token = state.doneToken = (state.doneToken || 0) + 1;
        const current = () => state.doneToken === token && state.tasksSeg === 'done';
        const query = state.doneQuery || '';
        // Под «Завершёнными» не остаются активные работы, пока идёт ответ; уже прочитанное
        // показываем сразу, только если оно про тот же поиск.
        if (!typing) {
            if (state.done && state.done.query === query) renderDone();
            else setList('tasksList', '<p class="screen-message">' + escapeHtml(t('loading')) + '</p>');
        }
        try {
            const done = await api.finishedTasks(query, state.doneLimit || DONE_PAGE);
            if (!current()) return;
            state.done = Object.assign(done, { query: query });
            renderDone();
            if (state.donePlace !== null && state.donePlace !== undefined && state.view === 'tasks') {
                window.scrollTo(0, state.donePlace); // вернулись из работы — на то же место
                state.donePlace = null;
            }
        } catch (err) {
            if (!current()) return;
            setList('tasksList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function searchDone(value) {
        state.doneQuery = value;
        state.doneLimit = DONE_PAGE;
        state.donePlace = null;
        state.doneToken = (state.doneToken || 0) + 1; // идущий ответ уже не про это
        clearTimeout(doneTimer);
        doneTimer = setTimeout(() => {
            if (state.view === 'tasks' && state.tasksSeg === 'done') loadDone(true);
        }, 300);
    }

    async function showMoreDone(btn) {
        btn.disabled = true;
        const before = state.doneLimit || DONE_PAGE;
        state.doneLimit = before + DONE_PAGE;
        const token = state.doneToken = (state.doneToken || 0) + 1;
        const query = state.doneQuery || '';
        try {
            const done = await api.finishedTasks(query, state.doneLimit);
            if (state.doneToken !== token || state.tasksSeg !== 'done') return;
            state.done = Object.assign(done, { query: query });
            renderDone();
        } catch (err) {
            if (state.doneToken !== token) return;
            state.doneLimit = before;
            btn.disabled = false;
            if (err.status) toast(err.message, 'error');
        }
    }

    function assignButtonHtml(cls) {
        return '<button type="button" class="btn btn--primary' + cls + '" data-action="day-assign">' +
            escapeHtml(t('dayAssign')) + '</button>';
    }

    function noTasksHtml() {
        return '<div class="empty"><div class="empty__text">' + escapeHtml(t('tasksNone')) + '</div>' +
            assignButtonHtml('') + '</div>';
    }

    function renderDone() {
        const done = state.done;
        if (!done) return;
        const query = (state.doneQuery || '').trim();
        syncSearch('tasksSearch', done.total, state.doneQuery || '');
        if (!done.items.length) {
            setList('tasksList', query
                ? '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>' : noTasksHtml());
            return;
        }
        setList('tasksList', (query ? '' : assignButtonHtml(' btn--block tasks-new')) +
            done.items.map(doneCardHtml).join('') +
            (done.total > done.items.length
                ? '<button type="button" class="btn btn--outline btn--block" data-action="tasks-more" ' +
                  'data-testid="tasks-more">' + escapeHtml(t('tasksMore')) + '</button>' : ''));
    }

    function renderTasks() {
        if (state.tasksSeg === 'done') return renderDone();
        const tasks = sortTasksByTitle((state.tasks || []).filter((tk) => tk.status === 'active'));
        if (!tasks.length) {
            setList('tasksList', noTasksHtml());
            return;
        }
        setList('tasksList', assignButtonHtml(' btn--block tasks-new') + tasks.map((tk) =>
            taskCardHtml(tk, { canEnter: true, hideStatus: true })).join(''));
    }
