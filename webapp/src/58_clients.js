    /* ========================================================
     * 16. ЗАКАЗЧИКИ (руководитель): сегмент вкладки «Люди»;
     *     строка тапается -> шторка: имя, заметка, участки (добавить / удалить).
     *     Доска #19: участки добавляются полем в шторке (без prompt()),
     *     удаление — с вопросом; новый заказчик сразу открывается, чтобы добавить участки.
     * ======================================================== */
    async function loadClients() {
        showScreen('team');
        setTeamTab('clients');
        try {
            state.clients = await api.getClients();
            renderClients();
        } catch (err) {
            setList('clientsList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function renderClients() {
        const clients = state.clients || [];
        const q = state.clientsQuery || '';
        syncSearch('clientsSearch', clients.length, q);
        if (!clients.length) {
            setList('clientsList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('clientsEmpty')) + '</div></div>');
            return;
        }
        // Искать можно и по названию участка («kiwis» найдёт того, у кого киви)
        const shown = clients.filter((c) => matchesQuery(
            c.name + ' ' + (c.locations || []).map((l) => l.name).join(' '), q));
        if (!shown.length) {
            setList('clientsList', '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>');
            return;
        }
        setList('clientsList', shown.map((c) =>
            '<div class="card card--tap" data-client-id="' + c.id + '" role="button" tabindex="0">' +
            '<div class="row-line client-row"><span class="row-line__name">' + escapeHtml(c.name) + '</span>' +
            '<span class="chev" aria-hidden="true">›</span></div>' +
            '<div class="card-sub"><span' + ((c.locations || []).length ? '' : ' class="muted"') + '>' +
            ((c.locations || []).length
                ? c.locations.map((l) => escapeHtml(l.name)).join(', ')
                : escapeHtml(t('noLocations'))) +
            '</span></div>' +
            '</div>'
        ).join(''));
    }

    function openClientSheet(clientId) {
        const c = (state.clients || []).find((x) => x.id === clientId);
        if (!c) return;
        const sheet = openSheet(
            '<form id="clientEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientName')) + '</span>' +
            '<input type="text" id="ceName" value="' + escapeHtml(c.name) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientNotes')) + '</span>' +
            '<textarea id="ceNotes" rows="2">' + escapeHtml(c.notes || '') + '</textarea></label>' +
            '<h3 class="sheet__h3">' + escapeHtml(t('taskLocations')) + '</h3>' +
            '<div id="ceLocations"></div>' +
            '<div class="inline-add">' +
            '<input type="text" id="ceNewLoc" autocomplete="off" placeholder="' +
            escapeHtml(t('locationName')) + '">' +
            '<button type="button" class="btn btn--ghost" id="ceAddLoc">' + escapeHtml(t('add')) + '</button>' +
            '</div>' +
            '<p class="form-error" id="ceError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button>' +
            '</form>');
        const locBox = sheet.querySelector('#ceLocations');
        const errEl = sheet.querySelector('#ceError');
        const showErr = (msg) => { errEl.textContent = msg; errEl.hidden = false; };
        // Адрес и карта поля (доска #27): работник видит их на своём экране.
        // Открыт редактор только одного поля; набранное переживает перерисовку списка.
        let editing = null; // {id, address, map}
        const editorHtml = () =>
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('locAddress')) + '</span>' +
            '<input type="text" id="ceAddress" autocomplete="off" value="' + escapeHtml(editing.address) + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('locMapUrl')) + '</span>' +
            '<input type="text" id="ceMapUrl" inputmode="url" autocomplete="off" value="' + escapeHtml(editing.map) + '">' +
            '<span class="loc-hint">' + escapeHtml(t('locMapHint')) + '</span></label>' +
            '<button type="button" class="btn btn--outline btn--block" data-loc-save>' +
            escapeHtml(t('locSave')) + '</button>';
        const renderLocs = (locs) => {
            locBox.innerHTML = (locs || []).length
                ? locs.map((l) => {
                    const open = editing && editing.id === l.id;
                    const where = l.address || l.map_url || '';
                    return '<div class="loc">' +
                        '<div class="row-line loc__row">' + escapeHtml(l.name) + '</div>' +
                        (where && !open ? '<div class="loc__where">' + PIN_ICON + escapeHtml(where) + '</div>' : '') +
                        (open ? editorHtml() : '') +
                        '<div class="loc__actions">' +
                        (open ? '' : '<button type="button" class="btn btn-small" data-loc-edit="' + l.id + '">' +
                            escapeHtml(t('locPlace')) + '</button>') +
                        '<button type="button" class="btn btn-small" data-loc-del="' + l.id + '">' +
                        escapeHtml(t('locationDelete')) + '</button></div></div>';
                }).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
        };
        locBox.addEventListener('input', (ev) => {
            if (!editing) return;
            if (ev.target.id === 'ceAddress') editing.address = ev.target.value;
            if (ev.target.id === 'ceMapUrl') editing.map = ev.target.value;
        });
        // Enter в полях адреса сохраняет адрес, а не всю форму заказчика
        locBox.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); saveLoc(); }
        });
        renderLocs(c.locations);
        const reloadLocs = async () => {
            const locs = await api.request('/clients/' + c.id + '/locations');
            c.locations = locs;
            renderLocs(locs);
            renderClients(); // c — объект из state.clients, список под шторкой обновится
        };

        const newLoc = sheet.querySelector('#ceNewLoc');
        let adding = null; // идущее добавление участка: второе касание ждёт его, а не дублирует
        // true — участок добавлен (или добавлять нечего), false — ошибка
        const addLoc = () => {
            if (adding) return adding;
            const name = newLoc.value.trim();
            errEl.hidden = true;
            if (!name) return Promise.resolve(true);
            const run = (async () => {
                try {
                    await api.createLocation(c.id, { name: name });
                    newLoc.value = '';
                    toast(t('locationAdded'), 'success');
                    await reloadLocs();
                    return true;
                } catch (err) {
                    showErr(err.message);
                    return false;
                }
            })();
            adding = run;
            run.then(() => { if (adding === run) adding = null; });
            return run;
        };
        let saving = null; // идущее сохранение адреса: второе касание ждёт его
        // true — сохранено (или сохранять нечего), false — ошибка
        const saveLoc = () => {
            if (saving) return saving;
            if (!editing) return Promise.resolve(true);
            errEl.hidden = true;
            const id = editing.id;
            const link = mapLink(editing.map);
            if (link === null) { showErr(t('mapUrlBad')); return Promise.resolve(false); }
            const body = { address: editing.address.trim() || null, map_url: link || null };
            const btn = locBox.querySelector('[data-loc-save]');
            // пока идёт запрос, в поля не печатают: после ответа редактор закроется
            const inputs = locBox.querySelectorAll('input');
            const lock = (busy) => {
                if (btn) btn.disabled = busy;
                inputs.forEach((x) => { x.readOnly = busy; });
            };
            lock(true);
            const run = (async () => {
                try {
                    await api.updateLocation(c.id, id, body);
                    if (editing && editing.id === id) editing = null;
                    toast(t('clientSaved'), 'success');
                    await reloadLocs();
                    return true;
                } catch (err) {
                    lock(false);
                    showErr(err.message);
                    return false;
                }
            })();
            saving = run;
            run.then(() => { if (saving === run) saving = null; });
            return run;
        };

        sheet.querySelector('#ceAddLoc').addEventListener('click', () => {
            if (!newLoc.value.trim()) newLoc.focus();
            else addLoc();
        });
        // Enter в поле участка добавляет участок, а не сохраняет всю форму
        newLoc.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); addLoc(); }
        });

        locBox.addEventListener('click', async (ev) => {
            if (ev.target.closest('[data-loc-save]')) { saveLoc(); return; }
            const edit = ev.target.closest('[data-loc-edit]');
            if (edit) {
                // набранное в другом поле сначала сохраняется
                if (!(await saveLoc())) return;
                const l = (c.locations || []).find((x) => x.id === parseInt(edit.getAttribute('data-loc-edit'), 10));
                if (!l) return;
                editing = { id: l.id, address: l.address || '', map: l.map_url || '' };
                renderLocs(c.locations);
                return;
            }
            const btn = ev.target.closest('[data-loc-del]');
            if (!btn) return;
            const id = parseInt(btn.getAttribute('data-loc-del'), 10);
            const loc = (c.locations || []).find((l) => l.id === id);
            if (!(await askConfirm(t('locationDeleteConfirm', { name: loc ? loc.name : '' })))) return;
            errEl.hidden = true;
            try {
                await api.deleteLocation(c.id, id);
                if (editing && editing.id === id) editing = null;
                toast(t('locationDeleted'), 'success');
                await reloadLocs();
            } catch (err) {
                showErr(err.message);
            }
        });

        sheet.querySelector('#clientEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            errEl.hidden = true;
            const name = sheet.querySelector('#ceName').value.trim();
            if (!name) { sheet.querySelector('#ceName').focus(); return; }
            // вписали участок, но нажали «Сохранить», а не «Добавить» — не теряем его
            if (!(await addLoc())) return;
            // то же с адресом: «Сохранить» внизу не теряет набранное
            if (!(await saveLoc())) return;
            try {
                await api.updateClient(c.id, {
                    name: name,
                    notes: sheet.querySelector('#ceNotes').value.trim() || null
                });
                toast(t('clientSaved'), 'success');
                closeSheet();
                loadClients();
            } catch (err) {
                showErr(err.message);
            }
        });
    }

    // Что вставили из «Поделиться» Google Карт: ссылка, бывает с названием перед ней.
    // '' — поле пустое; null — ссылки в тексте нет.
    function mapLink(raw) {
        const value = String(raw || '').trim();
        if (!value) return '';
        const found = value.match(/https?:\/\/\S+/i);
        if (found) return found[0];
        return /^(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps|maps\.google\.)\S*$/i.test(value)
            ? 'https://' + value
            : null;
    }

    // «Добавить заказчика»: имя и заметка; потом сразу его шторка — добавить участки.
    function openClientAdd() {
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('clientsAdd')) + '</div>' +
            '<form id="clientAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientName')) + '</span>' +
            '<input type="text" id="clName" required autocomplete="off"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientNotes')) + '</span>' +
            '<textarea id="clNotes" rows="2"></textarea></label>' +
            '<p class="form-error" id="clError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block" id="clSubmit">' +
            escapeHtml(t('clientAddNext')) + '</button>' +
            '</form>');
        sheet.querySelector('#clientAddForm').addEventListener('submit', submitClientAdd);
        const draft = draftOf('form:client');
        if (draft) {
            sheet.querySelector('#clName').value = draft.name;
            sheet.querySelector('#clNotes').value = draft.notes;
        }
        const name = sheet.querySelector('#clName');
        if (name) name.focus();
    }

    async function submitClientAdd(event) {
        event.preventDefault();
        const errEl = $('#clError');
        errEl.hidden = true;
        const name = $('#clName').value.trim();
        if (!name) return;
        const btn = $('#clSubmit');
        btn.disabled = true;
        const draft = { name: name, notes: $('#clNotes').value };
        try {
            const created = await api.createClient({
                name: name,
                notes: $('#clNotes').value.trim() || null
            });
            closeSheet();
            toast(t('clientAdded'), 'success');
            state.clientsQuery = ''; // новый заказчик не спрятан старым поиском
            await loadClients();
            openClientSheet(created.id);
            const loc = $('#ceNewLoc');
            if (loc) loc.focus();
        } catch (e) {
            draftKeep('form:client', draft);
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
