    /* ========================================================
     * 5. Utilities
     * ======================================================== */
    // Значок «место» в том же линейном стиле, что значки нижней панели (вместо эмодзи 📍).
    const PIN_ICON = '<svg class="icon-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5.4-6.5 11-6.5 11z"/>' +
        '<circle cx="12" cy="10" r="2.3"/></svg>';

    function escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function $(sel) { return document.querySelector(sel); }

    function setList(id, html) {
        const el = $('#' + id);
        if (el) el.innerHTML = html;
    }

    function isManager() {
        return !!(state.user && state.user.is_manager);
    }

    function roleLabel(user) {
        if (!user) return t('role.unknown');
        return user.is_manager ? t('role.manager') : t('role.worker');
    }

    function statusLabel(status) { return t('status.' + status); }

    function num(v) {
        const n = parseFloat(v);
        return isNaN(n) ? 0 : n;
    }

    // Число, набранное руками (часы, деньги): «7,5» и «7.5» — семь с половиной. Всё
    // непонятное («8:30», «1.000», «7 ч») — NaN, а не та часть, что удалось прочитать.
    function parseDecimalInput(raw) {
        const s = String(raw === null || raw === undefined ? '' : raw).trim();
        return /^(\d+([.,]\d{0,2})?|[.,]\d{1,2})$/.test(s) ? parseFloat(s.replace(',', '.')) : NaN;
    }

    function hoursInRange(v) { return v > 0 && v <= 24; }

    // Число часов без единицы, с точкой: для value полей ввода и для API.
    function fmtHours(v) {
        const n = num(v);
        return (n % 1 === 0) ? String(n) : n.toFixed(2).replace(/0$/, '');
    }

    function localeTag() {
        return state.lang === 'uk' ? 'uk-UA' : state.lang === 'es' ? 'es-ES' : 'ru-RU';
    }

    // Деньги для показа: «1 234,50 €» (разделители по языку интерфейса).
    function fmtMoney(v) {
        return num(v).toLocaleString(localeTag(), {
            minimumFractionDigits: 2, maximumFractionDigits: 2
        }) + ' €';
    }

    // Часы для показа: «8 ч», «7,5 ч».
    function fmtHoursUnit(v) {
        return num(v).toLocaleString(localeTag(), { maximumFractionDigits: 2 }) +
            ' ' + t('hoursUnit');
    }

    // «Сегодня» — по зоне хозяйства (её присылает /users/me), а не по зоне телефона:
    // у руководителя в другой стране около полуночи уже другая дата. Считаем на каждый
    // вызов, чтобы открытое через полночь приложение не застряло на вчера.
    function todayIso() {
        const me = state.user;
        if (me && me.tz) {
            try {
                const parts = {};
                new Intl.DateTimeFormat('en-US', {
                    timeZone: me.tz, year: 'numeric', month: '2-digit', day: '2-digit'
                }).formatToParts(new Date()).forEach((p) => { parts[p.type] = p.value; });
                return parts.year + '-' + parts.month + '-' + parts.day;
            } catch (e) {
                // телефон не знает эту зону — берём дату, присланную сервером
                return me.today;
            }
        }
        return isoOf(new Date()); // до ответа сервера (первая отрисовка) — часы телефона
    }

    function fmtDateHuman(iso) {
        if (!iso) return '';
        const loc = state.lang === 'uk' ? 'uk-UA'
            : state.lang === 'es' ? 'es-ES' : 'ru-RU';
        try {
            return new Date(iso + 'T00:00:00').toLocaleDateString(loc, {
                day: 'numeric', month: 'short'
            });
        } catch (e) { return iso; }
    }

    function fmtDateRange(a, b) {
        if (a && b && a !== b) return fmtDateHuman(a) + ' — ' + fmtDateHuman(b);
        if (a) return fmtDateHuman(a);
        return '';
    }

    function initials(name) {
        const parts = String(name || '?').trim().split(/\s+/);
        let s = parts[0].charAt(0) + (parts[1] ? parts[1].charAt(0) : '');
        return s.toUpperCase();
    }

    const AVATAR_COLORS = ['#4ADE80', '#60A5FA', '#FBBF24', '#F472B6', '#A78BFA', '#34D399', '#FB923C'];
    function avatarColor(id) {
        return AVATAR_COLORS[Math.abs(id || 0) % AVATAR_COLORS.length];
    }

    function avatarHtml(id, name) {
        return '<span class="avatar" style="background:' + avatarColor(id) + '">' +
            escapeHtml(initials(name)) + '</span>';
    }

