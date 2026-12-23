    function renderError(message, code, forceLogin) {
        if (!forceLogin && code !== 'not_registered' && code !== 'deactivated') {
            document.querySelectorAll('.screen').forEach((sc) => { sc.hidden = true; });
            const errScreen = $('#screenError');
            errScreen.hidden = false;
            $('#errorMessage').textContent = message || t('network.error');
            $('#btnRetry').hidden = !!state.sessionExpired;
            // Приложение уже открыто — нижнее меню остаётся: вкладки можно открыть
            // снова, когда вернётся связь (доска #46).
            const nav = $('#bottomNav');
            if (nav) nav.hidden = !state.user;
            navReset();
            return;
        }
        $('#screenLoading').hidden = true;
        const login = $('#screenLogin');
        login.hidden = false;
        login.querySelector('[data-i18n="loginSubtitle"]').textContent = message;
        // Кнопка «Открыть бота» — только для незарегистрированных (заявка через бота)
        const btn = $('#btnOpenBot');
        if (btn) btn.hidden = code !== 'not_registered';
        const steps = $('#loginSteps');
        if (steps) steps.hidden = code !== 'not_registered';
        navReset();
    }

    /* ========================================================
     * 21. Startup
     * ======================================================== */
    async function init() {
        state.lang = normalizeLang(
            (tg && tg.initDataUnsafe && tg.initDataUnsafe.user &&
                tg.initDataUnsafe.user.language_code) || CONFIG.defaultLang);
        applyI18n();
        applyTheme();
        if (tg && typeof tg.onEvent === 'function') tg.onEvent('themeChanged', applyTheme);
        bindEvents();
        showScreen('loading');

        if (!tg || !tg.initData) {
            renderError(t('openViaBot'), null, true);
            return;
        }

        await enterApp();
    }

    // Кто я → свой экран. Зовётся при запуске и после входа по приглашению.
    async function enterApp() {
        try {
            state.user = await api.getMe();
        } catch (err) {
            // 401 с кодом: понятное сообщение вместо «Проверка данных...»
            if (err.code === 'not_registered') {
                if (await openJoin()) return;
                renderError(t('webapp_not_registered'), 'not_registered');
            } else if (err.code === 'deactivated') {
                renderError(t('webapp_deactivated'), 'deactivated');
            } else if (err.status === 401) {
                // Технический текст проверки initData пользователю ничего не говорит.
                renderError(t('authFailed'));
            } else {
                renderError(err.message || t('network.error'));
            }
            return;
        }
        try {
            if (state.user.lang) {
                state.lang = normalizeLang(state.user.lang);
                applyI18n();
            }
            renderNav();
            watchApp();
            await (isManager() ? loadManagerDash() : loadToday());
            if (isManager()) {
                await openRateLink();
                // доска #46: часы, не отправленные в прошлый раз
                if (await outboxSync()) await refreshShown();
            } else {
                // SPEC §22: офлайн-очередь — прогон при старте и при появлении сети
                renderOfflineBanner();
                syncQueue();
            }
        } catch (err) {
            renderError(err.message || t('network.error'));
        }
    }

    // Кнопка бота «Указать ставку» открывает приложение с ?rate=<id> (доска #44).
    async function openRateLink() {
        const id = parseInt(new URLSearchParams(window.location.search).get('rate'), 10);
        if (!id) return;
        await openUserSummary(id);
        const s = state.summary;
        if (s && s.id === id && s.rate_missing) openUserEdit(s);
    }

    document.addEventListener('DOMContentLoaded', init);
})();
