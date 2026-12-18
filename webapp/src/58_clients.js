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
        const renderLocs = (locs) => {
            locBox.innerHTML = (locs || []).length
                ? locs.map((l) =>
                    '<div class="row-line"><span class="row-line__name">' + escapeHtml(l.name) + '</span>' +
                    '<button type="button" class="btn btn-small" data-loc-del="' + l.id + '">' +
                    escapeHtml(t('locationDelete')) + '</button></div>'
                ).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
        };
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
        sheet.querySelector('#ceAddLoc').addEventListener('click', () => {
            if (!newLoc.value.trim()) newLoc.focus();
            else addLoc();
        });
        // Enter в поле участка добавляет участок, а не сохраняет всю форму
        newLoc.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); addLoc(); }
        });

        locBox.addEventListener('click', async (ev) => {
            const btn = ev.target.closest('[data-loc-del]');
            if (!btn) return;
            const id = parseInt(btn.getAttribute('data-loc-del'), 10);
            const loc = (c.locations || []).find((l) => l.id === id);
            if (!(await askConfirm(t('locationDeleteConfirm', { name: loc ? loc.name : '' })))) return;
            errEl.hidden = true;
            try {
                await api.deleteLocation(c.id, id);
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
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
