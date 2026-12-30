    /* ========================================================
     * 19d-2. Окошко «Часы по полям» (доска #57): за день было несколько полей — у каждого
     *        своё число часов, сохраняется всё сразу. Люди с одинаковым днём (те же поля и
     *        те же часы) — одной группой: видно, чьи это часы, и сумма за день верна
     *        каждому. Записанное отдельно окошко показывает, но не меняет. 0 ч,
     *        поставленный кнопкой, — на этом поле не были; «—» — часов ещё нет, не пишем.
     * ======================================================== */
    const DAY_NORM = 8; // сколько часов делим между полями, где ещё пусто

    function daySplitGroups(day) {
        const people = new Map();
        day.jobs.forEach((j) => j.people.filter((p) => !p.off).forEach((p) => {
            if (!people.has(p.user_id)) people.set(p.user_id, { name: p.name, rows: [] });
            people.get(p.user_id).rows.push({ job: j, p: p });
        }));
        const groups = new Map();
        people.forEach((who, userId) => {
            const key = who.rows.map((r) => [r.job.task_id, num(r.p.hours), !!r.p.own].join(':')).join('|');
            if (!groups.has(key)) {
                groups.set(key, { ids: [], names: [], fields: who.rows.map((r) => ({
                    job: r.job, was: num(r.p.hours), seen: dayWas(r.p), fixed: !!r.p.own, h: num(r.p.hours) })) });
            }
            groups.get(key).ids.push(userId);
            groups.get(key).names.push(who.name);
        });
        groups.forEach((g) => {
            const empty = g.fields.filter((f) => !f.h);
            // по полчаса, лишнее — первым полям: 8 на три — 3, 2,5 и 2,5
            const halves = Math.round(Math.max(0, DAY_NORM - daySplitSum(g)) * 2);
            empty.forEach((f, i) => {
                f.h = (Math.floor(halves / empty.length) + (i < halves % empty.length ? 1 : 0)) / 2;
            });
        });
        return Array.from(groups.values());
    }

    // Доска #44: у кого в группе ещё нет ставки.
    function splitNoRate(g) { return g.names.filter((x, i) => dayNoRate(g.ids[i])); }

    function daySplitSum(g) { return g.fields.reduce((sum, f) => sum + f.h, 0); }

    // «Записать часы» на карточке работы (доска #75): то же окошко, что с «Сегодня», если на эту
    // работу сегодня кто-то назначен; иначе прежний экран «Часы за работу».
    function openJobHours(taskId) {
        return dayRun(async () => {
            const from = state.view;
            // Кнопка есть и внутри окна работы: окно, из которого нажали, не считается «ушли дальше».
            const sheet = $('#sheetRoot .sheet');
            try {
                await dayRefresh();
            } catch (err) {
                // Без связи — по тому, что загружено сегодня.
                if (!state.day || isOld(state.dayAt)) { openHoursEntry(taskId); return; }
            }
            if (state.view !== from || $('#sheetRoot .sheet') !== sheet) return; // пока грузилось, ушли дальше
            const here = dayOf('today').jobs.some((j) => j.task_id === taskId && j.people.some((p) => !p.off));
            if (here) openDaySplit('today', taskId);
            else openHoursEntry(taskId);
        });
    }

    // taskId — только те, кто на этой работе, но со всеми их полями: иначе «Всего за день» неверно.
    function openDaySplit(which, taskId) {
        const day = dayOf(which);
        const groups = daySplitGroups(day)
            .filter((g) => !taskId || g.fields.some((f) => f.job.task_id === taskId));
        const field = (g, gi, f, fi) => {
            const step = (delta, sign, off) => '<button type="button" data-split="' + gi + '" data-field="' + fi +
                '" data-delta="' + delta + '" aria-label="' + sign + '1/2 ' + escapeHtml(dayPlace(f.job)) + '"' +
                (off ? ' disabled' : '') + '>' + sign + '</button>';
            // Записанные часы здесь не обнуляют: «не был(а)» — нажать на человека. Пустое можно.
            const least = f.was ? 0.5 : 0;
            // Предложенный 0 (день уже полон на других полях) никто не выбирал.
            const blank = !f.h && !f.set;
            return '<div class="split__field" data-testid="split-field" data-job="' + f.job.task_id + '">' +
                '<div class="split__name with-mark">' + jobMark(f.job.title) + '<div><b>' + escapeHtml(dayPlace(f.job)) + '</b>' +
                (dayPlace(f.job) !== f.job.title ? '<span>' + escapeHtml(f.job.title) + '</span>' : '') + '</div></div>' +
                (f.fixed
                    ? '<div class="split__fixed"><b>' + escapeHtml(fmtHoursUnit(f.h)) + '</b><span>' +
                      escapeHtml(t('splitOwn')) + '</span></div>'
                    : '<div class="day-stepper">' + step(-0.5, '−', !blank && f.h - 0.5 < least) +
                      '<output>' + escapeHtml(blank ? '—' : fmtHoursUnit(f.h)) + '</output>' +
                      step(0.5, '+', daySplitSum(g) > 23.5) + '</div>') + '</div>';
        };
        const html = () => groups.map((g, gi) =>
            '<div class="split" data-testid="split-group"><p class="split__who">' + escapeHtml(g.names.join(', ')) + '</p>' +
            (splitNoRate(g).length ? '<p class="warn-text">' +
                escapeHtml(t('dayNoRate', { names: splitNoRate(g).join(', ') })) + '</p>' : '') +
            g.fields.map((f, fi) => field(g, gi, f, fi)).join('') +
            '<p class="split__sum" data-testid="split-sum">' +
            escapeHtml(t('splitSum', { h: fmtHoursUnit(daySplitSum(g)) })) + '</p></div>').join('');
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(dayHoursTitle(which)) + '</h3>' +
            '<p class="muted">' + escapeHtml(fmtDay(day.date, 'long')) + '</p>' +
            '<div id="splitBody" data-testid="day-split">' + html() + '</div>' +
            '<p class="muted day-note">' + escapeHtml(taskId ? t('splitNoteJob') : t('splitNote')) + '</p>' +
            (taskId ? '<button type="button" class="btn btn--outline btn--block" id="splitByPeople" ' +
                'data-testid="split-by-people">' + escapeHtml(t('splitByPeople')) + '</button>' : '') +
            '<div class="inv-sticky"><button type="button" class="btn btn--primary btn--block btn--big" ' +
            'id="splitSave" data-testid="split-save">' + escapeHtml(t('splitSave')) + '</button>' +
            sheetExitHtml() + '</div>');
        const body = sheet.querySelector('#splitBody');
        body.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-split]');
            if (!b) return;
            const f = groups[b.getAttribute('data-split')].fields[b.getAttribute('data-field')];
            f.h = Math.max(0, f.h + parseFloat(b.getAttribute('data-delta')));
            f.set = true;
            body.innerHTML = html();
        });
        sheet.querySelector('#splitSave').addEventListener('click', () => daySplitSave(sheet, which, day, groups));
        const other = sheet.querySelector('#splitByPeople');
        if (other) other.addEventListener('click', () => openHoursEntry(taskId));
    }

    function daySplitSave(sheet, which, day, groups) {
        const from = state.view;
        const changed = groups.flatMap((g) => g.fields.map((f) => ({ g: g, f: f })))
            .filter((x) => !x.f.fixed && (x.f.h ? x.f.h !== x.f.was : x.f.set))
            // сначала убавить: иначе день на мгновение вышел бы больше 24 ч
            .sort((a, b) => (a.f.h - a.f.was) - (b.f.h - b.f.was));
        return dayRun(async () => {
            if (!changed.length) { closeSheet(); return; }
            sheet.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            // Часы на других полях — какими они станут к этой отправке: предыдущие уже дойдут.
            let jobs = day.jobs;
            const ops = changed.flatMap(({ g, f }) => {
                // 0 ч: снять с этого поля, как «На этом поле не был(а)» у одного человека.
                if (!f.h) {
                    return g.ids.map((id, i) => {
                        const off = { kind: 'person',
                            body: { work_date: day.date, task_id: f.job.task_id, user_id: id, hours: '0.00', seen: f.seen },
                            label: { job: dayTitle(f.job), who: g.names[i], h: 0 } };
                        jobs = applyToJobs(jobs, off);
                        return off;
                    });
                }
                const seen = {};
                const seenOther = {};
                g.ids.forEach((id) => {
                    seen[id] = f.seen;
                    seenOther[id] = String(jobs.reduce((sum, j) => (j.task_id === f.job.task_id ? sum
                        : j.people.reduce((s, p) => (p.user_id === id ? s + num(p.hours) : s), sum)), 0));
                });
                const op = {
                    kind: 'job',
                    body: { work_date: day.date, task_id: f.job.task_id, hours: f.h.toFixed(2),
                        seen: seen, seen_other: seenOther, whole_day: true },
                    label: { job: dayTitle(f.job),
                        who: g.names.join(', '), h: f.h }
                };
                jobs = applyToJobs(jobs, op);
                return op;
            });
            const out = await outboxSubmit(ops);
            // Пока ждали, могли закрыть окошко и открыть другую шторку — её не трогаем.
            if (sheet.isConnected) closeSheet();
            out.sent.forEach((s) => {
                const res = s.res || {};
                if (res.created || res.changed) askNote(s.item.body.task_id, day.date, res.created > 0);
            });
            // Часть полей могла не записаться, а часть — ждать связи: говорим обо всём.
            const notes = out.refused.map((it) => ({ text: it.error, job: it.label.job }))
                .concat(out.sent.map((s) => ({ text: jobNotes(s.res), job: s.item.label.job })))
                .filter((x) => x.text).map((x) => x.job + ': ' + x.text);
            if (out.sent.length || out.refused.length) await dayReload(out);
            dayRerender();
            // Записали из «Работ» — часы на карточке тоже свежие.
            if (state.view === 'tasks' && out.sent.length) {
                try {
                    state.tasks = await api.getTasks();
                    renderTasks();
                } catch (err) { state.tasks = null; }
            }
            if (out.queued) {
                toast([outboxSavedText()].concat(notes).join(' '), 'error');
                return;
            }
            const ids = Array.from(new Set(changed.flatMap((x) => x.g.ids)));
            const free = Array.from(new Set(changed.flatMap((x) => splitNoRate(x.g))));
            toast([notes.length ? '' : t('splitSaved', { n: peopleCount(ids.length) }), notes.join('. '),
                free.length ? t('dayNoRate', { names: free.join(', ') }) : ''
            ].filter(Boolean).join('. '), notes.length ? 'error' : 'success');
            // Спрашиваем «закончили?» по тем работам, что были в окошке.
            const shown = new Set(groups.flatMap((g) => g.fields.map((f) => f.job.task_id)));
            askAfterSave(from, () => dayOf(which).jobs.filter((j) => shown.has(j.task_id)));
        });
    }

