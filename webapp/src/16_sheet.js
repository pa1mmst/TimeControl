    /* ========================================================
     * 6. Bottom sheets
     * ======================================================== */
    function openSheet(html, onClose) {
        const root = $('#sheetRoot');
        root.innerHTML =
            '<div class="sheet__backdrop"></div>' +
            '<div class="sheet" role="dialog">' +
            '<div class="sheet__handle"></div>' + html + '</div>';
        const backdrop = root.querySelector('.sheet__backdrop');
        backdrop.addEventListener('click', closeSheet);
        state._sheetClose = onClose || null;
        navSync();
        return root.querySelector('.sheet');
    }

    function closeSheet() {
        const root = $('#sheetRoot');
        root.innerHTML = '';
        const cb = state._sheetClose;
        state._sheetClose = null;
        navSync();
        if (cb) cb();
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
        else if ($('#sheetRoot').innerHTML) closeSheet();
    });

