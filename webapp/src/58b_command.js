    /* ========================================================
     * 16b. ГОЛОС (доска #78): микрофон в нижней панели (#navMic), руководитель спрашивает или говорит, что сделать.
     *      Сервер отвечает словами и строками из данных (доска #81), вопросом «кто это?» или списком
     *      того, что изменится; пишется только после «Да, записать» — теми же запросами, что у
     *      ручного ввода. Кнопки нет, пока на сервере не настроено.
     * ======================================================== */
    const CMD_MAX_S = 30;     // то же в app/services/speech.py
    const CMD_RATE = 16000;
    const CMD_WAIT_MS = 120000; // распознать (до 50 с) и понять (до 65 с): сервер сдаётся раньше телефона
    const CMD_FEW = 7;        // столько вариантов видно сразу, без «Найти…»
    const CMD_BARS = 21;      // столбиков в волне
    // Открытое окно: {phase, box, rec, wav, plan, answers, skip, ...}. Новая фраза — новый объект,
    // поэтому ответ на прежнюю её не заменит.
    let cmd = null;
    // Незаконченная запись: ключи отправки переживают закрытое окно и приложение, иначе
    // повторённая фраза записала бы деньги второй раз.
    const CMD_KEY = 'tc_cmd';  // {ключ фразы: {uid, at, plan, made}} — у каждой фразы своя запись
    let cmdMem = null;         // localStorage недоступен — помним, пока открыто приложение
    let cmdSending = false;    // запись идёт (окно могли закрыть)

    // Открыто окно голоса. Поздний ответ на прежнее нажатие его не закрывает и не заслоняет.
    function cmdOnTop() { return !!(cmd && cmd.box && cmd.box.isConnected); }

    function cmdStored() { return cmdMem || storeLoad(CMD_KEY, {}); }
    function cmdStore(all) { cmdMem = storeSave(CMD_KEY, all) ? null : all; }
    function cmdKeep(c) {
        const all = cmdStored();
        c.at = c.at || Date.now();
        all[c.plan.key] = { uid: state.user.id, at: c.at, plan: c.plan, made: c.made };
        cmdStore(all);
    }
    function cmdForget(c) {
        const all = cmdStored();
        delete all[c.plan.key];
        cmdStore(all);
    }
    // Самая старая незаконченная запись этого руководителя.
    function cmdLeft() {
        const all = cmdStored();
        return Object.keys(all).map((k) => all[k]).filter((x) => x && x.plan && state.user && x.uid === state.user.id)
            .sort((a, b) => a.at - b.at)[0] || null;
    }
    function cmdUnsent(plan) {
        return plan.steps.some((s) => s.calls.some((x) => x.state !== 'done' && x.state !== 'failed'));
    }

    // При запуске: сказанное в прошлый раз записалось не всё.
    function cmdOffer() {
        if (cmdLeft() && !$('#sheetRoot').innerHTML) cmdOpen();
    }

    // Один раз за запуск: есть ли голос. Нет ответа — просто нет кнопки.
    async function cmdLoad() {
        if (state.commandOn !== undefined) return;
        state.commandOn = false;
        try {
            state.commandOn = (await api.request('/command', { quiet: true })).on;
        } catch (err) { state.commandOn = undefined; return; }
        renderNav();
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
        if (cmdSending) { toast(t('cmdWriting')); return; }
        if (cmd) cmdClosed(cmd); // «сказать ещё раз»: прежнюю фразу больше не ждём
        const left = cmdLeft();
        const c = cmd = left ? { phase: 'written', plan: left.plan, made: left.made, at: left.at,
            lost: cmdUnsent(left.plan), past: true }
            : { phase: 'asking', answers: {}, skip: [] };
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
        if (!left) { cmdRecord(c); return; }
        cmdRender(c);
        if (!c.lost) cmdForget(c); // отказы показаны, дописывать нечего
    }

    // Окно закрыли: микрофон отпускаем, неподтверждённое не пишем. Начатая запись доходит до конца.
    function cmdClosed(c) {
        cmdMicOff(c);
        c.closed = true;
        if (cmd === c) cmd = null;
        if (c.phase === 'written') cmdRefresh(); // под окном ещё прежние данные
    }

    function cmdLive(c) { return cmd === c && !c.closed; }

    function cmdRender(c) {
        if (!cmdLive(c)) return;
        const html = { asking: cmdListenHtml, recording: cmdListenHtml, thinking: cmdThinkHtml, ask: cmdAskHtml,
            check: cmdCheckHtml, writing: cmdCheckHtml, written: cmdCheckHtml, nothing: cmdCheckHtml,
            answer: cmdAnswerHtml, unclear: cmdFailHtml, failed: cmdFailHtml, edit: cmdEditHtml }[c.phase];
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
            '<div class="cmd-wave" data-cmd-wave aria-hidden="true">' + '<i></i>'.repeat(CMD_BARS) + '</div>' +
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
            escapeHtml(c.typed || (c.plan ? c.plan.text : '')) + '</textarea><div class="sheet__actions">' +
            cmdBtn('btn--primary', 'text', t('cmdReady')) + '</div></form>' + sheetExitHtml();
    }

    /* --- Ответ на вопрос (доска #81) --- */
    // Словами ответила модель; строки под ответом — прямо из данных приложения.
    function cmdSaidHtml(a) {
        if (!a) return '';
        const from = a.table;
        return '<p class="cmd-answer" role="status" data-testid="cmd-answer">' + escapeHtml(a.text) + '</p>' +
            (from ? '<div class="cmd-step" data-testid="cmd-from">' +
                (from.head ? '<p class="cmd-note">' + escapeHtml(from.head) + '</p>' : '') +
                from.rows.map(cmdRowHtml).join('') +
                (from.more ? '<p class="cmd-note">' + escapeHtml(from.more) + '</p>' : '') + '</div>' : '');
    }

    function cmdAnswerHtml(c) {
        const go = c.plan.open;
        return cmdHeardHtml(c) + cmdSaidHtml(c.plan.answer) + '<div class="sheet__actions">' +
            (go ? cmdBtn('btn--primary', 'go', t('cmdGo', { what: cmdGoName(go) })) : '') +
            cmdBtn(go ? 'btn--outline' : 'btn--primary', 'speak', t('cmdAskMore')) + '</div>' + sheetExitHtml('close');
    }

    function cmdGoName(o) {
        switch (o.screen) {
            case 'today': return t('todayTitle');
            case 'day': return fmtDay(o.day);
            case 'jobs': return t('navTasks');
            case 'money': return t('navMoney');
            case 'people': return t('teamTabPeople');
            case 'invite': return t('cmdGo.invite', { name: o.name });
            case 'clients': return t('clientsTitle');
            case 'client_report': return t('cmdGo.client_report', { name: o.name });
            case 'inventory': return t('teamTabInventory');
            case 'payments': return t('givenTitle') + (o.name ? ', ' + o.name : '');
            case 'reports': return t('reportsTitle');
            case 'changes': return t('tabChanges');
            default: return o.name; // человек, работа, заказчик, вещь
        }
    }

    // Экран под ответом: те же входы, что у кнопок приложения.
    async function cmdGo(o) {
        closeSheet(true);
        // Пока экран читался, ушли на другой — окно поверх него не открываем.
        const over = (view, open) => { if (state.view === view && !$('#sheetRoot').innerHTML) open(); };
        switch (o.screen) {
            case 'today': return loadManagerDash();
            case 'day':
                await loadManagerDash();
                return state.view === 'manager-dash' && state.day ? dayRun(() => openDayOn(o.day)) : null;
            case 'jobs': state.tasksSeg = 'active'; return loadTasks();
            case 'job': return openMatrix(o.id);
            case 'money':
                state.payQuery = '';
                state.payPlace = null;
                state.payMonth = null;
                state.payWeek = o.day || null;
                return loadMoney();
            case 'person': return openUserSummary(o.id, o.day);
            case 'people': return loadTeam('people');
            case 'invite':
                await loadTeam('people');
                return over('team', () => openInviteSheet(o.id, o.name));
            case 'clients': return loadTeam('clients');
            case 'client':
                await loadClients();
                return over('team', () => openClientSheet(o.id));
            case 'client_report': return openClientReport({ id: o.id, name: o.name }, { start: o.day, end: o.until });
            case 'inventory': return loadTeam('inventory');
            case 'item':
                await loadInventory();
                return over('team', () => openItemSheet(o.id));
            case 'payments': return openGivenSheet(o.id, o.name);
            case 'reports': return loadReports();
            case 'changes': return loadReports('changes');
            default: return null;
        }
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
        let h = cmdHeardHtml(c) + '<h3 class="sheet__title" data-testid="cmd-question">' + escapeHtml(q.text) + '</h3>' +
            (q.about ? '<p><b>' + escapeHtml(q.about) + '</b></p>' : '');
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
            (c.plan.draft.commands.length - c.skip.filter(Number.isInteger).length > 1 ? cmdBtn('btn--outline', 'skip', t('cmdSkip')) : '') +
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

    // Что с шагом стало: по каждому запросу, с именами — часть людей могла не записаться.
    function cmdStateHtml(c, s) {
        if (!s.calls.length || !(c.phase === 'writing' || c.phase === 'written')) return '';
        const line = (text, warn) => '<p class="cmd-state' + (warn ? ' warn-text' : '') +
            '" data-testid="cmd-state">' + escapeHtml(text) + '</p>';
        const names = (rows) => rows.map((x) => x.who).filter(Boolean).join(', ');
        const done = s.calls.filter((x) => x.state === 'done');
        const failed = s.calls.filter((x) => x.state === 'failed');
        const rest = s.calls.filter((x) => x.state !== 'done' && x.state !== 'failed');
        const kept = [].concat(...s.calls.map((x) => x.kept || []));
        if (c.phase === 'writing' && rest.length) return line(t('cmdStepNow'));
        return (done.length && (!kept.length || done.length > 1) ? line(done.length === s.calls.length || !names(done)
            ? t('cmdStepDone') : t('cmdStepDoneWho', { names: names(done) })) : '') +
            (kept.length ? line(t('cmdKept', { names: kept.join(', ') }), true) : '') +
            failed.map((x) => line(x.who ? t('cmdStepFailedWho', { name: x.who, why: x.error })
                : t('cmdStepFailed', { why: x.error }), true)).join('') +
            rest.map((x) => line((x.who ? x.who + ': ' : '') + (x.state === 'sent' ? t('cmdStepLost') : t('cmdStepLater')), true)).join('');
    }

    // Та же работа и то же дело, что в шаге выше («всем по восемь, Тарас не вышел»): одна карточка.
    function cmdSameCard(a, b) {
        return !!a && !!a.job && !a.stop && !b.stop && a.type === b.type && a.job === b.job && a.sub === b.sub &&
            a.notes[0] === b.notes[0]; // первая пометка — день
    }

    function cmdStepHtml(c, s, i) {
        // Убрать можно, пока ничего не записано и осталось что-то ещё.
        const drop = c.phase === 'check' && c.plan.steps.length > 1
            ? '<button type="button" class="btn btn-small" data-cmd="drop" data-step="' + escapeHtml(String(s.cmd)) + '" data-testid="cmd-drop">' +
                escapeHtml(t('cmdDrop')) + '</button>' : '';
        const where = s.job ? '<p class="with-mark">' + jobMark(s.job) + '<span><b>' + escapeHtml(s.job) + '</b>' +
            (s.sub ? '<br>' + escapeHtml(s.sub) : '') + '</span></p>'
            : s.sub ? '<p><b>' + escapeHtml(s.sub) + '</b></p>' : '';
        const steps = c.plan.steps;
        const more = cmdSameCard(steps[i - 1], s);
        const next = !!steps[i + 1] && cmdSameCard(s, steps[i + 1]);
        if (more || next) {
            // «Убрать» под своими людьми, а не в заголовке: там оно значило бы всю карточку.
            // День у общей карточки один раз, внизу.
            return '<div class="cmd-step' + (more ? ' cmd-step--more' : '') + '" data-testid="cmd-step" data-type="' +
                escapeHtml(s.type) + '">' + (more ? '' : '<h4>' + escapeHtml(s.title) + '</h4>' + where) +
                s.rows.map(cmdRowHtml).join('') + '<div class="cmd-step__foot"><div>' +
                (next ? s.notes.slice(1) : s.notes).map((n) => '<p class="cmd-note">' + escapeHtml(n) + '</p>').join('') +
                '</div>' + drop + '</div>' + cmdStateHtml(c, s) + '</div>';
        }
        // Удаление видно сразу: красным, крупно, что исчезнет, и что вернуть нельзя.
        return '<div class="cmd-step' + (s.gone ? ' cmd-step--gone' : '') + '" data-testid="cmd-step" data-type="' +
            escapeHtml(s.type) + '"><div class="cmd-step__head"><h4>' + escapeHtml(s.title) + '</h4>' + drop + '</div>' + where +
            (s.gone ? '<p class="cmd-gone" data-testid="cmd-gone">' + escapeHtml(t('cmdGone')) + '</p>' : '') +
            (s.stop ? '<p class="warn-text" data-testid="cmd-wont">' + escapeHtml(t('cmdWontWrite', { why: s.stop })) + '</p>' : '') +
            s.rows.map(cmdRowHtml).join('') +
            s.notes.map((n) => '<p class="cmd-note">' + escapeHtml(n) + '</p>').join('') + cmdStateHtml(c, s) + '</div>';
    }

    function cmdCheckHtml(c) {
        const real = c.plan.steps.filter((s) => s.calls.length);
        const gone = real.filter((s) => s.gone).length;
        const only = !!gone && gone === real.length; // в этой фразе только удаление
        const title = { check: only ? t('cmdDelete') : t('cmdCheck'), nothing: t('cmdNothing'), writing: t('cmdWriting'), written: c.past ? t('cmdPast') : t('cmdPartly') }[c.phase];
        let buttons = '';
        if (c.phase === 'check') {
            buttons = cmdBtn(gone ? 'btn--danger' : 'btn--primary', 'yes',
                only ? t('cmdYesDelete') : gone ? t('cmdYesBoth') : t('cmdYes')) + cmdBtn('btn--outline', 'speak', t('cmdNo'));
        } else if (c.phase === 'nothing') {
            buttons = cmdBtn('btn--primary', 'speak', t('cmdAgain'));
        } else if (c.phase === 'written') {
            buttons = c.lost ? cmdBtn('btn--primary', 'yes', t('cmdFinish')) + cmdBtn('btn--outline', 'forget', t('cmdForget')) : '';
        }
        return (c.phase === 'check' || c.phase === 'nothing' ? cmdHeardHtml(c) + cmdSaidHtml(c.plan.answer) : '') +
            '<h3 class="sheet__title" data-testid="cmd-title">' + escapeHtml(title) + '</h3>' +
            (c.phase === 'written' && c.lost ? '<p class="muted">' + escapeHtml((c.past ? t('cmdPastAt', { when: new Date(c.at).toLocaleString(state.lang,
                { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) + ' ' : '') + t('cmdLostHint')) + '</p>' : '') +
            ((c.phase === 'check' || c.phase === 'nothing') && c.plan.warn ? '<p class="form-error" data-testid="cmd-warn">' + escapeHtml(c.plan.warn) + '</p>' : '') +
            c.plan.steps.map((s, i) => cmdStepHtml(c, s, i)).join('') +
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
        else if (act === 'drop') {
            const what = b.getAttribute('data-step'); // «0» — команда, «0.7» — одна из её работ
            cmdRecheck(c, null, /^\d+$/.test(what) ? parseInt(what, 10) : what);
        }
        else if (act === 'yes') cmdWrite(c);
        else if (act === 'go') cmdGo(c.plan.open);
        else if (act === 'forget') { cmdForget(c); closeSheet(true); }
    }

    function cmdPick(c, b) {
        const q = c.plan.questions[0];
        const o = q.options.find((x) => String(x.id) === b.getAttribute('data-cmd-pick'));
        if (c.plan.resend) { cmdMeant(c, q.of, o.id); return; }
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
        if (text) cmdParse(c, text, []);
    }

    // Вопрос был о тёзках: отвечает на него модель, поэтому фраза уходит снова, уже с тем, кого выбрали.
    function cmdMeant(c, kind, id) {
        cmdParse(c, c.plan.text, (c.meant || []).concat({ kind: kind, id: id }));
    }

    function cmdParse(c, text, meant) {
        const next = cmd = { phase: 'thinking', answers: {}, skip: [], box: c.box, plan: c.plan, typed: text, meant: meant };
        state._sheetClose = () => cmdClosed(next);
        cmdAsk(next, () => api.request('/command/parse',
            { method: 'POST', body: { text: text, meant: meant }, quiet: true, timeout: CMD_WAIT_MS }));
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
        // Объявление (доска #82): дальше окно «Написать людям», отправляет только его кнопка.
        if (plan.status === 'announce') { openAnnounce(plan.announce); return; }
        c.plan = plan;
        c.typed = '';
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
            plan.answer = c.plan.answer; // проверка идёт без модели: сказанное ею остаётся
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

    // Состояние запроса: sent — ушёл, а ответа нет (записалось ли, неизвестно), done, failed — отказ.
    // Повтор шлёт только sent и ещё не ушедшие, с теми же ключами.
    async function cmdWrite(c) {
        if (cmdSending) return;
        cmdSending = true;
        c.phase = 'writing';
        c.lost = false;
        c.made = c.made || {};
        for (const s of c.plan.steps) {
            for (const call of s.calls) {
                if (c.lost) break;
                if (call.state === 'done' || call.state === 'failed') continue;
                if (cmdMissing(call, c.made)) { call.state = 'failed'; call.error = t('cmdNeedsFirst'); continue; }
                const again = call.state === 'sent';
                call.state = 'sent';
                cmdKeep(c);
                cmdRender(c);
                const path = call.path.replace(/^\/api/, '').replace(/\$c\d+/g, (ref) => c.made[ref]);
                try {
                    const res = await api.request(path, { method: call.method, quiet: true,
                        body: call.body ? cmdFill(call.body, c.made) : undefined });
                    call.state = 'done';
                    if (call.save) c.made[call.save.as] = res[call.save.field];
                    // Пока смотрели, часы поменяли с другого телефона: сервер их не тронул и назвал людей.
                    if (res && res.kept) call.kept = res.kept.concat(res.over || []).map((x) => x.name);
                } catch (err) {
                    if (outboxStops(err)) { c.lost = true; continue; }
                    call.state = 'failed';
                    // Первая отправка могла дойти: «суммы изменились» тогда значит «уже выплачено».
                    call.error = again && err.status === 409 ? t('cmdMaybe', { why: err.message }) : err.message;
                }
                cmdKeep(c);
            }
        }
        cmdSending = false;
        const whole = c.plan.steps.every((s) => s.calls.every((x) => x.state === 'done' && !(x.kept || []).length));
        // Списки других экранов перечитаются. Под открытым экраном список остаётся, пока не придёт
        // свежий: связь могла пропасть, и без него экран показал бы пустоту.
        if (state.view !== 'team') state.users = state.clients = null;
        if (state.view !== 'tasks') state.tasks = null;
        // Окно закрыли, а кому-то отказано: запись остаётся, пока отказ не увидят.
        if (whole || (!c.lost && cmdLive(c))) cmdForget(c);
        if (whole) {
            const go = cmdLive(c) && cmdNext(c);
            if (cmdLive(c)) closeSheet(true);
            toast(t('cmdWritten'), 'success');
            if (go) {
                await cmdRefresh(); // под окном уже записанное
                cmdGo(go);
                return;
            }
        } else if (cmdLive(c)) {
            c.phase = 'written';
            cmdRender(c);
        } else {
            toast(t('cmdPartly'), 'error');
        }
        await cmdRefresh();
        if (!whole && !c.lost) cmdOffer();
    }

    // Просили ещё и пригласить или отправить отчёт: это делают руками, поэтому после записи
    // открываем нужное окно. Остальные экраны сами не открываются.
    function cmdNext(c) {
        const o = c.plan.open;
        if (!o || ['invite', 'client_report'].indexOf(o.screen) === -1) return null;
        const id = cmdFill(o.id, c.made);
        return typeof id === 'number' ? Object.assign({}, o, { id: id }) : null;
    }

    // Записали с любого экрана — на нём видно записанное. «Часы за работу» и «Отчёты» сами по себе
    // не перечитываются: там набранное и выбранные даты, они остаются.
    async function cmdRefresh() {
        await refreshShown();
        if ($('#sheetRoot').innerHTML) return;
        if (state.view === 'day-new') {
            state.clients = null; // пока поля читаются, «Новое поле» не нажать: ответ затёр бы его
            await loadDayNewFields();
        } else if (state.view === 'hours-entry') await heRefresh();
        else if (state.view === 'reports') await refreshReports();
    }

    /* --- Запись звука --- */
    // Волна от самого голоса: молчит волна — телефон не слышит. Без неё запись идёт как обычно.
    function cmdWave(c) {
        const Context = window.AudioContext || window.webkitAudioContext;
        const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!Context || calm) return;
        try {
            c.sound = new Context();
            const ear = c.sound.createAnalyser();
            ear.fftSize = 1024;
            c.sound.createMediaStreamSource(c.stream).connect(ear);
            if (c.sound.state === 'suspended') c.sound.resume().catch(() => {});
            const wave = new Uint8Array(ear.fftSize);
            const levels = new Array(CMD_BARS).fill(0);
            const bars = c.box.querySelectorAll('[data-cmd-wave] i');
            c.waver = setInterval(() => {
                ear.getByteTimeDomainData(wave);
                const loud = Math.sqrt(wave.reduce((sum, v) => sum + (v - 128) * (v - 128), 0) / wave.length) / 128;
                levels.shift();
                levels.push(Math.min(1, Math.sqrt(loud) * 1.8)); // корень: видно и тихий голос
                bars.forEach((bar, i) => { bar.style.transform = 'scaleY(' + Math.max(0.08, levels[i]).toFixed(2) + ')'; });
            }, 70);
        } catch (err) { /* звук записывает MediaRecorder, волна — только показать */ }
    }

    function cmdMicOff(c) {
        clearInterval(c.timer);
        clearInterval(c.waver);
        if (c.sound && c.sound.state !== 'closed') c.sound.close().catch(() => {});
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
        cmdWave(c);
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
