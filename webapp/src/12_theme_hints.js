    /* ========================================================
     * Тёмная тема Telegram + подсказки первого запуска
     * ======================================================== */
    function hexToRgb(h) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
        if (!m) return null;
        const n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgbToHex(c) {
        return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    }
    function relLum(c) {
        const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
    }
    function contrastOf(a, b) {
        const la = relLum(a), lb = relLum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    function mixRgb(a, b, k) { return a.map((v, i) => v + (b[i] - v) * k); }

    const THEME_VARS = ['--bg', '--band', '--surface', '--surface-2', '--tap', '--text', '--muted'];
    const TAP_GREEN = [0x4A, 0xDE, 0x80]; // --accent тёмной темы

    // Цвета из tg.themeParams поверх тёмной палитры; слабые по контрасту — отбрасываем.
    // Цвет кнопок Telegram не берём: зелёное у нас значит «можно нажать» (docs/design/look.md).
    function applyTheme() {
        const root = document.documentElement;
        THEME_VARS.forEach((v) => root.style.removeProperty(v));
        const dark = !!(tg && tg.colorScheme === 'dark');
        if (!dark) {
            delete root.dataset.theme;
        } else {
            root.dataset.theme = 'dark';
            const p = (tg && tg.themeParams) || {};
            const base = { bg: [0x17, 0x21, 0x2B], surface: [0x1F, 0x2C, 0x3A], text: [0xF1, 0xF5, 0xF9] };
            let bg = hexToRgb(p.bg_color);
            if (!bg || relLum(bg) > 0.2) bg = null;
            const eff = bg || base.bg;
            const set = (name, c) => root.style.setProperty(name, rgbToHex(c));
            let tap = [0x21, 0x47, 0x3A];
            if (bg) {
                tap = mixRgb(bg, TAP_GREEN, 0.2);
                set('--bg', bg);
                set('--band', mixRgb(bg, [0, 0, 0], 0.35));
                set('--tap', tap);
            }
            let text = hexToRgb(p.text_color);
            if (text && contrastOf(text, eff) >= 7) set('--text', text); else text = base.text;
            let surf = hexToRgb(p.secondary_bg_color);
            if (surf && relLum(surf) <= 0.2 && contrastOf(surf, eff) < 1.6) {
                set('--surface', surf);
            } else if (bg) {
                surf = mixRgb(bg, text, 0.06); set('--surface', surf);
            } else surf = base.surface;
            const surf2 = mixRgb(surf, text, 0.08);
            if (bg) set('--surface-2', surf2);
            const hint = hexToRgb(p.hint_color);
            const s2 = bg ? surf2 : [0x2A, 0x3A, 0x4B];
            if (hint && contrastOf(hint, eff) >= 4.5 && contrastOf(hint, surf) >= 4.5 &&
                contrastOf(hint, s2) >= 4.5 && contrastOf(hint, tap) >= 4.5) set('--muted', hint);
        }
        // Полоса Telegram над приложением — того же цвета, что заголовок экрана под ней.
        const band = getComputedStyle(root).getPropertyValue('--band').trim();
        if (tg && tg.setHeaderColor && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')) {
            try { tg.setHeaderColor(band); } catch (e) { /* клиент без своего цвета */ }
        }
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', band || '#E8E8E4');
    }

    const hintsSeenMem = {};
    // Подсказка только руководителю: у работника нажимать нечего (доска #27).
    function hintRole() { return 'manager'; }
    function hintsSeen(role) {
        if (hintsSeenMem[role]) return true;
        try { return localStorage.getItem('hintsSeen:' + role) === '1'; } catch (e) { return false; }
    }
    function markHintsSeen(role) {
        hintsSeenMem[role] = true;
        try { localStorage.setItem('hintsSeen:' + role, '1'); } catch (e) { /* нет storage */ }
    }
    // Одна строка подсказки над делом (доска #11, п. 16): работа видна с первого экрана.
    function hintsHtml() {
        if (hintsSeen(hintRole())) return '';
        return '<div class="hints hints--one" data-testid="hints">' +
            '<p class="hint" data-testid="hint">' + escapeHtml(t('hint.m1')) + '</p>' +
            '<button type="button" class="btn btn--ghost hints__ok" data-action="hint-dismiss">' +
            escapeHtml(t('hint.dismiss')) + '</button></div>';
    }

    // Сообщение внизу экрана, над кнопками (доска #74). Ошибку видно дольше, касание убирает
    // любое. Телефон вибрирует: «получилось» и «не получилось» — по-разному.
    const TOAST_MS = 3500;
    const TOAST_ERROR_MS = 7000;
    let toastTimer = null;
    let toastSeq = 0; // номер показанного: отложенное сообщение не закрывает более новое
    function toast(message, kind) {
        toastSeq++;
        let el = document.getElementById('toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'toast';
            el.addEventListener('click', () => { el.hidden = true; });
            $('#toastRoot').appendChild(el);
        }
        el.textContent = message;
        el.className = 'toast' + (kind ? ' toast--' + kind : '');
        el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        el.hidden = false;
        toastPlace(el);
        if (kind) haptic(kind);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? TOAST_ERROR_MS : TOAST_MS);
    }

    // Над нижней кнопкой экрана или вкладками; при открытой шторке — вверху, чтобы не
    // закрыть её кнопки.
    function toastPlace(el) {
        const sheet = !!$('#sheetRoot').innerHTML || !!fieldMap;
        const bars = sheet ? [] : Array.from(document.querySelectorAll(
            '.screen:not([hidden]) .day-sticky, .screen:not([hidden]) .he-sticky, ' +
            '.screen:not([hidden]) [data-action="day-hours-done"], #bottomNav'));
        const top = bars.map((b) => b.getBoundingClientRect())
            .filter((r) => r.height && r.bottom > window.innerHeight / 2)
            .reduce((min, r) => Math.min(min, r.top), window.innerHeight);
        el.style.top = sheet ? 'calc(12px + env(safe-area-inset-top))' : 'auto';
        el.style.bottom = sheet ? 'auto' : (window.innerHeight - top + 10) + 'px';
    }

    function toastMove() {
        const el = document.getElementById('toast');
        if (el && !el.hidden) toastPlace(el);
    }

    function haptic(kind) {
        if (!tg || !tg.HapticFeedback || !tg.isVersionAtLeast || !tg.isVersionAtLeast('6.1')) return;
        try { tg.HapticFeedback.notificationOccurred(kind); } catch (e) { /* телефон не умеет */ }
    }

    // «Нет связи»: экран, который из-за неё не открылся, сам пишет об этом — второе такое же
    // сообщение поверх не нужно. Если это было написано ещё до нажатия — нужно: иначе новое
    // нажатие как будто молчит.
    // Экран шлёт несколько запросов сразу — их ошибки подряд считаются одной.
    let netFailAt = 0;
    function toastNetwork() {
        const seq = toastSeq;
        const text = t('network.error');
        const said = () => Array.from(document.querySelectorAll(
            '.screen:not([hidden]), #sheetRoot')).some((el) => el.innerText.indexOf(text) !== -1);
        const before = Date.now() - netFailAt > 1500 && said();
        netFailAt = Date.now();
        setTimeout(() => {
            if (toastSeq !== seq) return;
            if (!before && said()) haptic('error'); else toast(text, 'error');
        }, 60);
    }
