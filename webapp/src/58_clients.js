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
        // Место поля (доска #55): точка на карте и пометка, которую видит работник.
        // Открыт редактор только одной пометки; набранное переживает перерисовку списка.
        let editing = null; // {id, note, was}
        const editorHtml = () =>
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('locNoteLabel')) + '</span>' +
            '<textarea id="ceNote" rows="3" maxlength="1000" placeholder="' + escapeHtml(t('locNotePh')) + '">' +
            escapeHtml(editing.note) + '</textarea></label>' +
            '<button type="button" class="btn btn--outline btn--block" data-loc-save>' +
            escapeHtml(t('locNoteSave')) + '</button>';
        // Где поле: свой текст или «место · культура», а без точки — что откроется у работника
        const whereHtml = (l) => {
            const text = l.address || autoPlace(l);
            const status = hasPoint(l) ? (text ? '' : t('locHasPoint'))
                : (l.map_url ? t('locHasLink') : t('locNoPoint'));
            return (text ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                    '<span>' + escapeHtml(text) + '</span></div>' : '') +
                (status ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                    '<span>' + escapeHtml(status) + '</span></div>' : '');
        };
        const renderLocs = (locs) => {
            locBox.innerHTML = (locs || []).length
                ? locs.map((l) => {
                    const open = editing && editing.id === l.id;
                    return '<div class="loc">' +
                        '<div class="row-line loc__row">' + escapeHtml(l.name) + '</div>' +
                        whereHtml(l) +
                        (l.note && !open ? '<div class="loc__note"><span class="form-label">' +
                            escapeHtml(t('locNoteForWorker')) + '</span>' + escapeHtml(l.note) + '</div>' : '') +
                        '<button type="button" class="btn btn--primary btn--block" data-loc-map="' + l.id + '">' +
                        PIN_ICON + escapeHtml(t('locSetPlace')) + '</button>' +
                        voiceHtml(l) +
                        (open ? editorHtml() : '<button type="button" class="btn btn--outline btn--block" data-loc-edit="' +
                            l.id + '">' + escapeHtml(l.note ? t('locNoteEdit') : t('locNoteAdd')) + '</button>') +
                        '<div class="loc__actions">' +
                        '<button type="button" class="btn btn-small" data-loc-del="' + l.id + '">' +
                        escapeHtml(t('locationDelete')) + '</button></div></div>';
                }).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
        };
        locBox.addEventListener('input', (ev) => {
            if (editing && ev.target.id === 'ceNote') editing.note = ev.target.value;
        });
        const reloadLocs = async () => {
            const locs = await api.request('/clients/' + c.id + '/locations');
            c.locations = locs;
            renderLocs(locs);
            renderClients(); // c — объект из state.clients, список под шторкой обновится
        };
        voiceBind({ client: c, box: locBox, reload: reloadLocs });
        renderLocs(c.locations);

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
        let saving = null; // идущее сохранение пометки: второе касание ждёт его
        // true — сохранено (или сохранять нечего), false — ошибка
        const saveLoc = () => {
            if (saving) return saving;
            if (!editing) return Promise.resolve(true);
            errEl.hidden = true;
            const id = editing.id;
            // не меняли — не отправляем: чужую новую пометку прежней не затираем
            if (editing.note === editing.was) { editing = null; renderLocs(c.locations); return Promise.resolve(true); }
            const body = { note: editing.note.trim() || null };
            const btn = locBox.querySelector('[data-loc-save]');
            // пока идёт запрос, не печатают: после ответа редактор закроется
            const box = locBox.querySelector('#ceNote');
            const lock = (busy) => {
                if (btn) btn.disabled = busy;
                if (box) box.readOnly = busy;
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
            const place = ev.target.closest('[data-loc-map]');
            if (place) {
                if (!(await saveLoc()) || !(await voiceFinish())) return;
                const l = (c.locations || []).find((x) => x.id === parseInt(place.getAttribute('data-loc-map'), 10));
                // после сохранения на карте список под шторкой перечитывается
                if (l && sheet.isConnected) {
                    openFieldMap(c, l, () => { reloadLocs().catch((err) => showErr(err.message)); });
                }
                return;
            }
            const edit = ev.target.closest('[data-loc-edit]');
            if (edit) {
                // набранное в другом поле сначала сохраняется
                if (!(await saveLoc())) return;
                const l = (c.locations || []).find((x) => x.id === parseInt(edit.getAttribute('data-loc-edit'), 10));
                if (!l) return;
                editing = { id: l.id, note: l.note || '', was: l.note || '' };
                renderLocs(c.locations);
                const box = locBox.querySelector('#ceNote');
                if (box) box.focus();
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
                if (voiceRec && voiceRec.locId === id) voiceCancel();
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
            // то же с пометкой: «Сохранить» внизу не теряет набранное
            if (!(await saveLoc())) return;
            // и с голосовым: идущая запись сначала сохраняется
            if (!(await voiceFinish())) return;
            try {
                const changed = { name: name, notes: sheet.querySelector('#ceNotes').value.trim() || null };
                await api.updateClient(c.id, changed);
                toast(t('clientSaved'), 'success');
                // пока отправлялось голосовое, эту карточку могли закрыть и открыть другую
                if (!sheet.isConnected) {
                    (state.clients || []).filter((x) => x.id === c.id).forEach((x) => Object.assign(x, changed));
                    renderClients();
                    return;
                }
                closeSheet();
                loadClients();
            } catch (err) {
                showErr(err.message);
            }
        });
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
