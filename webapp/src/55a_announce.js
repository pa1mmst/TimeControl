    /* ========================================================
     * 16c. «НАПИСАТЬ ЛЮДЯМ» (доска #82): кому и что → проверка (кто получит, на каком языке)
     *      → «Отправить». Без «Отправить» ничего не уходит. Переводит сервер.
     * ======================================================== */
    const ANN_MAX = 1000;        // то же в app/routers/messages.py
    const ANN_WAIT_MS = 60000;   // сервер ждёт перевод до 40 с
    const ANN_FEW = 7;           // столько людей видно без «Найти…»
    const MEGA_ICON = btnIcon('<path d="M4 10v4h3l9 5V5l-9 5H4zM19.5 9a4 4 0 0 1 0 6M7 14l1.5 6H11"/>');
    let ann = null; // открытое окно; новое открытие — новый объект, и поздний ответ его не заменит

    // pre — что уже сказано голосом: {to, task_id, user_id, text}.
    function openAnnounce(pre) {
        const a = ann = Object.assign({ to: null, task_id: null, user_id: null, text: '' }, pre || {});
        const sheet = openSheet('<div data-testid="ann-sheet" data-ann-box></div>', () => { if (ann === a) ann = null; });
        a.box = sheet.querySelector('[data-ann-box]');
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-ann]');
            if (b && annLive(a) && !a.busy) annClick(a, b);
        });
        sheet.addEventListener('input', (ev) => {
            if (ev.target.matches('[data-ann-text]')) {
                a.text = ev.target.value;
                a.error = '';
                const said = a.box.querySelector('[data-testid="ann-error"]');
                if (said) said.remove();
            } else if (ev.target.matches('[data-ann-find]')) {
                a.box.querySelector('[data-ann-people]').innerHTML = annPeopleHtml(a, ev.target.value);
            }
        });
        annLoad(a);
    }

    function annLive(a) { return ann === a && a.box.isConnected; }

    async function annLoad(a) {
        a.box.innerHTML = annWaitHtml(t('annTitle'));
        try {
            a.options = await api.request('/messages/options', { quiet: true });
        } catch (err) {
            if (!annLive(a)) return;
            a.box.innerHTML = '<h3 class="sheet__title">' + escapeHtml(t('annTitle')) + '</h3>' +
                '<p class="form-error">' + escapeHtml(err.message) + '</p><div class="sheet__actions">' +
                annBtn('btn--primary', 'load', t('retry')) + '</div>' + sheetExitHtml();
            return;
        }
        if (!annLive(a)) return;
        if (annTarget(a) && a.text.trim()) annPreview(a);
        else annCompose(a);
    }

    // Выбрано ли, кому: «одной работе» без работы — ещё нет.
    function annTarget(a) {
        if (a.to === 'all') return true;
        if (a.to === 'job') return a.options.jobs.some((j) => j.id === a.task_id);
        return a.to === 'person' && a.options.people.some((p) => p.id === a.user_id);
    }

    function annBtn(cls, act, text, more) {
        return '<button type="button" class="btn btn--block btn--big ' + cls + '" data-ann="' + act +
            '" data-testid="ann-' + act + '"' + (more || '') + '>' + escapeHtml(text) + '</button>';
    }

    function annWaitHtml(title) {
        return '<h3 class="sheet__title" role="status">' + escapeHtml(title) + '</h3>' +
            '<div class="cmd-think"><span class="spinner"></span></div>' + sheetExitHtml();
    }

    function annChip(act, value, label, on, mark) {
        return '<button type="button" class="chip' + (on ? ' chip--on' : '') + '" data-ann="' + act +
            '" data-value="' + escapeHtml(String(value)) + '" aria-pressed="' + !!on + '" data-testid="ann-' + act + '">' +
            (mark || '') + escapeHtml(label) + '</button>';
    }

    function annPeopleHtml(a, query) {
        const rows = a.options.people.filter((p) => matchesQuery(p.name, query));
        if (!rows.length) return '<p class="muted">' + escapeHtml(t('cmdNoOne')) + '</p>';
        return '<div class="day-checks">' + rows.map((p) => {
            const on = p.id === a.user_id;
            return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" data-ann="man" data-value="' +
                p.id + '" role="radio" aria-checked="' + on + '" data-testid="ann-man">' +
                '<span class="day-box day-box--round" aria-hidden="true"></span><span class="day-row__who"><b>' +
                escapeHtml(p.name) + '</b>' + (p.telegram ? '' : '<span>' + escapeHtml(t('annNoTg')) + '</span>') +
                '</span></button>';
        }).join('') + '</div>';
    }

    function annCompose(a) {
        a.preview = null;
        let which = '';
        if (a.to === 'job') {
            which = a.options.jobs.length
                ? '<div class="chip-row ann-which">' + a.options.jobs.map((j) => annChip('task', j.id,
                    j.title + ' · ' + j.count, j.id === a.task_id, jobMark(j.title))).join('') + '</div>'
                : '<p class="muted" data-testid="ann-no-jobs">' + escapeHtml(t('annNoJobs')) + '</p>';
        } else if (a.to === 'person') {
            which = '<div class="ann-which">' + (a.options.people.length > ANN_FEW
                ? '<input type="search" class="search-field" data-ann-find placeholder="' + escapeHtml(t('cmdFind')) +
                  '" data-testid="ann-find">' : '') +
                '<div data-ann-people>' + annPeopleHtml(a, '') + '</div></div>';
        }
        a.box.innerHTML = '<h3 class="sheet__title">' + escapeHtml(t('annTitle')) + '</h3>' +
            '<h4 class="sheet__h3">' + escapeHtml(t('annTo')) + '</h4><div class="chip-row">' +
            [['all', t('annAll')], ['job', t('annJob')], ['person', t('annPerson')]].map((x) =>
                annChip('to', x[0], x[1], a.to === x[0])).join('') + '</div>' + which +
            '<div class="form"><h4 class="sheet__h3">' + escapeHtml(t('annText')) + '</h4>' +
            '<textarea rows="4" maxlength="' + ANN_MAX + '" data-ann-text aria-label="' + escapeHtml(t('annText')) +
            '" data-testid="ann-text">' + escapeHtml(a.text) + '</textarea></div>' +
            '<p class="muted">' + escapeHtml(t('annHint') + (state.commandOn ? ' ' + t('annHintVoice') : '')) + '</p>' +
            (a.error ? '<p class="form-error" role="alert" data-testid="ann-error">' + escapeHtml(a.error) + '</p>' : '') +
            '<div class="sheet__actions">' + annBtn('btn--primary', 'next', t('annNext')) + '</div>' + sheetExitHtml();
    }

    function annBody(a) {
        return { to: a.to, task_id: a.to === 'job' ? a.task_id : null,
            user_id: a.to === 'person' ? a.user_id : null, text: a.text.trim() };
    }

    function annScroll(a) {
        const sheet = a.box.closest('.sheet');
        if (sheet) sheet.scrollTop = 0;
    }

    // why — что сказать над проверкой (список людей поменялся).
    async function annPreview(a, why) {
        a.error = '';
        a.busy = true;
        a.box.innerHTML = annWaitHtml(t('annTranslating'));
        annScroll(a);
        try {
            const res = await api.request('/messages/preview',
                { method: 'POST', body: annBody(a), quiet: true, timeout: ANN_WAIT_MS });
            if (!annLive(a)) return;
            a.preview = res;
            annCheck(a, why);
        } catch (err) {
            if (!annLive(a)) return;
            a.error = err.message;
            annCompose(a);
        } finally {
            a.busy = false;
        }
    }

    function annCheck(a, why) {
        const p = a.preview;
        const n = p.seen.length;
        a.box.innerHTML = '<h3 class="sheet__title" data-testid="ann-title">' +
            escapeHtml(n ? t('annCount', { n: peopleCount(n) }) : t('annNoOne')) + '</h3>' +
            (why ? '<p class="form-error" role="alert">' + escapeHtml(why) + '</p>' : '') +
            // Ниже переводы — своё, что сказано или написано, тоже видно (числа сверить).
            (p.groups.some((g) => g.text !== a.text.trim())
                ? '<div class="cmd-step" data-testid="ann-yours"><h4>' + escapeHtml(t('annYours')) + '</h4>' +
                  '<p class="ann-msg">' + escapeHtml(a.text.trim()) + '</p></div>' : '') +
            p.groups.map((g) => '<div class="cmd-step" data-testid="ann-group" data-lang="' + escapeHtml(g.lang) + '"><h4>' +
                escapeHtml(t('annLang.' + g.lang) + ' · ' + g.names.length) + '</h4>' +
                '<p class="ann-msg">' + escapeHtml(g.text) + '</p>' +
                '<p class="muted">' + escapeHtml(g.names.join(', ')) + '</p>' +
                (g.translated ? '' : '<p class="warn-text" data-testid="ann-untranslated">' +
                    escapeHtml(t('annUntranslated')) + '</p>') + '</div>').join('') +
            (p.no_telegram.length ? '<p class="warn-text" data-testid="ann-no-telegram">' +
                escapeHtml(t('annNoTelegram', { names: p.no_telegram.join(', ') })) + '</p>' : '') +
            '<div class="sheet__actions">' + (n ? annBtn('btn--primary', 'send', t('annSend')) : '') +
            annBtn('btn--outline', 'back', t('annBack')) + '</div>' + sheetExitHtml();
        annScroll(a);
    }

    // Пока отправка идёт, «Назад» и «Отмена» тоже заблокированы: уйдёт всё равно.
    function annLock(a, on) {
        a.busy = on;
        a.box.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    }

    async function annSend(a) {
        annLock(a, true);
        try {
            // Тот же текст тем же людям из другого окна («Обед!» днём и вечером) спрашиваем,
            // а не молча считаем повтором.
            const body = Object.assign(annBody(a), { seen: a.preview.seen });
            const res = await api.askRepeat('/messages/send' + JSON.stringify(body), '/messages/send',
                body, t('annAgainConfirm'));
            if (annLive(a)) closeSheet(true);
            toast(t('annSent', { n: peopleCount(res.sent) }), 'success');
        } catch (err) {
            if (!annLive(a)) { toast(err.message, 'error'); return; }
            annLock(a, false);
            if (err.status === 409) annPreview(a, err.message);
            else if (err.status) toast(err.message, 'error');
        }
    }

    function annClick(a, b) {
        const act = b.getAttribute('data-ann');
        const value = b.getAttribute('data-value');
        if (act === 'load') annLoad(a);
        else if (act === 'to' || act === 'task' || act === 'man') {
            if (act === 'to') a.to = value;
            else if (act === 'task') a.task_id = Number(value);
            else a.user_id = Number(value);
            a.error = '';
            const sheet = a.box.closest('.sheet');
            const at = sheet.scrollTop;
            annCompose(a);
            sheet.scrollTop = at;
        } else if (act === 'next') {
            a.error = !annTarget(a) ? t('annNeedTo') : !a.text.trim() ? t('annNeedText') : '';
            if (a.error) annCompose(a);
            else annPreview(a);
        } else if (act === 'back') annCompose(a);
        else if (act === 'send') annSend(a);
    }
