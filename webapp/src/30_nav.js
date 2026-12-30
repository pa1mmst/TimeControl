    /* ========================================================
     * 8. Роутер: showScreen + renderNav по роли
     * ======================================================== */
    // Внутри Telegram «назад» — только его BackButton (доска #11, шаг 6):
    // зелёные ссылки «← Назад» прячутся. Вне Telegram (или в старом клиенте
    // без BackButton) ссылки остаются.
    function hasTgBack() {
        return !!(tg && tg.initData && tg.BackButton &&
            (typeof tg.isVersionAtLeast !== 'function' || tg.isVersionAtLeast('6.1')));
    }

    function renderNav() {
        // Одна нижняя панель на обе роли (доска #27), кнопки — свои у каждой:
        // руководитель: Сегодня · Задания · Деньги · Люди (доска #11, шаг 6: без ☰);
        // работник: Сегодня · Часы · Деньги · Инвентарь.
        document.body.classList.toggle('tg-back', hasTgBack());
        const role = isManager() ? 'manager' : 'worker';
        const nav = $('#bottomNav');
        if (nav) nav.hidden = false;
        document.querySelectorAll('.bottom-nav__item').forEach((btn) => {
            btn.hidden = btn.getAttribute('data-nav-role') !== role;
        });
        $('#navMic').hidden = !(isManager() && state.commandOn);
    }

    /* --- Навигация: стек экранов + Telegram BackButton --- */
    const MANAGER_TABS = ['manager-dash', 'tasks', 'money', 'team'];
    const WORKER_TABS = ['today', 'my-hours', 'my-money', 'my-items'];

    function isRootScreen(name) {
        return (isManager() ? MANAGER_TABS : WORKER_TABS).indexOf(name) !== -1;
    }

    function navSync() {
        if (!tg || !tg.BackButton) return;
        const sheet = $('#sheetRoot').innerHTML; // со шторкой «назад» нужен и на вкладке
        if (state.navStack.length > 1 || sheet || fieldMap) tg.BackButton.show();
        else tg.BackButton.hide();
    }

    function navTrack(name) {
        if (isRootScreen(name)) {
            state.navStack = [name];
            return;
        }
        const idx = state.navStack.indexOf(name);
        if (idx >= 0) state.navStack = state.navStack.slice(0, idx + 1);
        else state.navStack.push(name);
    }

    function navReset() {
        state.navStack = [];
        navSync();
    }

    function rerenderScreen(name) {
        switch (name) {
            case 'today':
            case 'my-hours':
            case 'my-money':
            case 'my-items': return openWorkerTab(name);
            case 'manager-dash': return loadManagerDash();
            case 'day-new': renderDayNew(); showScreen(name); return null;
            case 'day-people': renderDayPeople(); showScreen(name); return null;
            case 'day-hours': renderDayHours(); showScreen(name); return null;
            case 'tasks': return loadTasks();
            case 'money': return loadMoney();
            case 'team': return loadTeam(state.teamTab || 'people');
            case 'reports': return loadReports();
            case 'matrix': return openMatrix(state.matrixTaskId);
            case 'user-summary': return openUserSummary(state.summaryUserId, state.cardWeek);
            default: showScreen(name); return null;
        }
    }

    // Один «назад» для BackButton и экранных кнопок «← Назад».
    // opts.openTask — вместо шторки задания (нажатие передаёт сюда событие, у него такого нет).
    function navBack(opts) {
        const stack = state.navStack;
        if (stack.length < 2) return goBackHome();
        const leaving = stack.pop();
        const prev = stack[stack.length - 1];
        // с экрана задания (матрицы) и с «Сегодня» лист задания не нужен:
        // там и так видно, кто с часами
        const tid = leaving === 'hours-entry' && state.heCtx &&
            prev !== 'matrix' && prev !== 'manager-dash'
            ? state.heCtx.task.id : null;
        if (leaving === 'hours-entry') state.heCtx = null;
        const done = Promise.resolve(rerenderScreen(prev));
        const openTask = (opts && opts.openTask) || openTaskSheet;
        if (!tid) return done;
        return done.then(async () => {
            // «Закончили?» (доска #52) главнее шторки задания: ждём, спросят ли. За это время
            // могли уйти на другой экран или открыть другую шторку — их не перебиваем.
            const view = state.view;
            await askComing;
            return state.view === view && !$('#sheetRoot').innerHTML ? openTask(tid) : null;
        });
    }

    function showScreen(name) {
        if (['loading', 'login', 'error', 'invite'].indexOf(name) === -1) navTrack(name);
        else if (name !== 'loading') state.navStack = [];
        navSync();
        document.querySelectorAll('.screen').forEach((s) => {
            s.hidden = s.getAttribute('data-screen-name') !== name;
        });
        // Подсвечена вкладка, с которой пришли: экран задания — «Задания»,
        // отчёты — «Деньги», карточка человека — откуда открыта.
        const tab = state.navStack[0] || name;
        document.querySelectorAll('.bottom-nav__item').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-nav-target') === tab);
        });
        if (name !== state.view) {
            // Новый экран — темы как в первый раз. Раскрытые работы «Сегодня» остаются: изменили
            // людей, вернулись — та же работа раскрыта.
            Object.keys(state.topics).forEach((k) => { if (k.indexOf('day.') !== 0) delete state.topics[k]; });
        }
        closeFieldMap(); // карта поля лежит поверх шторки и уходит вместе с ней
        // Окно голоса закрывает нижнюю панель: экран меняется под ним, только когда догрузился.
        if (!(cmd && cmd.box.isConnected)) closeSheet();
        renderScreenDates(); // приложение могли не закрывать с прошлого дня
        state.view = name;
        window.scrollTo(0, 0);
        toastMove(); // сообщение с прошлого экрана не закрывает кнопку этого
        askOnScreen(name); // доска #52
    }

    function applyI18n() {
        document.querySelectorAll('[data-i18n]').forEach((el) => {
            el.textContent = t(el.getAttribute('data-i18n'));
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
        });
        document.querySelectorAll('[data-i18n-label]').forEach((el) => {
            el.setAttribute('aria-label', t(el.getAttribute('data-i18n-label')));
        });
        // Переключатель RU · ES · UK: подсвечен текущий язык
        document.querySelectorAll('[data-lang-switch]').forEach((group) => {
            group.setAttribute('aria-label', t('language'));
            group.querySelectorAll('[data-lang]').forEach((b) => {
                const on = b.getAttribute('data-lang') === state.lang;
                b.classList.toggle('is-active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        });
        document.documentElement.lang = state.lang;
        renderScreenDates();
        renderLoginSteps();
        renderOutboxBar();
    }

    // Шапки нет: дата («четверг, 10 декабря») — под заголовком «Сегодня»
    function renderScreenDates() {
        const loc = state.lang === 'uk' ? 'uk-UA'
            : state.lang === 'es' ? 'es-ES' : 'ru-RU';
        let dateStr = '';
        try {
            dateStr = new Date(todayIso() + 'T00:00:00').toLocaleDateString(loc, {
                weekday: 'long', day: 'numeric', month: 'long'
            });
        } catch (e) { dateStr = todayIso(); }
        document.querySelectorAll('[data-screen-date]').forEach((el) => {
            el.textContent = dateStr;
        });
    }

    function renderLoginSteps() {
        const bot = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
        const texts = [t('loginStep1', { bot: bot }), t('loginStep2'), t('loginStep3')];
        texts.forEach((txt, i) => {
            const li = $('#loginStep' + (i + 1));
            if (li) li.textContent = txt;
        });
    }

