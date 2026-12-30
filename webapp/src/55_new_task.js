    /* ========================================================
     * 13. «Работа на сегодня» (доска #57): что делаем, какое поле, кто едет — один
     *     экран и одна отправка (/api/day/job). Задание сервер находит или создаёт сам.
     *     Нового поля или заказчика нет в списке — шторка поверх, выбранное не пропадает.
     * ======================================================== */
    const FIELDS_FIRST = 5; // строк полей сразу, остальные — поиском или «Показать все»
    const CLIENTS_FIRST = 5; // заказчиков в «Новом поле» сразу, остальные — «Показать всех»

    function sameName(a, b) {
        const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        return norm(a) === norm(b);
    }

    // onlyUser — «Не на работе: имя ＋»: отмечен только он.
    function openDayNew(onlyUser) {
        return dayRun(async () => {
            const from = state.view;
            if (!state.day || isOld(state.dayAt)) await dayRefresh();
            if (state.view !== from) return; // пока грузилось, ушли на другой экран
            const d = state.day;
            const titles = d.recent_titles || [];
            const inCrew = (id) => (d.crew || []).some((c) => c.user_id === id);
            // Люди — с последнего сегодняшнего поля, а утром — кто был в прошлый рабочий день.
            const last = d.today.jobs.filter((j) => j.people.some((p) => p.placed)).pop();
            const crew = d.last_crew || { date: null, user_ids: [] };
            const n = {
                title: (last && titles.find((x) => sameName(x, last.title))) || titles[0] || '',
                other: !titles.length, query: '', all: false,
                locId: null, clientId: null, noField: false,
                who: last ? t('dnWhoSame', { job: dayPlace(last) })
                    : crew.date === d.prev_date ? t('dnWhoYesterday')
                        : t('dnWhoDay', { d: fmtDay(crew.date) })
            };
            let ids = last ? last.people.filter((p) => p.placed).map((p) => p.user_id) : crew.user_ids;
            // Набранное, которое не дошло до сервера, возвращается (доска #46).
            const draft = onlyUser ? null : draftOf('form:dayjob');
            if (draft && draft.date === d.date) { Object.assign(n, draft.form); ids = draft.ids; n.who = ''; }
            if (onlyUser) { ids = [onlyUser]; n.who = ''; }
            ids = ids.filter(inCrew);
            if (!ids.length) n.who = '';
            state.dayNew = n;
            state.dayPick = { picked: new Set(ids) };
            showScreen('day-new');
            state.clients = null; // список перечитывается: новое поле ляжет в свежий
            loadDayNewFields();
        });
    }

    async function loadDayNewFields() {
        const n = state.dayNew;
        n.failed = '';
        renderDayNew();
        try {
            state.clients = await api.getClients();
            if (!dayNewFields().some((f) => f.loc.id === n.locId)) n.locId = null; // поле из черновика удалили
        } catch (err) { n.failed = err.message; }
        if (state.dayNew === n && state.view === 'day-new') { renderDayNewFields(); renderDayNewOk(); }
    }

    // Все поля всех заказчиков: недавние первыми.
    function dayNewFields() {
        const order = new Map((state.day.recent_fields || []).map((id, i) => [id, i]));
        const at = (f) => (order.has(f.loc.id) ? order.get(f.loc.id) : order.size);
        return (state.clients || [])
            .flatMap((c) => (c.locations || []).map((l) => ({ client: c, loc: l })))
            .sort((a, b) => at(a) - at(b) || a.loc.name.localeCompare(b.loc.name, localeTag()));
    }

    function renderDayNew() {
        if (!state.dayNew) { goBackHome(); return; }
        const n = state.dayNew;
        const part = (title, note, id) => '<h3 class="dn-title">' + escapeHtml(title) +
            (note ? ' <span class="muted">— ' + escapeHtml(note) + '</span>' : '') + '</h3><div id="' + id + '"></div>';
        $('#dayNewBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(fmtDay(state.day.date, 'long')) + '</p>' +
            part(t('dnWhat'), '', 'dnWhat') +
            '<h3 class="dn-title">' + escapeHtml(t('todayField')) + '</h3>' +
            '<input type="search" class="search-field" id="dnQuery" autocomplete="off" hidden ' +
            'placeholder="' + escapeHtml(t('searchPh')) + '" value="' + escapeHtml(n.query) + '">' +
            '<div id="dnFields"></div>' +
            '<button type="button" class="btn btn--outline btn--block btn--big" id="dnFieldNew" data-action="day-field-new" ' +
            'data-testid="day-field-new">' + escapeHtml(t('dnFieldNew')) + '</button>' +
            part(t('dayPeopleTitle'), n.who, 'dnWho') +
            '<div class="day-sticky" id="dnOk"></div>';
        $('#dnQuery').addEventListener('input', (ev) => { n.query = ev.target.value; renderDayNewFields(); });
        renderDayNewWhat();
        renderDayNewFields();
        renderDayNewWho();
    }

    function renderDayNewWhat() {
        const n = state.dayNew;
        const chip = (value, label, on) => '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" aria-pressed="' + on + '" data-action="day-title" data-testid="day-title" data-title="' +
            escapeHtml(value) + '">' + (value ? jobMark(value) : '') + escapeHtml(label) + '</button>';
        const titles = state.day.recent_titles || [];
        $('#dnWhat').innerHTML =
            (titles.length ? '<div class="chip-row">' +
                titles.map((x) => chip(x, x, !n.other && x === n.title)).join('') +
                chip('', t('dnOther'), n.other) + '</div>' : '') +
            (n.other ? '<div class="form-field"><input type="text" id="dnTitle" autocomplete="off" aria-label="' +
                escapeHtml(t('dnWhat')) + '" placeholder="' + escapeHtml(t('dnTitlePh')) + '" value="' +
                escapeHtml(n.title) + '"></div>' : '');
        const input = $('#dnTitle');
        if (input) input.addEventListener('input', () => { n.title = input.value; renderDayNewOk(); });
    }

    function dayNewTitle(value) {
        const n = state.dayNew;
        n.other = !value;
        n.title = value;
        renderDayNewWhat();
        renderDayNewOk();
        if (n.other) $('#dnTitle').focus();
    }

    function dayRadio(on, attrs, name, sub) {
        return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="radio" aria-checked="' +
            on + '" ' + attrs + '><span class="day-box day-box--round" aria-hidden="true"></span>' +
            '<span class="day-row__who"><b>' + escapeHtml(name) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') + '</span></button>';
    }

    function renderDayNewFields() {
        const n = state.dayNew;
        const box = $('#dnFields');
        const fields = dayNewFields();
        $('#dnQuery').hidden = fields.length <= FIELDS_FIRST;
        $('#dnFieldNew').hidden = !state.clients;
        if (!state.clients) {
            box.innerHTML = '<p class="muted">' + escapeHtml(n.failed || t('loading')) + '</p>' +
                (n.failed ? '<button type="button" class="btn btn--ghost btn--block" data-action="day-fields-retry">' +
                    escapeHtml(t('retry')) + '</button>' : '');
            return;
        }
        const found = fields.filter((f) => matchesQuery(f.loc.name + ' ' + f.client.name, n.query));
        const all = n.all || !!n.query.trim();
        // Выбранное поле остаётся на виду, даже если оно не из первых.
        const shown = all ? found : found.filter((f, i) => i < FIELDS_FIRST || f.loc.id === n.locId);
        const client = (c) => '<button type="button" class="chip' + (n.clientId === c.id ? ' chip--on' : '') +
            '" aria-pressed="' + (n.clientId === c.id) + '" data-action="day-client" data-id="' + c.id + '">' +
            escapeHtml(c.name) + '</button>';
        box.innerHTML =
            '<div class="day-checks" role="radiogroup" aria-label="' + escapeHtml(t('todayField')) + '">' +
            shown.map((f) => dayRadio(f.loc.id === n.locId,
                'data-testid="day-field" data-action="day-field" data-id="' + f.loc.id + '"',
                f.loc.name, t('dnClientOf', { name: f.client.name }))).join('') +
            (fields.length && !found.length ? '<p class="muted">' + escapeHtml(t('searchNothing')) + '</p>' : '') +
            (state.clients.length ? dayRadio(n.noField, 'data-testid="day-no-field" data-action="day-no-field"',
                t('dnNoField')) : '') + '</div>' +
            (n.noField ? '<p class="form-label">' + escapeHtml(t('taskClient')) + '</p><div class="chip-row">' +
                state.clients.map(client).join('') + '</div>' : '') +
            (shown.length < found.length
                ? '<button type="button" class="day-link" data-action="day-fields-all">' +
                  escapeHtml(t('dnAllFields', { n: found.length })) + '</button>' : '');
    }

    function dayNewPlace(patch) {
        Object.assign(state.dayNew, { locId: null, clientId: null, noField: false }, patch);
        renderDayNewFields();
        renderDayNewOk();
    }

    function dayNewField(locId) {
        const f = dayNewFields().find((x) => x.loc.id === locId);
        if (f) dayNewPlace({ locId: f.loc.id, clientId: f.client.id });
    }

    // Старый поиск не прячет поле, взятое в шторке.
    function dayNewShowAll() {
        state.dayNew.query = '';
        $('#dnQuery').value = '';
    }

    function renderDayNewWho() {
        $('#dnWho').innerHTML = dayChecksHtml(null);
        renderDayNewOk();
    }

    function renderDayNewOk() {
        const n = state.dayNew;
        const count = state.dayPick.picked.size;
        const missing = !n.title.trim() ? t('dnNeedWhat')
            : !n.noField && !n.locId ? t('dnNeedField')
                : !n.clientId ? t('taskNeedsClient')
                    : !count ? t('dayTickPeople') : '';
        $('#dnOk').innerHTML = '<button type="button" class="btn btn--primary btn--block btn--big" ' +
            'data-action="day-new-ok" data-testid="day-new-ok"' + (missing ? ' disabled' : '') + '>' +
            escapeHtml(missing || t('dayAssignN', { n: peopleCount(count) })) + '</button>';
    }

    function dayNewOk() {
        const n = state.dayNew;
        const ids = Array.from(state.dayPick.picked);
        const field = dayNewFields().find((f) => f.loc.id === n.locId);
        return dayRun(async () => {
            const date = state.day.date;
            try {
                await api.dayJob({ work_date: date, title: n.title.trim(), client_id: n.clientId,
                    location_id: n.locId, user_ids: ids });
            } catch (err) {
                if (outboxStops(err)) {
                    draftSet('form:dayjob', { date: date, ids: ids, form: { title: n.title, other: n.other,
                        locId: n.locId, clientId: n.clientId, noField: n.noField } });
                }
                throw err;
            }
            keyDrop('form:dayjob');
            state.tasks = null;
            try { await dayRefresh(); } catch (err) { /* назначено, а день не перечитался: увидят, когда появится связь */ }
            // Уже ушли на другой экран — не возвращаем.
            if (state.view === 'day-new') renderManagerDash();
            toast(t('dayAssigned', { n: peopleCount(ids.length),
                job: field ? field.loc.name : n.title.trim() }), 'success');
        });
    }

    /* --- «＋ Новое поле»: поле и, если надо, заказчик — не уходя с экрана --- */
    // Обязательны название поля и заказчик. Карте и голосовому нужно поле на сервере,
    // поэтому нажатие на них сначала сохраняет набранное.
    // card — открыта из карточки заказчика (доска #64): заказчик известен, а после закрытия
    // card.done(созданное поле, выбранное из похожих) возвращает в карточку.
    function openFieldNew(card) {
        if (!state.clients) return;
        const nf = { client: card ? card.client : null, isNew: !card && !state.clients.length,
            loc: null, notes: '' };
        const fields = () => (card
            ? (card.client.locations || []).map((l) => ({ client: card.client, loc: l }))
            : dayNewFields());
        let taken = null; // взяли похожее поле вместо нового
        const optional = ' <span class="muted">— ' + escapeHtml(t('nfOptional')) + '</span>';
        const label = (text, extra) => '<span class="form-label">' + escapeHtml(text) + (extra || '') + '</span>';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('locationName')) + '</h3>' +
            '<form id="fieldNewForm" class="form" data-testid="field-new">' +
            '<label class="form-field">' + label(t('nfName')) +
            '<input type="text" id="nfName" autocomplete="off"></label><div id="nfNameSame"></div>' +
            '<div id="nfClient"></div>' +
            '<div id="nfClientNew" hidden><label class="form-field">' + label(t('clientName')) +
            '<input type="text" id="nfClientName" autocomplete="off"></label><div id="nfClientSame"></div>' +
            '<label class="form-field">' + label(t('clientNotes')) +
            '<textarea id="nfClientNotes" rows="2"></textarea></label></div>' +
            '<div class="form-field">' + label(t('nfWhere'), optional) + '<div id="nfPlace"></div></div>' +
            '<label class="form-field">' + label(t('locNoteLabel')) +
            '<textarea id="nfNote" rows="2" maxlength="1000" placeholder="' + escapeHtml(t('locNotePh')) +
            '"></textarea></label>' +
            '<p class="form-error" id="nfError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block btn--big" id="nfDone">' +
            escapeHtml(t('dayDone')) + '</button>' + sheetExitHtml() +
            (card ? '' : '<p class="muted">' + escapeHtml(t('nfReturn')) + '</p>') + '</form>',
            () => {
                if (card) card.done(nf.loc, taken);
                else if (nf.loc && state.view === 'day-new') { dayNewShowAll(); dayNewField(nf.loc.id); }
            });
        const el = (id) => sheet.querySelector('#' + id);
        const placeBox = el('nfPlace');
        const showErr = (text) => { el('nfError').textContent = text || ''; el('nfError').hidden = !text; };

        const chip = (id, name, on) => '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" aria-pressed="' + on + '" data-nf-client="' + id + '">' + escapeHtml(name) + '</button>';
        // Заказчиков бывает много (доска #75): сначала пять — у чьих полей недавно работали,
        // остальные по «Показать всех». Выбранный всегда на виду.
        let allClients = false;
        const clientChips = () => {
            const used = new Set((state.day && state.day.recent_fields) || []);
            const first = dayNewFields().filter((f) => used.has(f.loc.id)).map((f) => f.client);
            const list = Array.from(new Set(first.concat(state.clients.slice()
                .sort((a, b) => a.name.localeCompare(b.name, localeTag())))));
            const shown = allClients ? list : list.filter((c, i) => i < CLIENTS_FIRST || nf.client === c);
            return shown.map((c) => chip(c.id, c.name, nf.client === c)).join('') +
                (shown.length < list.length
                    ? '<button type="button" class="chip" data-nf-all data-testid="nf-clients-all">' +
                      escapeHtml(t('nfClientsAll', { n: list.length })) + '</button>' : '');
        };
        const renderClient = () => {
            // Поле или новый заказчик уже на сервере: «Отмена» их бы не отменила.
            sheet.querySelector('.sheet__exit').textContent = t(nf.loc || nf.made ? 'close' : 'cancel');
            // Поле уже сохранено — заказчика у него не меняют.
            el('nfClient').innerHTML = '<div class="form-field">' + label(t('taskClient')) + (nf.loc || card
                ? '<b>' + escapeHtml(nf.client.name) + '</b>'
                : '<div class="chip-row">' + clientChips() +
                  chip('', t('nfClientAdd'), nf.isNew) + '</div>') + '</div>';
            el('nfClientNew').hidden = !(nf.isNew || nf.made);
            el('nfClientName').readOnly = !!nf.made;
        };
        const renderPlace = () => {
            placeBox.innerHTML = (nf.loc ? fieldWhereHtml(nf.loc) : '') +
                '<button type="button" class="btn btn--outline btn--block" data-nf="map">' + PIN_ICON +
                escapeHtml(t('locSetPlace')) + '</button>' +
                '<p class="muted day-note">' + escapeHtml(t('nfMapHint')) + '</p>' +
                (nf.loc ? voiceHtml(nf.loc)
                    : '<button type="button" class="btn btn--outline btn--block" data-nf="voice">' +
                      escapeHtml(t('voiceRecord')) + '</button>');
        };
        // Похожее уже есть — предложить его, чтобы не было двойников.
        const same = (id, rows) => {
            rows.sort((a, b) => b.exact - a.exact);
            el(id).innerHTML = rows.length ? '<div class="nf-same"><span class="muted">' + escapeHtml(t('nfAlready')) +
                '</span>' + rows.slice(0, 3).map((r) => '<button type="button" class="day-link" ' + r.attrs + '>' +
                escapeHtml(r.text) + '</button>').join('') + '</div>' : '';
        };
        const showSame = () => {
            const name = el('nfName').value.trim();
            const who = el('nfClientName').value.trim();
            same('nfNameSame', nf.loc || name.length < 2 ? [] : fields()
                .filter((f) => matchesQuery(f.loc.name, name))
                .map((f) => ({ attrs: 'data-nf-take="' + f.loc.id + '"', exact: sameName(f.loc.name, name),
                    text: f.loc.name + ' · ' + f.client.name })));
            same('nfClientSame', nf.client || who.length < 2 ? [] : state.clients
                .filter((c) => matchesQuery(c.name, who))
                .map((c) => ({ attrs: 'data-nf-client="' + c.id + '"', exact: sameName(c.name, who), text: c.name })));
        };
        const reload = async () => {
            const locs = await api.request('/clients/' + entry_id(nf.client.id) + '/locations');
            nf.client.locations = locs;
            nf.loc = locs.find((l) => l.id === nf.loc.id) || nf.loc;
            renderPlace();
        };

        // Чего не хватает, чтобы завести поле; пусто — всё есть.
        const missing = () => {
            const name = el('nfName').value.trim();
            if (!name) { el('nfName').focus(); return t('nfNeedName'); }
            if (nf.loc) return '';
            if (!nf.client && !nf.isNew) return t('taskNeedsClient');
            if (nf.client) {
                return nf.client.locations.some((l) => sameName(l.name, name)) ? t('nfFieldExists') : '';
            }
            const who = el('nfClientName').value.trim();
            if (!who) { el('nfClientName').focus(); return t('nfNeedClient'); }
            return state.clients.some((c) => sameName(c.name, who)) ? t('nfClientExists') : '';
        };
        const store = async () => {
            const name = el('nfName').value.trim();
            if (!nf.client) {
                const made = await api.onceSame('/clients', { name: el('nfClientName').value.trim() });
                made.locations = made.locations || [];
                state.clients.push(made);
                Object.assign(nf, { client: made, isNew: false, made: true });
                renderClient();
            }
            if (!nf.loc) {
                const loc = await api.createLocation(nf.client.id, { name: name });
                nf.client.locations.push(loc);
                nf.loc = loc;
                // закрыли, не дождавшись: голосовое уже принадлежит открытой карточке
                if (sheet.isConnected) voiceBind({ client: nf.client, box: placeBox, reload: reload });
                renderClient();
                renderPlace();
                showSame();
            }
            // Остальное — правкой: повтор после обрыва связи не заведёт второе поле.
            const notes = el('nfClientNotes').value.trim();
            if (nf.made && notes !== nf.notes) {
                await api.updateClient(nf.client.id, { notes: notes || null });
                nf.client.notes = notes || null;
                nf.notes = notes;
            }
            const patch = {};
            const note = el('nfNote').value.trim();
            if (name !== nf.loc.name) patch.name = name;
            if (note !== (nf.loc.note || '')) patch.note = note || null;
            if (Object.keys(patch).length) {
                await api.updateLocation(nf.client.id, nf.loc.id, patch);
                Object.assign(nf.loc, patch);
            }
        };
        let saving = null; // идущее сохранение: второе касание ждёт его
        const save = () => {
            if (saving) return saving;
            const text = missing();
            if (text) { showErr(text); return Promise.resolve(false); }
            // Прошлую ошибку убираем после ответа: без её строки «Готово» уезжает вверх, и второе
            // касание попадает на «Закрыть».
            const busy = (on) => sheet.querySelectorAll('input, textarea').forEach((x) => {
                x.readOnly = on || (x.id === 'nfClientName' && !!nf.made);
            });
            busy(true);
            el('nfDone').disabled = true;
            const run = store().then(() => { showErr(''); return true; }, (err) => { showErr(err.message); return false; });
            saving = run;
            return run.then((ok) => {
                saving = null;
                busy(false);
                el('nfDone').disabled = false;
                // Шторку закрыли, не дождавшись: поле уже есть в списке, выбор не трогаем.
                if (!sheet.isConnected && state.view === 'day-new') renderDayNewFields();
                // то же в карточке заказчика, открытой заново
                if (!sheet.isConnected && card && voiceShown() && voiceCard.client.id === card.client.id) {
                    voiceCard.reload().catch(() => {});
                }
                return ok;
            });
        };

        sheet.addEventListener('input', (ev) => {
            if (ev.target.id === 'nfName' || ev.target.id === 'nfClientName') { showErr(''); showSame(); }
        });
        sheet.addEventListener('click', async (ev) => {
            const take = ev.target.closest('[data-nf-take]');
            if (take) {
                const id = parseInt(take.getAttribute('data-nf-take'), 10);
                if (card) taken = id;
                closeSheet();
                if (!card) {
                    dayNewShowAll();
                    dayNewField(id);
                }
                return;
            }
            if (ev.target.closest('[data-nf-all]')) { allClients = true; renderClient(); return; }
            const who = ev.target.closest('[data-nf-client]');
            if (who) {
                if (saving || nf.client && nf.made) return;
                const id = parseInt(who.getAttribute('data-nf-client'), 10);
                nf.client = state.clients.find((c) => c.id === id) || null;
                nf.isNew = !nf.client;
                showErr('');
                renderClient();
                showSame();
                if (nf.isNew) el('nfClientName').focus();
                return;
            }
            const btn = ev.target.closest('[data-nf]');
            if (!btn || !(await save()) || !sheet.isConnected) return;
            if (btn.getAttribute('data-nf') === 'voice') { voiceStart(nf.loc.id); return; }
            if (!(await voiceFinish()) || !sheet.isConnected) return;
            openFieldMap(nf.client, nf.loc, () => { reload().catch((err) => showErr(err.message)); });
        });
        el('fieldNewForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            if (!(await save()) || !(await voiceFinish()) || !sheet.isConnected) return;
            closeSheet();
            toast(t('locationAdded'), 'success');
        });
        renderClient();
        renderPlace();
        el('nfName').focus();
    }

