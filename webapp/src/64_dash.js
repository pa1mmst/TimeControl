    /* ========================================================
     * 19d. «СЕГОДНЯ» РУКОВОДИТЕЛЯ (доска #16): день целиком.
     * Утром — «Назначить работу»: какая работа → кто едет (все сразу или
     * галочками). Вечером — «Записать часы»: всем по N ч одной кнопкой,
     * у кого иначе — нажать на человека. Ниже — вчера, у кого сколько.
     * API: /api/day (app/routers/day.py).
     * ======================================================== */
    function sortTasksByTitle(tasks) {
        return (tasks || []).slice().sort((x, y) =>
            String(x.title).localeCompare(String(y.title), 'ru'));
    }

    // «1 человек», «3 человека», «5 человек» — по правилам языка.
    function peopleCount(n) {
        let form = 'many';
        try { form = new Intl.PluralRules(localeTag()).select(n); } catch (e) { /* старый браузер */ }
        if (form === 'one') return t('peopleOne', { n: n });
        if (form === 'few') return t('peopleFew', { n: n });
        return t('peopleMany', { n: n });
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
        const jobs = [d.today, d.yesterday].flatMap((day) => (day && day.jobs) || []);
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

    // user_id -> работа сегодня (по расстановке, а без неё — где есть часы)
    function dayJobOf(day) {
        const m = {};
        (day.jobs || []).forEach((j) => (j.people || []).forEach((p) => {
            if (!m[p.user_id] || p.placed) m[p.user_id] = j;
        }));
        return m;
    }

    async function dayRefresh() {
        const day = await api.day();
        state.day = day;
        state.dayAt = todayIso();
        return day;
    }

    async function loadManagerDash() {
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
        const td = dayOf('today');
        let h = hintsHtml();
        if (!td.jobs.length) {
            // Утро: одна главная кнопка. «Как вчера» — маленькая ссылка (просьба владельца).
            h += '<div class="card day-empty" data-testid="day-empty">' +
                '<div class="day-empty__title">' + escapeHtml(t('dayEmptyTitle')) + '</div>' +
                '<button type="button" class="btn btn--primary btn--block btn--big" data-action="day-assign" ' +
                'data-testid="day-assign">' + escapeHtml(t('dayAssign')) + '</button>' +
                (d.yesterday.people_count
                    ? '<button type="button" class="day-link" data-action="day-copy" data-testid="day-copy">' +
                      escapeHtml(t('dayLikeYesterday', { n: peopleCount(d.yesterday.people_count) })) + '</button>'
                    : '') +
                '</div>';
        } else {
            const workers = dayWorkers(d);
            const jobOf = dayJobOf(td);
            const managersAtWork = (d.crew || []).filter((c) => c.is_manager && jobOf[c.user_id]).length;
            const allHours = td.with_hours >= td.people_count;
            h += '<div class="dash-tiles" data-testid="day-summary">' +
                '<div class="dash-tile"><b data-testid="day-at-work">' +
                escapeHtml(t('dashOfTotal', { b: td.people_count, a: workers.length + managersAtWork })) +
                '</b><span>' + escapeHtml(t('dayAtWork')) + '</span></div>' +
                '<div class="dash-tile"><b data-testid="day-hours-total">' +
                escapeHtml(td.with_hours ? fmtHoursUnit(td.hours_total) : '—') + '</b><span>' +
                escapeHtml(allHours ? t('dayHoursWritten')
                    : t('dayHoursWrittenOf', { b: td.with_hours, a: td.people_count })) +
                '</span></div></div>';
            h += td.jobs.map((j) => {
                const usual = dayUsual(j);
                return '<div class="card day-job" data-testid="day-job" data-job="' + j.task_id + '">' +
                    '<div class="card-title">' + escapeHtml(j.title) + '</div>' +
                    (dayWhere(j) ? '<div class="card-sub"><span>' + escapeHtml(dayWhere(j)) + '</span></div>' : '') +
                    '<div class="day-rows">' + j.people.map((p) => dayRow('today', j, p, usual)).join('') +
                    '</div></div>';
            }).join('');
            const off = workers.filter((w) => !jobOf[w.user_id]);
            if (off.length) {
                h += '<div class="card day-off" data-testid="day-off"><b>' + escapeHtml(t('dayOff')) + '</b>' +
                    '<div class="day-off__list">' + off.map((w) =>
                        '<button type="button" class="chip" data-action="day-add-one" data-user="' + w.user_id + '">' +
                        escapeHtml(w.name) + ' ＋</button>').join('') + '</div></div>';
            }
            h += '<button type="button" class="btn btn--block btn--big ' + (allHours ? 'btn--ghost' : 'btn--primary') +
                '" data-action="day-hours" data-testid="day-hours">' +
                escapeHtml(allHours ? t('dayChangeHours') : t('dayWriteHours')) + '</button>' +
                '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-assign" ' +
                'data-testid="day-assign">' + escapeHtml(t('dayAssignMore')) + '</button>';
        }
        h += dayYesterdayHtml(d);
        body.innerHTML = h;
        if (state.view !== 'manager-dash') showScreen('manager-dash');
    }

    function dayYesterdayHtml(d) {
        const y = dayOf('yesterday');
        let h = '<div class="day-yhead"><h3>' + escapeHtml(t('dayYesterday')) + '</h3><span data-testid="day-y-sum">' +
            escapeHtml(y.jobs.length
                ? [fmtDay(y.date, 'short'), peopleCount(y.people_count), fmtHoursUnit(y.hours_total)].join(' · ')
                : fmtDay(y.date, 'short')) + '</span></div>';
        if (!y.jobs.length) {
            return h + '<p class="muted day-note" data-testid="day-y-nobody">' +
                escapeHtml(t('dayYesterdayNobody')) + '</p>';
        }
        h += '<div class="card day-yesterday" data-testid="day-yesterday"><div class="day-rows">' +
            y.jobs.map((j) => {
                const usual = dayUsual(j);
                return j.people.map((p) => dayRow('yesterday', j, p, usual, j.title)).join('');
            }).join('') + '</div></div>' +
            // Забытый вчерашний вечер — одной кнопкой, как сегодняшний (доска #45).
            (y.jobs.some((j) => j.people.some((p) => !(num(p.hours) > 0)))
                ? '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-hours-y" ' +
                  'data-testid="day-hours-y">' + escapeHtml(t('dayWriteYesterday')) + '</button>'
                : '') +
            '<p class="muted day-note">' + escapeHtml(t('dayTapPerson')) + '</p>';
        return h;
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

    // «Как вчера»: всех, кого сегодня никуда не поставили, — туда же, где были вчера.
    function dayCopy() {
        return dayRun(async () => {
            const res = await api.dayCopy({ work_date: state.day.date });
            await dayRefresh();
            renderManagerDash();
            if (res.skipped.length) openDaySkipped(res);
            else toast(t('dayLikeYesterdayDone', { n: peopleCount(res.placed) }), 'success');
        });
    }

    // Кого «Как вчера» не поставило и почему (доска #45).
    function openDaySkipped(res) {
        const why = (s) => {
            if (s.why === 'off') return t('daySkipOff');
            if (s.why === 'done') return t('daySkipDone', { job: s.job });
            return t('daySkipDates', { job: s.job });
        };
        openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('daySkippedTitle')) + '</h3>' +
            '<div data-testid="day-skipped">' + res.skipped.map((s) =>
                '<div class="row-line"><span class="day-row__who"><b>' + escapeHtml(s.name) + '</b>' +
                '<span>' + escapeHtml(why(s)) + '</span></span></div>').join('') +
            '</div>' +
            (res.placed ? '<p class="muted">' + escapeHtml(t('daySkippedPlaced', { n: peopleCount(res.placed) })) + '</p>' : '') +
            '<div class="sheet__actions"><button class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button></div>');
    }

    // Работа из утреннего списка — и из свёрнутых старых тоже.
    function dayFindJob(taskId) {
        const d = state.day;
        return (d.open_jobs || []).concat(d.old_jobs || []).find((j) => j.task_id === taskId);
    }

    function dayPickCard(j, attrs, line) {
        return '<button type="button" class="card card--tap day-pick" ' + attrs + '>' +
            '<span class="card-title">' + escapeHtml(j.title) + '</span>' +
            (dayWhere(j) ? '<span class="card-sub">' + escapeHtml(dayWhere(j)) + '</span>' : '') +
            (line ? '<span class="day-pick__count">' + escapeHtml(line) + '</span>' : '') +
            '</button>';
    }

    // Работы, на которых давно никого не было (доска #45): свёрнуты под кнопкой.
    function dayOldButton(n, action) {
        return '<button type="button" class="day-link" ' + action + ' data-testid="day-old">' +
            escapeHtml(t('dayOldJobs', { n: n })) + '</button>';
    }

    function dayShowOld() {
        state.dayOld = true;
        renderDayJob();
    }

    /* --- Утро, шаг 1: какая работа --- */
    function openDayJob() {
        if (!state.day) return;
        state.dayOld = false;
        renderDayJob();
        showScreen('day-job');
    }

    function renderDayJob() {
        const d = state.day;
        const todayCount = {};
        (d.today.jobs || []).forEach((j) => { todayCount[j.task_id] = j.people.length; });
        const jobs = d.open_jobs || [];
        const old = d.old_jobs || [];
        const card = (j) => dayPickCard(j,
            'data-testid="day-pick-job" data-action="day-job" data-task="' + j.task_id + '"',
            todayCount[j.task_id]
                ? t('dayJobToday', { n: peopleCount(todayCount[j.task_id]) })
                : (j.yesterday_count ? t('dayJobYesterday', { n: peopleCount(j.yesterday_count) }) : ''));
        $('#dayJobBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(t('dayStep1', { d: fmtDay(d.date, 'long') })) + '</p>' +
            (jobs.length ? jobs.map(card).join('')
                : (old.length ? '' : '<p class="muted">' + escapeHtml(t('dayNoJobs')) + '</p>')) +
            (!old.length ? '' : (state.dayOld ? old.map(card).join('')
                : dayOldButton(old.length, 'data-action="day-old"'))) +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-new-job" ' +
            'data-testid="day-new-job">' + escapeHtml(t('dayNewJob')) + '</button>';
    }

    /* --- Утро, шаг 2: кто едет --- */
    // Отмечены те, кто сегодня уже на этой работе; если никого — кто был здесь вчера
    // и сегодня ещё никуда не поставлен.
    function openDayPeople(taskId) {
        const d = state.day;
        if (!d) return;
        const here = (d.today.jobs.find((j) => j.task_id === taskId) || { people: [] })
            .people.filter((p) => p.placed).map((p) => p.user_id);
        const jobOf = dayJobOf(d.today);
        const was = (d.yesterday.jobs.find((j) => j.task_id === taskId) || { people: [] })
            .people.map((p) => p.user_id)
            .filter((id) => !jobOf[id]);
        // Отключённых в галочках нет: в счёт «Назначить: N» они не входят.
        const inCrew = (id) => (d.crew || []).some((c) => c.user_id === id);
        const picked = here.filter(inCrew);
        state.dayPick = { taskId: taskId, picked: new Set(picked.length ? picked : was.filter(inCrew)) };
        renderDayPeople();
        showScreen('day-people');
    }

    function renderDayPeople() {
        const d = state.day;
        const pick = state.dayPick;
        const job = dayFindJob(pick.taskId) || { title: '', location_names: [] };
        const workers = dayWorkers(d);
        const managers = (d.crew || []).filter((c) => c.is_manager);
        const jobOf = dayJobOf(d.today);
        const all = workers.length > 0 && workers.every((w) => pick.picked.has(w.user_id));
        const n = pick.picked.size;
        const row = (c) => {
            const on = pick.picked.has(c.user_id);
            const other = jobOf[c.user_id] && jobOf[c.user_id].task_id !== pick.taskId ? jobOf[c.user_id] : null;
            const sub = other
                ? '<span class="day-check__now">' + escapeHtml(on ? t('dayMovesHere', { job: other.title }) : t('dayNowOn', { job: other.title })) + '</span>'
                : (c.is_manager ? '<span>' + escapeHtml(t('dayManagerTag')) + '</span>' : '');
            return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="checkbox" aria-checked="' +
                on + '" data-testid="day-check" data-action="day-tick" data-user="' + c.user_id + '">' +
                '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
                '<span class="day-row__who"><b>' + escapeHtml(c.name) + '</b>' + sub + '</span></button>';
        };
        $('#dayPeopleBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(t('dayStep2', {
                job: [job.title, (job.location_names || []).join(', ')].filter(Boolean).join(', ')
            })) + '</p>' +
            '<button type="button" class="day-check day-check--all' + (all ? ' is-on' : '') + '" role="checkbox" ' +
            'aria-checked="' + all + '" data-testid="day-all" data-action="day-all">' +
            '<span class="day-box" aria-hidden="true">' + (all ? '✓' : '') + '</span>' +
            '<b>' + escapeHtml(t('dayAll', { n: peopleCount(workers.length) })) + '</b></button>' +
            '<div class="day-checks">' + workers.map(row).join('') + managers.map(row).join('') + '</div>' +
            '<div class="day-sticky"><button type="button" class="btn btn--primary btn--block btn--big" ' +
            'data-action="day-assign-ok" data-testid="day-assign-ok"' + (n ? '' : ' disabled') + '>' +
            escapeHtml(n ? t('dayAssignN', { n: peopleCount(n) }) : t('dayTickPeople')) + '</button></div>';
    }

    function dayToggleAll() {
        const pick = state.dayPick;
        const workers = dayWorkers(state.day);
        const all = workers.every((w) => pick.picked.has(w.user_id));
        workers.forEach((w) => { if (all) pick.picked.delete(w.user_id); else pick.picked.add(w.user_id); });
        renderDayPeople();
    }

    function dayTick(userId) {
        const pick = state.dayPick;
        if (pick.picked.has(userId)) pick.picked.delete(userId); else pick.picked.add(userId);
        renderDayPeople();
    }

    function dayAssignOk() {
        const pick = state.dayPick;
        if (!pick || !pick.picked.size) return null;
        return dayRun(async () => {
            const job = dayFindJob(pick.taskId) || { title: '' };
            const ids = Array.from(pick.picked);
            await api.dayAssign({ work_date: state.day.date, task_id: pick.taskId, user_ids: ids, mode: 'set' });
            await dayRefresh();
            state.tasks = null;
            renderManagerDash();
            toast(t('dayAssigned', { n: peopleCount(ids.length), job: job.title }), 'success');
        });
    }

    // «Не на работе: имя ＋» — на какую работу сегодня
    function openDayAddOne(userId) {
        const d = state.day;
        const who = (d.crew || []).find((c) => c.user_id === userId);
        if (!who) return;
        const card = (j) => dayPickCard(j, 'data-dj="' + j.task_id + '"');
        const old = d.old_jobs || [];
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(who.name) + '</h3>' +
            '<p class="muted">' + escapeHtml(t('dayPickJobFor')) + '</p>' +
            (d.open_jobs || []).map(card).join('') +
            (old.length ? dayOldButton(old.length, 'data-dj-old') +
                '<div id="djOld" hidden>' + old.map(card).join('') + '</div>' : '') +
            ((d.open_jobs || []).length || old.length ? ''
                : '<p class="muted">' + escapeHtml(t('dayNoJobs')) + '</p>'));
        sheet.addEventListener('click', (ev) => {
            const more = ev.target.closest('[data-dj-old]');
            if (more) {
                more.hidden = true;
                sheet.querySelector('#djOld').hidden = false;
                return;
            }
            const b = ev.target.closest('[data-dj]');
            if (!b) return;
            const taskId = parseInt(b.getAttribute('data-dj'), 10);
            const job = dayFindJob(taskId);
            dayRun(async () => {
                await api.dayAssign({ work_date: state.day.date, task_id: taskId, user_ids: [userId], mode: 'add' });
                closeSheet();
                await dayRefresh();
                state.tasks = null;
                renderManagerDash();
                toast(t('dayAssigned', { n: who.name, job: job.title }), 'success');
            });
        });
    }

    /* --- Вечер: часы --- */
    // which: today — вечер; yesterday — забытый вчерашний (доска #45).
    function openDayHours(which) {
        if (!state.day) return;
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

    function renderDayHours() {
        if (isOld(state.dayAt)) { $('#dayHoursBody').innerHTML = dayOldHtml(); return; }
        const day = dayHoursDay();
        const jobs = day.jobs || [];
        const yesterday = state.dayWhich === 'yesterday';
        const h2 = $('#dayHoursTitle');
        h2.setAttribute('data-i18n', yesterday ? 'dayHoursTitleY' : 'dayHoursTitle');
        h2.textContent = yesterday ? t('dayHoursTitleY') : t('dayHoursTitle');
        $('#dayHoursBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(fmtDay(day.date, 'long')) + '</p>' +
            (jobs.length ? jobs.map((j) => {
                const c = dayCommonOf(j);
                const done = j.people.every((p) => num(p.hours) > 0);
                return '<div class="card day-job" data-testid="day-hours-job" data-job="' + j.task_id + '">' +
                    '<div class="card-title">' + escapeHtml(j.title) + '</div>' +
                    '<div class="card-sub"><span>' + escapeHtml([(j.location_names || []).join(', '),
                        peopleCount(j.people.length)].filter(Boolean).join(' · ')) + '</span></div>' +
                    '<div class="day-stepper"><span>' + escapeHtml(t('dayAllBy')) + '</span>' +
                    '<button type="button" data-action="day-minus" data-task="' + j.task_id + '" aria-label="−1/2">−</button>' +
                    '<output data-testid="day-common">' + escapeHtml(fmtHoursUnit(c)) + '</output>' +
                    '<button type="button" data-action="day-plus" data-task="' + j.task_id + '" aria-label="+1/2">+</button></div>' +
                    '<button type="button" class="btn btn--block btn--big ' + (done ? 'btn--ghost' : 'btn--primary') +
                    '" data-action="day-all-hours" data-task="' + j.task_id + '" data-testid="day-all-hours">' +
                    escapeHtml(t('dayWriteAll', { h: fmtHoursUnit(c) })) + '</button>' +
                    '<div class="day-rows">' + j.people.map((p) => dayRow(state.dayWhich, j, p, c)).join('') + '</div></div>';
            }).join('') : '<p class="muted">' + escapeHtml(state.dayWhich === 'yesterday'
                ? t('dayYesterdayNobody') : t('dayEmptyTitle')) + '</p>') +
            '<p class="muted day-note">' + escapeHtml(t('dayHoursNote')) + '</p>' +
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
                label: { job: job.title, h: c }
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
        const when = { d: fmtDateHuman(day.date), job: job.title };
        const sub = which === 'yesterday' ? t('dayPersonYesterday', when) : t('dayPersonToday', when);
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(p.name) + '</h3>' +
            '<p class="muted">' + escapeHtml(sub) + '</p>' +
            (dayNoRate(userId) ? '<p class="warn-text" data-testid="day-norate">' + escapeHtml(t('rateNone')) + '</p>' : '') +
            '<div class="day-chips" data-testid="day-chips">' + [4, 5, 6, 7, 7.5, 8, 8.5, 9, 10, 11].map((v) =>
                '<button type="button" class="chip' + (cur === v ? ' chip--on' : '') + '" data-dh="' + v + '">' +
                escapeHtml(fmtNum(v)) + '</button>').join('') + '</div>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('dayOtherHours')) + '</span>' +
            '<div class="day-other"><input type="text" id="dhOther" inputmode="decimal" placeholder="' +
            escapeHtml(t('dayOtherPh')) + '">' +
            '<button type="button" class="btn btn--primary" id="dhOtherSave">' + escapeHtml(t('dayWrite')) +
            '</button></div></div>' +
            '<p class="form-error" id="dhError" hidden></p>' +
            '<button type="button" class="btn btn--ghost btn--block btn--big" id="dhNotWorked" data-testid="day-not-worked">' +
            escapeHtml(which === 'yesterday' ? t('dayNotWorked') : t('dayNotWorkedToday')) + '</button>' +
            '<p class="muted day-note">' + escapeHtml(t('dayHistoryNote')) + '</p>');
        const errEl = sheet.querySelector('#dhError');
        const save = (hours) => dayRun(async () => {
            const out = await outboxSubmit([{
                kind: 'person',
                body: { work_date: day.date, task_id: taskId, user_id: userId,
                    hours: hours.toFixed(2), seen: dayWas(p),
                    seen_other: String(otherHours(day.date, taskId, userId, dayEntriesOf(dayOf(which)))) },
                label: { job: job.title, who: p.name, h: hours }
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
                : t('dayNotWorkedDone', { name: p.name }), 'success');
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
