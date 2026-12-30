    /* ========================================================
     * Отчёт заказчику на испанском (доска #79): из карточки заказчика и из «Отчётов».
     * Даты кнопками; на экране ровно тот текст, что уйдёт. Текст и часы считает сервер.
     * ======================================================== */
    const CR_MESSAGE = 4096;    // длиннее одного сообщения Telegram
    const CR_LINK_MAX = 16000;  // длиннее этого Telegram на Android молча обрезает

    // Даты готовых периодов; week — неделя «Денег». Дальше сегодня отчёт не идёт.
    function crRanges(week) {
        const today = todayIso();
        const monthStart = today.slice(0, 8) + '01';
        const lastMonthEnd = addDaysIso(monthStart, -1);
        return {
            week: [week.week_start, week.week_end < today ? week.week_end : today],
            lastWeek: [addDaysIso(week.week_start, -7), addDaysIso(week.week_start, -1)],
            month: [monthStart, today],
            lastMonth: [lastMonthEnd.slice(0, 8) + '01', lastMonthEnd]
        };
    }

    // client — {id, name}. opts: start и end — даты, выбранные в «Отчётах»;
    // back — куда вернуться, когда окно закрыли.
    function openClientReport(client, opts) {
        const o = opts || {};
        const btn = (cls, id, label) => '<button type="button" class="btn ' + cls + ' btn--block" id="' + id +
            '" disabled>' + escapeHtml(label) + '</button>';
        const sheet = openSheet(
            '<div data-testid="client-report">' +
            '<div class="card-title sheet__title">' + escapeHtml(t('crTitle', { name: client.name })) + '</div>' +
            '<div class="form">' +
            '<div class="chip-row" id="crPeriods"></div>' +
            '<div class="form-row" id="crDates" hidden>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payStart')) + '</span>' +
            '<input type="date" id="crStart"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payEnd')) + '</span>' +
            '<input type="date" id="crEnd"></label></div>' +
            '<div id="crNames" hidden><div class="form" id="crInputs"></div>' +
            '<p class="muted" id="crRemember">' + escapeHtml(t('crRemember')) + '</p></div>' +
            '<button type="button" class="day-link" id="crEditNames" hidden>' +
            escapeHtml(t('crEditNames')) + '</button>' +
            '<div id="crNotes"></div>' +
            '<div id="crResult"><div class="skeleton skeleton--card"></div></div>' +
            '<p class="form-error" id="crError" hidden></p>' +
            btn('btn--primary', 'crTg', t('crTelegram')) +
            btn('btn--outline', 'crWa', t('crWhatsApp')) +
            btn('btn--outline', 'crPdf', t('crPdf')) +
            sheetExitHtml('close') +
            '</div></div>', o.back);
        const el = (id) => sheet.querySelector('#' + id);

        let ranges = null;
        let period = 'month';
        let dates = null;       // [с, по] выбранного периода
        let data = null;        // ответ сервера на эти даты
        let loading = true;
        let sending = false;    // PDF уходит
        let editAll = false;    // открыли и уже запомненные названия
        let seq = 0;
        let saving = Promise.resolve(); // названия сохраняются по одному
        const inputs = new Map(); // название -> его поле; показанное не пропадает само

        const showErr = (text) => { el('crError').textContent = text || ''; el('crError').hidden = !text; };
        const lock = () => {
            const text = !loading && !sending && data ? data.text : '';
            el('crTg').disabled = el('crWa').disabled = !text || text.length > CR_LINK_MAX;
            el('crPdf').disabled = !text;
        };

        const renderPeriods = () => {
            el('crPeriods').innerHTML = [
                ['week', t('crThisWeek')], ['lastWeek', t('crLastWeek')], ['month', t('crThisMonth')],
                ['lastMonth', t('crLastMonth')], ['custom', t('crCustom')]
            ].map(([key, label]) => '<button type="button" class="chip' + (period === key ? ' chip--on' : '') +
                '" aria-pressed="' + (period === key) + '" data-cr-period="' + key + '">' +
                escapeHtml(label) + '</button>').join('');
            el('crDates').hidden = period !== 'custom';
        };

        const nameRow = (name) => {
            const row = document.createElement('label');
            row.className = 'form-field';
            row.innerHTML = '<span class="form-label">' + escapeHtml(t('crNameEs', { name: name.source })) +
                '</span><input type="text" maxlength="200" autocomplete="off" autocapitalize="sentences" lang="es">';
            const input = row.querySelector('input');
            input.value = input.dataset.was = name.es;
            // blur, а не change: не сохранённое без связи уходит, когда поле тронут снова
            input.addEventListener('blur', () => {
                if (input.value.trim() !== input.dataset.was) saveName(name.source, input.value.trim());
            });
            input.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
            });
            return row;
        };

        // Поле, в котором печатают или где набрано не сохранённое, ответ сервера не трогает.
        const renderNames = () => {
            if (!data) return; // нет связи: набранное остаётся
            const names = data.names;
            const shown = names.filter((n) => editAll || !n.saved || inputs.has(n.source));
            inputs.forEach((row, source) => {
                if (!names.some((n) => n.source === source)) { row.remove(); inputs.delete(source); }
            });
            shown.forEach((n) => {
                let row = inputs.get(n.source);
                if (!row) {
                    row = nameRow(n);
                    inputs.set(n.source, row);
                    el('crInputs').appendChild(row);
                    return;
                }
                const input = row.querySelector('input');
                if (input !== document.activeElement && input.value.trim() === input.dataset.was) {
                    input.value = input.dataset.was = n.es;
                }
            });
            el('crNames').hidden = !inputs.size;
            el('crRemember').hidden = !names.some((n) => !n.saved);
            el('crEditNames').hidden = !names.some((n) => !inputs.has(n.source));
        };

        const notesHtml = () => {
            const warn = (text) => '<p class="warn-text">' + escapeHtml(text) + '</p>';
            let html = '';
            const raw = data.names.filter((n) => !n.es).map((n) => '«' + n.source + '»');
            if (raw.length && data.text) html += warn(t('crUntranslated', { names: raw.join(', ') }));
            if (data.missing.length) {
                const lines = data.missing.slice(0, 3).map((m) => t('crNoHours', {
                    date: fmtDateHuman(m.date), people: peopleCount(m.people) }));
                if (data.missing.length > 3) lines.push(t('crMoreDays', { n: data.missing.length - 3 }));
                lines.push(t('crNotIncluded'));
                html += warn(lines.join(' '));
            }
            if (data.text.length > CR_LINK_MAX) html += warn(t('crTooLong'));
            else if (data.text.length > CR_MESSAGE) html += warn(t('crLong'));
            return html;
        };

        const render = () => {
            renderNames();
            el('crNotes').innerHTML = data ? notesHtml() : '';
            el('crResult').innerHTML = !data ? '' : !data.text
                ? '<p class="screen-message">' + escapeHtml(t('crEmpty')) + '</p>'
                : '<p class="form-label">' + escapeHtml(t('crWhat')) + '</p>' +
                  '<div class="card cr-text" data-testid="cr-text" lang="es" tabindex="0">' +
                  escapeHtml(data.text) + '</div>' +
                  '<p class="muted">' + escapeHtml(t('crTotal', { hours: fmtHoursUnit(data.total_hours) })) + '</p>';
        };

        // Ответ на прежние даты или на прежнее название отбрасывается.
        const load = async () => {
            const my = ++seq;
            loading = true;
            lock();
            await saving;
            if (my !== seq || !sheet.isConnected) return;
            try {
                const fresh = await api.repClientEs(client.id, dates[0], dates[1]);
                if (my !== seq || !sheet.isConnected) return;
                data = fresh;
            } catch (err) {
                if (my !== seq || !sheet.isConnected) return;
                data = null;
                showErr(err.message);
            }
            loading = false;
            render();
            lock();
        };

        // Сохранённое поле снова следует за сервером: очищенное получает подсказку обратно.
        const saveName = (source, es) => {
            showErr('');
            saving = saving.then(() => api.saveEsName(source, es))
                .then(() => {
                    const row = inputs.get(source);
                    const input = row && row.querySelector('input');
                    if (input && input.value.trim() === es) input.value = input.dataset.was = es;
                })
                .catch((err) => { if (sheet.isConnected) showErr(err.message); });
            load();
        };

        // Подсказку, с которой отчёт ушёл, запоминаем: второй раз о ней не спрашивают.
        const rememberSuggested = (sent) => {
            sent.names.filter((n) => !n.saved && n.es).forEach((n) => {
                n.saved = true;
                saving = saving.then(() => api.saveEsName(n.source, n.es, true)).catch(() => {});
            });
        };

        const setDates = (key) => {
            period = key;
            if (key !== 'custom') dates = ranges[key].slice();
            el('crStart').value = dates[0];
            el('crEnd').value = dates[1];
            showErr('');
            renderPeriods();
        };

        el('crPeriods').addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-cr-period]');
            if (!chip) return;
            setDates(chip.getAttribute('data-cr-period'));
            load();
        });
        ['crStart', 'crEnd'].forEach((id) => el(id).addEventListener('change', () => {
            if (!el('crStart').value || !el('crEnd').value) return;
            dates = [el('crStart').value, el('crEnd').value];
            showErr('');
            load();
        }));
        el('crEditNames').addEventListener('click', () => { editAll = true; renderNames(); });

        // Ссылка открывается сразу по нажатию: текст уже здесь.
        el('crTg').addEventListener('click', () => {
            const cut = data.text.indexOf('\n'); // ссылке Telegram нужен непустой url: это первая строка
            openExternal('https://t.me/share/url?url=' + encodeURIComponent(data.text.slice(0, cut)) +
                '&text=' + encodeURIComponent(data.text.slice(cut + 1)), true);
            rememberSuggested(data);
        });
        el('crWa').addEventListener('click', () => {
            openExternal('https://wa.me/?text=' + encodeURIComponent(data.text), false);
            rememberSuggested(data);
        });
        el('crPdf').addEventListener('click', async () => {
            sending = true;
            showErr('');
            lock();
            const sent = data; // пока файл уходит, на экране могут выбрать другие даты
            try {
                await api.sendClientPdf(client.id, { start: dates[0], end: dates[1], seen: sent.seen });
                toast(t('crPdfSent'), 'success');
                if (sheet.isConnected) rememberSuggested(sent);
            } catch (err) {
                if (sheet.isConnected) {
                    showErr(err.message);
                    if (err.status === 409) load(); // часы изменились: показываем новый текст
                }
            }
            sending = false;
            if (sheet.isConnected) lock();
        });

        api.weekStart().then((week) => {
            if (!sheet.isConnected) return;
            ranges = crRanges(week);
            if (o.start && o.end) {
                dates = [o.start, o.end];
                period = Object.keys(ranges).find((k) => ranges[k][0] === o.start && ranges[k][1] === o.end) ||
                    'custom';
            }
            setDates(period);
            load();
        }).catch((err) => {
            if (!sheet.isConnected) return;
            el('crResult').innerHTML = '';
            showErr(err.message);
        });
    }
