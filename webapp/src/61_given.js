    /* ========================================================
     * «Что отдали» (доска #43): выплаты и авансы, отмена ошибочных.
     * У руководителя — шторка из «Денег» и блок в карточке человека (с кнопкой
     * «Отменить»), у работника — список на «Моих деньгах».
     * ======================================================== */
    const GIVEN_STEP = 30;
    const GIVEN_ON_CARD = 5;

    function givenWhat(p) {
        return p.kind === 'advance' ? t('givenAdvance')
            : p.week ? t('givenPayoutWeek', { r: fmtWeekDays(p.week, addDaysIso(p.week, 6)) })
                : t('givenPayout');
    }

    // opts.who — показать имя (общий список), opts.open — строка открывает выплату (доска #75:
    // «Отменить» только внутри, чтобы не задеть случайно). Отменённая запись остаётся в списке
    // зачёркнутой и не нажимается.
    function givenRowHtml(p, opts) {
        const off = !!p.cancelled_at;
        const when = fmtDayMonth(p.date);
        if (opts.open && !off) {
            const what = p.week ? t('givenForWeek', { r: fmtWeekDays(p.week, addDaysIso(p.week, 6)) })
                : givenWhat(p);
            return '<div class="pay-item" data-testid="given-row">' +
                '<button type="button" class="row-line row-line--btn pay-person" data-action="given-entry"' +
                ' data-kind="' + escapeHtml(p.kind) + '" data-id="' + escapeHtml(p.id) + '">' +
                '<span class="pay-person__main"><span class="row-line__name">' +
                escapeHtml(opts.who ? p.name : when) + '</span><span class="pay-person__sub muted">' +
                escapeHtml(opts.who ? when + ' · ' + what : what) + '</span></span>' +
                '<span class="pay-person__net">' + escapeHtml(fmtMoneyShort(p.amount)) + '</span>' +
                '<span class="pay-person__go" aria-hidden="true">›</span></button></div>';
        }
        let note = '';
        if (off) {
            const d = fmtDayMonth(p.cancelled_at.slice(0, 10));
            note = '<div class="given__note">' + escapeHtml(p.cancelled_by
                ? t('givenCancelledBy', { d: d, name: p.cancelled_by })
                : t('givenCancelled', { d: d })) + '</div>';
        }
        return '<div class="given' + (off ? ' given--off' : '') + '" data-testid="given-row">' +
            '<div class="given__line"><span class="given__main">' +
            (opts.who ? '<span class="given__name">' + escapeHtml(p.name) + '</span>' : '') +
            '<span class="given__what">' + escapeHtml(when + ' · ' + givenWhat(p)) + '</span></span>' +
            '<span class="given__sum">' + escapeHtml(fmtMoneyShort(p.amount)) + '</span></div>' +
            note + '</div>';
    }

    // Открытая выплата или аванс: сколько, за что, когда — и «Отменить». Из списка «Выплаты»
    // закрытие возвращает в список, из карточки человека — в карточку.
    function openGivenEntry(kind, id) {
        const p = (state.givenById || {})[kind + ':' + id];
        if (!p || p.cancelled_at) return;
        const list = document.querySelector('#sheetRoot .sheet #givenList');
        const top = list ? list.closest('.sheet').scrollTop : 0;
        const view = state.view;
        // Переход на другой экран тоже закрывает окно: список возвращаем, только если остались здесь.
        const back = () => setTimeout(() => {
            if (state.view === view && !$('#sheetRoot').innerHTML) showGivenSheet(top);
        }, 0);
        const advance = p.kind === 'advance';
        const what = givenWhat(p);
        openSheet('<div data-testid="given-entry"><h3 class="sheet__title">' + escapeHtml(p.name) + '</h3>' +
            '<div class="week-head"><div class="week-head__big">' + escapeHtml(fmtMoneyShort(p.amount)) +
            '</div></div><p class="given__facts muted">' +
            escapeHtml(what.charAt(0).toUpperCase() + what.slice(1) + '.') + '<br>' +
            escapeHtml(advance ? t('givenAdvanceOn', { d: fmtDayMonth(p.date) })
                : t('givenPaidOn', { d: fmtDayMonth(p.date) })) + '</p>' +
            '<button type="button" class="btn btn--danger btn--block btn--big" data-action="given-cancel"' +
            ' data-kind="' + escapeHtml(p.kind) + '" data-id="' + escapeHtml(p.id) + '">' +
            escapeHtml(advance ? t('givenCancelAdvanceBtn') : t('givenCancelPayoutBtn')) + '</button>' +
            sheetExitHtml('close') + '</div>', list ? back : null);
    }

    // Список в box с сервера: userId — одного человека (null — всех), more — что под списком.
    async function loadGiven(box, userId, limit, who, moreHtml) {
        const token = {};
        box.givenToken = token;
        try {
            const h = await api.payHistory(userId, limit);
            if (box.givenToken !== token || !box.isConnected) return;
            state.givenById = state.givenById || {};
            h.items.forEach((p) => { state.givenById[p.kind + ':' + p.id] = p; });
            box.innerHTML = h.items.length
                ? '<div class="list pay-list">' +
                  h.items.map((p) => givenRowHtml(p, { who: who, open: true })).join('') + '</div>' +
                  (h.more ? moreHtml : '')
                : '<p class="screen-message">' + escapeHtml(t('givenEmpty')) + '</p>';
        } catch (err) {
            if (box.givenToken !== token) return;
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Шторка: всех (из «Денег») или одного человека (из его карточки).
    function openGivenSheet(userId, name) {
        state.givenSheet = { userId: userId, name: name, limit: GIVEN_STEP };
        showGivenSheet(0);
    }

    // top — где список стоял до того, как открыли выплату.
    async function showGivenSheet(top) {
        const ctx = state.givenSheet;
        if (!ctx) return;
        const sheet = openSheet('<h3 class="sheet__title">' +
            escapeHtml(t('givenTitle') + (ctx.name ? ' · ' + ctx.name : '')) + '</h3>' +
            '<div id="givenList" data-testid="given-list"><div class="skeleton skeleton--card"></div></div>' +
            sheetExitHtml('close'));
        await refreshGivenSheet();
        if (sheet.isConnected) sheet.scrollTop = top;
    }

    function refreshGivenSheet() {
        const box = $('#givenList');
        const ctx = state.givenSheet;
        if (!box || !ctx) return null;
        return loadGiven(box, ctx.userId, ctx.limit, !ctx.userId,
            '<button type="button" class="btn btn--ghost btn--block" data-action="given-more">' +
            escapeHtml(t('givenMore')) + '</button>');
    }

    function showMoreGiven() {
        if (!state.givenSheet) return;
        state.givenSheet.limit += GIVEN_STEP;
        refreshGivenSheet();
    }

    // Последние записи в карточке человека; остальные — в шторке.
    function loadPersonGiven(userId) {
        const box = $('#personGiven');
        if (!box) return null;
        return loadGiven(box, userId, GIVEN_ON_CARD, false,
            '<button type="button" class="btn btn--ghost btn--block" data-action="person-given-all">' +
            escapeHtml(t('givenAll')) + ' ›</button>');
    }

    // «Отменить»: спрашиваем с именем и суммой, долг возвращается сразу.
    async function cancelGiven(kind, id, btn) {
        const p = (state.givenById || {})[kind + ':' + id];
        if (!p || state.givenBusy) return;
        state.givenBusy = true;
        const exit = btn.parentElement.querySelector('.sheet__exit');
        btn.disabled = true;
        if (exit) exit.disabled = true;
        try {
            const vars = { sum: fmtMoneyShort(p.amount), name: p.name, d: fmtDayMonth(p.date) };
            const ok = await askConfirm(kind === 'advance'
                ? t('givenCancelAdvanceConfirm', vars) : t('givenCancelPayoutConfirm', vars));
            if (!ok) return;
            try {
                if (kind === 'advance') await api.cancelAdvance(id);
                else await api.cancelPayout(id);
                toast(t('givenCancelDone'), 'success');
            } catch (err) {
                toast(err.message, 'error');
            }
            // Окно выплаты закрывается (из списка — обратно в него), суммы перечитываются.
            // Закрыли, пока шла отмена, — список уже открыт и прочитан до неё: читаем снова.
            if (btn.isConnected) closeSheet();
            else refreshGivenSheet();
            if (state.view === 'money') savePayPlace();
            await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        } finally {
            state.givenBusy = false;
            btn.disabled = false;
            if (exit) exit.disabled = false;
        }
    }
