    /* ========================================================
     * 13c. Язык. Меню ☰ больше нет (доска #11, шаг 6): выбор языка стоит
     *      на «Сегодня» работника и на вкладке «Люди» руководителя.
     * ======================================================== */
    // Смена языка: сохраняем на сервере, затем применяем и перерисовываем экран
    async function changeLang(value) {
        const lang = normalizeLang(value);
        try {
            await api.setLang(lang);
        } catch (err) {
            if (err.status) toast(err.message, 'error');
        }
        state.lang = lang;
        applyI18n();
        const v = state.view;
        if (v === 'tasks') renderTasks();
        else if (v === 'team') {
            if (state.users) renderTeam();
            if (state.clients) renderClients();
            if (state.inventory) renderInventory();
        }
        else if (v === 'today') renderToday();
        else if (v === 'money') renderMoney();
        else if (v === 'manager-dash') { closeSheet(); renderManagerDash(); }
        else if (v === 'reports') renderReportsBody();
        else rerenderScreen(v);
    }
