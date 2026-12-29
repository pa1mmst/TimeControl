    /* ========================================================
     * 16b. СКАЗАТЬ ГОЛОСОМ (доска #78): руководитель говорит фразу, сервер отвечает вопросом
     *      или списком того, что изменится; пишется только после «Да, записать» — теми же
     *      запросами, что у ручного ввода. Кнопки нет, пока на сервере не настроено.
     * ======================================================== */
    const CMD_MAX_S = 30;     // то же в app/services/speech.py
    const CMD_RATE = 16000;
    const CMD_WAIT_MS = 90000; // распознать и понять фразу
    const CMD_FEW = 7;        // столько вариантов видно сразу, без «Найти…»
    const MIC_ICON = btnIcon('<rect x="9" y="3" width="6" height="11" rx="3"/>' +
        '<path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>');
    // Открытое окно: {phase, box, rec, wav, plan, answers, skip, ...}. Новая фраза — новый объект,
    // поэтому ответ на прежнюю её не заменит.
    let cmd = null;

    function cmdButtonHtml() {
        return state.commandOn ? '<button type="button" class="btn btn--outline btn--block btn--big cmd-open" ' +
            'data-action="cmd-open" data-testid="cmd-open">' + MIC_ICON + escapeHtml(t('cmdOpen')) + '</button>' : '';
    }

    // Один раз за запуск: есть ли голос. Нет ответа — просто нет кнопки.
    async function cmdLoad() {
        if (state.commandOn !== undefined) return;
        state.commandOn = false;
        try {
            state.commandOn = (await api.request('/command', { quiet: true })).on;
        } catch (err) { state.commandOn = undefined; return; }
        if (state.commandOn && state.view === 'manager-dash') renderManagerDash();
    }

    function cmdBtn(cls, act, text, more) {
        return '<button type="button" class="btn btn--block btn--big ' + cls + '" data-cmd="' + act +
            '" data-testid="cmd-' + act + '"' + (more || '') + '>' + escapeHtml(text) + '</button>';
    }

    function cmdHeardHtml(c) {
        return '<div class="cmd-heard"><p class="muted" data-testid="cmd-heard">' +
            escapeHtml(t('cmdHeard', { text: c.plan.text })) + '</p>' +
            '<button type="button" class="btn btn-small" data-cmd="edit" data-testid="cmd-edit">' +
            escapeHtml(t('cmdEdit')) + '</button></div>';
    }

    /* --- Окно --- */
    function cmdOpen() {
        if (cmd) cmdClosed(cmd); // «сказать ещё раз»: прежнюю фразу больше не ждём
        const c = cmd = { phase: 'asking', answers: {}, skip: [] };
        const sheet = openSheet('<div data-testid="cmd-sheet" data-cmd-box></div>', () => cmdClosed(c));
        const box = c.box = sheet.querySelector('[data-cmd-box]');
        const here = () => cmd && cmd.box === box;
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-cmd], [data-cmd-pick]');
            if (b && here()) cmdClick(cmd, b);
        });
        sheet.addEventListener('input', (ev) => {
            if (here() && ev.target.matches('[data-cmd-find]')) cmdFind(cmd, ev.target.value);
        });
        // «Готово» на клавиатуре телефона
        sheet.addEventListener('submit', (ev) => {
            ev.preventDefault();
            if (here()) { if (cmd.phase === 'edit') cmdText(cmd); else cmdAnswer(cmd); }
        });
        cmdRecord(c);
    }

    // Окно закрыли: микрофон отпускаем, неподтверждённое не пишем. Начатая запись доходит до конца.
    function cmdClosed(c) {
        cmdMicOff(c);
        c.closed = true;
        if (cmd === c) cmd = null;
        if (c.phase === 'written') refreshShown(); // под окном ещё прежние данные
    }

    function cmdLive(c) { return cmd === c && !c.closed; }

    function cmdRender(c) {
        if (!cmdLive(c)) return;
        const html = { asking: cmdListenHtml, recording: cmdListenHtml, thinking: cmdThinkHtml, ask: cmdAskHtml,
            check: cmdCheckHtml, writing: cmdCheckHtml, written: cmdCheckHtml, nothing: cmdCheckHtml,
            unclear: cmdFailHtml, failed: cmdFailHtml, edit: cmdEditHtml }[c.phase];
        c.box.innerHTML = html(c);
        const input = c.box.querySelector('[data-cmd-focus]');
        if (input) input.focus();
        const sheet = c.box.closest('.sheet');
        if (sheet && c.phase !== 'writing') sheet.scrollTop = 0;
    }

    function cmdListenHtml(c) {
        const on = c.phase === 'recording';
        return '<h3 class="sheet__title">' + escapeHtml(on ? t('cmdSpeak') : t('cmdMicWait')) + '</h3>' +
            '<p class="cmd-time' + (on ? ' is-on' : '') + '" data-cmd-time data-testid="cmd-time">' + voiceClock(0) + '</p>' +
            '<p class="muted">' + escapeHtml(t('cmdExamples')) + '</p><ul class="cmd-examples">' +
            [t('cmdExample1'), t('cmdExample2'), t('cmdExample3')].map((x) => '<li>' + escapeHtml(x) + '</li>').join('') +
            '</ul><div class="sheet__actions">' +
            cmdBtn('btn--primary', 'stop', t('cmdReady'), on ? '' : ' disabled') +
            cmdBtn('btn--outline', 'edit', t('cmdType')) + '</div>' + sheetExitHtml();
    }

    function cmdThinkHtml() {
        return '<h3 class="sheet__title" role="status">' + escapeHtml(t('cmdThinking')) + '</h3>' +
            '<div class="cmd-think"><span class="spinner"></span></div>' + sheetExitHtml();
    }

    function cmdFailHtml(c) {
        const unclear = c.phase === 'unclear';
        return '<h3 class="sheet__title">' + escapeHtml(unclear ? t('cmdUnclear') : t('cmdFailed')) + '</h3>' +
            (unclear ? cmdHeardHtml(c) : '<p data-testid="cmd-error">' + escapeHtml(c.error) + '</p>') +
            '<div class="sheet__actions">' +
            (c.again ? cmdBtn('btn--primary', 'retry', t('retry')) : '') +
            cmdBtn(c.again ? 'btn--outline' : 'btn--primary', 'speak', t('cmdAgain')) +
            (unclear ? '' : cmdBtn('btn--outline', 'edit', t('cmdType'))) + '</div>' + sheetExitHtml('close');
    }

    function cmdEditHtml(c) {
        return '<form class="form" data-cmd-form><h3 class="sheet__title">' + escapeHtml(t('cmdEditTitle')) + '</h3>' +
            '<textarea rows="4" maxlength="1000" data-cmd-value data-cmd-focus data-testid="cmd-text">' +
            escapeHtml(c.plan ? c.plan.text : '') + '</textarea><div class="sheet__actions">' +
            cmdBtn('btn--primary', 'text', t('cmdReady')) + '</div></form>' + sheetExitHtml();
    }

    /* --- Вопрос: имя или число не ясны --- */
    function cmdOptionHtml(c, q, o) {
        const on = c.picked && c.picked.indexOf(o.id) !== -1;
        const many = q.kind === 'many';
        return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" data-cmd-pick="' +
            escapeHtml(String(o.id)) + '" data-testid="cmd-option"' +
            (many ? ' role="checkbox" aria-checked="' + !!on + '"' : '') + '>' +
            (many ? '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' : '') +
            (q.of === 'job' ? jobMark(o.label) : '') +
            '<span class="day-row__who"><b>' + escapeHtml(o.label) + '</b>' +
            (o.sub ? '<span>' + escapeHtml(o.sub) + '</span>' : '') + '</span></button>';
    }

    // Похожие — сразу; остальные ниже, длинный список — с «Найти…».
    function cmdOptionsHtml(c, q, query) {
        const fits = q.options.filter((o) => matchesQuery(o.label + ' ' + o.sub, query));
        const list = (rows) => (rows.length ? '<div class="day-checks">' +
            rows.map((o) => cmdOptionHtml(c, q, o)).join('') + '</div>' : '');
        if (query || !q.likely) return list(fits) || '<p class="muted">' + escapeHtml(t('cmdNoOne')) + '</p>';
        const rest = q.options.slice(q.likely);
        return list(q.options.slice(0, q.likely)) + (rest.length
            ? '<h4 class="sheet__h3">' + escapeHtml(t('cmdOthers')) + '</h4>' + list(rest) : '');
    }

    function cmdAskHtml(c) {
        const q = c.plan.questions[0];
        const options = q.options || [];
        const pick = q.kind === 'one' || q.kind === 'many';
        let h = cmdHeardHtml(c) + '<h3 class="sheet__title" data-testid="cmd-question">' + escapeHtml(q.text) + '</h3>';
        if (pick) {
            h += (options.length > CMD_FEW ? '<input type="search" class="search-field" data-cmd-find placeholder="' +
                escapeHtml(t('cmdFind')) + '" data-testid="cmd-find">' : '') +
                '<div data-cmd-options>' + cmdOptionsHtml(c, q, '') + '</div>';
        } else {
            h += '<form class="form" data-cmd-form><div class="cmd-value"><input type="' +
                (q.kind === 'phone' ? 'tel' : 'text') + '"' + (q.kind === 'number' ? ' inputmode="' +
                (q.whole ? 'numeric' : 'decimal') + '"' : '') + ' value="' + escapeHtml(q.value || '') +
                '" autocomplete="off" aria-label="' + escapeHtml(q.text) +
                '" data-cmd-value data-cmd-focus data-testid="cmd-value">' +
                (q.unit ? '<span>' + escapeHtml(q.unit) + '</span>' : '') + '</div>' +
                (options.length ? '<div class="chip-row">' + options.map((o) => '<button type="button" class="chip" data-cmd-pick="' +
                    escapeHtml(o.id) + '">' + escapeHtml(o.label) + '</button>').join('') + '</div>' : '') +
                (c.bad ? '<p class="form-error" data-testid="cmd-bad">' + escapeHtml(t('cmdBadValue')) + '</p>' : '') + '</form>';
        }
        h += '<div class="sheet__actions">' +
            (q.kind === 'one' ? '' : cmdBtn('btn--primary', 'answer', t('cmdReady'),
                q.kind === 'many' && !(c.picked || []).length ? ' disabled' : '')) +
            (c.plan.draft.commands.length - c.skip.length > 1 ? cmdBtn('btn--outline', 'skip', t('cmdSkip')) : '') +
            cmdBtn('btn--outline', 'speak', t('cmdAgain')) + '</div>';
        return h + sheetExitHtml();
    }

    function cmdFind(c, query) {
        c.box.querySelector('[data-cmd-options]').innerHTML = cmdOptionsHtml(c, c.plan.questions[0], query.trim());
    }

    /* --- «Записать?»: что изменится --- */
    function cmdRowHtml(r) {
        return '<div class="cmd-row' + (r.off ? ' is-off' : '') + '"><div class="cmd-row__name">' + escapeHtml(r.name) + '</div>' +
            (r.value || r.was ? '<div class="cmd-row__value' + (r.big && !r.off ? ' is-big' : '') + '">' +
                (r.was ? '<span class="cmd-was">' + escapeHtml(t('cmdWas', { v: r.was })) + '</span> ' : '') +
                escapeHtml(r.value) + '</div>' : '') +
            (r.note ? '<div class="cmd-row__note">' + escapeHtml(r.note) + '</div>' : '') + '</div>';
    }

    function cmdStepHtml(c, s) {
        const state_ = !s.calls.length || !s.state ? '' : '<p class="cmd-state' + (s.state === 'failed' ? ' warn-text' : '') +
            '" data-testid="cmd-state">' + escapeHtml(s.state === 'done' ? t('cmdStepDone')
                : s.state === 'failed' ? t('cmdStepFailed', { why: s.error }) : t('cmdStepNow')) + '</p>';
        // Убрать можно, пока ничего не записано и осталось что-то ещё.
        const drop = c.phase === 'check' && c.plan.steps.length > 1
            ? '<button type="button" class="btn btn-small" data-cmd="drop" data-step="' + s.cmd + '" data-testid="cmd-drop">' +
                escapeHtml(t('cmdDrop')) + '</button>' : '';
        const where = s.job ? '<p class="with-mark">' + jobMark(s.job) + '<span><b>' + escapeHtml(s.job) + '</b>' +
            (s.sub ? '<br>' + escapeHtml(s.sub) : '') + '</span></p>'
            : s.sub ? '<p><b>' + escapeHtml(s.sub) + '</b></p>' : '';
        return '<div class="cmd-step" data-testid="cmd-step" data-type="' + s.type + '"><div class="cmd-step__head"><h4>' +
            escapeHtml(s.title) + '</h4>' + drop + '</div>' + where +
            (s.stop ? '<p class="warn-text" data-testid="cmd-wont">' + escapeHtml(t('cmdWontWrite', { why: s.stop })) + '</p>' : '') +
            s.rows.map(cmdRowHtml).join('') +
            s.notes.map((n) => '<p class="cmd-note">' + escapeHtml(n) + '</p>').join('') + state_ + '</div>';
    }

    function cmdCheckHtml(c) {
        const title = { check: t('cmdCheck'), nothing: t('cmdNothing'), writing: t('cmdWriting'), written: t('cmdPartly') }[c.phase];
        let buttons = '';
        if (c.phase === 'check') {
            buttons = cmdBtn('btn--primary', 'yes', t('cmdYes')) + cmdBtn('btn--outline', 'speak', t('cmdNo'));
        } else if (c.phase === 'nothing') {
            buttons = cmdBtn('btn--primary', 'speak', t('cmdAgain'));
        } else if (c.phase === 'written') {
            buttons = c.lost ? cmdBtn('btn--primary', 'yes', t('retry')) : '';
        }
        return (c.phase === 'check' || c.phase === 'nothing' ? cmdHeardHtml(c) : '') +
            '<h3 class="sheet__title" data-testid="cmd-title">' + escapeHtml(title) + '</h3>' +
            c.plan.steps.map((s) => cmdStepHtml(c, s)).join('') +
            '<div class="sheet__actions">' + buttons + '</div>' +
            sheetExitHtml(c.phase === 'check' ? 'cancel' : 'close');
    }

    /* --- Нажатия --- */
    function cmdClick(c, b) {
        const act = b.getAttribute('data-cmd');
        if (b.hasAttribute('data-cmd-pick')) cmdPick(c, b);
        else if (act === 'stop') cmdStop(c);
        else if (act === 'speak') cmdOpen();
        else if (act === 'edit') { cmdMicOff(c); c.phase = 'edit'; cmdRender(c); }
        else if (act === 'text') cmdText(c);
        else if (act === 'retry') c.again();
        else if (act === 'answer') cmdAnswer(c);
        else if (act === 'skip') cmdRecheck(c, null, c.plan.questions[0].cmd);
        else if (act === 'drop') cmdRecheck(c, null, parseInt(b.getAttribute('data-step'), 10));
        else if (act === 'yes') cmdWrite(c);
    }

    function cmdPick(c, b) {
        const q = c.plan.questions[0];
        const o = q.options.find((x) => String(x.id) === b.getAttribute('data-cmd-pick'));
        if (q.kind !== 'many') { cmdRecheck(c, o.id); return; }
        c.picked = c.picked || [];
        const at = c.picked.indexOf(o.id);
        if (at === -1) c.picked.push(o.id); else c.picked.splice(at, 1);
        b.outerHTML = cmdOptionHtml(c, q, o);
        c.box.querySelector('[data-cmd="answer"]').disabled = !c.picked.length;
    }

    function cmdAnswer(c) {
        const q = c.plan.questions[0];
        if (q.kind === 'many') { cmdRecheck(c, c.picked); return; }
        const value = c.box.querySelector('[data-cmd-value]').value.trim();
        if (value) cmdRecheck(c, value);
    }

    function cmdText(c) {
        const text = c.box.querySelector('[data-cmd-value]').value.trim();
        if (!text) return;
        const next = cmd = { phase: 'thinking', answers: {}, skip: [], box: c.box, plan: c.plan };
        state._sheetClose = () => cmdClosed(next);
        cmdAsk(next, () => api.request('/command/parse',
            { method: 'POST', body: { text: text }, quiet: true, timeout: CMD_WAIT_MS }));
    }

    /* --- Запросы: понять фразу, проверить ответ --- */
    async function cmdAsk(c, send) {
        c.phase = 'thinking';
        c.again = null;
        cmdRender(c);
        try {
            const plan = await send();
            if (cmdLive(c)) cmdShow(c, plan);
        } catch (err) {
            if (!cmdLive(c)) return;
            c.phase = 'failed';
            c.error = err.message;
            // Не дошло или сервер занят — та же фраза ещё раз; плохую запись повторять нечего.
            c.again = !err.status || err.status >= 500 ? () => cmdAsk(c, send) : null;
            cmdRender(c);
        }
    }

    function cmdShow(c, plan) {
        c.plan = plan;
        c.picked = null;
        c.phase = plan.status;
        cmdRender(c);
    }

    // answer — ответ на первый вопрос; drop — номер команды, которую не записываем.
    async function cmdRecheck(c, answer, drop) {
        if (c.busy) return;
        const asked = c.plan.questions[0];
        const answers = Object.assign({}, c.answers);
        const skip = drop === undefined ? c.skip : c.skip.concat(drop);
        if (drop === undefined) answers[asked.id] = answer;
        c.busy = true;
        c.box.classList.add('is-busy');
        try {
            const plan = await api.request('/command/check', { method: 'POST', body: {
                text: c.plan.text, key: c.plan.key, draft: c.plan.draft, answers: answers, skip: skip } });
            c.answers = answers;
            c.skip = skip;
            if (!cmdLive(c)) return;
            // Тот же вопрос снова — ответ не подошёл (буквы вместо числа, короткий номер).
            c.bad = !!(asked && plan.questions[0] && plan.questions[0].id === asked.id);
            cmdShow(c, plan);
        } catch (err) {
            if (err.status) toast(err.message, 'error');
        } finally {
            c.busy = false;
            c.box.classList.remove('is-busy');
        }
    }

    /* --- «Да, записать»: запросы по порядку --- */
    // «$c0» — номер записи, которую создал один из прошлых запросов.
    function cmdFill(value, made) {
        if (typeof value === 'string') return Object.prototype.hasOwnProperty.call(made, value) ? made[value] : value;
        if (Array.isArray(value)) return value.map((v) => cmdFill(v, made));
        if (value && typeof value === 'object') {
            return Object.keys(value).reduce((out, k) => { out[k] = cmdFill(value[k], made); return out; }, {});
        }
        return value;
    }

    function cmdMissing(call, made) {
        const text = call.path + JSON.stringify(call.body || {});
        return (text.match(/\$c\d+/g) || []).some((ref) => !(ref in made));
    }

    async function cmdWrite(c) {
        if (c.phase === 'writing') return;
        c.phase = 'writing';
        c.lost = false;
        c.made = c.made || {};
        for (const s of c.plan.steps) {
            if (!s.calls.length || s.state === 'done' || (s.state === 'failed' && !s.lost)) continue;
            if (c.lost) break;
            s.state = 'now';
            s.lost = false;
            cmdRender(c);
            const kept = [];
            for (const call of s.calls) {
                if (call.done) continue;
                if (cmdMissing(call, c.made)) { s.state = 'failed'; s.error = t('cmdNeedsFirst'); break; }
                const path = call.path.replace(/^\/api/, '').replace(/\$c\d+/g, (ref) => c.made[ref]);
                try {
                    const res = await api.request(path, { method: call.method, quiet: true,
                        body: call.body ? cmdFill(call.body, c.made) : undefined });
                    call.done = true;
                    if (call.save) c.made[call.save.as] = res[call.save.field];
                    // Пока смотрели, часы поменяли с другого телефона: сервер их не тронул и назвал людей.
                    if (res && res.kept) kept.push(...res.kept.concat(res.over || []).map((x) => x.name));
                } catch (err) {
                    s.state = 'failed';
                    s.error = err.message;
                    s.lost = c.lost = outboxStops(err);
                    if (c.lost) break;
                }
            }
            if (kept.length) { s.state = 'failed'; s.error = t('cmdKept', { names: kept.join(', ') }); }
            if (s.state === 'now') s.state = 'done';
        }
        const failed = c.plan.steps.some((s) => s.calls.length && s.state !== 'done');
        // Списки на других экранах перечитаются.
        state.users = null;
        state.clients = null;
        state.tasks = null;
        if (!failed) {
            if (cmdLive(c)) closeSheet();
            toast(t('cmdWritten'), 'success');
        } else if (cmdLive(c)) {
            c.phase = 'written';
            cmdRender(c);
        } else {
            toast(t('cmdPartly'), 'error');
        }
        await refreshShown();
    }

    /* --- Запись звука --- */
    function cmdMicOff(c) {
        clearInterval(c.timer);
        if (c.recorder && c.recorder.state !== 'inactive') c.recorder.stop();
        if (c.stream) c.stream.getTracks().forEach((track) => track.stop());
        c.stream = null;
    }

    function cmdFail(c, text) {
        cmdMicOff(c);
        if (!cmdLive(c)) return;
        c.phase = 'failed';
        c.error = text;
        cmdRender(c);
    }

    async function cmdRecord(c) {
        cmdRender(c);
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) {
            cmdFail(c, t('cmdNoRecord'));
            return;
        }
        try {
            c.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) { if (c.phase === 'asking') cmdFail(c, t('cmdNoMic')); return; }
        // Пока телефон спрашивал про микрофон, окно закрыли или стали писать текстом.
        if (!cmdLive(c) || c.phase !== 'asking') { cmdMicOff(c); return; }
        const chunks = [];
        try {
            c.recorder = new MediaRecorder(c.stream);
            c.stopped = new Promise((resolve) => { c.recorder.onstop = resolve; });
            c.recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
            c.recorder.start();
        } catch (err) { cmdFail(c, t('cmdNoRecord')); return; }
        c.chunks = chunks;
        c.phase = 'recording';
        cmdRender(c);
        const started = Date.now();
        c.timer = setInterval(() => {
            const seconds = (Date.now() - started) / 1000;
            const time = c.box.querySelector('[data-cmd-time]');
            if (time) time.textContent = voiceClock(seconds);
            // время вышло, или телефон сам остановил запись (например, позвонили)
            if (seconds >= CMD_MAX_S || c.recorder.state === 'inactive') cmdStop(c);
        }, 300);
    }

    async function cmdStop(c) {
        if (c.phase !== 'recording') return;
        c.phase = 'thinking';
        cmdRender(c);
        cmdMicOff(c);
        await c.stopped;
        let wav = null;
        try {
            wav = await voiceWav(new Blob(c.chunks, { type: c.recorder.mimeType }), CMD_RATE, CMD_MAX_S);
        } catch (err) { /* телефон не смог прочитать свою же запись */ }
        if (!cmdLive(c)) return;
        if (!wav || wav.seconds < 0.5) { cmdFail(c, wav ? t('voiceShort') : t('cmdNoRecord')); return; }
        cmdAsk(c, () => api.request('/command/listen',
            { method: 'POST', raw: wav.blob, quiet: true, timeout: CMD_WAIT_MS }));
    }
