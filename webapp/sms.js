// Страница webapp/sms.html: номер и текст берёт из адреса после «#».
// Отдельный файл — CSP (deploy/Caddyfile) не выполняет встроенные скрипты.
(function () {
    'use strict';
    var I18N = {
        ru: { open: 'Открыть SMS', copy: 'Скопировать текст', copied: 'Скопировано',
              hint: 'Если SMS не открылось, скопируйте текст и отправьте с телефона.',
              failed: 'Не получилось скопировать — выделите текст пальцем' },
        uk: { open: 'Відкрити SMS', copy: 'Скопіювати текст', copied: 'Скопійовано',
              hint: 'Якщо SMS не відкрилося, скопіюйте текст і надішліть з телефона.',
              failed: 'Не вдалося скопіювати — виділіть текст пальцем' },
        es: { open: 'Abrir SMS', copy: 'Copiar texto', copied: 'Copiado',
              hint: 'Si no se abre el SMS, copie el texto y envíelo desde el móvil.',
              failed: 'No se pudo copiar: seleccione el texto con el dedo' }
    };
    var $ = function (id) { return document.getElementById(id); };

    function render() {
        var params = new URLSearchParams(location.hash.slice(1));
        var lang = I18N.hasOwnProperty(params.get('lang')) ? params.get('lang') : 'ru';
        var words = I18N[lang];
        var to = (params.get('to') || '').replace(/[^+\d]/g, '');
        var text = params.get('text') || '';
        document.documentElement.lang = lang;
        $('to').textContent = to;
        $('text').textContent = text;
        $('open').textContent = words.open;
        $('open').href = 'sms:' + to + '?&body=' + encodeURIComponent(text);
        $('copy').textContent = words.copy;
        $('hint').textContent = words.hint;
        $('status').textContent = '';
        $('copy').onclick = function () {
            copy(text).then(function (ok) {
                $('status').textContent = ok ? words.copied : words.failed;
            });
        };
    }

    function copyOld(text) {
        var area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        area.remove();
        return ok;
    }

    function copy(text) {
        if (!navigator.clipboard) return Promise.resolve(copyOld(text));
        return navigator.clipboard.writeText(text).then(
            function () { return true; },
            function () { return copyOld(text); });
    }

    window.addEventListener('hashchange', render);
    render();
})();
