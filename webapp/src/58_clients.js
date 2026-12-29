    /* ========================================================
     * 16. ЗАКАЗЧИКИ (руководитель): сегмент вкладки «Люди»;
     *     строка тапается -> шторка: имя, заметка, участки (добавить / удалить).
     *     Доска #64: «Добавить поле» — сверху, та же шторка, что в «Назначить работу»;
     *     поля свёрнуты, новые первыми, остальное открывается нажатием на поле.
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

    // Где поле: свой текст или «место · культура», а без точки — что откроется у работника
    function fieldWhereHtml(l) {
        const text = l.address || autoPlace(l);
        const status = hasPoint(l) ? (text ? '' : t('locHasPoint'))
            : (l.map_url ? t('locHasLink') : t('locNoPoint'));
        return (text ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                '<span>' + escapeHtml(text) + '</span></div>' : '') +
            (status ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                '<span>' + escapeHtml(status) + '</span></div>' : '');
    }

    // Что спросить перед удалением поля: из какой работы оно пропадёт и кто туда сегодня едет.
    // Окно Telegram принимает не больше 256 знаков, поэтому длинные названия обрезаются.
    function fieldDeleteAsk(name, use) {
        const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
        const lines = [t('locationDeleteConfirm', { name: cut(name, 40) })];
        const titles = Array.from(new Set(use.jobs));
        if (titles.length) {
            let jobs = titles.slice(0, 2).map((x) => '«' + cut(x, 32) + '»').join(', ');
            if (titles.length > 2) jobs += ' ' + t('locationDeleteMore', { n: titles.length - 2 });
            lines.push(titles.length > 1 ? t('locationDeleteJobs', { jobs: jobs })
                : t('locationDeleteJob', { jobs: jobs }));
        }
        if (use.people_today) lines.push(t('locationDeletePeople', { n: peopleCount(use.people_today) }));
        return lines.join('\n').slice(0, 256);
    }

    // opts: openId — какое поле раскрыть; typed — набранное в карточке, пока была открыта
    // шторка нового поля; addNow — сразу открыть эту шторку (новый заказчик).
    function openClientSheet(clientId, opts) {
        const c = (state.clients || []).find((x) => x.id === clientId);
        if (!c) return;
        const o = opts || {};
        const typed = o.typed || {};
        // Две темы (доска #73): поля — то, за чем сюда ходят, — и сведения о заказчике.
        const fieldsTopic = '<div class="form">' +
            '<button type="button" class="btn btn--outline btn--block" id="ceAddLoc" data-testid="field-add">' +
            escapeHtml(t('fieldAdd')) + '</button>' +
            '<input type="search" class="search-field" id="ceSearch" autocomplete="off" hidden placeholder="' +
            escapeHtml(t('searchPh')) + '">' +
            '<div id="ceLocations"></div>' +
            '<p class="muted" id="ceNothing" hidden>' + escapeHtml(t('searchNothing')) + '</p></div>';
        const aboutTopic = '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientName')) + '</span>' +
            '<input type="text" id="ceName" value="' + escapeHtml('name' in typed ? typed.name : c.name) +
            '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientNotes')) + '</span>' +
            '<textarea id="ceNotes" rows="2">' + escapeHtml('notes' in typed ? typed.notes : c.notes || '') +
            '</textarea></label>' +
            '<button type="submit" class="btn btn--outline btn--block">' + escapeHtml(t('save')) + '</button></div>';
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(c.name) + '</div>' +
            '<form id="clientEditForm" class="form">' +
            '<button type="button" class="btn btn--primary btn--block" id="ceReport" data-testid="client-report-open">' +
            escapeHtml(t('crOpen')) + '</button>' +
            topicHtml({ key: 'client.fields', icon: 'field', title: t('taskLocations'), open: true,
                sum: '<span id="ceFieldsSum"></span>', body: fieldsTopic }) +
            // набранное и не сохранённое не прячем в свёрнутой теме
            topicHtml({ key: 'client.about', icon: 'people', title: t('topicAbout'),
                open: Object.keys(typed).length > 0,
                sum: escapeHtml(c.notes || t('clientAboutSum')), clip: true, body: aboutTopic }) +
            '<p class="form-error" id="ceError" hidden></p>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button>' +
            '</form>');
        const locBox = sheet.querySelector('#ceLocations');
        const search = sheet.querySelector('#ceSearch');
        const errEl = sheet.querySelector('#ceError');
        const fieldOf = (id) => (c.locations || []).find((l) => l.id === id);
        const hideErr = () => {
            sheet.querySelectorAll('#ceError, #ceLocError').forEach((el) => { el.hidden = true; });
        };
        // Свёрнутая тема прятала бы ошибку и неотправленное: «Сохранить» как будто молчит.
        const reveal = (el) => {
            const topic = el.closest('details');
            if (topic) topic.open = true;
        };
        // Ошибка открытого поля — у самого поля: низ длинной карточки не виден.
        const showErr = (msg) => {
            const el = locBox.querySelector('#ceLocError') || errEl;
            reveal(el);
            el.textContent = msg;
            el.hidden = false;
            el.scrollIntoView({ block: 'nearest' });
        };
        // Открыто одно поле; идущая или неотправленная запись раскрывает своё. Возвращаясь из
        // шторки нового поля, неотправленная не заслоняет то, что показать просили.
        const rec = voiceRec && fieldOf(voiceRec.locId) &&
            !(voiceRec.phase === 'held' && 'openId' in o) ? voiceRec.locId : null;
        let openId = rec || o.openId || null;
        // Открыт один редактор: название или пометка одного поля; набранное переживает
        // перерисовку списка.
        let editing = null; // {id, kind: 'name' | 'note', value, was}
        const editingIs = (id, kind) => !!editing && editing.id === id && editing.kind === kind;
        const button = (cls, attr, label) =>
            '<button type="button" class="btn ' + cls + '" ' + attr + '>' + label + '</button>';
        // Место поля (доска #55): точка на карте и пометка, которую видит работник.
        const bodyHtml = (l) => {
            const naming = editingIs(l.id, 'name');
            const noting = editingIs(l.id, 'note');
            return (naming
                ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('nfName')) + '</span>' +
                  '<input type="text" id="ceFieldName" autocomplete="off" value="' + escapeHtml(editing.value) +
                  '"></label>' +
                  button('btn--outline btn--block', 'data-loc-save', escapeHtml(t('locNameSave'))) +
                  button('btn--ghost btn--block', 'data-loc-cancel', escapeHtml(t('cancel')))
                : '') +
                (l.note && !noting ? '<div class="loc__note"><span class="form-label">' +
                    escapeHtml(t('locNoteForWorker')) + '</span>' + escapeHtml(l.note) + '</div>' : '') +
                button('btn--outline btn--block', 'data-loc-map="' + l.id + '"',
                    PIN_ICON + escapeHtml(t('locSetPlace'))) +
                voiceHtml(l) +
                (noting
                    ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('locNoteLabel')) +
                      '</span><textarea id="ceNote" rows="3" maxlength="1000" placeholder="' +
                      escapeHtml(t('locNotePh')) + '">' + escapeHtml(editing.value) + '</textarea></label>' +
                      button('btn--outline btn--block', 'data-loc-save', escapeHtml(t('locNoteSave')))
                    : button('btn--outline btn--block', 'data-loc-edit="' + l.id + '"',
                        escapeHtml(l.note ? t('locNoteEdit') : t('locNoteAdd')))) +
                '<div class="loc__actions">' +
                (naming ? '' : button('btn-small', 'data-loc-rename="' + l.id + '"', escapeHtml(t('locRename')))) +
                button('btn-small', 'data-loc-del="' + l.id + '"', escapeHtml(t('locationDelete'))) +
                '</div><p class="form-error" id="ceLocError" hidden></p>';
        };
        const rowHtml = (l) => {
            const open = openId === l.id;
            return '<div class="loc' + (open ? ' loc--open' : '') + '" data-loc="' + l.id + '">' +
                '<button type="button" class="loc__head" data-loc-open="' + l.id + '" aria-expanded="' + open + '">' +
                '<span class="loc__main"><span class="row-line loc__row">' + escapeHtml(l.name) + '</span>' +
                fieldWhereHtml(l) + '</span><span class="chev" aria-hidden="true">›</span></button>' +
                (open ? bodyHtml(l) : '') + '</div>';
        };
        // Поиск только прячет строки: перерисовка сбила бы плеер и набранное в открытом поле.
        const filterLocs = () => {
            const q = search.value;
            let found = 0;
            search.hidden = (c.locations || []).length <= SEARCH_MIN && !q;
            locBox.querySelectorAll('.loc').forEach((el) => {
                const id = parseInt(el.getAttribute('data-loc'), 10);
                const l = fieldOf(id);
                const match = !!l && matchesQuery(l.name, q);
                if (match) found += 1;
                el.hidden = !match && id !== openId;
            });
            sheet.querySelector('#ceNothing').hidden = !q.trim() || found > 0;
        };
        // Новые сверху: id растёт с каждым полем.
        const renderLocs = () => {
            const locs = (c.locations || []).slice().sort((a, b) => b.id - a.id);
            locBox.innerHTML = locs.length
                ? locs.map(rowHtml).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
            sheet.querySelector('#ceFieldsSum').textContent =
                locs.length ? fieldsCount(locs.length) : t('noLocations');
            filterLocs();
        };
        const showOpen = () => {
            const row = locBox.querySelector('.loc--open');
            if (!row) return;
            const at = row.getBoundingClientRect();
            if (at.top < 0 || at.bottom > window.innerHeight) row.scrollIntoView({ block: 'start' });
        };
        search.addEventListener('input', filterLocs);
        search.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); search.blur(); }
        });
        locBox.addEventListener('input', (ev) => {
            if (editing && (ev.target.id === 'ceNote' || ev.target.id === 'ceFieldName')) {
                editing.value = ev.target.value;
                hideErr(); // старая ошибка к набранному не относится
            }
        });
        const reloadLocs = async () => {
            c.locations = await api.request('/clients/' + c.id + '/locations');
            renderLocs();
            renderClients(); // c — объект из state.clients, список под шторкой обновится
        };
        voiceBind({ client: c, box: locBox, reload: reloadLocs });
        renderLocs();
        showOpen();

        let saving = null; // идущее сохранение названия или пометки: второе касание ждёт его
        // true — сохранено (или сохранять нечего), false — ошибка
        const saveLoc = () => {
            if (saving) return saving;
            if (!editing) return Promise.resolve(true);
            hideErr();
            const id = editing.id;
            const naming = editing.kind === 'name';
            const value = editing.value.trim();
            // не меняли — не отправляем: чужую новую правку прежним не затираем
            if (editing.value === editing.was || (naming && value === editing.was)) {
                editing = null;
                renderLocs();
                return Promise.resolve(true);
            }
            const box = locBox.querySelector(naming ? '#ceFieldName' : '#ceNote');
            const taken = naming && (c.locations || []).some((l) => l.id !== id && sameName(l.name, value));
            if (naming && (!value || taken)) {
                showErr(value ? t('locNameTaken') : t('nfNeedName'));
                if (box) box.focus();
                return Promise.resolve(false);
            }
            const btn = locBox.querySelector('[data-loc-save]');
            // пока идёт запрос, не печатают: после ответа редактор закроется
            const cancel = locBox.querySelector('[data-loc-cancel]');
            const lock = (busy) => {
                if (btn) btn.disabled = busy;
                if (cancel) cancel.disabled = busy;
                if (box) box.readOnly = busy;
            };
            lock(true);
            const run = (async () => {
                try {
                    await api.updateLocation(c.id, id, naming ? { name: value } : { note: value || null });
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
        const startEdit = async (id, kind) => {
            // набранное в другом редакторе сначала сохраняется
            if (!(await saveLoc())) return;
            const l = fieldOf(id);
            if (!l) return;
            const was = (kind === 'name' ? l.name : l.note) || '';
            editing = { id: l.id, kind: kind, value: was, was: was };
            hideErr();
            renderLocs();
            const box = locBox.querySelector(kind === 'name' ? '#ceFieldName' : '#ceNote');
            if (box) box.focus();
        };
        // Идущую запись не прячем и не бросаем. Первая сохраняется; запись взамен прежней
        // останавливается и ждёт в открытом поле — прежнее голосовое не заменяется без
        // «Сохранить» (задели соседнюю строку), и неотправленную сама не отправляем.
        const finishRecording = () => {
            const r = voiceRec;
            if (!r || r.phase === 'held') return Promise.resolve(true);
            const l = fieldOf(r.locId);
            if (r.phase === 'recording' && l && l.voice) { voiceHold(r); return Promise.resolve(false); }
            return voiceFinish();
        };

        let switching = false;
        const toggleField = async (id) => {
            if (switching) return;
            switching = true;
            try {
                if (!(await saveLoc()) || !(await finishRecording())) return;
                openId = openId === id ? null : id;
                hideErr();
                renderLocs();
                showOpen();
            } finally {
                switching = false;
            }
        };

        // набранное в карточке и не сохранённое — вернуть, когда вернёмся сюда
        const typedCard = () => {
            const keep = {};
            const name = sheet.querySelector('#ceName').value;
            const notes = sheet.querySelector('#ceNotes').value;
            if (name !== c.name) keep.name = name;
            if (notes !== (c.notes || '')) keep.notes = notes;
            return keep;
        };

        sheet.querySelector('#ceReport').addEventListener('click', async () => {
            hideErr();
            if (!(await saveLoc()) || !(await finishRecording()) || !sheet.isConnected) return;
            const keep = typedCard();
            const was = openId;
            openClientReport(c, {
                back: () => {
                    if (state.view !== 'team' || state.teamTab !== 'clients') return;
                    openClientSheet(c.id, { typed: keep, openId: was });
                },
            });
        });

        const addField = async () => {
            hideErr();
            if (!(await saveLoc()) || !(await finishRecording()) || !sheet.isConnected) return;
            const keep = typedCard();
            const was = openId;
            openFieldNew({
                client: c,
                // шторку нового поля закрыли: назад в эту карточку
                done: (made, taken) => {
                    if (state.view !== 'team' || state.teamTab !== 'clients') return;
                    renderClients();
                    openClientSheet(c.id, { typed: keep, openId: taken || (made ? null : was) });
                },
            });
        };
        sheet.querySelector('#ceAddLoc').addEventListener('click', addField);

        let deletingId = null; // двойное касание; удаление другого поля не держит
        const removeField = async (id, btn) => {
            if (deletingId === id) return;
            deletingId = id;
            btn.disabled = true;
            hideErr();
            try {
                const use = await api.locationUse(c.id, id);
                const loc = fieldOf(id);
                // пока спрашивали сервер, открыли другое поле — вопрос уже не к месту
                if (!sheet.isConnected || openId !== id || !loc ||
                    !(await askConfirm(fieldDeleteAsk(loc.name, use)))) return;
                await api.deleteLocation(c.id, id, use.seen);
                if (voiceRec && voiceRec.locId === id) voiceCancel();
                if (editing && editing.id === id) editing = null;
                if (openId === id) openId = null;
                toast(t('locationDeleted'), 'success');
                await reloadLocs();
            } catch (err) {
                // отказ — у того поля, которое удаляли, а не под соседним
                if (openId === id) showErr(err.message);
                else toast(err.message, 'error');
            } finally {
                if (deletingId === id) deletingId = null;
                btn.disabled = false;
            }
        };

        locBox.addEventListener('click', async (ev) => {
            const num = (el, attr) => parseInt(el.getAttribute(attr), 10);
            const head = ev.target.closest('[data-loc-open]');
            if (head) { toggleField(num(head, 'data-loc-open')); return; }
            if (ev.target.closest('[data-loc-save]')) { saveLoc(); return; }
            if (ev.target.closest('[data-loc-cancel]')) {
                if (saving) return; // название уже уходит на сервер: отменять поздно
                editing = null;
                hideErr();
                renderLocs();
                return;
            }
            const place = ev.target.closest('[data-loc-map]');
            if (place) {
                if (!(await saveLoc()) || !(await voiceFinish())) return;
                const l = fieldOf(num(place, 'data-loc-map'));
                // после сохранения на карте список под шторкой перечитывается
                if (l && sheet.isConnected) {
                    openFieldMap(c, l, () => { reloadLocs().catch((err) => showErr(err.message)); });
                }
                return;
            }
            const edit = ev.target.closest('[data-loc-edit]');
            if (edit) { startEdit(num(edit, 'data-loc-edit'), 'note'); return; }
            const rename = ev.target.closest('[data-loc-rename]');
            if (rename) { startEdit(num(rename, 'data-loc-rename'), 'name'); return; }
            const del = ev.target.closest('[data-loc-del]');
            if (del) removeField(num(del, 'data-loc-del'), del);
        });
        // Enter в названии поля сохраняет название, а не всю форму
        locBox.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' && ev.target.id === 'ceFieldName') { ev.preventDefault(); saveLoc(); }
        });

        sheet.querySelector('#clientEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            hideErr();
            const name = sheet.querySelector('#ceName').value.trim();
            if (!name) { sheet.querySelector('#ceName').focus(); return; }
            // набранное название поля или пометка: «Сохранить» внизу их не теряет
            // и с голосовым: идущая запись сначала сохраняется
            if (!(await saveLoc()) || !(await voiceFinish())) { reveal(locBox); return; }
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
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
        if (o.addNow) addField();
    }

    // «Добавить заказчика»: имя и заметка; потом сразу новое поле (под ним — карточка заказчика).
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
            escapeHtml(t('clientAddNext')) + '</button>' + sheetExitHtml() +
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
            openClientSheet(created.id, { addNow: true });
        } catch (e) {
            draftKeep('form:client', draft);
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
