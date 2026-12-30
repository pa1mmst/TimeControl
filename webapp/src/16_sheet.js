    /* ========================================================
     * 6. Bottom sheets
     * ======================================================== */
    function openSheet(html, onClose) {
        const root = $('#sheetRoot');
        if (cmdOnTop()) cmdClosed(cmd); // окно, которого ждали, легло поверх голоса: микрофон отпускаем
        root.innerHTML =
            '<div class="sheet__backdrop"></div>' +
            '<div class="sheet" role="dialog">' +
            '<div class="sheet__handle"></div>' + html + '</div>';
        const backdrop = root.querySelector('.sheet__backdrop');
        backdrop.addEventListener('click', () => closeSheet(true));
        state._sheetClose = onClose || null;
        toastMove(); // сообщение, показанное до окна, не закрывает его кнопки
        navSync();
        return root.querySelector('.sheet');
    }

    // byHand — закрывает сам человек. Остальные вызовы при открытом голосе — поздние ответы на прежние
    // нажатия и догрузившиеся экраны: своего окна у них уже нет, а голос прервать нельзя (доска #78).
    function closeSheet(byHand) {
        if (cmdOnTop() && !byHand) return;
        const root = $('#sheetRoot');
        root.innerHTML = '';
        // Закрытое окно откроется как в первый раз; раскрытое на экране под ним остаётся.
        Object.keys(state.topics).forEach((k) => { if (!/^(card|day|my|rep)\./.test(k)) delete state.topics[k]; });
        const cb = state._sheetClose;
        state._sheetClose = null;
        navSync();
        if (cb) cb();
    }

    // Выход из окна кнопкой, а не только касанием мимо него (доска #62): «Отмена» там,
    // где что-то заполняют или выбирают, «Закрыть» — где только смотрят.
    function sheetExitHtml(key) {
        return '<button type="button" class="btn btn--ghost btn--block sheet__exit" data-action="close-sheet">' +
            escapeHtml(t(key || 'cancel')) + '</button>';
    }

    // Да/нет перед необратимым шагом: окно Telegram (в старом клиенте — window.confirm).
    function askConfirm(msg) {
        return new Promise((resolve) => {
            try {
                if (tg && typeof tg.showConfirm === 'function') {
                    tg.showConfirm(msg, (ok) => resolve(!!ok));
                    return;
                }
            } catch (err) { /* старый клиент Telegram без showConfirm */ }
            resolve(window.confirm(msg));
        });
    }

    // Поле «Найти…» над длинным списком: пусто — показываем всё.
    function matchesQuery(text, query) {
        const q = String(query || '').trim().toLowerCase();
        return !q || String(text || '').toLowerCase().indexOf(q) !== -1;
    }

    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape') return;
        if (fieldMap) askCloseFieldMap(); // карта лежит поверх шторки
        else if ($('#sheetRoot').innerHTML) closeSheet(true);
    });

