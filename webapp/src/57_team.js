    /* ========================================================
     * 15. ЛЮДИ: вкладка руководителя, сегменты Люди · Заказчики · Инвентарь
     *     Доска #19: одно касание по человеку — сразу его карточка (66_user_summary.js);
     *     «Добавить …» — шторка; длинные списки — с полем «Найти…».
     * ======================================================== */
    // Поле «Найти…» появляется, когда в списке больше стольких строк.
    const SEARCH_MIN = 6;

    // tab — сегмент, на который вернуться («назад» из карточки, открытой из «Инвентаря»);
    // без него (касание вкладки внизу) — «Люди», поиск очищен.
    async function loadTeam(tab) {
        if (!tab) { state.teamQuery = ''; state.clientsQuery = ''; state.invQuery = ''; }
        showScreen('team');
        // prev сброшен, чтобы setTeamTab перечитал «Заказчиков» / «Инвентарь»
        state.teamTab = null;
        setTeamTab(tab || 'people');
        try {
            const all = await api.getUsersAll();
            state.users = all.filter((u) => u.is_active);
            state.usersInactive = all.filter((u) => !u.is_active);
            renderTeam();
        } catch (err) {
            setList('teamList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function setTeamTab(tab) {
        const prev = state.teamTab;
        state.teamTab = tab;
        document.querySelectorAll('#teamSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-team-tab') === tab);
        });
        const peopleBlock = $('#teamPeopleBlock');
        const clientsBlock = $('#teamClientsBlock');
        const invBlock = $('#teamInvBlock');
        if (peopleBlock) peopleBlock.hidden = tab !== 'people';
        if (clientsBlock) clientsBlock.hidden = tab !== 'clients';
        if (invBlock) invBlock.hidden = tab !== 'inventory';
        $('#btnAddWorker').hidden = tab !== 'people';
        $('#btnAddClient').hidden = tab !== 'clients';
        $('#btnAddItem').hidden = tab !== 'inventory';
        // Подгружаем список при переходе на сегмент (prev-гард не даёт
        // loadInventory/loadClients -> setTeamTab зациклиться). Инвентарь и заказчиков
        // всегда перечитываем: их могли поменять из карточки человека или формы задания.
        if (tab === 'inventory' && prev !== 'inventory') loadInventory();
        if (tab === 'clients' && prev !== 'clients') loadClients();
    }

    // Поле поиска над списком: видно, когда строк много (или уже что-то набрано).
    function syncSearch(inputId, count, query) {
        const input = $('#' + inputId);
        if (!input) return;
        input.hidden = count <= SEARCH_MIN && !query;
        if (input.value !== (query || '')) input.value = query || '';
    }

    function personRowHtml(u) {
        return '<div class="card card--tap person-row" data-user-id="' + u.id + '" role="button" tabindex="0">' +
            '<div class="row-line">' + avatarHtml(u.id, u.name) +
            '<span class="row-line__name">' + escapeHtml(u.name) +
            (u.is_manager ? '<span class="person-row__role">' + escapeHtml(t('role.manager')) + '</span>' : '') +
            '</span>' +
            '<span class="row-line__meta">' + escapeHtml(fmtMoney(u.hourly_rate) + '/' + t('hoursUnit')) + '</span>' +
            '<span class="chev" aria-hidden="true">›</span>' +
            '</div></div>';
    }

    function renderTeam() {
        const users = state.users || [];
        const gone = state.usersInactive || [];
        const q = state.teamQuery || '';
        syncSearch('teamSearch', users.length, q);
        const shown = users.filter((u) => matchesQuery(u.name, q));
        const goneShown = gone.filter((u) => matchesQuery(u.name, q));
        if (!users.length) {
            setList('teamList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('teamEmpty')) + '</div></div>');
        } else if (!shown.length) {
            setList('teamList', '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>');
        } else {
            setList('teamList', shown.map(personRowHtml).join(''));
        }
        // Кто больше не работает — свёрнуто внизу, оттуда можно вернуть в список
        const box = $('#teamInactive');
        if (box) {
            box.innerHTML = goneShown.length
                ? '<details class="team-inactive"' + (q ? ' open' : '') + '><summary>' +
                  escapeHtml(t('teamInactive', { n: goneShown.length })) + '</summary>' +
                  '<div class="list">' + goneShown.map(personRowHtml).join('') + '</div></details>'
                : '';
        }
    }

    // Выбор языка человека в форме: RU · ES · UK, один подсвечен.
    function langPickHtml(action, current) {
        return '<div class="lang-switch lang-pick" role="group">' +
            ['ru', 'es', 'uk'].map((l) =>
                '<button type="button" class="lang-switch__btn' + (l === current ? ' is-active' : '') +
                '" data-action="' + action + '" data-plang="' + l + '" aria-pressed="' +
                (l === current ? 'true' : 'false') + '">' + l.toUpperCase() + '</button>').join('') +
            '</div>';
    }

    // «Добавить человека»: имя, ставка, телефон (по нему бот узнает человека), язык.
    function openTeamAdd() {
        const lang = state.lang || 'ru';
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('teamAdd')) + '</div>' +
            '<form id="teamAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerName')) + '</span>' +
            '<input type="text" id="twName" required autocomplete="off"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerRate')) + '</span>' +
            '<input type="number" id="twRate" min="0" step="0.01" inputmode="decimal" placeholder="12.50"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="twPhone" autocomplete="off">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('personLang')) + '</span>' +
            '<div id="twLang" data-value="' + lang + '">' + langPickHtml('tw-lang', lang) + '</div></div>' +
            '<p class="form-error" id="twError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block" id="twSubmit">' +
            escapeHtml(t('save')) + '</button>' +
            '</form>');
        sheet.querySelector('#teamAddForm').addEventListener('submit', submitTeamAdd);
        const name = sheet.querySelector('#twName');
        if (name) name.focus();
    }

    function pickTwLang(lang) {
        const box = $('#twLang');
        if (!box) return;
        box.setAttribute('data-value', lang);
        box.innerHTML = langPickHtml('tw-lang', lang);
    }

    async function submitTeamAdd(event) {
        event.preventDefault();
        const errEl = $('#twError');
        errEl.hidden = true;
        const name = $('#twName').value.trim();
        if (!name) return;
        const btn = $('#twSubmit');
        btn.disabled = true;
        try {
            await api.createUser({
                name: name,
                phone: $('#twPhone').value.trim() || null,
                lang: $('#twLang').getAttribute('data-value') || 'ru',
                hourly_rate: $('#twRate').value ? $('#twRate').value : '0'
            });
            closeSheet();
            toast(t('personAdded', { name: name }), 'success');
            loadTeam(); // и поиск очищен — новый человек виден
        } catch (e) {
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }

    // «Изменить» из карточки человека: имя, ставка, телефон.
    function openUserEdit(s) {
        const sheet = openSheet(
            '<div class="row-line">' + avatarHtml(s.id, s.name) +
            '<span class="row-line__name">' + escapeHtml(s.name) + '</span></div>' +
            '<form id="userEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerName')) + '</span>' +
            '<input type="text" id="ueName" value="' + escapeHtml(s.name) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerRate')) + '</span>' +
            '<input type="number" id="ueRate" min="0" step="0.01" inputmode="decimal" value="' +
            escapeHtml(String(s.rate)) + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="uePhone" value="' + escapeHtml(s.phone || '') + '">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<p class="form-error" id="ueError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('cancel')) + '</button>' +
            '</form>');
        sheet.querySelector('#userEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const errEl = sheet.querySelector('#ueError');
            const btn = sheet.querySelector('#userEditForm button[type="submit"]');
            errEl.hidden = true;
            const name = sheet.querySelector('#ueName').value.trim();
            if (!name || btn.disabled) { sheet.querySelector('#ueName').focus(); return; }
            btn.disabled = true;
            try {
                await api.updateUser(s.id, {
                    name: name,
                    hourly_rate: sheet.querySelector('#ueRate').value || '0',
                    phone: sheet.querySelector('#uePhone').value.trim() || null
                });
                toast(t('saved'), 'success');
                closeSheet();
                state.users = null; // имя и ставка поменялись — списки перечитаются
                refreshUserSummary();
            } catch (err) {
                btn.disabled = false;
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
    }
