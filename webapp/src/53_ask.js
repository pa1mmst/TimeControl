    /* ========================================================
     * 12b. Доска #52: «Работу закончили?» — после записи часов (шторка) и на
     *      «Сегодня» о работах, где два дня никого не было (карточки). Само ничего
     *      не закрывается. О записанной работе спрашивать ли, решает сервер
     *      (/day/ask-finished); здесь — когда спросить.
     * ======================================================== */
    const askPending = new Map(); // «работа|день» -> записано, ещё не спрошено
    let askFrom = null;           // экран, на котором записывают: пока на нём, не перебиваем
    let askComing = null;         // идущий вопрос с вкладки: шторка задания ждёт его (navBack)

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
        if (!askFrom && askPending.size && MANAGER_TABS.indexOf(name) !== -1) {
            askComing = new Promise((resolve) => setTimeout(() => askFlush().finally(resolve), 0));
        }
    }

    // Ответ на отправку пришёл: остались на экране, с которого нажали (from), — спрашиваем,
    // когда заполнены jobs(); уже открыли вкладку — сейчас.
    function askAfterSave(from, jobs) {
        if (state.view === from) askIfFilled(jobs());
        // На другом экране ввода не перебиваем: спросим на следующей вкладке.
        else if (MANAGER_TABS.indexOf(state.view) !== -1) askFlush();
    }

    // Забрать записанное и узнать, о каких работах спросить.
    async function askTake() {
        const taken = Array.from(askPending.values()).filter((x) => x.on === todayIso());
        askPending.clear();
        let jobs = [];
        if (taken.length) {
            try {
                jobs = (await api.dayAskFinished(
                    taken.map((x) => ({ task_id: x.task_id, work_date: x.work_date })))).jobs;
            } catch (err) { /* без связи не спрашиваем: спросит «Сегодня» через два дня */ }
        }
        return { taken: taken, jobs: jobs };
    }

    // У кого часов нет, кроме тех, чьи ещё ждут отправки из телефона (доска #61).
    function askMissing(j) {
        if (!j.missing) return [];
        const sent = pendingFor(j.missing.date, j.task_id);
        return j.missing.people.filter((p) => !sent.some((op) =>
            (op.kind === 'job' ? p.user_id in op.body.seen : op.body.user_id === p.user_id)));
    }

    // Показать вопрос там, где спросили (view), или на вкладке. Открыта другая шторка или
    // экран — не перебиваем: записанное ждёт следующей вкладки.
    function askShow(ask, view, under) {
        if (!ask.jobs.length) return false;
        // Под «загрузкой» шторку закроет открывающийся экран — тоже ждём.
        if (state.view !== 'loading' && !$('#sheetRoot').innerHTML &&
                (state.view === view || MANAGER_TABS.indexOf(state.view) !== -1)) {
            openAskSheet(ask.jobs, under);
            return true;
        }
        ask.taken.forEach((x) => askPending.set(x.task_id + '|' + x.work_date, x));
        askFrom = null;
        return false;
    }

    // Один вопрос обо всём записанном.
    async function askFlush() {
        const view = state.view;
        askShow(await askTake(), view);
    }

    // Одна работа — две кнопки; несколько — галочками, какие закончили.
    // under — шторка, вместо которой спросили: вернётся, если ничего не завершили.
    function openAskSheet(jobs, under) {
        let finished = false;
        let stale = false; // ответ записался не весь: экран под шторкой перечитать
        const closed = () => {
            const view = state.view;
            setTimeout(() => {
                if (state.view !== view) return;
                if (stale) refreshShown();
                else if (under && !finished && !$('#sheetRoot').innerHTML) under();
            }, 0);
        };
        const many = jobs.length > 1;
        const field = (j) => dayPlace(j) !== j.title;
        // Поле — главное, что отличает работы дня (доска #57); без поля — название.
        const name = (j) => escapeHtml(dayPlace(j));
        const sub = (j) => escapeHtml(field(j) ? [j.title, j.client_name].filter(Boolean).join(' · ') : dayWhere(j));
        const title = jobs.every(field) ? (many ? t('askTitleFields') : t('askTitleField'))
            : (many ? t('askTitleMany') : t('askTitle'));
        const picked = new Set();
        const ids = jobs.map((j) => j.task_id);
        // «Часы уже записаны» — только когда они есть у всех назначенных (доска #61).
        const late = jobs.filter((j) => askMissing(j).length);
        const lateDay = late.map((j) => j.missing.date).sort().pop();
        const noHours = (j) => {
            const names = askMissing(j).map((p) => p.name).join(', ');
            if (!names) return '';
            return '<span class="warn-text" data-testid="ask-missing">' + escapeHtml(j.missing.date === todayIso()
                ? t('askNoHours', { names: names })
                : t('askNoHoursDay', { names: names, d: fmtDateHuman(j.missing.date) })) + '</span>';
        };
        const saved = late.length ? (many ? t('askNotAllMany') : t('askNotAll'))
            : many ? t('askSavedMany') : t('askSaved');
        const yesText = () => (many && picked.size ? t('askYesN', { n: picked.size }) : t('askYes'));
        const row = (j) => '<button type="button" class="day-check" role="checkbox" aria-checked="false" ' +
            'data-testid="ask-tick" data-ask-tick="' + j.task_id + '">' +
            '<span class="day-box" aria-hidden="true"></span>' +
            jobMark(j.title) + '<span class="day-row__who"><b>' + name(j) + '</b>' +
            (sub(j) ? '<span>' + sub(j) + '</span>' : '') + noHours(j) + '</span></button>';
        const sheet = openSheet(
            '<div data-testid="ask-sheet">' +
            '<h3 class="sheet__title">' + escapeHtml(title) + '</h3>' +
            (many ? '' : '<p class="with-mark">' + jobMark(jobs[0].title) + '<span><b>' + name(jobs[0]) + '</b>' +
                (sub(jobs[0]) ? ' · ' + sub(jobs[0]) : '') + '</span></p>') +
            '<p class="muted">' + escapeHtml(saved) + '</p>' +
            (many || !late.length ? '' : '<p>' + noHours(jobs[0]) + '</p>') +
            (many ? '<div class="day-checks">' + jobs.map(row).join('') + '</div>' : '') +
            '<div class="sheet__actions">' +
            (late.length ? '<button type="button" class="btn btn--primary btn--block btn--big" data-ask-write ' +
                'data-testid="ask-write">' + escapeHtml(t('enterHours')) + '</button>' : '') +
            '<button type="button" class="btn ' + (late.length ? 'btn--outline' : 'btn--primary') +
            ' btn--block btn--big" data-ask="yes" ' +
            'data-testid="ask-yes"' + (many ? ' disabled' : '') + '>' + escapeHtml(yesText()) + '</button>' +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-ask="no" ' +
            'data-testid="ask-no">' + escapeHtml(many ? t('askNoAll') : t('askNo')) + '</button>' +
            '</div></div>', closed);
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
            if (ev.target.closest('[data-ask-write]')) {
                dayRun(async () => {
                    // С экрана задания «Сегодня» могло быть не загружено или устареть.
                    try { await dayRefresh(); } catch (err) { if (!state.day || isOld(state.dayAt)) throw err; }
                    if (!sheet.isConnected) return;
                    finished = true; // шторка задания под вопросом не нужна: идём записывать
                    closeSheet();
                    await openDayOn(lateDay);
                });
                return;
            }
            const b = ev.target.closest('[data-ask]');
            if (!b) return;
            const done = b.getAttribute('data-ask') === 'no' ? [] : many ? Array.from(picked) : ids;
            const buttons = Array.from(sheet.querySelectorAll('button')).filter((x) => !x.disabled);
            dayRun(async () => {
                buttons.forEach((x) => { x.disabled = true; });
                finished = done.length > 0;
                try {
                    await askAnswer(done, ids.filter((id) => done.indexOf(id) === -1));
                } catch (err) {
                    finished = false;
                    stale = done.length > 0; // часть работ могла завершиться
                    buttons.forEach((x) => { x.disabled = false; });
                    if (stale && !sheet.isConnected) refreshShown();
                    throw err;
                }
                stale = false;
                // Пока ждали, шторку могли закрыть и открыть другую — чужую не закрываем.
                if (sheet.isConnected) closeSheet();
                await refreshShown();
            });
        });
    }

    // Завершённую работу «Сегодня» больше не предлагает — сразу, не дожидаясь перечитывания:
    // за это время успевают нажать «Готово» (доска #61).
    function dayDropJob(taskId) {
        const d = state.day;
        if (!d) return;
        [[d, 'open_jobs'], [d, 'quiet_jobs'], [d.again, 'jobs']].forEach(([box, key]) => {
            box[key] = box[key].filter((j) => j.task_id !== taskId);
        });
        // Карточки дней остаются, но уже «Работа закончена» (доска #71).
        [d.today, d.yesterday, d.last_day].forEach((day) => {
            ((day && day.jobs) || []).forEach((j) => { if (j.task_id === taskId) j.done = true; });
        });
    }

    // «Да» завершает работу, о неотмеченных записывается «ещё продолжим».
    async function askAnswer(done, keep) {
        try {
            for (const id of done) {
                await api.updateTask(id, { status: 'done' });
                dayDropJob(id);
            }
            if (keep.length) await api.dayKeepOpen(keep);
        } finally { state.tasks = null; }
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
                '<p class="with-mark">' + jobMark(j.title) + '<span>' +
                escapeHtml(t('askQuiet', { job: job, days: daysCount(j.quiet_days) })) + '</span></p>' +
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

