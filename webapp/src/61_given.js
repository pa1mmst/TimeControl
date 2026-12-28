    /* ========================================================
     * «Что отдали» (доска #43): выплаты и авансы, отмена ошибочных.
     * У руководителя — шторка из «Денег» и блок в карточке человека (с кнопкой
     * «Отменить»), у работника — список на «Моих деньгах».
     * ======================================================== */
    const GIVEN_STEP = 30;
    const GIVEN_ON_CARD = 5;

    // «22 дек», у прошлых лет — с годом.
    function givenDate(iso) {
        const year = iso.slice(0, 4);
        return fmtDateHuman(iso) + (year === todayIso().slice(0, 4) ? '' : ' ' + year);
    }

    function givenWhat(p) {
        const what = p.kind === 'advance' ? t('givenAdvance')
            : p.week ? t('givenPayoutWeek', { r: fmtWeekRange(p.week, addDaysIso(p.week, 6)) })
                : t('givenPayout');
        return givenDate(p.date) + ' · ' + what;
    }

    // opts.who — показать имя (общий список), opts.cancel — кнопка «Отменить».
    // Отменённая запись остаётся в списке зачёркнутой.
    function givenRowHtml(p, opts) {
        const off = !!p.cancelled_at;
        let tail = '';
        if (off) {
            const d = givenDate(p.cancelled_at.slice(0, 10));
            tail = '<div class="given__note">' + escapeHtml(p.cancelled_by
                ? t('givenCancelledBy', { d: d, name: p.cancelled_by })
                : t('givenCancelled', { d: d })) + '</div>';
        } else if (opts.cancel) {
            tail = '<button type="button" class="btn btn--outline btn-small given__cancel"' +
                ' data-action="given-cancel" data-kind="' + escapeHtml(p.kind) +
                '" data-id="' + escapeHtml(p.id) + '">' + escapeHtml(t('givenCancel')) + '</button>';
        }
        return '<div class="given' + (off ? ' given--off' : '') + '" data-testid="given-row">' +
            '<div class="given__line"><span class="given__main">' +
            (opts.who ? '<span class="given__name">' + escapeHtml(p.name) + '</span>' : '') +
            '<span class="given__what">' + escapeHtml(givenWhat(p)) + '</span></span>' +
            '<span class="given__sum">' + escapeHtml(fmtMoney(p.amount)) + '</span></div>' +
            tail + '</div>';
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
                ? h.items.map((p) => givenRowHtml(p, { who: who, cancel: true })).join('') +
                  (h.more ? moreHtml : '')
                : '<p class="screen-message">' + escapeHtml(t('givenEmpty')) + '</p>';
        } catch (err) {
            if (box.givenToken !== token) return;
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Шторка: всех (из «Денег») или одного человека (из его карточки).
    function openGivenSheet(userId, name) {
        state.givenSheet = { userId: userId, limit: GIVEN_STEP };
        openSheet('<h3 class="sheet__title">' +
            escapeHtml(t('givenTitle') + (name ? ' · ' + name : '')) + '</h3>' +
            '<div id="givenList" data-testid="given-list"><div class="skeleton skeleton--card"></div></div>' +
            sheetExitHtml('close'));
        refreshGivenSheet();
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
        btn.disabled = true;
        try {
            const vars = { sum: fmtMoney(p.amount), name: p.name, d: givenDate(p.date) };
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
            // Список, суммы в «Деньгах» и карточка — свежие.
            if (state.view === 'money') savePayPlace();
            await Promise.all([
                refreshGivenSheet(),
                state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable()
            ]);
        } finally {
            state.givenBusy = false;
            btn.disabled = false;
        }
    }

