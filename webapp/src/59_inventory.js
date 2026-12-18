    /* ========================================================
     * 17. ИНВЕНТАРЬ: сегмент экрана «Люди» (руководитель)
     *     и лист «Мой инвентарь» (работник)
     *     Доска #19: список сгруппирован «у кого что» (склад, потом люди);
     *     выдать / передать — два касания (кнопка -> человек), на склад — одно;
     *     добавить — шторка «что за предмет» + «кому выдать сразу».
     * ======================================================== */
    // «Мой инвентарь» с экрана «Сегодня» работника — лист снизу. /inventory доступен
    // только руководителю, поэтому свой список берётся из /me/money.
    async function loadInventoryMine() {
        const sheet = openSheet('<div data-testid="my-inventory"><p class="screen-message">' +
            escapeHtml(t('loading')) + '</p></div>');
        try {
            const mine = await api.meMoney();
            const items = (mine && mine.inventory) || [];
            const list = (items || []).length
                ? items.map((i) =>
                    '<div class="row-line"><span>' + escapeHtml(i.name) + '</span></div>').join('')
                : '<p class="screen-message">' + escapeHtml(t('moneyNoInventory')) + '</p>';
            sheet.innerHTML = '<div class="sheet__handle"></div><div data-testid="my-inventory">' +
                '<div class="card-title sheet__title">' + escapeHtml(t('myInventory')) + '</div>' +
                list +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' +
                escapeHtml(t('close')) + '</button></div>';
        } catch (err) {
            sheet.innerHTML = '<div class="sheet__handle"></div><div data-testid="my-inventory">' +
                '<p class="screen-message">' + escapeHtml(err.message) + '</p>' +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' +
                escapeHtml(t('close')) + '</button></div>';
        }
    }

    async function loadInventory() {
        // Рендерим внутри screenTeam: активный сегмент «Инвентарь»
        showScreen('team');
        setTeamTab('inventory');
        await refreshInventory();
    }

    // Перечитать список, не уходя с места (после выдачи прокрутка не прыгает наверх).
    async function refreshInventory() {
        try {
            state.inventory = await api.getInventory();
            if (!state.users) state.users = await api.getUsers();
            renderInventory();
        } catch (err) {
            setList('inventoryList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function inventoryRowHtml(i) {
        return '<div class="card card--tap inv-item" data-item-id="' + i.id + '" role="button" tabindex="0">' +
            '<div class="inv-item__line">' +
            '<span class="inv-item__name">' + escapeHtml(i.name) +
            (i.notes ? '<span class="inv-item__notes">' + escapeHtml(i.notes) + '</span>' : '') + '</span>' +
            '<span class="inv-item__btns">' +
            (i.holder
                ? '<button class="btn btn-small" data-action="assign-item" data-id="' + i.id + '">' +
                  escapeHtml(t('invPass')) + '</button>' +
                  '<button class="btn btn-small" data-action="return-item" data-id="' + i.id + '">' +
                  escapeHtml(t('invToStock')) + '</button>'
                : '<button class="btn btn-small btn--primary" data-action="assign-item" data-id="' + i.id + '">' +
                  escapeHtml(t('assign')) + '</button>') +
            '</span></div></div>';
    }

    // «У кого что»: сначала склад, потом каждый человек со своими предметами.
    function renderInventory() {
        const items = state.inventory || [];
        const q = state.invQuery || '';
        syncSearch('invSearch', items.length, q);
        if (!items.length) {
            setList('inventoryList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('inventoryEmpty')) + '</div></div>');
            return;
        }
        // Искать можно по предмету и по человеку («Ahmed» покажет всё, что у него)
        const shown = items.filter((i) => matchesQuery(i.name + ' ' + (i.holder ? i.holder.name : ''), q));
        if (!shown.length) {
            setList('inventoryList', '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>');
            return;
        }
        const groups = [];
        const byKey = {};
        shown.forEach((i) => {
            const key = i.holder ? 'u' + i.holder.id : 'stock';
            if (!byKey[key]) {
                byKey[key] = { key: key, holder: i.holder, items: [] };
                groups.push(byKey[key]);
            }
            byKey[key].items.push(i);
        });
        groups.sort((a, b) => {
            if (!a.holder) return -1;
            if (!b.holder) return 1;
            return a.holder.name.localeCompare(b.holder.name);
        });
        setList('inventoryList', groups.map((g) =>
            '<section class="inv-group" data-testid="inv-group">' +
            '<h3 class="inv-group__title">' +
            (g.holder
                ? '<button type="button" class="inv-group__who" data-action="inv-open-person" data-user="' +
                  g.holder.id + '">' + avatarHtml(g.holder.id, g.holder.name) +
                  '<span>' + escapeHtml(g.holder.name) + '</span></button>'
                : '<span class="inv-group__stock">' + escapeHtml(t('invStock')) + '</span>') +
            '<span class="inv-group__n">' + g.items.length + '</span></h3>' +
            '<div class="list">' + g.items.map(inventoryRowHtml).join('') + '</div>' +
            '</section>'
        ).join(''));
    }

    // Шторка предмета: «Кому выдать / передать?» — одно касание по человеку.
    // Внизу: «Вернуть на склад» и «Списать».
    async function openAssignSheet(itemId) {
        const item = (state.inventory || []).find((x) => x.id === itemId);
        if (!item) return;
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
        }
        const users = (state.users || []).filter((u) => u.is_active && u.id !== item.holder_id);
        openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(item.name) + '</div>' +
            '<p class="muted inv-now">' + escapeHtml(t('holder')) + ': ' +
            escapeHtml(item.holder ? item.holder.name : t('onStock')) + '</p>' +
            '<p class="screen-message">' + escapeHtml(item.holder ? t('invPassTo') : t('pickHolder')) + '</p>' +
            '<div class="list">' +
            users.map((u) =>
                '<button class="row-line row-line--btn" data-action="assign-to" data-item="' + item.id +
                '" data-user="' + u.id + '">' + avatarHtml(u.id, u.name) +
                '<span class="row-line__name">' + escapeHtml(u.name) + '</span></button>').join('') +
            '</div>' +
            '<div class="sheet__actions">' +
            (item.holder
                ? '<button class="btn btn--ghost btn--block" data-action="return-item" data-id="' + item.id + '">' +
                  escapeHtml(t('returnStock')) + '</button>'
                : '') +
            '<button class="btn btn--danger btn--block" data-action="item-writeoff" data-id="' + item.id + '">' +
            escapeHtml(t('invWriteOff')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) + '</button>' +
            '</div>');
    }

    async function assignTo(itemId, userId) {
        const item = (state.inventory || []).find((x) => x.id === itemId);
        const user = (state.users || []).find((u) => u.id === userId);
        try {
            await api.updateItem(itemId, { holder_id: userId });
            toast(t('invMoved', { item: item ? item.name : '', name: user ? user.name : '' }), 'success');
            closeSheet();
            await refreshInventory();
        } catch (err) {
            toast(err.message, 'error');
        }
    }

    async function returnItem(itemId) {
        const item = (state.inventory || []).find((x) => x.id === itemId);
        try {
            await api.updateItem(itemId, { holder_id: null });
            toast(t('invReturned', { item: item ? item.name : '' }), 'success');
            closeSheet();
            await refreshInventory();
        } catch (err) {
            toast(err.message, 'error');
        }
    }

    // «Списать»: сломался или потерялся — убрать из списка (с вопросом).
    async function writeOffItem(itemId) {
        const item = (state.inventory || []).find((x) => x.id === itemId);
        if (!item) return;
        if (!(await askConfirm(t('invWriteOffConfirm', { item: item.name })))) return;
        try {
            await api.deleteItem(itemId);
            toast(t('invWrittenOff', { item: item.name }), 'success');
            closeSheet();
            await refreshInventory();
        } catch (err) {
            toast(err.message, 'error');
        }
    }

    // «Добавить предмет»: название и, если нужно, кому выдать сразу.
    async function openItemAdd() {
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
        }
        const users = (state.users || []).filter((u) => u.is_active);
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('itemAdd')) + '</div>' +
            '<form id="invAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('itemName')) + '</span>' +
            '<input type="text" id="invName" required autocomplete="off" placeholder="' +
            escapeHtml(t('itemNamePh')) + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('invAddWho')) + '</span>' +
            '<select id="invHolder"><option value="">' + escapeHtml(t('invKeepStock')) + '</option>' +
            users.map((u) => '<option value="' + u.id + '">' + escapeHtml(u.name) + '</option>').join('') +
            '</select></label>' +
            '<p class="form-error" id="invError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block" id="invSubmit">' +
            escapeHtml(t('save')) + '</button>' +
            '</form>');
        sheet.querySelector('#invAddForm').addEventListener('submit', submitItemAdd);
        const name = sheet.querySelector('#invName');
        if (name) name.focus();
    }

    async function submitItemAdd(event) {
        event.preventDefault();
        const errEl = $('#invError');
        errEl.hidden = true;
        const name = $('#invName').value.trim();
        if (!name) return;
        const holder = parseInt($('#invHolder').value, 10) || null;
        const btn = $('#invSubmit');
        btn.disabled = true;
        try {
            await api.createItem({ name: name, holder_id: holder });
            const who = holder && (state.users || []).find((u) => u.id === holder);
            closeSheet();
            toast(who ? t('invMoved', { item: name, name: who.name }) : t('invAdded', { item: name }), 'success');
            state.invQuery = ''; // новый предмет не спрятан старым поиском
            await refreshInventory();
        } catch (e) {
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
