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
            await fetchPeople();
        } catch (err) {
            setList('teamList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    async function fetchPeople() {
        const all = await api.getUsersAll();
        state.users = all.filter((u) => u.is_active);
        state.usersInactive = all.filter((u) => !u.is_active);
        renderTeam();
    }

    // Обновить список под закрытой шторкой; не вышло — остаётся прежний.
    async function reloadPeople() {
        try { await fetchPeople(); } catch (err) { toast(err.message, 'error'); }
    }

    // Работает, но в приложение ещё не заходил.
    function isWaiting(u) {
        return u.is_active && !!u.invite_state && u.invite_state !== 'joined';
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
            '<div class="row-line">' +
            '<span class="row-line__name">' + escapeHtml(u.name) +
            (u.is_manager ? '<span class="person-row__role">' + escapeHtml(t('role.manager')) + '</span>' : '') +
            (isWaiting(u) ? '<span class="person-row__role" data-testid="person-waiting">' +
                escapeHtml(t('inviteState.' + u.invite_state)) + '</span>' : '') +
            '</span>' +
            // Руководителю без ставки «0 €/ч» не пишем (доска #75): он себе часы не считает.
            (num(u.hourly_rate)
                ? '<span class="row-line__meta">' + escapeHtml(fmtMoneyShort(u.hourly_rate) + '/' + t('hoursUnit')) + '</span>'
                : u.is_manager ? ''
                    : '<span class="row-line__meta warn-text" data-testid="person-norate-mark">' +
                      escapeHtml(t('rateNoneShort')) + '</span>') +
            '<span class="chev" aria-hidden="true">›</span>' +
            '</div></div>';
    }

    function renderTeam() {
        const users = state.users || [];
        const gone = state.usersInactive || [];
        const q = state.teamQuery || '';
        syncSearch('teamSearch', users.length, q);
        const waiting = users.filter(isWaiting).length;
        if (!waiting) state.teamWaiting = false;
        renderTeamFilter(waiting);
        const only = state.teamWaiting;
        const shown = users.filter((u) => matchesQuery(u.name, q) && (!only || isWaiting(u)));
        const goneShown = only ? [] : gone.filter((u) => matchesQuery(u.name, q));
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

    // «Все | Ещё не зашли» — только когда есть кого ждать.
    function renderTeamFilter(waiting) {
        const box = $('#teamFilter');
        if (!box) return;
        box.hidden = !waiting;
        const chip = (value, label) => {
            const on = (value === 'waiting') === state.teamWaiting;
            return '<button type="button" class="chip' + (on ? ' chip--on' : '') +
                '" data-action="team-filter" data-value="' + value + '" aria-pressed="' + on + '">' +
                escapeHtml(label) + '</button>';
        };
        box.innerHTML = waiting
            ? chip('all', t('teamFilterAll')) + chip('waiting', t('teamFilterWaiting', { n: waiting }))
            : '';
    }

    function pickTeamFilter(value) {
        state.teamWaiting = value === 'waiting';
        renderTeam();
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

    // Поле ставки: пусто или 0 — '' (ставки нет), число — для API, непонятное — null
    // (не сохраняем). Пустое поле не превращается в 0 € (доска #44).
    function rateFromInput(raw) {
        if (!String(raw).trim()) return '';
        const v = parseDecimalInput(raw);
        if (isNaN(v)) return null;
        return v ? v.toFixed(2) : '';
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
            '<input type="text" id="twRate" inputmode="decimal" autocomplete="off" placeholder="12.50"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="twPhone" autocomplete="off">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('personLang')) + '</span>' +
            '<div id="twLang" data-value="' + lang + '">' + langPickHtml('tw-lang', lang) + '</div></div>' +
            '<p class="form-error" id="twError" hidden></p>' +
            '<div class="form" id="twLeft" data-testid="person-left" hidden></div>' +
            '<button type="submit" class="btn btn--primary btn--block" id="twSubmit">' +
            escapeHtml(t('save')) + '</button>' + sheetExitHtml() +
            '</form>');
        sheet.querySelector('#teamAddForm').addEventListener('submit', submitTeamAdd);
        const draft = draftOf('form:person');
        if (draft) {
            sheet.querySelector('#twName').value = draft.name;
            sheet.querySelector('#twRate').value = draft.rate;
            sheet.querySelector('#twPhone').value = draft.phone;
            pickTwLang(draft.lang);
        }
        const name = sheet.querySelector('#twName');
        if (name) name.focus();
        // другой номер — другое предложение: прежнее убираем
        sheet.querySelector('#twPhone').addEventListener('input', hideOldCard);
        sheet.querySelector('#twRate').addEventListener('input', hideOldCard);
    }

    function pickTwLang(lang) {
        const box = $('#twLang');
        if (!box) return;
        box.setAttribute('data-value', lang);
        box.innerHTML = langPickHtml('tw-lang', lang);
    }

    function hideOldCard() {
        const box = $('#twLeft');
        if (!box) return;
        box.hidden = true;
        box.innerHTML = '';
        $('#twSubmit').hidden = false;
    }

    // Доска #48: номер как у отключённого — вернуть старую карточку или добавить нового.
    function offerOldCard(person, rate) {
        const box = $('#twLeft');
        if (!box) return; // окно закрыли, пока ждали ответ
        const newRate = rate && num(rate) !== num(person.hourly_rate) ? rate : '';
        const line = (text) => '<p>' + escapeHtml(text) + '</p>';
        box.innerHTML =
            line(t('personLeftOffer', { name: person.name })) +
            (person.is_manager ? line(t('personLeftManager')) : '') +
            (newRate ? line(t('personLeftRate', { sum: fmtMoneyShort(newRate) + '/' + t('hoursUnit') })) : '') +
            '<button type="button" class="btn btn--primary btn--block" id="twRestore">' +
            escapeHtml(t('personLeftRestore')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" id="twAnyway">' +
            escapeHtml(t('personLeftNew')) + '</button>';
        box.hidden = false;
        $('#twSubmit').hidden = true;
        $('#twRestore').addEventListener('click', (ev) => restoreOldCard(ev.currentTarget, person, newRate));
        $('#twAnyway').addEventListener('click', (ev) => {
            ev.currentTarget.disabled = true;
            submitTeamAdd(null, true);
        });
        box.scrollIntoView({ block: 'nearest' });
    }

    async function restoreOldCard(btn, person, newRate) {
        if (btn.disabled) return;
        btn.disabled = true;
        const body = { is_active: true };
        if (newRate) body.hourly_rate = newRate;
        try {
            const back = await api.updateUser(person.id, body);
            closeSheet();
            toast(t('personRestored', { name: back.name }), 'success');
            const reload = loadTeam();
            // Ещё не заходил в приложение — сразу приглашение, как новому.
            if (back.phone && !back.is_manager && back.invite_state !== 'joined') {
                openInviteSheet(back.id, back.name);
            }
            await reload;
        } catch (e) {
            btn.disabled = false;
            const errEl = $('#twError');
            if (!errEl) return;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }

    // anyway — «это другой человек»: добавить, хотя номер как у отключённого.
    async function submitTeamAdd(event, anyway) {
        if (event) event.preventDefault();
        const errEl = $('#twError');
        errEl.hidden = true;
        const name = $('#twName').value.trim();
        if (!name) return;
        const phone = $('#twPhone').value.trim();
        if (phone && phone.replace(/\D/g, '').length < 9) {
            errEl.textContent = t('workerPhoneShort');
            errEl.hidden = false;
            return;
        }
        const rate = rateFromInput($('#twRate').value);
        if (rate === null) {
            errEl.textContent = t('rateBad');
            errEl.hidden = false;
            return;
        }
        const btn = $('#twSubmit');
        if (btn.disabled) return;
        hideOldCard();
        btn.disabled = true;
        // Без ставки — только если руководитель это подтвердил (доска #44).
        if (!rate && !anyway && !(await askConfirm(t('rateAddWithout')))) {
            btn.disabled = false;
            const field = $('#twRate');
            if (field) field.focus();
            return;
        }
        const draft = { name: name, rate: $('#twRate').value, phone: phone,
            lang: $('#twLang').getAttribute('data-value') };
        try {
            const person = await api.createUser({
                name: name,
                phone: phone || null,
                lang: $('#twLang').getAttribute('data-value') || 'ru',
                hourly_rate: rate || '0',
                add_anyway: !!anyway
            });
            closeSheet();
            toast(t('personAdded', { name: name }), 'success');
            const reload = loadTeam(); // и поиск очищен — новый человек виден
            // с телефоном — сразу приглашение: куда отправить (не дожидаясь списка,
            // чтобы шторка не выскочила поверх того, что открыли потом)
            if (phone) openInviteSheet(person.id, name);
            await reload;
        } catch (e) {
            draftKeep('form:person', draft);
            btn.disabled = false;
            if (e.data && e.data.code === 'phone_of_left') {
                offerOldCard(e.data.person, rate);
                return;
            }
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }

    // «Изменить» из карточки человека: имя, ставка, телефон.
    function openUserEdit(s) {
        const hadRate = num(s.rate) ? num(s.rate).toFixed(2) : '';
        const today = todayIso();
        // Ставку ввели сегодня — предлагаем её же дату: опечатку исправляют с того же дня.
        // Она на все дни — дата пустая, и подсказка это говорит (доска #44).
        const forAll = s.rate_today_from === 'all';
        const fromValue = forAll ? '' : (s.rate_today_from || today);
        const sheet = openSheet(
            '<div class="row-line">' +
            '<span class="row-line__name">' + escapeHtml(s.name) + '</span></div>' +
            '<form id="userEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerName')) + '</span>' +
            '<input type="text" id="ueName" value="' + escapeHtml(s.name) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerRate')) + '</span>' +
            '<input type="text" id="ueRate" inputmode="decimal" autocomplete="off" value="' +
            escapeHtml(num(s.rate) ? String(s.rate) : '') + '"></label>' +
            // Первая ставка действует на все дни — дату спрашиваем только при смене (доска #44)
            (hadRate
                ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('rateFrom')) + '</span>' +
                  '<input type="date" id="ueFrom" value="' + fromValue + '" max="' + today + '">' +
                  '<span class="form-hint">' + escapeHtml((forAll ? t('rateFromAll') + ' ' : '') + t('rateFromHint')) +
                  '</span></label>'
                : '') +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="uePhone" value="' + escapeHtml(s.phone || '') + '">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<p class="form-error" id="ueError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('cancel')) + '</button>' +
            '</form>');
        const fromEl = sheet.querySelector('#ueFrom');
        let dateTouched = false;
        if (fromEl) fromEl.addEventListener('input', () => { dateTouched = true; });
        sheet.querySelector('#userEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const errEl = sheet.querySelector('#ueError');
            const btn = sheet.querySelector('#userEditForm button[type="submit"]');
            errEl.hidden = true;
            const name = sheet.querySelector('#ueName').value.trim();
            if (!name || btn.disabled) { sheet.querySelector('#ueName').focus(); return; }
            const rate = rateFromInput(sheet.querySelector('#ueRate').value);
            if (rate === null || (!rate && hadRate)) {
                errEl.textContent = rate === null ? t('rateBad') : t('rateRequired');
                errEl.hidden = false;
                return;
            }
            const body = {
                name: name,
                phone: sheet.querySelector('#uePhone').value.trim() || null
            };
            // Ставку шлём, только если её или дату поменяли: открытая давно карточка
            // не возвращает ставку, изменённую с другого телефона.
            // Пустая дата не отправляется: сервер сам решает (все дни или с сегодня).
            const from = (fromEl && fromEl.value) || '';
            btn.disabled = true;
            // Цифра та же, а дату трогали — это перенос начала ставки: спрашиваем,
            // чтобы случайное касание поля не поменяло ставку прошлых дней.
            const move = rate === hadRate && dateTouched && !!hadRate && !!from &&
                (await askConfirm(t('rateMoveConfirm', {
                    sum: fmtMoneyShort(rate) + '/' + t('hoursUnit'), date: fmtDateHuman(from)
                })));
            if (rate && (rate !== hadRate || move)) {
                body.hourly_rate = rate;
                if (from) body.rate_from = from;
            }
            try {
                await api.updateUser(s.id, body);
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
