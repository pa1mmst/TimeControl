    /* ========================================================
     * 19d. «СЕГОДНЯ» РУКОВОДИТЕЛЯ (доска #16): день целиком.
     * Первой весь день — «Назначить работу» (55_new_task.js, доска #67); вчерашнюю работу
     * продолжают «Сегодня туда же».
     * Полей за день бывает несколько (доска #57). Вечером — «Записать часы»: на одном
     * поле всем по N ч одной кнопкой, на нескольких — окошком (64a_day_window.js);
     * у кого иначе — нажать на человека. Ниже — забытые часы (доска #61), за ними «Вчера»:
     * все работы этого дня, по карточке на каждую (доска #71); не работали вчера — последний
     * рабочий день.
     * API: /api/day (app/routers/day.py).
     * ======================================================== */
    function sortTasksByTitle(tasks) {
        return (tasks || []).slice().sort((x, y) =>
            String(x.title).localeCompare(String(y.title), 'ru'));
    }

    // Форма слова при числе по правилам языка: one, few или many.
    function pluralForm(n) {
        try { return new Intl.PluralRules(localeTag()).select(n); } catch (e) { return 'many'; }
    }

    // «2 дня», «5 дней».
    function daysCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('daysOne', { n: n });
        if (form === 'few') return t('daysFew', { n: n });
        return t('daysMany', { n: n });
    }

    // «1 человек», «3 человека», «5 человек» — по правилам языка.
    function peopleCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('peopleOne', { n: n });
        if (form === 'few') return t('peopleFew', { n: n });
        return t('peopleMany', { n: n });
    }

    // «1 поле», «3 поля», «5 полей».
    function fieldsCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('fieldsOne', { n: n });
        if (form === 'few') return t('fieldsFew', { n: n });
        return t('fieldsMany', { n: n });
    }

    // «1 работа», «2 работы», «5 работ».
    function jobsCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('jobsOne', { n: n });
        if (form === 'few') return t('jobsFew', { n: n });
        return t('jobsMany', { n: n });
    }

    // Число часов для кнопок: «7,5».
    function fmtNum(v) {
        return num(v).toLocaleString(localeTag(), { maximumFractionDigits: 2 });
    }

    function fmtDay(iso, weekday) {
        if (!iso) return '';
        try {
            return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(), {
                weekday: weekday, day: 'numeric', month: 'long'
            });
        } catch (e) { return iso; }
    }

    function dayWhere(job) {
        return [(job.location_names || []).join(', '), job.client_name]
            .filter(Boolean).join(' · ');
    }

    // Чем работа отличается от других в этот день: поле, а без него — название.
    function dayPlace(job) {
        return (job.location_names || []).join(', ') || job.title;
    }

    // «Сбор · Поле за рекой»; без поля — только название.
    function dayTitle(job) {
        return dayPlace(job) === job.title ? job.title : job.title + ' · ' + dayPlace(job);
    }

    // Обычное число часов на работе — то, что у большинства; остальные — исключения
    // (жёлтым). Нет явного большинства (все разные, поровну) — исключений нет.
    function dayUsual(job) {
        const cnt = {};
        (job.people || []).forEach((p) => {
            if (num(p.hours) > 0) cnt[num(p.hours)] = (cnt[num(p.hours)] || 0) + 1;
        });
        const keys = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
        if (!keys.length) return null;
        if (keys.length === 1) return num(keys[0]);
        if (cnt[keys[0]] < 2 || cnt[keys[0]] === cnt[keys[1]]) return null;
        return num(keys[0]);
    }

    function dayPill(hours, usual) {
        if (!(num(hours) > 0)) {
            return '<span class="pill pill--empty">' + escapeHtml(t('dayNoHours')) + '</span>';
        }
        const cls = usual === null || num(hours) === usual ? 'pill--ok' : 'pill--diff';
        return '<span class="pill ' + cls + '">' + escapeHtml(fmtHoursUnit(hours)) + '</span>';
    }

    // Доска #44: у этого человека ещё нет ставки — его часы запишутся по 0 €.
    // Отключённого в crew нет — смотрим и в людях на работах (доска #45).
    function dayNoRate(userId) {
        const d = state.day;
        if (!d) return false;
        const jobs = [d.today, d.yesterday, d.last_day, state.dayPast].flatMap((day) => (day && day.jobs) || []);
        return (d.crew || []).concat(...jobs.map((j) => j.people))
            .some((p) => p.user_id === userId && p.no_rate);
    }

    // Строка человека: нажатие — шторка его часов за этот день на этой работе.
    function dayRow(which, job, p, usual, sub) {
        return '<button type="button" class="day-row" data-testid="day-row" data-action="day-person" ' +
            'data-day="' + which + '" data-task="' + job.task_id + '" data-user="' + p.user_id + '">' +
            '<span class="day-row__who"><b>' + escapeHtml(p.name) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') +
            (dayNoRate(p.user_id) ? '<span class="warn-text">' + escapeHtml(t('rateNoneShort')) + '</span>' : '') +
            (p.pending ? '<span class="warn-text" data-testid="day-pending">' + escapeHtml(t('notSentMark')) + '</span>' : '') +
            '</span>' + dayPill(p.hours, usual) + '</button>';
    }

    // Работники (без руководителей) — их «все»; руководитель в списке, если он сегодня на работе.
    function dayWorkers(d) { return (d.crew || []).filter((c) => !c.is_manager); }

    // user_id -> его работы за день
    function dayJobsOf(day) {
        const m = {};
        (day.jobs || []).forEach((j) => (j.people || []).forEach((p) => {
            (m[p.user_id] = m[p.user_id] || []).push(j);
        }));
        return m;
    }

    // Под именем: сколько всего за день, если часы у человека на нескольких полях.
    function dayTotalSub(jobs, userId) {
        const rows = (jobs || []).flatMap((j) => j.people)
            .filter((p) => p.user_id === userId && num(p.hours) > 0);
        return rows.length < 2 ? ''
            : t('dayTotal', { h: fmtHoursUnit(rows.reduce((sum, p) => sum + num(p.hours), 0)) });
    }

    async function dayRefresh() {
        const open = state.dayPast; // открыт прошлый день — перечитываем и его
        const [day, past] = await Promise.all([api.day(), open ? api.day(open.date) : null]);
        if (past && state.dayPast === open) state.dayPast = past.today;
        state.day = day;
        state.dayAt = todayIso();
        return day;
    }

    async function loadManagerDash() {
        state.dayPast = null;
        cmdLoad();
        showScreen('loading');
        try {
            await dayRefresh();
            renderManagerDash();
        } catch (err) {
            // Без связи показываем то, что уже загружено сегодня: часы записать можно.
            if (state.day && !isOld(state.dayAt)) renderManagerDash();
            else renderError(err.message);
        }
    }

    // Загружено вчера и не обновилось — не под «Сегодня» (доска #46).
    function dayOldHtml() {
        return '<p class="screen-message" data-testid="day-old-data">' + escapeHtml(t('offlineOld')) + '</p>';
    }

    function renderManagerDash() {
        const d = state.day;
        const body = $('#managerDashBody');
        if (!d) { showScreen('manager-dash'); return; }
        if (isOld(state.dayAt)) {
            body.innerHTML = dayOldHtml();
            if (state.view !== 'manager-dash') showScreen('manager-dash');
            return;
        }
        state.dayPast = null;
        const td = dayOf('today');
        // «Назначить работу» — первой на экране и весь день одинаковая (доска #67). Не залита,
        // чтобы не спутать с «Записать часы».
        let h = '<button type="button" class="btn btn--outline btn--block btn--big day-top" data-action="day-assign" ' +
            'data-testid="day-assign">' + PLUS_ICON + escapeHtml(t('dayAssign')) + '</button>' +
            // Доска #82: объявление людям, каждому на языке его экрана.
            '<button type="button" class="btn btn--outline btn--block btn--big day-say" data-action="announce" ' +
            'data-testid="announce-open">' + MEGA_ICON + escapeHtml(t('annTitle')) + '</button>' + hintsHtml();
        let hoursBtn = '';
        if (!td.jobs.length) {
            h += '<div class="card day-empty" data-testid="day-empty">' +
                '<div class="day-empty__title">' + escapeHtml(t('dayEmptyTitle')) + '</div></div>';
        } else {
            const workers = dayWorkers(d);
            const jobsOf = dayJobsOf(td);
            const managersAtWork = (d.crew || []).filter((c) => c.is_manager && jobsOf[c.user_id]).length;
            const allHours = td.with_hours >= td.people_count;
            h += '<div class="day-sum" data-testid="day-summary">' +
                '<div><b data-testid="day-at-work">' +
                escapeHtml(t('dashOfTotal', { b: td.people_count, a: workers.length + managersAtWork })) +
                '</b><span>' + escapeHtml(t('dayAtWork')) + '</span></div>' +
                '<div><b data-testid="day-hours-total">' +
                escapeHtml(td.with_hours ? fmtHoursUnit(td.hours_total) : '—') + '</b><span>' +
                // Все «не работали» и это ещё не отправлено: записывать нечего.
                escapeHtml(!td.people_count ? t('dayNoHours') : allHours ? t('dayHoursWritten')
                    : t('dayHoursWrittenOf', { b: td.with_hours, a: td.people_count })) +
                '</span></div></div>';
            h += td.jobs.map((j) => dayTodayJobHtml(td, j, jobsOf)).join('');
            h += dayOffHtml(workers.filter((w) => !jobsOf[w.user_id]));
            hoursBtn = '<button type="button" class="btn btn--block btn--big ' + (allHours ? 'btn--ghost' : 'btn--primary') +
                '" data-action="day-hours" data-testid="day-hours">' + CLOCK_ICON +
                escapeHtml(allHours ? t('dayChangeHours') : t('dayWriteHours')) + '</button>';
            // Все часы записаны — кнопка больше не ждёт внизу экрана.
            if (allHours) { h += hoursBtn; hoursBtn = ''; }
        }
        // Порядок всегда один: сегодня, забытые часы, вчера, вопросы о пустых работах.
        // Забытые часы — выше «Вчера»: по ним ещё не заплачено, а вчерашних работ бывает много.
        h += dayLateHtml();
        h += dayPastHtml(d);
        h += askCardsHtml(d);
        // Последней: прилипает над вкладками и видна, пока листают (доска #74).
        if (hoursBtn) h += '<div class="day-sticky">' + hoursBtn + '</div>';
        body.innerHTML = h;
        if (state.view !== 'manager-dash') showScreen('manager-dash');
        toastMove(); // экран был уже открыт, а кнопка внизу появилась только что
    }

    const FOLD_PEOPLE = 10; // единственная работа дня, где людей не больше, раскрыта сразу
    const OFF_SHOWN = 4;    // столько «не на работе» видно без нажатия

    function dayFoldOpen(day) {
        return day.jobs.length === 1 && day.jobs[0].people.length <= FOLD_PEOPLE;
    }

    // Работа одной строкой (доска #74): что, где, сколько людей и часов. Людей бывает 30,
    // а работ за день 8 — имена открываются нажатием.
    // Предупреждения о людях — и у свёрнутой: иначе о них не узнать.
    function dayJobFold(day, which, job, o) {
        const usual = dayUsual(job);
        const noRate = job.people.filter((p) => dayNoRate(p.user_id)).map((p) => p.name);
        const warn = [job.people.some((p) => p.pending) ? t('notSentMark') : '',
            noRate.length ? t('rateNoneShort') + ': ' + (noRate.length > 3 ? peopleCount(noRate.length)
                : noRate.join(', ')) : ''].filter(Boolean);
        return foldHtml({
            key: 'day.' + day.date + '.' + job.task_id, open: dayFoldOpen(day), attrs: o.attrs, under: o.under,
            job: job.title,
            head: '<span class="fold__title">' + escapeHtml(job.title) + '</span>' +
                (dayWhere(job) ? '<span class="fold__where">' + escapeHtml(dayWhere(job)) + '</span>' : '') +
                '<span class="fold__sum" data-testid="day-job-sum">' + escapeHtml(o.sum) + '</span>' +
                warn.map((w) => '<span class="fold__warn" data-testid="day-job-warn">' + escapeHtml(w) + '</span>').join(''),
            body: '<div class="day-rows">' + job.people.map((p) =>
                dayRow(which, job, p, usual, o.sub ? o.sub(p) : '')).join('') + '</div>' + (o.after || '')
        });
    }

    function dayTodayJobHtml(day, job, jobsOf) {
        // «Не работал(а)», пока не отправлено, ещё в списке, но часов от него не ждут.
        const here = job.people.filter((p) => !p.off);
        const n = here.length;
        const written = here.filter((p) => num(p.hours) > 0).length;
        const hours = here.reduce((sum, p) => sum + num(p.hours), 0);
        // Завершённую работу сервер людьми не меняет.
        const open = !!dayFindJob(job.task_id);
        return dayJobFold(day, 'today', job, {
            attrs: 'data-testid="day-job" data-job="' + job.task_id + '"',
            sum: [peopleCount(n), !written ? t('dayNoHours')
                : written < n ? t('dayHoursWrittenOf', { b: written, a: n }) : fmtHoursUnit(hours)].join(' · '),
            sub: (p) => dayTotalSub(jobsOf[p.user_id], p.user_id),
            under: open ? '' : dayClosedHtml(job),
            after: open ? '<button type="button" class="day-link" data-action="day-people" data-task="' +
                job.task_id + '" data-testid="day-people">' + escapeHtml(t('dayEditPeople')) + '</button>' : ''
        });
    }

    // «Не на работе»: нажать на имя — поставить на работу. Много людей — одной строкой.
    function dayOffHtml(off) {
        if (!off.length) return '';
        const chips = '<div class="day-off__list">' + off.map((w) =>
            '<button type="button" class="chip" data-action="day-add-one" data-user="' + w.user_id + '">' +
            escapeHtml(w.name) + ' ＋</button>').join('') + '</div>';
        if (off.length <= OFF_SHOWN) {
            return '<div class="card day-off" data-testid="day-off"><b>' + escapeHtml(t('dayOff')) + '</b>' + chips + '</div>';
        }
        return foldHtml({
            key: 'day.off', attrs: 'data-testid="day-off"', body: chips,
            head: '<span class="fold__title">' + escapeHtml(t('dayOff')) + ' ' + escapeHtml(peopleCount(off.length)) +
                '</span><span class="fold__sum fold__clip">' + escapeHtml(off.map((w) => w.name).join(', ')) + '</span>'
        });
    }

    // Почему у работы нет кнопки «туда же» или «Изменить людей».
    function dayClosedHtml(job) {
        return '<p class="day-state" data-testid="day-state">' +
            escapeHtml(job.done ? t('dayJobDone') : t('dayJobNotToday')) + '</p>';
    }

    // «Вчера» (доска #71): было вчера — значит показано. Вчера не работали — последний
    // рабочий день. which — как открыть его человеку: 'yesterday' или дата.
    function dayPastWhich(d) {
        return d.last_day ? d.last_day.date : 'yesterday';
    }

    // Сколько разных людей на этих работах, без тех, про кого уже сказано «не был(а)».
    function dayHere(jobs) {
        return new Set(jobs.flatMap((j) => j.people.filter((p) => !p.off).map((p) => p.user_id))).size;
    }

    function dayPastHtml(d) {
        const which = dayPastWhich(d);
        const day = dayOf(which);
        const older = which !== 'yesterday';
        // Работ несколько — их число в шапке: о второй видно, не долистывая до неё.
        const sum = [fmtDay(day.date, 'short'),
            day.jobs.length > 1 ? jobsCount(day.jobs.length) : '',
            day.jobs.length ? peopleCount(dayHere(day.jobs)) : '',
            day.jobs.length ? fmtHoursUnit(day.hours_total) : ''].filter(Boolean).join(' · ');
        let h = '<section class="part"><div class="day-yhead"><h3>' + escapeHtml(older ? t('dayLastTitle') : t('dayYesterday')) +
            '</h3><span data-testid="day-y-sum">' + escapeHtml(sum) + '</span></div>';
        if (older || !day.jobs.length) {
            h += '<p class="muted day-note" data-testid="day-y-nobody">' +
                escapeHtml(t('dayYesterdayNobody')) + '</p>';
        }
        if (!day.jobs.length) return h + '</section>';
        return h + '<div data-testid="day-yesterday">' +
            day.jobs.map((j) => dayPastJobHtml(d, day, which, j)).join('') + '</div>' +
            (dayFoldOpen(day) ? '<p class="muted day-note">' + escapeHtml(t('dayTapPerson')) + '</p>' : '') + '</section>';
    }

    // Работа прошлого дня: что, где, сколько людей и часов — и кнопка «туда же» (доска #57)
    // либо почему её нет. Кнопка видна и у свёрнутой.
    function dayPastJobHtml(d, day, which, job) {
        const hours = job.people.reduce((sum, p) => sum + (p.off ? 0 : num(p.hours)), 0);
        // Где ещё никого сегодня и работа идёт — решил сервер (again).
        const again = d.again.jobs.some((j) => j.task_id === job.task_id);
        const onToday = d.today.jobs.some((j) => j.task_id === job.task_id);
        return dayJobFold(day, which, job, {
            attrs: 'data-testid="day-past-job" data-job="' + job.task_id + '"',
            sum: [peopleCount(dayHere([job])), hours ? fmtHoursUnit(hours) : t('dayNoHours')].join(' · '),
            under: again
                ? '<button type="button" class="btn btn--outline btn--block" data-action="day-copy" data-task="' +
                  job.task_id + '" data-testid="day-copy">' + escapeHtml(t('dayTodaySame')) + '</button>'
                : onToday && !job.done
                    ? '<p class="day-state" data-testid="day-state">' + escapeHtml(t('dayJobToday')) + '</p>'
                    : dayClosedHtml(job)
        });
    }

    /* --- Забытые часы (доска #61): прошлые дни, где часы записаны не всем --- */
    const LATE_SHOWN = 3; // столько дней видно сразу: старое не закрывает собой сегодняшнее

    // Дни без часов вместе с тем, что записано в телефоне и ещё не отправлено.
    function dayLate() {
        const y = state.day.yesterday;
        return state.day.late.map((day) => {
            const jobs = dayShown(day.date === y.date ? y : day).jobs;
            const empty = (taskId, userId) => jobs.some((j) => j.task_id === taskId && j.people.some((p) =>
                p.user_id === userId && !p.off && !num(p.hours)));
            return { date: day.date, jobs: day.jobs.map((j) => Object.assign({}, j, {
                people: j.people.filter((p) => empty(j.task_id, p.user_id)) })).filter((j) => j.people.length) };
        }).filter((day) => day.jobs.length);
    }

    function dayLateHtml() {
        const days = dayLate();
        if (!days.length) return '';
        const shown = state.dayLateAll ? days : days.slice(0, LATE_SHOWN);
        const yesterday = state.day.yesterday.date;
        return '<section class="part day-late" data-testid="day-late"><h3 class="warn-text">' +
            escapeHtml(t('dayLateTitle')) + '</h3>' + shown.map((day) =>
            '<div class="day-late__day" data-testid="day-late-day" data-date="' + day.date + '"><b>' +
            escapeHtml(day.date === yesterday ? t('dayYesterday') + ', ' + fmtDay(day.date)
                : fmtDay(day.date, 'short')) + '</b>' +
            day.jobs.map((j) => '<p class="with-mark">' + jobMark(j.title) + '<span>' + escapeHtml(t('dayLateJob',
                { job: dayTitle(j), n: peopleCount(j.people.length) })) + '</span></p>').join('') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-late" ' +
            'data-date="' + day.date + '" data-testid="day-late-go">' + escapeHtml(t('enterHours')) +
            '</button></div>').join('') +
            (days.length > shown.length
                ? '<button type="button" class="day-link" data-action="day-late-all" ' +
                  'data-testid="day-late-all">' +
                  escapeHtml(t('dayLateMore', { n: daysCount(days.length - shown.length) })) + '</button>'
                : '') + '</section>';
    }

    // Остальные дни — на том же месте экрана.
    function dayLateMore() {
        const y = window.scrollY;
        state.dayLateAll = true;
        renderManagerDash();
        window.scrollTo(0, y);
    }

    // Записать часы за день: сегодняшний и вчерашний уже загружены, более ранний читаем.
    async function openDayOn(date) {
        const view = state.view;
        const which = ['today', 'yesterday'].find((w) => state.day[w].date === date) || date;
        if (which === date) {
            const past = (await api.day(date)).today;
            if (state.view !== view) return; // пока ждали, ушли на другой экран
            state.dayPast = past;
        }
        openDayHours(which);
    }

    /* --- Одно действие за раз: двойное нажатие не шлёт запрос дважды --- */
    let dayBusy = false;
    async function dayRun(fn) {
        if (dayBusy) return;
        dayBusy = true;
        document.body.classList.add('day-busy');
        try { await fn(); } catch (err) { toast(err.message || t('error'), 'error'); }
        finally {
            dayBusy = false;
            document.body.classList.remove('day-busy');
        }
    }

    function dayRerender() {
        if (state.view === 'day-hours') renderDayHours();
        else if (state.view === 'manager-dash') renderManagerDash();
    }

    // «Сегодня туда же»: все, кто был на этой работе в прошлый раз.
    function dayCopy(taskId) {
        return dayRun(async () => {
            const job = dayFindJob(taskId);
            const res = await api.dayCopy({ work_date: state.day.date, task_id: taskId });
            state.tasks = null;
            await dayRefresh();
            dayRerender();
            toast([res.placed ? t('dayAssigned', { n: peopleCount(res.placed), job: dayPlace(job) }) : '',
                res.skipped.length ? t('dayCopySkipped', { names: res.skipped.join(', ') }) : ''
            ].filter(Boolean).join('. '), res.skipped.length ? 'error' : 'success');
        });
    }

    // Работа, на которую сегодня можно ставить людей.
    function dayFindJob(taskId) {
        return (state.day.open_jobs || []).find((j) => j.task_id === taskId);
    }

    /* --- «Кто едет?» у работы, которая уже есть --- */
    // Отмечены те, кто сегодня уже на этой работе; если никого — кто был здесь в прошлый раз.
    function openDayPeople(taskId) {
        const d = state.day;
        if (!d) return;
        const peopleOf = (day) => (day.jobs.find((j) => j.task_id === taskId) || { people: [] }).people;
        // Отключённых в галочках нет: в счёт «Назначить: N» они не входят.
        const inCrew = (id) => (d.crew || []).some((c) => c.user_id === id);
        const here = peopleOf(d.today).filter((p) => p.placed).map((p) => p.user_id).filter(inCrew);
        const was = peopleOf(d.again).map((p) => p.user_id).filter(inCrew);
        state.dayPick = { taskId: taskId, here: here.length, picked: new Set(here.length ? here : was) };
        renderDayPeople();
        showScreen('day-people');
    }

    // Кто сегодня поставлен на работу открытого экрана «Кто едет?».
    function dayPickPlaced() {
        const job = state.day.today.jobs.find((j) => j.task_id === state.dayPick.taskId);
        return ((job && job.people) || []).filter((p) => p.placed).map((p) => p.user_id);
    }

    // День перечитан под открытыми галочками: кого тем временем поставили или сняли (голосом, с другого
    // телефона), меняем и здесь — «Назначить» шлёт весь список и вернул бы как было. Остальное не трогаем.
    function dayPickSync(was) {
        const pick = state.dayPick;
        const now = dayPickPlaced();
        now.filter((id) => was.indexOf(id) === -1).forEach((id) => pick.picked.add(id));
        was.filter((id) => now.indexOf(id) === -1).forEach((id) => pick.picked.delete(id));
        pick.here = now.length;
    }

    // С экрана задания: день мог поменять другой руководитель, поэтому сначала перечитать.
    function openTaskPeople(taskId) {
        return dayRun(async () => {
            await dayRefresh();
            if (state.view === 'matrix') openDayPeople(taskId);
        });
    }

    // Галочки «кто едет»: все сразу и по одному. taskId — работа, о которой речь.
    function dayChecksHtml(taskId) {
        const d = state.day;
        const picked = state.dayPick.picked;
        const workers = dayWorkers(d);
        const managers = (d.crew || []).filter((c) => c.is_manager);
        const jobsOf = dayJobsOf(d.today);
        const all = workers.length > 0 && workers.every((w) => picked.has(w.user_id));
        const row = (c) => {
            const on = picked.has(c.user_id);
            const other = (jobsOf[c.user_id] || []).filter((j) => j.task_id !== taskId).map(dayPlace);
            const sub = other.length ? '<span>' + escapeHtml(t('dayAlso', { job: other.join(', ') })) + '</span>'
                : (c.is_manager ? '<span>' + escapeHtml(t('dayManagerTag')) + '</span>' : '');
            return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="checkbox" aria-checked="' +
                on + '" data-testid="day-check" data-action="day-tick" data-user="' + c.user_id + '">' +
                '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
                '<span class="day-row__who"><b>' + escapeHtml(c.name) + '</b>' + sub + '</span></button>';
        };
        // Когда работник один, «Все 1 человек» — та же галочка, что и его строка (доска #75).
        const everyone = workers.length > 1
            ? '<button type="button" class="day-check day-check--all' + (all ? ' is-on' : '') + '" role="checkbox" ' +
              'aria-checked="' + all + '" data-testid="day-all" data-action="day-all">' +
              '<span class="day-box" aria-hidden="true">' + (all ? '✓' : '') + '</span>' +
              '<b>' + escapeHtml(t('dayAll', { n: peopleCount(workers.length) })) + '</b></button>'
            : '';
        return everyone + '<div class="day-checks">' + workers.map(row).join('') + managers.map(row).join('') + '</div>';
    }

    function renderDayPeople() {
        const pick = state.dayPick;
        const job = dayFindJob(pick.taskId);
        const n = pick.picked.size;
        const label = n ? t('dayAssignN', { n: peopleCount(n) }) : pick.here ? t('dayUnplaceAll') : t('dayTickPeople');
        $('#dayPeopleBody').innerHTML =
            (job ? jobHeadHtml(job.title, dayWhere(job)
                ? '<div class="card-sub"><span>' + escapeHtml(dayWhere(job)) + '</span></div>' : '') : '') +
            dayChecksHtml(pick.taskId) +
            '<div class="day-sticky"><button type="button" class="btn btn--primary btn--block btn--big" ' +
            'data-action="day-assign-ok" data-testid="day-assign-ok"' + (n || pick.here ? '' : ' disabled') + '>' +
            escapeHtml(label) + '</button></div>';
    }

    function renderDayTicks() {
        if (state.view === 'day-new') renderDayNewWho(); else renderDayPeople();
    }

    function dayToggleAll() {
        const picked = state.dayPick.picked;
        const workers = dayWorkers(state.day);
        const all = workers.every((w) => picked.has(w.user_id));
        workers.forEach((w) => { if (all) picked.delete(w.user_id); else picked.add(w.user_id); });
        renderDayTicks();
    }

    function dayTick(userId) {
        const picked = state.dayPick.picked;
        if (picked.has(userId)) picked.delete(userId); else picked.add(userId);
        renderDayTicks();
    }

    function dayAssignOk() {
        const pick = state.dayPick;
        return dayRun(async () => {
            const job = dayFindJob(pick.taskId) || { title: '' };
            const ids = Array.from(pick.picked);
            await api.dayAssign({ work_date: state.day.date, task_id: pick.taskId, user_ids: ids, mode: 'set' });
            state.tasks = null;
            await dayRefresh();
            if (state.view === 'day-people') renderManagerDash();
            toast(ids.length ? t('dayAssigned', { n: peopleCount(ids.length), job: dayPlace(job) })
                : t('dayUnplaced', { job: dayPlace(job) }), 'success');
        });
    }

    // «Не на работе: имя ＋» — на какую работу сегодня: из сегодняшних или на другую.
    function openDayAddOne(userId) {
        const d = state.day;
        const who = (d.crew || []).find((c) => c.user_id === userId);
        if (!who) return;
        const card = (j) => '<button type="button" class="card card--tap day-pick ' + jobCls(j.title) +
            '" data-dj="' + j.task_id + '">' + jobArtHtml(j.title) + GO_ICON +
            '<span class="card-title">' + escapeHtml(j.title) + '</span>' +
            (dayWhere(j) ? '<span class="card-sub">' + escapeHtml(dayWhere(j)) + '</span>' : '') + '</button>';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(who.name) + '</h3>' +
            '<p class="muted">' + escapeHtml(t('dayPickJobFor')) + '</p>' +
            d.today.jobs.filter((j) => dayFindJob(j.task_id)).map(card).join('') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-dj="">' +
            escapeHtml(t('dayOtherJob')) + '</button>' + sheetExitHtml());
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-dj]');
            if (!b) return;
            const job = dayFindJob(parseInt(b.getAttribute('data-dj'), 10));
            if (!job) { openDayNew(userId); return; }
            dayRun(async () => {
                await api.dayAssign({ work_date: state.day.date, task_id: job.task_id, user_ids: [userId], mode: 'add' });
                closeSheet();
                state.tasks = null;
                await dayRefresh();
                dayRerender();
                toast(t('dayAssigned', { n: who.name, job: dayPlace(job) }), 'success');
            });
        });
    }

    /* --- Вечер: часы --- */
    // which: today — вечер; yesterday или дата — забытый прошлый день (доска #45, #61).
    function openDayHours(which) {
        if (!state.day) return;
        // Полей несколько — все сразу, в одном окошке (ответ владельца, доска #57). За прошлый
        // день — сначала люди: кого не было, отмечают по одному; окошко — кнопкой под ними.
        if (which === 'today' && dayOf(which).jobs.length > 1) { openDaySplit(which); return; }
        state.dayWhich = which;
        state.dayCommon = {};
        renderDayHours();
        showScreen('day-hours');
    }

    function dayCommonOf(job) {
        const c = state.dayCommon[job.task_id];
        if (c !== undefined) return c;
        const usual = dayUsual(job);
        return usual === null ? 8 : usual;
    }

    function dayHoursDay() {
        return dayOf(state.dayWhich);
    }

    function dayHoursTitle(which) {
        if (which === 'today') return t('dayHoursTitle');
        return which === 'yesterday' ? t('dayHoursTitleY') : t('dayHoursTitlePast');
    }

    function renderDayHours() {
        if (isOld(state.dayAt)) { $('#dayHoursBody').innerHTML = dayOldHtml(); return; }
        const day = dayHoursDay();
        const jobs = day.jobs || [];
        // Пока экран открыт, появилось второе поле: общие часы пишутся окошком с «Сегодня».
        const past = state.dayWhich !== 'today';
        const many = jobs.length > 1;
        if (many && !past) {
            if (state.view === 'day-hours') renderManagerDash();
            return;
        }
        $('#dayHoursTitle').textContent = dayHoursTitle(state.dayWhich);
        $('#dayHoursBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(fmtDay(day.date, 'long')) + '</p>' +
            (jobs.length ? jobs.map((j) => {
                const c = dayCommonOf(j);
                const done = j.people.every((p) => num(p.hours) > 0);
                return '<div class="day-job" data-testid="day-hours-job" data-job="' + j.task_id + '">' +
                    jobHeadHtml(j.title, '<div class="card-sub"><span>' + escapeHtml([(j.location_names || []).join(', '),
                        peopleCount(j.people.length)].filter(Boolean).join(' · ')) + '</span></div>') +
                    (many ? '' : '<div class="day-stepper"><span>' + escapeHtml(t('dayAllBy')) + '</span>' +
                    '<button type="button" data-action="day-minus" data-task="' + j.task_id + '" aria-label="−1/2">−</button>' +
                    '<output data-testid="day-common">' + escapeHtml(fmtHoursUnit(c)) + '</output>' +
                    '<button type="button" data-action="day-plus" data-task="' + j.task_id + '" aria-label="+1/2">+</button></div>' +
                    '<button type="button" class="btn btn--block btn--big ' + (done ? 'btn--ghost' : 'btn--primary') +
                    '" data-action="day-all-hours" data-task="' + j.task_id + '" data-testid="day-all-hours">' +
                    escapeHtml(t('dayWriteAll', { h: fmtHoursUnit(c) })) + '</button>') +
                    '<div class="day-rows">' + j.people.map((p) =>
                        dayRow(state.dayWhich, j, p, many ? dayUsual(j) : c)).join('') + '</div></div>';
            }).join('') : '<p class="muted">' + escapeHtml(past ? t('dayPastNobody') : t('dayEmptyTitle')) + '</p>') +
            '<p class="muted day-note">' + escapeHtml(past ? t('dayPastNote') : t('dayHoursNote')) + '</p>' +
            (many ? '<button type="button" class="btn btn--primary btn--block btn--big" data-action="day-split" ' +
                'data-testid="day-split-open">' + escapeHtml(t('enterHours')) + '</button>' : '') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-hours-done" ' +
            'data-testid="day-hours-done">' + escapeHtml(t('dayDone')) + '</button>';
    }

    function dayStep(taskId, delta) {
        const job = dayHoursDay().jobs.find((j) => j.task_id === taskId);
        if (!job) return;
        const c = dayCommonOf(job) + delta;
        state.dayCommon[taskId] = Math.min(24, Math.max(0.5, c));
        renderDayHours();
    }

    function dayAllHours(taskId) {
        const day = dayHoursDay();
        const job = day.jobs.find((j) => j.task_id === taskId);
        if (!job) return null;
        const c = dayCommonOf(job);
        const from = state.view;
        return dayRun(async () => {
            // Что на экране: кому пишем и что у них стояло (сервер сверит, когда дойдёт).
            const seen = {};
            const seenOther = {};
            const entries = dayEntriesOf(day);
            job.people.filter((p) => !p.off).forEach((p) => {
                seen[p.user_id] = dayWas(p);
                seenOther[p.user_id] = String(otherHours(day.date, taskId, p.user_id, entries));
            });
            const out = await outboxSubmit([{
                kind: 'job',
                body: { work_date: day.date, task_id: taskId, hours: c.toFixed(2), seen: seen,
                    seen_other: seenOther },
                label: { job: dayTitle(job), h: c }
            }]);
            if (out.refused.length) throw new Error(out.refused[0].error);
            state.dayCommon[taskId] = c;
            if (out.queued) {
                renderDayHours();
                toast(outboxSavedText(), 'error');
                return;
            }
            await dayReload(out);
            renderDayHours();
            // Отдельно записанные часы (сам работник, исключения) кнопка не меняет — говорим у кого.
            const res = out.sent[0].res;
            if (res.created || res.changed) askNote(taskId, day.date, res.created > 0);
            askAfterSave(from, () => dayHoursDay().jobs);
            const noRate = job.people.filter((p) => dayNoRate(p.user_id)).map((p) => p.name);
            const msg = [res.people ? t('dayWrittenAll', { n: peopleCount(res.people), h: fmtHoursUnit(c) }) : '',
                jobNotes(res),
                noRate.length ? t('dayNoRate', { names: noRate.join(', ') }) : ''
            ].filter(Boolean).join('. ');
            toast(msg, (res.over || []).length ? 'error' : 'success');
        });
    }

    // Что стояло у человека на экране: часы строкой или null.
    function dayWas(p) {
        return p.hours === null || p.hours === undefined ? null : String(p.hours);
    }

    // Часы одного человека за день: одно нажатие на число — записано.
    function openDayPerson(which, taskId, userId) {
        const day = dayOf(which);
        const job = (day.jobs || []).find((j) => j.task_id === taskId);
        const p = job && job.people.find((x) => x.user_id === userId);
        if (!p) return;
        const cur = num(p.hours);
        // На нескольких полях на каждом выходит меньше: числа от 1 ч.
        const several = (dayJobsOf(day)[userId] || []).length > 1;
        const chips = several ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [4, 5, 6, 7, 7.5, 8, 8.5, 9, 10, 11];
        const when = { d: fmtDateHuman(day.date), job: dayTitle(job) };
        const sub = which === 'today' ? t('dayPersonToday', when)
            : which === 'yesterday' ? t('dayPersonYesterday', when) : when.d + ' · ' + when.job;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(p.name) + '</h3>' +
            '<p class="muted with-mark">' + jobMark(job.title) + '<span>' + escapeHtml(sub) + '</span></p>' +
            (dayNoRate(userId) ? '<p class="warn-text" data-testid="day-norate">' + escapeHtml(t('rateNone')) + '</p>' : '') +
            '<div class="day-chips" data-testid="day-chips">' + chips.map((v) =>
                '<button type="button" class="chip' + (cur === v ? ' chip--on' : '') + '" data-dh="' + v + '">' +
                escapeHtml(fmtNum(v)) + '</button>').join('') + '</div>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('dayOtherHours')) + '</span>' +
            '<div class="day-other"><input type="text" id="dhOther" inputmode="decimal" placeholder="' +
            escapeHtml(t('dayOtherPh')) + '">' +
            '<button type="button" class="btn btn--primary" id="dhOtherSave">' + escapeHtml(t('dayWrite')) +
            '</button></div></div>' +
            '<p class="form-error" id="dhError" hidden></p>' +
            '<button type="button" class="btn btn--ghost btn--block btn--big" id="dhNotWorked" data-testid="day-not-worked">' +
            escapeHtml(several ? t('dayNotHere')
                : which === 'today' ? t('dayNotWorkedToday') : t('dayNotWorked')) + '</button>' +
            '<p class="muted day-note">' + escapeHtml(t('dayHistoryNote')) + '</p>' + sheetExitHtml());
        const errEl = sheet.querySelector('#dhError');
        const from = state.view;
        const save = (hours) => dayRun(async () => {
            const now = dayOf(which);
            const shown = now.jobs.length ? now : day;
            const out = await outboxSubmit([{
                kind: 'person',
                body: { work_date: day.date, task_id: taskId, user_id: userId,
                    hours: hours.toFixed(2), seen: dayWas(p),
                    seen_other: String(otherHours(day.date, taskId, userId, dayEntriesOf(shown))) },
                label: { job: dayTitle(job), who: p.name, h: hours }
            }]);
            if (out.refused.length) throw new Error(out.refused[0].error);
            closeSheet();
            if (out.queued) {
                dayRerender();
                toast(outboxSavedText(), 'error');
                return;
            }
            await dayReload(out);
            dayRerender();
            toast(hours > 0 ? t('dayHoursSaved', { name: p.name, h: fmtHoursUnit(hours) })
                : several ? t('dayNotHereDone', { name: p.name, job: dayPlace(job) })
                    : t('dayNotWorkedDone', { name: p.name }), 'success');
            const result = out.sent[0].res.result;
            if (hours > 0 && result !== 'same') askNote(taskId, day.date, result === 'created');
            // На «Часах» ждём все работы дня, на «Сегодня» — эту работу.
            askAfterSave(from, () => (from === 'day-hours' ? dayHoursDay().jobs
                : dayOf(which).jobs.filter((j) => j.task_id === taskId)));
        });
        sheet.querySelector('.day-chips').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-dh]');
            if (b) save(num(b.getAttribute('data-dh')));
        });
        sheet.querySelector('#dhOtherSave').addEventListener('click', () => {
            const v = parseDecimalInput(sheet.querySelector('#dhOther').value);
            if (!hoursInRange(v)) {
                errEl.textContent = t('hoursBad');
                errEl.hidden = false;
                return;
            }
            save(v);
        });
        sheet.querySelector('#dhNotWorked').addEventListener('click', () => save(0));
    }
