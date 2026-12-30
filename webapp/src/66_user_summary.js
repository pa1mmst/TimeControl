    /* ========================================================
     * 19f. v4: КАРТОЧКА ЧЕЛОВЕКА (руководитель)
     *      Доска #19: открывается одним касанием из «Людей»; здесь же —
     *      изменить имя/ставку/телефон, язык, выдать или забрать инвентарь,
     *      «Больше не работает» / «Вернуть в список».
     * ======================================================== */
    // week — неделя, которую показать (из «Денег»); без неё — текущая.
    // money — пришли за деньгами: тема «Деньги» сразу раскрыта.
    async function openUserSummary(userId, week, money) {
        state.summaryUserId = userId;
        state.cardWeek = week || null;
        state.cardMonth = null;
        const body = $('#userSummaryBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        $('#summaryTitle').textContent = ''; // имя прошлого человека под новым не остаётся
        showScreen('user-summary');
        if (money) state.topics['card.money'] = true;
        await refreshUserSummary();
    }

    // Перечитать и перерисовать открытую карточку, не уходя с экрана.
    async function refreshUserSummary() {
        const userId = state.summaryUserId;
        const body = $('#userSummaryBody');
        const token = {};
        state.cardToken = token;
        try {
            const s = await api.userSummary(userId, state.cardWeek);
            if (state.summaryUserId !== userId || state.cardToken !== token) return; // уже другое
            body.removeAttribute('aria-busy');
            state.summary = s;
            renderUserSummary(s);
        } catch (err) {
            if (state.summaryUserId !== userId || state.cardToken !== token) return;
            body.removeAttribute('aria-busy');
            // Не открылась другая неделя — карточка остаётся на прежней.
            if (state.summary && state.summary.id === userId && body.querySelector('.cal')) {
                const wk = state.summary.week;
                state.cardWeek = wk.week_start === weekStartIso(todayIso(), wk.start_day)
                    ? null : wk.week_start;
                toast(err.message, 'error');
                return;
            }
            body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    function renderUserSummary(s) {
        const body = $('#userSummaryBody');
        const isSelf = state.user && state.user.id === s.id;
        const bot = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
        $('#summaryTitle').textContent = s.name; // имя — в заголовке, ниже не повторяется (доска #75)
        body.innerHTML =
            '<p class="muted person-role">' + escapeHtml(roleLabel(s)) + '</p>' +
            (s.is_active ? '' : '<p class="person-gone" data-testid="person-gone">' +
                escapeHtml(t('personGoneNote')) + '</p>') +
            rateNoticeHtml(s) +
            // Темы (доска #73): сначала то, что нужно каждый день
            topicHtml({ key: 'card.money', icon: 'money', title: t('navMoney'), sum: moneySumHtml(s),
                body: summaryMoneyHtml(s) +
                    // Аванс и «что отдали» (доска #43)
                    (s.is_active
                        ? '<button type="button" class="btn btn--outline btn--block" data-action="person-advance">' +
                          escapeHtml(t('moneyGiveAdvance')) + '</button>'
                        : '') +
                    '<h3 class="sheet__h3">' + escapeHtml(t('givenTitle')) + '</h3>' +
                    '<div id="personGiven" data-testid="person-given"><div class="skeleton skeleton--card"></div></div>' }) +
            topicHtml({ key: 'card.stuff', icon: 'box', title: t('teamTabInventory'),
                sum: stuffSumHtml(s), clip: true, body: stuffHtml(s) }) +
            topicHtml({ key: 'card.hours', icon: 'hours', title: t('navHours'),
                sum: escapeHtml(hoursSumText(s.last_entries || [])), body: lastEntriesHtml(s) }) +
            topicHtml({ key: 'card.data', icon: 'people', title: t('topicData'),
                sum: escapeHtml([s.rate_missing ? t('moneyRate') + ': ' + t('rateNotSet')
                    : fmtMoneyShort(s.rate) + '/' + t('hoursUnit'), s.phone].filter(Boolean).join(' · ')),
                body: personDataHtml(s, isSelf, bot) }) +
            // Опасное — отдельно, в самом конце. Уволить нельзя себя (сервер тоже не даст)
            (s.is_active
                ? (isSelf ? '' : '<button type="button" class="btn btn--danger btn--block person-end" ' +
                    'data-action="person-deactivate">' + escapeHtml(t('personDeactivate')) + '</button>')
                : '<button type="button" class="btn btn--outline btn--block person-end" ' +
                  'data-action="person-restore">' + escapeHtml(t('personRestore')) + '</button>');
        loadPersonGiven(s.id);
    }

    function moneySumHtml(s) {
        const wk = s.week;
        if (wk.all_paid) {
            return escapeHtml(t('allPaid')) + (wk.unrecorded
                ? '<span class="warn-text topic__warn">' + escapeHtml(t('allPaidNoHours')) + '</span>' : '');
        }
        return escapeHtml(t('personOwedNow')) + ': <b>' +
            escapeHtml(fmtMoneyShort(Math.max(num(s.to_pay_period), 0))) + '</b>';
    }

    function stuffSumHtml(s) {
        const items = s.inventory || [];
        if (!items.length) return escapeHtml(t('moneyNoInventory'));
        const total = items.reduce((n, i) => n + i.qty, 0);
        return escapeHtml(t('invPcs', { n: total }) + ': ' + items.map((i) => i.name).join(', '));
    }

    // Что на руках, забрать на склад, выдать ещё
    function stuffHtml(s) {
        return '<div data-testid="person-inventory">' +
            ((s.inventory || []).length
                ? s.inventory.map((i) =>
                    '<div class="row-line"><button type="button" class="row-line__name inv-item__tap" ' +
                    'data-action="person-item-open" data-id="' + i.id + '">' + escapeHtml(i.name) + '</button>' +
                    '<span class="inv-qty">' + escapeHtml(t('invPcs', { n: i.qty })) + '</span>' +
                    '<button type="button" class="btn btn-small" data-action="person-item-return" data-id="' +
                    i.id + '">' + escapeHtml(t('invToStock')) + '</button></div>').join('')
                : '<p class="screen-message">' + escapeHtml(t('moneyNoInventory')) + '</p>') +
            '</div>' +
            (s.is_active
                ? '<button type="button" class="btn btn--ghost btn--block" data-action="person-give">' +
                  escapeHtml(t('invGive')) + '</button>'
                : '');
    }

    const SUMMARY_ENTRIES = 5; // столько последних записей присылает сервер

    // Часы за два последних дня с записями: «Сегодня 4 ч · вчера 8 ч».
    function hoursSumText(entries) {
        if (!entries.length) return t('sumNoEntries');
        const days = [];
        entries.forEach((e) => {
            const last = days[days.length - 1];
            if (last && last.date === e.date) last.hours += num(e.hours);
            else days.push({ date: e.date, hours: num(e.hours) });
        });
        // записи кончились на пятой: последний день мог войти не весь — его сумму не называем
        if (entries.length >= SUMMARY_ENTRIES) days.pop();
        if (!days.length) return t('lastEntryOn', { d: fmtDateHuman(entries[0].date) });
        const today = todayIso();
        return days.slice(0, 2).map((d, i) => {
            const when = d.date === today ? t('today')
                : d.date === addDaysIso(today, -1) ? t('dayYesterday') : fmtDateHuman(d.date);
            return (i ? when.toLowerCase() : when) + ' ' + fmtHoursUnit(d.hours);
        }).join(' · ');
    }

    function lastEntriesHtml(s) {
        return '<h3 class="sheet__h3">' + escapeHtml(t('sumLastEntries')) + '</h3>' +
            ((s.last_entries || []).length
                ? s.last_entries.map((e) =>
                    '<div class="row-line">' + jobMark(e.task_title) + '<span>' + escapeHtml(e.task_title || '—') +
                    (e.location ? ' · ' + escapeHtml(e.location) : '') + '</span>' +
                    '<span class="row-line__meta">' + escapeHtml(fmtDateHuman(e.date)) + ' · ' +
                    escapeHtml(fmtHoursNum(e.hours)) + ' ' + escapeHtml(t('hoursUnit')) + '</span></div>').join('')
                : '<p class="screen-message">' + escapeHtml(t('sumNoEntries')) + '</p>');
    }

    // Данные человека: всё, что можно поменять, — тут же
    function personDataHtml(s, isSelf, bot) {
        const row = (label, value, attr) => '<div class="row-line"><span>' + escapeHtml(label) + '</span>' +
            '<span class="row-line__meta"' + (attr || '') + '>' + escapeHtml(value) + '</span></div>';
        return '<div data-testid="person-data">' +
            row(t('moneyRate'), s.rate_missing ? t('rateNotSet') : fmtMoneyShort(s.rate) + '/' + t('hoursUnit')) +
            row(t('workerPhone'), s.phone || t('personNoPhone')) +
            row(t('profile.status'), s.is_active ? t('profile.active') : t('profile.inactive')) +
            row('Telegram', telegramStateText(s), ' data-testid="person-tg-state"') +
            telegramActionsHtml(s, isSelf, bot) +
            '<button type="button" class="btn btn--ghost btn--block" data-action="person-edit">' +
            escapeHtml(t('personEdit')) + '</button>' +
            '</div>' +
            '<div class="form-field lang-field"><span class="form-label">' + escapeHtml(t('personLang')) + '</span>' +
            langPickHtml('person-lang', s.lang) + '</div>';
    }

    // Деньги человека: тот же календарь, неделя и кнопки выплат, что в «Деньгах» (#60, #66).
    function summaryMoneyHtml(s) {
        const wk = s.week;
        const entry = wk.state === 'none' ? null : { state: wk.state, sum: wk.amount };
        const pay = payButtons(s.id, wk, wk.week_start, wk.start_day);
        const days = daysKey('card', wk, wk, s.id);
        return calendarHtml('card', wk, state.cardMonth) +
            '<div class="week-head" data-testid="summary-week">' + weekHeadHtml(wk, entry, false, days) +
            weekStatusHtml(wk) + '</div>' + weekFactsHtml(wk, false, days) + pay.week +
            (wk.all_paid ? allPaidHtml('summary-owed', wk)
                : '<div class="pay-row" data-testid="summary-owed"><span class="pay-row__label">' +
                  escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">' +
                  escapeHtml(fmtMoneyShort(Math.max(num(s.to_pay_period), 0))) + '</span></div>') +
            pay.rest +
            (num(wk.ahead) > 0
                ? '<p class="pay-note muted">' +
                  escapeHtml(t('weekAhead', { sum: fmtMoneyShort(wk.ahead) })) + '</p>'
                : '');
    }

    // Доска #44: нет ставки — сказать и дать указать; часы по 0 € — сколько, на какую
    // сумму и «Пересчитать». Пересчёт — только этой кнопкой.
    function rateNoticeHtml(s) {
        const zero = num(s.zero_hours);
        const button = (action, cls, label) => '<button type="button" class="btn ' + cls +
            ' btn--block" data-action="' + action + '">' + escapeHtml(label) + '</button>';
        if (s.rate_missing) {
            if (s.is_manager && !zero) return ''; // руководитель без своих часов — не напоминаем
            return '<div class="card rate-notice" data-testid="rate-notice">' +
                '<p class="warn-text">' + escapeHtml(t('rateNone')) + '</p>' +
                (zero ? '<p>' + escapeHtml(t('zeroHours', { h: fmtHoursNum(s.zero_hours) })) + '</p>' : '') +
                button('person-edit', 'btn--outline', t('rateSet')) + '</div>';
        }
        if (!zero || s.zero_amount === null) return '';
        return '<div class="card rate-notice" data-testid="rate-notice">' +
            '<p>' + escapeHtml(t('zeroHoursSum', {
                h: fmtHoursNum(s.zero_hours), sum: fmtMoneyShort(s.zero_amount)
            })) + '</p>' + button('person-recalc', 'btn--outline', t('zeroRecalc')) + '</div>';
    }

    function telegramStateText(s) {
        if (s.has_telegram) return t('personTgYes');
        if (s.is_active && (s.invite_state === 'invited' || s.invite_state === 'expired')) {
            return t('inviteState.' + s.invite_state);
        }
        return t('personTgNo');
    }

    // Как войти тому, кто ещё не вошёл (работнику — приглашение), и «Отключить Telegram».
    function telegramActionsHtml(s, isSelf, bot) {
        if (s.has_telegram) {
            return isSelf ? '' : '<button type="button" class="btn btn--ghost btn--block" ' +
                'data-action="person-tg-off">' + escapeHtml(t('personTgOff')) + '</button>';
        }
        if (!s.is_active) return '';
        const hint = (text) => '<p class="form-hint" data-testid="person-tg-hint">' + escapeHtml(text) + '</p>';
        if (!s.phone) return hint(t('personTgNoPhone'));
        if (s.is_manager) return hint(t('personTgHint', { bot: bot }));
        return hint(t('personInviteHint')) +
            '<button type="button" class="btn btn--outline btn--block" data-action="person-invite">' +
            escapeHtml(t('inviteSend')) + '</button>';
    }

    // Действия карточки (data-action="person-…"), разводит 80_events.js
    async function onPersonAction(action, btn) {
        const s = state.summary;
        if (!s || s.id !== state.summaryUserId) return;
        if (action === 'person-edit') { openUserEdit(s); return; }
        if (action === 'person-advance') { openPayPerson(s.id); return; }
        if (action === 'person-given-all') { openGivenSheet(s.id, s.name); return; }
        if (action === 'person-give') { openGiveToPerson(s); return; }
        if (action === 'person-invite') { openInviteSheet(s.id, s.name); return; }
        if (action === 'person-item-open') {
            // часть вернуть, передать, списать — шторка «у одного человека» из инвентаря
            const itemId = parseInt(btn.getAttribute('data-id'), 10);
            try { state.inventory = await api.getInventory(); } catch (err) { toast(err.message, 'error'); return; }
            if (!cmdOnTop()) openHoldingSheet(itemId, s.id);
            return;
        }
        // остальное идёт на сервер: двойное касание не шлёт второй запрос и второй вопрос
        if (state.personBusy) return;
        state.personBusy = true;
        try {
            if (action === 'person-lang') {
                const lang = btn.getAttribute('data-plang');
                if (lang === s.lang) return;
                if (state.user && state.user.id === s.id) {
                    // своя карточка: это и язык приложения — меняем его сразу и на экране
                    s.lang = lang;
                    await changeLang(lang);
                    return;
                }
                await api.updateUser(s.id, { lang: lang });
                s.lang = lang;
                renderUserSummary(s);
                toast(t('saved'), 'success');
            } else if (action === 'person-item-return') {
                const id = parseInt(btn.getAttribute('data-id'), 10);
                const item = (s.inventory || []).find((i) => i.id === id);
                await api.returnItem(id, { user_id: s.id });
                state.inventory = null;
                toast(t('invReturnedN', { item: item ? item.name : '', n: item ? item.qty : '', name: s.name }),
                    'success');
                await refreshUserSummary();
            } else if (action === 'person-recalc') {
                const sum = fmtMoneyShort(s.zero_amount);
                const ask = t('zeroConfirm', { name: s.name, h: fmtHoursUnit(s.zero_hours), sum: sum });
                if (!(await askConfirm(ask))) return;
                try {
                    await api.recalcZeroRate(s.id, { hours: String(s.zero_hours), amount: String(s.zero_amount) });
                    toast(t('zeroDone', { sum: sum }), 'success');
                } catch (err) {
                    toast(err.message, 'error');
                }
                await refreshUserSummary(); // и после отказа: цифры могли измениться
            } else if (action === 'person-tg-off') {
                if (!(await askConfirm(t('personTgOffConfirm', { name: s.name })))) return;
                await api.disconnectTelegram(s.id);
                state.users = null;
                toast(t('personTgOffDone'), 'success');
                await refreshUserSummary();
            } else if (action === 'person-deactivate') {
                const items = (s.inventory || []).map(invLine).join(', ');
                const msg = t('personDeactivateConfirm', { name: s.name }) +
                    (items ? ' ' + t('personDeactivateItems', { items: items }) : '');
                if (!(await askConfirm(msg))) return;
                await api.deactivateUser(s.id);
                state.users = null;
                toast(t('personDeactivated', { name: s.name }), 'success');
                await refreshUserSummary();
            } else if (action === 'person-restore') {
                await api.updateUser(s.id, { is_active: true });
                state.users = null;
                toast(t('personRestored', { name: s.name }), 'success');
                await refreshUserSummary();
            }
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            state.personBusy = false;
        }
    }

    // «Выдать предмет» из карточки: касание по предмету со склада — одна штука этому человеку.
    async function openGiveToPerson(s) {
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' + sheetExitHtml());
        let items;
        try {
            items = await api.getInventory();
        } catch (err) {
            sheet.innerHTML = '<div class="sheet__handle"></div><p class="screen-message">' +
                escapeHtml(err.message) + '</p>' + sheetExitHtml('close');
            return;
        }
        state.inventory = items;
        const onStock = items.filter((i) => i.stock > 0);
        sheet.innerHTML = '<div class="sheet__handle"></div><div data-testid="give-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(t('invGiveTo', { name: s.name })) + '</div>' +
            (onStock.length
                ? '<p class="screen-message">' + escapeHtml(t('invPickItem')) + '</p>' +
                  '<div class="list">' + onStock.map((i) =>
                    '<button class="row-line row-line--btn" data-action="person-give-item" data-item="' + i.id +
                    '" data-user="' + s.id + '"><span class="row-line__name">' + escapeHtml(i.name) + '</span>' +
                    '<span class="row-line__meta">' + escapeHtml(t('invInStock', { n: i.stock })) +
                    '</span></button>').join('') +
                  '</div>'
                : '<p class="screen-message">' + escapeHtml(t('invNothingToGive')) + '</p>') +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) +
            '</button></div>';
    }

    function giveItemFromCard(itemId, userId) {
        invRun(async () => {
            const item = (state.inventory || []).find((i) => i.id === itemId);
            const s = state.summary;
            await api.giveItem(itemId, { user_ids: [userId], qty: 1 });
            closeSheet();
            state.inventory = null;
            toast(t('invMoved', { item: item ? item.name : '', name: s ? s.name : '' }), 'success');
            await refreshUserSummary();
        });
    }
