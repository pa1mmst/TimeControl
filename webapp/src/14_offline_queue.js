    /* ========================================================
     * 5b. v5: офлайн-очередь самоввода часов (SPEC §22). Ввода часов у
     * работника в приложении больше нет (доска #27), но часы, записанные
     * раньше без сети, должны дойти: очередь только отправляется.
     * localStorage может быть недоступен (приватный режим) —
     * тогда очередь просто не работает, обычный путь.
     * ======================================================== */
    const QUEUE_KEY = 'tc_offline_queue';

    function queueLoad() {
        try {
            const arr = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
            return Array.isArray(arr) ? arr : [];
        } catch (e) { return []; }
    }
    function queueSave(arr) {
        try { localStorage.setItem(QUEUE_KEY, JSON.stringify(arr)); } catch (e) { /* нет storage */ }
    }
    function queueGet() { return queueLoad(); }
    function queueRemove(id) {
        queueSave(queueLoad().filter((it) => it.id !== id));
    }
    function queueCount() { return queueLoad().length; }

    /* сетевая ошибка? (fetch бросил / браузер офлайн) */
    function isNetError(err) {
        return !navigator.onLine || (err && err.message === t('network.error'));
    }

    /* прогон очереди: успех или отказ по самим данным (409 «уже есть») → убрать;
       нет связи, устарел вход или сбой сервера → оставить и прекратить прогон (доска #46) */
    async function syncQueue() {
        if (!queueCount()) { renderOfflineBanner(); return; }
        const before = queueCount();
        for (const it of queueGet()) {
            try {
                await api.createEntry(it.payload);
                queueRemove(it.id);
            } catch (err) {
                if (isNetError(err) || outboxStops(err)) break;
                queueRemove(it.id);
            }
        }
        renderOfflineBanner();
        // Перечитываем экран, только если что-то ушло: иначе без сети вместо
        // уже показанного экрана появилась бы ошибка загрузки.
        if (queueCount() < before && state.view === 'today' && !isManager()) await loadToday();
    }

    function renderOfflineBanner() {
        const box = $('#offlineBanner');
        if (!box) return;
        const n = queueCount();
        box.hidden = n === 0;
        if (n) box.textContent = '⏳ ' + t('offlineQueued', { n: n });
    }

