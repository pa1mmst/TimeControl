    /* ========================================================
     * 12b. Доска #52: «Работу закончили?» — после записи часов (шторка) и на
     *      «Сегодня» о работах, где два дня никого не было (карточки). Само ничего
     *      не закрывается. О записанной работе спрашивать ли, решает сервер
     *      (/day/ask-finished); здесь — когда спросить.
     * ======================================================== */
    const askPending = new Map(); // «работа|день» -> записано, ещё не спрошено
    let askFrom = null;           // экран, на котором записывают: пока на нём, не перебиваем

    // Часы записаны и дошли до сервера. За вчера спрашиваем только о записанных впервые:
    // правка прошлого дня — не повод. Дни раньше вчера отсеивает сервер.
    function askNote(taskId, date, isNew) {
        if (date !== todayIso() && !isNew) return;
        askPending.set(taskId + '|' + date, { task_id: taskId, work_date: date, on: todayIso() });
        askFrom = state.view;
    }

    // Часы на этих работах есть у всех — спрашиваем, не дожидаясь ухода с экрана.
    function askIfFilled(jobs) {
        if (jobs.every((j) => j.people.every((p) => num(p.hours) > 0 || p.off))) askFlush();
    }

    // Зовёт showScreen: ушли с экрана записи и открыли вкладку — пора.
    function askOnScreen(name) {
        if (name === 'loading') return;
        if (name !== askFrom) askFrom = null;
        if (!askFrom && askPending.size && MANAGER_TABS.indexOf(name) !== -1) setTimeout(askFlush, 0);
    }

    // Забрать записанное и узнать, о каких работах спросить.
    async function askTake() {
        const jobs = Array.from(askPending.values()).filter((x) => x.on === todayIso());
        askPending.clear();
        if (!jobs.length) return [];
        try {
            return (await api.dayAskFinished(
                jobs.map((x) => ({ task_id: x.task_id, work_date: x.work_date })))).jobs;
        } catch (err) { return []; } // без связи не спрашиваем: спросит «Сегодня» через два дня
    }

    // Один вопрос обо всём записанном.
    async function askFlush() {
        const view = state.view;
        const jobs = await askTake();
        // Человек уже ушёл дальше или занят другой шторкой — не перебиваем.
        if (jobs.length && state.view === view && !$('#sheetRoot').innerHTML) openAskSheet(jobs);
    }

    // Одна работа — две кнопки; несколько — галочками, какие закончили.
    // under — шторка, вместо которой спросили: вернётся, если ничего не завершили.
    function openAskSheet(jobs, under) {
        let finished = false;
        const back = () => {
            const view = state.view;
            setTimeout(() => {
                if (!finished && state.view === view && !$('#sheetRoot').innerHTML) under();
            }, 0);
        };
        const many = jobs.length > 1;
        const picked = new Set();
        const ids = jobs.map((j) => j.task_id);
        const yesText = () => (many && picked.size ? t('askYesN', { n: picked.size }) : t('askYes'));
        const row = (j) => '<button type="button" class="day-check" role="checkbox" aria-checked="false" ' +
            'data-testid="ask-tick" data-ask-tick="' + j.task_id + '">' +
            '<span class="day-box" aria-hidden="true"></span>' +
            '<span class="day-row__who"><b>' + escapeHtml(j.title) + '</b>' +
            (dayWhere(j) ? '<span>' + escapeHtml(dayWhere(j)) + '</span>' : '') + '</span></button>';
        const sheet = openSheet(
            '<div data-testid="ask-sheet">' +
            '<h3 class="sheet__title">' + escapeHtml(many ? t('askTitleMany') : t('askTitle')) + '</h3>' +
            (many ? '' : '<p><b>' + escapeHtml(jobs[0].title) + '</b>' +
                (dayWhere(jobs[0]) ? ' · ' + escapeHtml(dayWhere(jobs[0])) : '') + '</p>') +
            '<p class="muted">' + escapeHtml(many ? t('askSavedMany') : t('askSaved')) + '</p>' +
            (many ? '<div class="day-checks">' + jobs.map(row).join('') + '</div>' : '') +
            '<div class="sheet__actions">' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-ask="yes" ' +
            'data-testid="ask-yes"' + (many ? ' disabled' : '') + '>' + escapeHtml(yesText()) + '</button>' +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-ask="no" ' +
            'data-testid="ask-no">' + escapeHtml(many ? t('askNoAll') : t('askNo')) + '</button>' +
            '</div></div>', under ? back : null);
        sheet.addEventListener('click', (ev) => {
            const tick = ev.target.closest('[data-ask-tick]');
            if (tick) {
                const id = parseInt(tick.getAttribute('data-ask-tick'), 10);
                if (picked.has(id)) picked.delete(id); else picked.add(id);
                const on = picked.has(id);
                tick.classList.toggle('is-on', on);
                tick.setAttribute('aria-checked', String(on));
                tick.querySelector('.day-box').textContent = on ? '✓' : '';
                const yes = sheet.querySelector('[data-ask="yes"]');
                yes.disabled = !picked.size;
                yes.textContent = yesText();
                return;
            }
            const b = ev.target.closest('[data-ask]');
            if (!b) return;
            const done = b.getAttribute('data-ask') === 'no' ? [] : many ? Array.from(picked) : ids;
            dayRun(async () => {
                await askAnswer(done, ids.filter((id) => done.indexOf(id) === -1));
                finished = done.length > 0;
                closeSheet();
                await refreshShown();
            });
        });
    }

    // «Да» завершает работу, о неотмеченных записывается «ещё продолжим».
    async function askAnswer(done, keep) {
        for (const id of done) await api.updateTask(id, { status: 'done' });
        if (keep.length) await api.dayKeepOpen(keep);
        state.tasks = null;
        if (done.length) toast(t('taskFinished'), 'success');
    }

    // «Сегодня»: работы, где никого не было. Ждёт отправки что-то по работе — не спрашиваем.
    function askCardsHtml(d) {
        const waiting = new Set(outboxWaiting().map((op) => op.body.task_id));
        return (d.quiet_jobs || []).filter((j) => !waiting.has(j.task_id)).map((j) => {
            const job = [j.title, dayWhere(j)].filter(Boolean).join(', ');
            const button = (cls, action, key) => '<button type="button" class="btn btn--block btn--big ' +
                cls + '" data-action="' + action + '" data-task="' + j.task_id + '" data-testid="' +
                action + '">' + escapeHtml(key) + '</button>';
            return '<div class="card ask-card" data-testid="ask-card" data-task="' + j.task_id + '">' +
                '<p>' + escapeHtml(t('askQuiet', { job: job, days: daysCount(j.quiet_days) })) + '</p>' +
                button('btn--primary', 'day-close-yes', t('askYes')) +
                button('btn--outline', 'day-close-no', t('askNo')) + '</div>';
        }).join('');
    }

    // Ответ на карточке.
    function askClose(taskId, finished) {
        return dayRun(async () => {
            await askAnswer(finished ? [taskId] : [], finished ? [] : [taskId]);
            await dayRefresh();
            dayRerender();
        });
    }

