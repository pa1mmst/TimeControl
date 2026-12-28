    /* ========================================================
     * 9. Общие куски экранов: периоды, карточка задания, плитка итога
     * ======================================================== */
    function isoOf(d) {
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    function taskCardHtml(task, opts) {
        opts = opts || {};
        const hoursToday = num(task.hours_today);
        const parts = [];
        if (task.client_name) parts.push(escapeHtml(task.client_name));
        if (task.location_names && task.location_names.length) {
            parts.push(escapeHtml(task.location_names.join(', ')));
        }
        const sub = parts.join(' · ');
        const workers = (task.workers || []).map((w) =>
            escapeHtml(w.name)
        ).join(', ');
        const canEnter = opts.canEnter && task.status === 'active';
        const enteredLine = canEnter
            ? (hoursToday > 0
                ? '<div class="card-sub"><span>' + escapeHtml(t('enteredToday', { n: fmtHoursNum(hoursToday) })) + '</span></div>'
                : '<div class="card-sub"><span class="muted">' + escapeHtml(t('notEnteredToday')) + '</span></div>')
            : '';
        const enterBtn = canEnter
            ? '<button class="btn btn--primary btn--block card__enter" data-action="enter-hours" data-id="' + task.id + '">' +
              escapeHtml(t('enterHours')) + '</button>'
            : '';
        return '<div class="card card--tap" data-task-id="' + task.id + '" role="button" tabindex="0">' +
            '<div class="card-title">' + escapeHtml(task.title) + '</div>' +
            (sub ? '<div class="card-sub"><span>' + sub + '</span></div>' : '') +
            (workers ? '<div class="card-sub"><span>' + workers + '</span></div>' : '') +
            '<div class="card-sub">' +
            (opts.hideStatus ? '' : '<span class="badge badge--' + escapeHtml(task.status) + '">' +
                escapeHtml(statusLabel(task.status)) + '</span>') +
            (hoursToday > 0
                ? '<span class="card-hours">' + escapeHtml(fmtHoursNum(hoursToday)) + ' ' + escapeHtml(t('hoursUnit')) + '</span>'
                : '') +
            '</div>' +
            enteredLine + enterBtn +
            '</div>';
    }

    // «3 дек», а не в этом году — «3 дек 2025 г.»: за год набирается много работ.
    function fmtJobDate(iso) {
        if (iso.slice(0, 4) === todayIso().slice(0, 4)) return fmtDateHuman(iso);
        return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(),
            { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function jobWhen(task) {
        const range = task.date_from === task.date_to ? fmtJobDate(task.date_from)
            : fmtJobDate(task.date_from) + ' — ' + fmtJobDate(task.date_to);
        if (task.date_kind === 'worked') return range;
        return task.date_kind === 'placed' ? t('jobNoHoursPlaced', { d: range })
            : t('jobNoHoursCreated', { d: range });
    }

    // Завершённая работа (доска #65): поле — так же крупно, как название, и когда там были.
    function doneCardHtml(task) {
        const line = (html, cls) => (html
            ? '<div class="' + (cls || 'card-sub') + '"><span>' + html + '</span></div>' : '');
        return '<div class="card card--tap" data-task-id="' + task.id + '" role="button" tabindex="0">' +
            line(escapeHtml(task.location_names.join(', ')), 'card-title card-field') +
            '<div class="card-title">' + escapeHtml(task.title) + '</div>' +
            line(escapeHtml(jobWhen(task)), 'card-sub card-when') +
            line(escapeHtml(task.client_name || '')) +
            line((task.workers || []).map((w) => escapeHtml(w.name)).join(', ')) +
            '</div>';
    }

    /* ========================================================
     * 9b. Возврат на «домашний» экран по роли
     * ======================================================== */
    function goBackHome() {
        if (isManager()) loadManagerDash();
        else loadToday();
    }

    // Плитка-итог с числом (количество заданий в отчёте).
    function statCell(label, count) {
        return '<div class="stat"><span class="stat__value">' + count +
            '</span><span class="stat__label">' + escapeHtml(label) + '</span></div>';
    }

