    /* ========================================================
     * 17. ИНВЕНТАРЬ: сегмент экрана «Люди» (руководитель). Работник видит
     *     свои вещи на своём экране (60_today.js).
     *     Доска #19 (владелец 18.12.2026): с количеством. Закупают партией
     *     (20 секаторов) и выдают сразу бригаде.
     *     «Предметы» — у каждого: всего, на складе, у кого сколько.
     *     «У кого что» — склад, потом каждый человек со своими штуками.
     *     Выдать: «Выдать» → кому (бригада одним касанием) → «Выдать по N шт.».
     *     Одна штука — без подтверждения: касание по человеку и готово.
     * ======================================================== */
    // «Секатор — 2 шт.» для строк (карточка человека, «Деньги»)
    function invLine(i) {
        return i.name + ' — ' + t('invPcs', { n: i.qty });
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

    // После любого движения: перерисовать то, что сейчас на экране.
    async function invChanged() {
        if (state.view === 'user-summary') {
            state.inventory = null;
            await refreshUserSummary();
        } else {
            await refreshInventory();
        }
    }

    function invItem(itemId) {
        return (state.inventory || []).find((x) => x.id === itemId) || null;
    }

    function invCountsText(i) {
        return [t('invTotal', { n: i.total }), t('invInStock', { n: i.stock })].join(' · ');
    }

    function invViewSwitch() {
        const v = state.invView || 'items';
        return '<div class="segment inv-view" data-testid="inv-view">' +
            ['items', 'people'].map((k) =>
                '<button type="button" class="segment__btn' + (v === k ? ' is-active' : '') +
                '" data-action="inv-view" data-view="' + k + '">' +
                escapeHtml(k === 'items' ? t('invViewItems') : t('invViewPeople')) + '</button>').join('') +
            '</div>';
    }

    // Предмет: имя, «Всего 20 · на складе 15», кто сколько держит; «Выдать» со склада.
    function invCardHtml(i) {
        const holders = i.holders || [];
        return '<div class="card card--tap inv-item" data-item-id="' + i.id + '" data-testid="inv-card" ' +
            'role="button" tabindex="0">' +
            '<div class="inv-item__line">' +
            '<span class="inv-item__name">' + escapeHtml(i.name) +
            (i.notes ? '<span class="inv-item__notes">' + escapeHtml(i.notes) + '</span>' : '') + '</span>' +
            '<span class="inv-item__btns">' +
            (i.stock > 0
                ? '<button class="btn btn-small btn--primary" data-action="inv-give" data-id="' + i.id + '">' +
                  escapeHtml(t('invGiveShort')) + '</button>'
                : '<button class="btn btn-small" data-action="inv-restock" data-id="' + i.id + '">' +
                  escapeHtml(t('invRestock')) + '</button>') +
            '</span></div>' +
            '<div class="inv-counts" data-testid="inv-counts">' + escapeHtml(invCountsText(i)) + '</div>' +
            (holders.length
                ? '<div class="inv-holders">' + holders.map((h) =>
                    '<button type="button" class="inv-chip" data-action="inv-holding" data-id="' + i.id +
                    '" data-user="' + h.user_id + '">' + escapeHtml(h.name) + ' <b>' + h.qty + '</b></button>'
                  ).join('') + '</div>'
                : '<div class="inv-holders muted">' + escapeHtml(t('invNobodyHas')) + '</div>') +
            '</div>';
    }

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
        const shown = items.filter((i) => matchesQuery(
            i.name + ' ' + (i.holders || []).map((h) => h.name).join(' '), q));
        let body;
        if (!shown.length) {
            body = '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>';
        } else if ((state.invView || 'items') === 'items') {
            body = '<div class="list">' + shown.map(invCardHtml).join('') + '</div>';
        } else {
            body = invPeopleHtml(shown, q);
        }
        setList('inventoryList', invViewSwitch() + body);
    }

    // «У кого что»: сначала склад, потом каждый человек со своими штуками.
    function invPeopleHtml(items, q) {
        const stock = items.filter((i) => i.stock > 0);
        const people = {};
        items.forEach((i) => (i.holders || []).forEach((h) => {
            if (q && !matchesQuery(i.name + ' ' + h.name, q)) return;
            if (!people[h.user_id]) people[h.user_id] = { id: h.user_id, name: h.name, rows: [] };
            people[h.user_id].rows.push({ item: i, qty: h.qty });
        }));
        const groups = Object.keys(people).map((k) => people[k])
            .sort((a, b) => a.name.localeCompare(b.name));
        const row = (item, qty, userId) =>
            '<div class="card inv-item" data-testid="inv-row"><div class="inv-item__line">' +
            '<button type="button" class="inv-item__name inv-item__tap" data-action="' +
            (userId ? 'inv-holding' : 'inv-open-item') + '" data-id="' + item.id + '"' +
            (userId ? ' data-user="' + userId + '"' : '') + '>' + escapeHtml(item.name) + '</button>' +
            '<span class="inv-qty">' + escapeHtml(t('invPcs', { n: qty })) + '</span>' +
            '<span class="inv-item__btns">' +
            (userId
                ? '<button class="btn btn-small" data-action="inv-pass" data-id="' + item.id +
                  '" data-user="' + userId + '">' + escapeHtml(t('invPassShort')) + '</button>' +
                  '<button class="btn btn-small" data-action="inv-return-all" data-id="' + item.id +
                  '" data-user="' + userId + '">' + escapeHtml(t('invToStock')) + '</button>'
                : '<button class="btn btn-small btn--primary" data-action="inv-give" data-id="' + item.id + '">' +
                  escapeHtml(t('invGiveShort')) + '</button>') +
            '</span></div></div>';
        const group = (title, n, rows) =>
            '<section class="inv-group" data-testid="inv-group">' +
            '<h3 class="inv-group__title">' + title + '<span class="inv-group__n">' + n + '</span></h3>' +
            '<div class="list">' + rows + '</div></section>';
        return (stock.length
            ? group('<span class="inv-group__stock">' + escapeHtml(t('invStock')) + '</span>',
                stock.reduce((s, i) => s + i.stock, 0), stock.map((i) => row(i, i.stock, null)).join(''))
            : '') +
            groups.map((g) => group(
                '<button type="button" class="inv-group__who" data-action="inv-open-person" data-user="' +
                g.id + '">' + avatarHtml(g.id, g.name) + '<span>' + escapeHtml(g.name) + '</span></button>',
                g.rows.reduce((s, r) => s + r.qty, 0),
                g.rows.map((r) => row(r.item, r.qty, g.id)).join(''))).join('');
    }

    // Поле «сколько»: − [число] +. Число можно и вписать (30 перчаток не натыкать).
    function qtyFieldHtml(id, value, max) {
        return '<div class="day-stepper inv-stepper">' +
            '<button type="button" data-qty-step="-1" data-for="' + id + '" aria-label="−1">−</button>' +
            '<input type="number" inputmode="numeric" min="1"' + (max ? ' max="' + max + '"' : '') +
            ' id="' + id + '" value="' + value + '" data-testid="' + id + '">' +
            '<button type="button" data-qty-step="1" data-for="' + id + '" aria-label="+1">+</button></div>';
    }

    function qtyValue(input) {
        const n = parseInt(input && input.value, 10);
        return isFinite(n) && n > 0 ? n : 0;
    }

    // Кнопки − / + у поля количества (в любой шторке)
    function bindQtySteps(root, onChange) {
        root.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-qty-step]');
            if (!b) return;
            const input = root.querySelector('#' + b.getAttribute('data-for'));
            const max = parseInt(input.getAttribute('max'), 10) || Infinity;
            const next = Math.min(max, Math.max(1, qtyValue(input) + parseInt(b.getAttribute('data-qty-step'), 10)));
            input.value = String(next);
            if (onChange) onChange();
        });
        if (onChange) root.addEventListener('input', (ev) => { if (ev.target.type === 'number') onChange(); });
    }

    // Одно действие с сервером за раз: двойное касание не выдаёт дважды.
    async function invRun(fn) {
        if (state.invBusy) return;
        state.invBusy = true;
        try { await fn(); } catch (err) { toast(err.message, 'error'); } finally { state.invBusy = false; }
    }

    // ---------- Шторка предмета: всё про него ----------
    function openItemSheet(itemId) {
        const i = invItem(itemId);
        if (!i) return;
        const holders = i.holders || [];
        // Две темы (доска #73): склад и люди. Удалить предмет — под ними.
        const stock =
            (i.stock > 0
                ? '<button class="btn btn--primary btn--block btn--big" data-action="inv-give" data-id="' + i.id + '">' +
                  escapeHtml(t('invGiveFromStock')) + '</button>'
                : '') +
            '<button class="btn btn--ghost btn--block" data-action="inv-restock" data-id="' + i.id + '">' +
            escapeHtml(t('invRestock')) + '</button>' +
            (i.stock > 0
                ? '<button class="btn btn--ghost btn--block" data-action="inv-writeoff-stock" data-id="' + i.id + '">' +
                  escapeHtml(t('invWriteOffStock')) + '</button>'
                : '');
        const who = holders.length
            ? '<div class="list">' + holders.map((h) =>
                '<button class="row-line row-line--btn" data-action="inv-holding" data-id="' + i.id +
                '" data-user="' + h.user_id + '">' + avatarHtml(h.user_id, h.name) +
                '<span class="row-line__name">' + escapeHtml(h.name) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(t('invPcs', { n: h.qty })) + '</span></button>'
              ).join('') + '</div>' +
              '<button class="btn btn--ghost btn--block" data-action="inv-take-all" data-id="' + i.id + '">' +
              escapeHtml(t('invTakeAll')) + '</button>'
            : '<p class="screen-message">' + escapeHtml(t('invNobodyHas')) + '</p>';
        openSheet('<div data-testid="item-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(i.name) + '</div>' +
            topicHtml({ key: 'item.stock', icon: 'box', title: t('topicStock'), open: true,
                sum: '<span data-testid="item-counts">' + escapeHtml(invCountsText(i)) + '</span>', body: stock }) +
            topicHtml({ key: 'item.who', icon: 'people', title: t('topicWho'),
                sum: escapeHtml(holders.length
                    ? holders.map((h) => h.name + ' — ' + t('invPcs', { n: h.qty })).join(', ')
                    : t('invNobodyHas')),
                clip: true, body: who }) +
            '<div class="sheet__actions">' +
            '<button class="btn btn--danger btn--block" data-action="inv-delete" data-id="' + i.id + '">' +
            escapeHtml(t('invDelete')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>' +
            '</div></div>');
    }

    // ---------- У одного человека: вернуть часть / всё, передать, списать ----------
    function openHoldingSheet(itemId, userId) {
        const i = invItem(itemId);
        const h = i && (i.holders || []).find((x) => x.user_id === userId);
        if (!h) return;
        const sheet = openSheet('<div data-testid="holding-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(i.name) + '</div>' +
            '<p class="muted inv-now">' + escapeHtml(t('invOnHands', { name: h.name, n: h.qty })) + '</p>' +
            (h.qty > 1
                ? '<div class="form-field"><span class="form-label">' + escapeHtml(t('invHowMany')) + '</span>' +
                  qtyFieldHtml('invHoldQty', h.qty, h.qty) + '</div>'
                : '') +
            '<button class="btn btn--primary btn--block btn--big" id="invHoldBack" data-testid="hold-back"></button>' +
            // передать можно и от того, кто больше не работает: так и забирают у ушедших
            '<button class="btn btn--ghost btn--block" id="invHoldPass" data-testid="hold-pass"></button>' +
            '<div class="sheet__actions">' +
            '<button class="btn btn--danger btn--block" id="invHoldBroke" data-testid="hold-broke"></button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) + '</button>' +
            '</div></div>');
        const qtyInput = sheet.querySelector('#invHoldQty');
        const n = () => (qtyInput ? Math.min(h.qty, qtyValue(qtyInput)) : 1);
        const label = () => {
            const k = n();
            sheet.querySelector('#invHoldBack').textContent = t('invReturnN', { n: k });
            sheet.querySelector('#invHoldBack').disabled = !k;
            const pass = sheet.querySelector('#invHoldPass');
            pass.textContent = t('invPassN', { n: k });
            pass.disabled = !k;
            sheet.querySelector('#invHoldBroke').textContent = t('invBrokeN', { n: k });
            sheet.querySelector('#invHoldBroke').disabled = !k;
        };
        label();
        bindQtySteps(sheet, label);
        sheet.querySelector('#invHoldBack').addEventListener('click', () => invRun(async () => {
            const k = n();
            await api.returnItem(i.id, { user_id: h.user_id, qty: k });
            closeSheet();
            toast(t('invReturnedN', { item: i.name, n: k, name: h.name }), 'success');
            await invChanged();
        }));
        sheet.querySelector('#invHoldPass').addEventListener('click', () => openGiveSheet(i.id, h.user_id, n()));
        sheet.querySelector('#invHoldBroke').addEventListener('click', () => invRun(async () => {
            const k = n();
            if (!(await askConfirm(t('invBrokeConfirm', { item: i.name, n: k, name: h.name })))) return;
            await api.writeOffItem(i.id, { qty: k, from_user_id: h.user_id });
            closeSheet();
            toast(t('invWrittenOffN', { item: i.name, n: k }), 'success');
            await invChanged();
        }));
    }

    // ---------- Выдать / передать ----------
    // Кому: люди (кроме того, от кого), быстрые кнопки «Всем на работе X» из дня (#16).
    async function openGiveSheet(itemId, fromUserId, presetQty) {
        const i = invItem(itemId);
        if (!i) return;
        const from = fromUserId ? (i.holders || []).find((h) => h.user_id === fromUserId) : null;
        const have = from ? from.qty : i.stock;
        if (!have) return;
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
        }
        const people = (state.users || []).filter((u) => u.is_active && u.id !== fromUserId);
        const title = from ? t('invPassTitle', { item: i.name }) : t('invGiveTitle', { item: i.name });
        const note = from ? t('invOnHands', { name: from.name, n: have }) : t('invInStockNow', { n: have });
        const keepLabel = state.invJustAdded === i.id ? t('invKeepStockBtn') : t('cancel');
        state.invJustAdded = null;
        // Одна штука — без галочек и подтверждения: касание по человеку, и готово.
        if (have === 1) {
            openSheet('<div data-testid="give-sheet">' +
                '<div class="card-title sheet__title">' + escapeHtml(title) + '</div>' +
                '<p class="muted inv-now">' + escapeHtml(note) + '</p>' +
                '<p class="screen-message">' + escapeHtml(from ? t('invPassTo') : t('pickHolder')) + '</p>' +
                '<div class="list">' + people.map((u) =>
                    '<button class="row-line row-line--btn" data-action="inv-give-one" data-id="' + i.id +
                    '" data-user="' + u.id + '"' + (from ? ' data-from="' + from.user_id + '"' : '') + '>' +
                    avatarHtml(u.id, u.name) + '<span class="row-line__name">' + escapeHtml(u.name) +
                    '</span></button>').join('') + '</div>' +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(keepLabel) +
                '</button></div>');
            return;
        }
        state.invGive = { itemId: i.id, from: from ? from.user_id : null, have: have,
            picked: new Set(), groups: [] };
        const sheet = openSheet('<div data-testid="give-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(title) + '</div>' +
            '<p class="muted inv-now" data-testid="give-have">' + escapeHtml(note) + '</p>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invEach')) + '</span>' +
            qtyFieldHtml('invEach', Math.max(1, Math.min(presetQty || 1, have)), have) + '</div>' +
            '<span class="form-label">' + escapeHtml(t('invWho')) + '</span>' +
            '<div id="invGroups"></div>' +
            '<div class="day-checks" id="invPeople"></div>' +
            '<div class="inv-sticky"><p class="form-error" id="invGiveShort" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-action="inv-give-ok" ' +
            'data-testid="give-ok"></button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(keepLabel) + '</button></div></div>');
        bindQtySteps(sheet, renderGivePick);
        renderGivePick();
        // Бригады на сегодня — из дня руководителя; нет связи — просто без быстрых кнопок.
        try {
            const day = await api.day();
            const g = state.invGive;
            if (!g || g.itemId !== i.id) return;
            const active = new Set(people.map((u) => u.id));
            g.groups = ((day && day.today && day.today.jobs) || []).map((j) => ({
                label: j.title, ids: j.people.map((p) => p.user_id).filter((id) => active.has(id))
            })).filter((x) => x.ids.length);
            renderGivePick();
        } catch (err) { /* без быстрых кнопок */ }
    }

    function renderGivePick() {
        const g = state.invGive;
        const box = $('#invPeople');
        if (!g || !box) return;
        const i = invItem(g.itemId);
        const people = (state.users || []).filter((u) => u.is_active && u.id !== g.from);
        const each = qtyValue($('#invEach'));
        const has = {};
        ((i && i.holders) || []).forEach((h) => { has[h.user_id] = h.qty; });
        const tick = (on, attrs, label, sub, testid) =>
            '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="checkbox" aria-checked="' +
            on + '" data-testid="' + testid + '" ' + attrs + '>' +
            '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
            '<span class="day-row__who"><b>' + escapeHtml(label) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') + '</span></button>';
        const allOf = (ids) => ids.length && ids.every((id) => g.picked.has(id));
        const quick = g.groups.map((x, k) => tick(allOf(x.ids), 'data-action="inv-pick-group" data-group="' + k + '"',
            t('invAllOnJob', { job: x.label, n: peopleCount(x.ids.length) }), '', 'give-group'));
        if (g.groups.length > 1) {
            const today = Array.from(new Set([].concat.apply([], g.groups.map((x) => x.ids))));
            g.todayIds = today;
            quick.push(tick(allOf(today), 'data-action="inv-pick-group" data-group="today"',
                t('invAllToday', { n: peopleCount(today.length) }), '', 'give-group'));
        }
        // «Всем» — все работники (руководителя можно отметить отдельно)
        const workers = people.filter((u) => !u.is_manager).map((u) => u.id);
        quick.push(tick(allOf(workers), 'data-action="inv-pick-group" data-group="all"',
            t('invEveryone', { n: peopleCount(workers.length) }), '', 'give-all'));
        $('#invGroups').innerHTML = quick.join('');
        box.innerHTML = people.map((u) => tick(g.picked.has(u.id),
            'data-action="inv-pick" data-user="' + u.id + '"', u.name,
            has[u.id] ? t('invHas', { n: has[u.id] }) : '', 'give-person')).join('');
        const n = g.picked.size;
        const total = n * each;
        const btn = document.querySelector('[data-testid="give-ok"]');
        const short = $('#invGiveShort');
        const tooMany = total > g.have;
        short.hidden = !(n && each && tooMany);
        short.textContent = t('invShort', { have: g.have, need: total });
        btn.disabled = !n || !each || tooMany;
        const sum = { each: each, people: peopleCount(n), total: total };
        btn.textContent = !n ? t('invTickPeople') : (g.from ? t('invPassOk', sum) : t('invGiveOk', sum));
    }

    function invPickGroup(key) {
        const g = state.invGive;
        if (!g) return;
        const workers = (state.users || []).filter((u) => u.is_active && !u.is_manager && u.id !== g.from)
            .map((u) => u.id);
        const ids = key === 'all' ? workers : key === 'today' ? (g.todayIds || []) : (g.groups[key] || {}).ids || [];
        const on = ids.length && ids.every((id) => g.picked.has(id));
        ids.forEach((id) => { if (on) g.picked.delete(id); else g.picked.add(id); });
        renderGivePick();
    }

    function invPick(userId) {
        const g = state.invGive;
        if (!g) return;
        if (g.picked.has(userId)) g.picked.delete(userId); else g.picked.add(userId);
        renderGivePick();
    }

    function invGiveOk() {
        const g = state.invGive;
        if (!g || !g.picked.size) return;
        const each = qtyValue($('#invEach'));
        if (!each) return;
        invRun(async () => {
            const i = invItem(g.itemId);
            const ids = Array.from(g.picked);
            await api.giveItem(g.itemId, { user_ids: ids, qty: each, from_user_id: g.from });
            state.invGive = null;
            closeSheet();
            const sum = { item: i ? i.name : '', total: each * ids.length, people: peopleCount(ids.length) };
            toast(g.from ? t('invPassed', sum) : t('invGiven', sum), 'success');
            await invChanged();
        });
    }

    function invGiveOne(itemId, userId, fromUserId) {
        invRun(async () => {
            const i = invItem(itemId);
            const u = (state.users || []).find((x) => x.id === userId);
            await api.giveItem(itemId, { user_ids: [userId], qty: 1, from_user_id: fromUserId || null });
            closeSheet();
            toast(t('invMoved', { item: i ? i.name : '', name: u ? u.name : '' }), 'success');
            await invChanged();
        });
    }

    // ---------- Сколько штук: докупили / списать со склада ----------
    function openQtySheet(opts) {
        const sheet = openSheet('<div data-testid="qty-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(opts.title) + '</div>' +
            (opts.note ? '<p class="muted inv-now">' + escapeHtml(opts.note) + '</p>' : '') +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invHowMany')) + '</span>' +
            qtyFieldHtml('invQtyN', 1, opts.max || 0) + '</div>' +
            '<button class="btn btn--block btn--big ' + (opts.danger ? 'btn--danger' : 'btn--primary') +
            '" id="invQtyOk" data-testid="qty-ok"></button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) +
            '</button></div>');
        const input = sheet.querySelector('#invQtyN');
        const ok = sheet.querySelector('#invQtyOk');
        const label = () => {
            const n = Math.min(qtyValue(input), opts.max || Infinity);
            ok.textContent = opts.okLabel(n);
            ok.disabled = !n;
        };
        label();
        bindQtySteps(sheet, label);
        ok.addEventListener('click', () => invRun(async () => {
            const n = Math.min(qtyValue(input), opts.max || Infinity);
            if (n) await opts.onOk(n);
        }));
        input.focus();
    }

    function openRestock(itemId) {
        const i = invItem(itemId);
        if (!i) return;
        openQtySheet({
            title: t('invRestockTitle', { item: i.name }),
            note: t('invInStockNow', { n: i.stock }),
            okLabel: (n) => t('invRestockOk', { n: n }),
            onOk: async (n) => {
                const it = await api.restockItem(i.id, { qty: n });
                closeSheet();
                toast(t('invRestocked', { item: i.name, n: it.stock }), 'success');
                await invChanged();
            }
        });
    }

    function openWriteOffStock(itemId) {
        const i = invItem(itemId);
        if (!i || !i.stock) return;
        openQtySheet({
            title: t('invWriteOffTitle', { item: i.name }),
            note: t('invWriteOffNote') + ' ' + t('invInStockNow', { n: i.stock }),
            max: i.stock,
            danger: true,
            okLabel: (n) => t('invWriteOffOk', { n: n }),
            onOk: async (n) => {
                await api.writeOffItem(i.id, { qty: n });
                closeSheet();
                toast(t('invWrittenOffN', { item: i.name, n: n }), 'success');
                await invChanged();
            }
        });
    }

    // ---------- Действия списка и шторок (data-action="inv-…", разводит 80_events.js) ----------
    function onInvAction(action, btn) {
        const id = parseInt(btn.getAttribute('data-id'), 10);
        const user = parseInt(btn.getAttribute('data-user'), 10);
        if (action === 'inv-view') {
            state.invView = btn.getAttribute('data-view');
            renderInventory();
        } else if (action === 'inv-open-item') openItemSheet(id);
        else if (action === 'inv-open-person') openUserSummary(user);
        else if (action === 'inv-give') openGiveSheet(id, null);
        else if (action === 'inv-pass') openGiveSheet(id, user);
        else if (action === 'inv-give-one') {
            invGiveOne(id, user, parseInt(btn.getAttribute('data-from'), 10) || null);
        }
        else if (action === 'inv-pick') invPick(user);
        else if (action === 'inv-pick-group') {
            const k = btn.getAttribute('data-group');
            invPickGroup(k === 'all' || k === 'today' ? k : parseInt(k, 10));
        }
        else if (action === 'inv-give-ok') invGiveOk();
        else if (action === 'inv-holding') openHoldingSheet(id, user);
        else if (action === 'inv-restock') openRestock(id);
        else if (action === 'inv-writeoff-stock') openWriteOffStock(id);
        else if (action === 'inv-return-all') {
            // «На склад» в строке человека — всё, что у него этого предмета (одно касание)
            const i = invItem(id);
            const h = i && (i.holders || []).find((x) => x.user_id === user);
            invRun(async () => {
                await api.returnItem(id, { user_id: user });
                toast(t('invReturnedN', { item: i ? i.name : '', n: h ? h.qty : '', name: h ? h.name : '' }), 'success');
                await invChanged();
            });
        }
        else if (action === 'inv-take-all') {
            const i = invItem(id);
            if (!i) return;
            invRun(async () => {
                if (!(await askConfirm(t('invTakeAllConfirm', { item: i.name, n: i.given })))) return;
                await api.returnItem(id, { all: true });
                closeSheet();
                toast(t('invTookAll', { item: i.name, n: i.total }), 'success');
                await invChanged();
            });
        }
        else if (action === 'inv-delete') {
            const i = invItem(id);
            if (!i) return;
            const reread = async () => { await invChanged(); openItemSheet(id); };
            invRun(async () => {
                if (i.given) {
                    // Сначала всё на склад: удалить вещь, которая у людей, сервер не даст.
                    const holders = i.holders || [];
                    // Окно Telegram принимает не больше 256 знаков: лишние имена — «…».
                    const ask = (n) => t('invDeleteHeld', { item: i.name, who: holders.slice(0, n)
                        .map((h) => h.name + ' — ' + t('invPcs', { n: h.qty })).join(', ') +
                        (holders.length > n ? '…' : '') });
                    let shown = Math.min(holders.length, 5);
                    while (shown > 1 && ask(shown).length > 256) shown -= 1;
                    if (!(await askConfirm(ask(shown)))) return;
                    try {
                        await api.returnItem(id, { all: true });
                    } catch (err) {
                        await reread(); // уже забрали с другого телефона
                        throw err;
                    }
                    toast(t('invTookAll', { item: i.name, n: i.total }), 'success');
                    await invChanged();
                    openItemSheet(id); // теперь вещь можно удалить
                    return;
                }
                if (!(await askConfirm(t('invDeleteConfirm', { item: i.name, n: i.total })))) return;
                try {
                    await api.deleteItem(id);
                } catch (err) {
                    // Выдали с другого телефона: в открытой шторке ещё нет «Забрать у всех».
                    await reread();
                    throw err;
                }
                closeSheet();
                toast(t('invDeleted', { item: i.name }), 'success');
                await invChanged();
            });
        }
    }

    // ---------- «Добавить предмет»: что и сколько штук. Потом сразу «Кому выдать?» ----------
    function openItemAdd() {
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('itemAdd')) + '</div>' +
            '<form id="invAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('itemName')) + '</span>' +
            '<input type="text" id="invName" required autocomplete="off" placeholder="' +
            escapeHtml(t('itemNamePh')) + '"></label>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invQty')) + '</span>' +
            qtyFieldHtml('invAddQty', 1, 0) + '</div>' +
            '<p class="form-hint">' + escapeHtml(t('invAddHint')) + '</p>' +
            '<p class="form-error" id="invError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block btn--big" id="invSubmit">' +
            escapeHtml(t('save')) + '</button>' + sheetExitHtml() +
            '</form>');
        bindQtySteps(sheet);
        sheet.querySelector('#invAddForm').addEventListener('submit', submitItemAdd);
        const draft = draftOf('form:item');
        if (draft) {
            sheet.querySelector('#invName').value = draft.name;
            sheet.querySelector('#invAddQty').value = draft.qty;
        }
        const name = sheet.querySelector('#invName');
        if (name) name.focus();
    }

    async function submitItemAdd(event) {
        event.preventDefault();
        const errEl = $('#invError');
        errEl.hidden = true;
        const name = $('#invName').value.trim();
        const qty = qtyValue($('#invAddQty'));
        if (!name || !qty) return;
        const btn = $('#invSubmit');
        if (btn.disabled) return;
        btn.disabled = true;
        try {
            const item = await api.createItem({ name: name, qty: qty });
            closeSheet();
            toast(item.merged
                ? t('invMerged', { item: item.name, n: qty, stock: item.stock })
                : t('invAddedN', { item: item.name, n: qty }), 'success');
            state.invQuery = ''; // новый предмет не спрятан старым поиском
            await refreshInventory();
            // Купили, чтобы раздать: сразу «Кому выдать?» (внизу — «Оставить на складе»)
            state.invJustAdded = item.id;
            if ((state.users || []).some((u) => u.is_active)) await openGiveSheet(item.id, null);
            state.invJustAdded = null;
        } catch (e) {
            draftKeep('form:item', { name: name, qty: qty });
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
