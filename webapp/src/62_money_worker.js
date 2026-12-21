    /* ========================================================
     * 19c. Вкладка «Деньги» руководителя (рисует 63_money_manager.js).
     *      У работника деньги — прямо на его экране (60_today.js).
     * ======================================================== */
    async function loadMoney() {
        showScreen('loading');
        try {
            state.money = await api.meMoney();
            renderMoney();
        } catch (err) { renderError(err.message); }
    }

    function renderMoney() {
        const m = state.money;
        const body = $('#moneyBody');
        if (!m) { showScreen('money'); return; }
        // v5 §3.2: у руководителя «Деньги» — сводка по всем сотрудникам
        renderMoneyManager(body);
    }

