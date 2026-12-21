    /* ========================================================
     * 19h. Вход по приглашению (доска #24): ссылка открыла приложение,
     *      человек жмёт «Поделиться» — и всё. Номер Telegram отправляет
     *      боту, сверяет его сервер; приложение только ждёт ответа.
     * ======================================================== */
    const JOIN_POLLS = 15; // раз в секунду после «Поделиться»

    // false — приглашения нет, показать обычный экран «вы не в системе».
    async function openJoin() {
        let data;
        try {
            data = await api.inviteOpen();
        } catch (err) {
            renderError(err.message); // «Повторить», а не «вы не в системе»
            return true;
        }
        if (data.state === 'joined') { await enterApp(); return true; }
        if (data.state !== 'waiting' && data.state !== 'dead') return false;
        state.join = { botLink: data.bot_link, busy: false, waiting: false };
        if (data.lang) {
            state.lang = normalizeLang(data.lang);
            applyI18n();
        }
        showScreen('invite');
        if (data.state === 'dead') {
            renderJoin(t('joinDead'));
        } else {
            renderJoin(t('joinAsk'), true);
            askPhone(); // окно «Поделиться» сразу; кнопка — если его закрыли
        }
        return true;
    }

    function renderJoin(message, share, bot) {
        $('#joinText').textContent = message;
        $('#btnJoinShare').hidden = !share;
        $('#btnJoinBot').hidden = !bot;
    }

    function askPhone() {
        // старый Telegram не умеет спросить номер из приложения — тогда через бота
        if (!(tg && tg.requestContact && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9'))) {
            renderJoin(t('joinOld'), false, true);
            return;
        }
        try {
            tg.requestContact((shared) => {
                if (shared) waitForJoin();
                else renderJoin(t('joinAsk'), true);
            });
        } catch (err) {
            waitForJoin(); // окно уже открыто — ждём, что из него придёт
        }
    }

    // Кнопка «Поделиться»: сервер забывает прошлый «не тот номер», потом окно.
    async function retryJoin() {
        const join = state.join;
        if (!join || join.busy || join.waiting) return;
        join.busy = true;
        try {
            const data = await api.inviteOpen();
            if (data.state === 'joined') await enterApp();
            else if (data.state === 'waiting') askPhone();
            else renderJoin(t('joinDead'));
        } catch (err) {
            renderJoin(t('joinFailed'), true, true);
        } finally {
            join.busy = false;
        }
    }

    async function waitForJoin() {
        const join = state.join;
        if (!join || join.waiting) return;
        join.waiting = true;
        renderJoin(t('joinWait'));
        try {
            for (let i = 0; i < JOIN_POLLS; i++) {
                let now = 'waiting';
                try { now = (await api.inviteState()).state; } catch (err) { /* спросим ещё */ }
                if (now === 'joined') { await enterApp(); return; }
                if (now === 'wrong_phone') { renderJoin(t('joinWrongPhone'), true); return; }
                if (now === 'dead') { renderJoin(t('joinDead')); return; }
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            renderJoin(t('joinFailed'), true, true);
        } finally {
            join.waiting = false;
        }
    }

    function openJoinBot() {
        const url = (state.join && state.join.botLink) ||
            'https://t.me/' + CONFIG.botUsername.replace('@', '');
        if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
        else window.open(url, '_blank');
    }
