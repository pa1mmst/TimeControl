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
            ? '<button class="btn btn--block card__enter" data-action="enter-hours" data-id="' + task.id + '">' +
              escapeHtml(t('enterHours')) + '</button>'
            : '';
        return '<div class="card card--tap ' + jobCls(task.title) + '" data-task-id="' + task.id +
            '" role="button" tabindex="0">' + jobArtHtml(task.title) + GO_ICON +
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

    // «3 декабря 2026», «3 – 5 декабря 2026»: месяц словом и год всегда — просьба владельца
    // (доска #65), за год набираются сотни работ и даты разных лет нельзя путать.
    function fmtJobDays(a, b) {
        const full = (iso) => dateOf(iso).toLocaleDateString(localeTag(),
            { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$|\s*р\.$/, '');
        if (a === b) return full(a);
        if (a.slice(0, 7) === b.slice(0, 7)) return dateOf(a).getDate() + ' – ' + full(b);
        return (a.slice(0, 4) === b.slice(0, 4) ? fmtDayMonth(a, true) : full(a)) + ' – ' + full(b);
    }

    function jobWhen(task) {
        const range = fmtJobDays(task.date_from, task.date_to);
        if (task.date_kind === 'worked') return range;
        return task.date_kind === 'placed' ? t('jobNoHoursPlaced', { d: range })
            : t('jobNoHoursCreated', { d: range });
    }

    // Завершённая работа (доска #65): поле — так же крупно, как название, и когда там были.
    function doneCardHtml(task) {
        const line = (html, cls) => (html
            ? '<div class="' + (cls || 'card-sub') + '"><span>' + html + '</span></div>' : '');
        return '<div class="card card--tap ' + jobCls(task.title) + '" data-task-id="' + task.id +
            '" role="button" tabindex="0">' + jobArtHtml(task.title) + GO_ICON +
            line(escapeHtml(task.location_names.join(', ')), 'card-title card-field') +
            '<div class="card-title">' + escapeHtml(task.title) + '</div>' +
            line(escapeHtml(jobWhen(task)), 'card-sub card-when') +
            line(escapeHtml(task.client_name || '')) +
            line((task.workers || []).map((w) => escapeHtml(w.name)).join(', ')) +
            '</div>';
    }

    /* ========================================================
     * 9a. Темы там, где на одном экране их несколько (доска #73).
     *     Правила — docs/design/sections.md. Вид целиком здесь и в styles.css
     *     («ТЕМЫ»), чтобы менять его на всех экранах сразу.
     * ======================================================== */
    const topicIcon = (paths) => '<svg class="topic__icon" viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ' +
        'aria-hidden="true">' + paths + '</svg>';
    const TOPIC_ICONS = {
        money: topicIcon('<circle cx="12" cy="12" r="9"/><path d="M12 6v12M15 9.5c0-1.4-1.3-2-3-2s-3 .6-3 2 1.3 1.8 3 2.2 3 .9 3 2.3-1.3 2-3 2-3-.6-3-2"/>'),
        box: topicIcon('<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
        hours: topicIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
        people: topicIcon('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.3 3.3 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>'),
        field: topicIcon('<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
        job: topicIcon('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>')
    };

    // Одна тема: крупный заголовок, строка с главным (sum — готовый HTML) и своя рамка;
    // всё, что к теме относится, — в body. key — «экран.тема»: что раскрыто, помнит
    // state.topics, и перерисовка этого не сбивает. open — раскрыта, пока не нажимали.
    // clip — длинный перечень: в строке темы не больше двух строк. Предупреждения не режем.
    function topicHtml(o) {
        const open = o.key in state.topics ? state.topics[o.key] : !!o.open;
        return '<details class="topic" data-topic="' + o.key + '"' + (open ? ' open' : '') + '>' +
            '<summary class="topic__head">' + TOPIC_ICONS[o.icon] +
            '<span class="topic__main"><span class="topic__title">' + escapeHtml(o.title) + '</span>' +
            '<span class="topic__sum' + (o.clip ? ' topic__sum--clip' : '') + '">' + o.sum + '</span></span>' +
            '<span class="chev" aria-hidden="true">›</span></summary>' +
            '<div class="topic__body">' + o.body + '</div></details>';
    }

    // Строка, которая раскрывается на месте (доска #74): в ней главное, внутри — люди.
    // key и open — как у topicHtml; head и body — готовый HTML; under — кнопка или строка,
    // видная и у свёрнутой; attrs — атрибуты всего блока; job — название работы, если строка о ней.
    function foldHtml(o) {
        const open = o.key in state.topics ? state.topics[o.key] : !!o.open;
        return '<div class="fold' + (open ? ' is-open' : '') + '" ' + o.attrs + '>' +
            '<button type="button" class="fold__head' + (o.job ? ' ' + jobCls(o.job) : '') +
            '" data-action="fold" data-fold="' + o.key + '" aria-expanded="' + open + '">' +
            (o.job ? jobArtHtml(o.job) : '') + '<span class="fold__main">' + o.head + '</span>' +
            (o.job ? GO_ICON : '<span class="chev" aria-hidden="true">›</span>') + '</button>' + (o.under || '') +
            '<div class="fold__body"' + (open ? '' : ' hidden') + '>' + o.body + '</div></div>';
    }

    // Стрелка на блоке своего цвета: зелёная плашка — «нажимается».
    const GO_ICON = '<span class="go" aria-hidden="true"><span class="chev"></span></span>';

    // Раскрыть или свернуть, не перерисовывая экран: место и прокрутка остаются.
    function toggleFold(btn) {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        state.topics[btn.getAttribute('data-fold')] = open;
        btn.setAttribute('aria-expanded', open);
        btn.parentElement.classList.toggle('is-open', open);
        btn.parentElement.querySelector('.fold__body').hidden = !open;
    }

    // Значки на двух главных кнопках «Сегодня» — в стиле нижней панели.
    const btnIcon = (paths) => '<svg class="btn__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    const PLUS_ICON = btnIcon('<path d="M12 5v14M5 12h14"/>');
    const CLOCK_ICON = btnIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>');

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

