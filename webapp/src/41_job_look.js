    /* ========================================================
     * 9c. ВИД РАБОТЫ (доска #74): свой спокойный цвет и негромкий рисунок.
     *     И то и другое берётся из названия, поэтому на всех экранах и в любой день работа
     *     выглядит одинаково. Видов работ больше, чем рисунков: незнакомой достаётся общий
     *     («поле») и цвет по названию. Цвета — .job--* в styles.css, правила —
     *     docs/design/look.md.
     * ======================================================== */
    const JOB_COLORS = ['apricot', 'clay', 'rose', 'mauve', 'lavender', 'blue', 'sand', 'stone'];
    const JOB_ART = {
        citrus: '<circle cx="27" cy="38" r="17"/><path d="M27 21c1-10 9-14 19-13 0 9-8 14-19 13z"/>' +
            '<path d="M46 33a13 13 0 1 1-4 22"/>',
        round: '<circle cx="32" cy="37" r="20"/><path d="M32 22c-6 0-10-3-12-7 6-1 9 0 12 3 3-3 6-4 12-3-2 4-6 7-12 7z"/>' +
            '<path d="M32 18v-7"/>',
        kiwi: '<ellipse cx="32" cy="34" rx="25" ry="20"/><ellipse cx="32" cy="34" rx="7" ry="5"/>' +
            '<path d="M32 23v-3M32 48v-3M17 34h-3M50 34h-3M21 26l-2-2M45 44l-2-2M43 26l2-2M21 42l-2 2"/>',
        avocado: '<path d="M32 6c8 0 10 10 14 19 5 12 2 33-14 33S13 37 18 25C22 16 24 6 32 6z"/><circle cx="32" cy="41" r="8"/>',
        grapes: '<circle cx="21" cy="28" r="6.5"/><circle cx="34" cy="28" r="6.5"/><circle cx="47" cy="28" r="6.5"/>' +
            '<circle cx="27.500" cy="39" r="6.5"/><circle cx="40.500" cy="39" r="6.5"/><circle cx="34" cy="50" r="6.5"/><path d="M34 21V8c5-3 10-2 13 2-4 4-9 4-13 2"/>',
        olive: '<path d="M8 54C20 46 38 30 54 8"/><ellipse cx="40" cy="42" rx="6" ry="9"/><ellipse cx="24" cy="54" rx="5" ry="8"/>' +
            '<path d="M36 28c-9 1-15-3-17-11 9-2 15 2 17 11zM21 42c-8 1-13-3-15-9 8-2 13 1 15 9z"/>',
        basket: '<path d="M8 32h48l-6 24H14z"/><path d="M15 32c0-13 7-21 17-21s17 8 17 21"/><path d="M11 40h42M13 48h38M24 32l2 24M40 32l-2 24"/>',
        shears: '<circle cx="17" cy="49" r="8"/><circle cx="45" cy="49" r="8"/><path d="M22 43 44 8M40 43 19 8"/>',
        branch: '<path d="M10 58C20 44 30 26 34 6"/><path d="M29 24c10 2 17-2 20-11-10-3-18 1-20 11zM22 40c10 3 18 0 22-8-9-4-18-1-22 8zM27 30C18 29 13 24 13 15c9 0 14 5 14 15z"/>',
        drop: '<path d="M26 8c9 12 16 20 16 30a16 16 0 0 1-32 0C10 28 17 20 26 8z"/><path d="M50 30c4 6 7 10 7 14a7 7 0 0 1-9 7"/><path d="M18 39a8 8 0 0 0 7 8"/>',
        sprout: '<path d="M32 56V28"/><path d="M32 32C31 19 22 12 8 13c0 13 9 20 24 19zM32 26c0-10 7-17 23-17 0 12-8 19-23 17z"/><path d="M8 56h48"/>',
        spray: '<rect x="10" y="22" width="24" height="34" rx="5"/><path d="M16 22v-8h12v8M34 32c8 0 6-16 14-16"/><path d="M52 10l4-3M54 17h5M52 24l4 3"/>',
        crate: '<path d="M8 22h48v34H8zM8 33h48M8 45h48M17 22v34M47 22v34"/><path d="M18 22c0-6 4-9 8-9s6 3 7 9c1-6 4-9 7-9s7 3 7 9"/>',
        tractor: '<circle cx="18" cy="44" r="13"/><circle cx="18" cy="44" r="4"/><circle cx="50" cy="50" r="7"/><path d="M16 31V10h17l4 20h17v14M31 46h12M44 30V17"/>',
        field: '<circle cx="47" cy="17" r="8"/><path d="M4 40c14-9 40-9 56 0M10 57c3-9 8-15 14-19M32 57V34M54 57c-3-9-8-15-14-19"/><path d="M4 57h56"/>'
    };
    // Слова на трёх языках -> рисунок и, у плодов, цвет. Первое подошедшее: плод важнее дела
    // («Обрезка мандаринов» — это мандарины).
    const JOB_KINDS = [
        [/мандарин|апельсин|лимон|цитрус|mandarin|naranj|lim[oó]n|c[ií]tric|clementin|клементин/, 'citrus', 'apricot'],
        [/хурм|kaki|caqui|гранат|granad/, 'round', 'clay'],
        [/помидор|(^|[^в])томат|помідор|tomate|ябло[кн]|яблу[кн]|manzan|персик|melocot|вишн|черешн|cerez/, 'round', 'rose'], // не «автомат»
        [/киви|ківі|kiwi/, 'kiwi', 'sand'],
        [/авокадо|aguacat/, 'avocado', 'stone'],
        [/виноград|\buvas?\b|vendimia|viñ/, 'grapes', 'mauve'],
        [/(^|\s)олив|маслин|aceitun|\boliv/, 'olive', 'lavender'], // не «полив»
        [/(^|[^а-яёіїєґ])(полив|зрош|орош)|автополив|\brieg|\brega[rd]/, 'drop', 'blue'],
        [/обрез|обріз|подрез|підріз|\bpoda/, 'shears'],
        [/ветк|ветв|веток|гілк|гілок|\brama/, 'branch'],
        [/пропол|сорняк|бур.?ян|[пв][оиы]сад|посев|посів|сажа|саджа|садін|садит|рас+ад|розсад|(^|\s)полоть|deshierb|desbro[cz]|escard|maleza|plant|siembr|sembr/, 'sprout'],
        [/опрыск|обприск|удобр|добрив|fumig|pulveriz|tratamient|abon/, 'spray'],
        [/(^|\s)(по|за|раз|вы)груз|вантаж|упаков|пакуван|ящик|\bcarga|descarg|envas|\bcajas?\b/, 'crate'],
        [/трактор|вспаш|пахот|оранк|культив|перевоз|перевез|tractor|\barar|\blabra|transport/, 'tractor'],
        [/сбор(?!к)|собир|собра(?!н)|урож|збір|збир|зібра(?!н)|врож|recog|recolec|cosech/, 'basket']
    ];

    function jobLook(title) {
        const s = String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const kind = JOB_KINDS.find((k) => k[0].test(s)) || [null, 'field'];
        let h = 7;
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return { art: kind[1], color: kind[2] || JOB_COLORS[((h ^ (h >>> 9)) >>> 0) % JOB_COLORS.length] };
    }

    function jobSvg(cls, art) {
        return '<svg class="' + cls + '" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + JOB_ART[art] + '</svg>';
    }

    // Класс блока работы (фон её цвета) и рисунок в его углу — ставятся вместе.
    function jobCls(title) { return 'job job--' + jobLook(title).color; }
    function jobArtHtml(title) { return jobSvg('job__art', jobLook(title).art); }

    // Где места мало (строка, кнопка выбора): маленькая плашка того же цвета с тем же рисунком.
    function jobMark(title) {
        const look = jobLook(title);
        return '<span class="job-mark job--' + look.color + '" aria-hidden="true">' + jobSvg('job-mark__art', look.art) + '</span>';
    }

    // Шапка экрана одной работы: что и где. html — готовые строки под названием.
    function jobHeadHtml(title, html) {
        return '<div class="' + jobCls(title) + ' job-head">' + jobArtHtml(title) +
            '<div class="job-head__title">' + escapeHtml(title) + '</div>' + (html || '') + '</div>';
    }
