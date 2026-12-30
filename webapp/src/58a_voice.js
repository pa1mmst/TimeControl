    /* ========================================================
     * 16a. ГОЛОСОВОЕ «КАК ПРОЕХАТЬ» (доска #55): руководитель записывает в карточке поля,
     *      работник слушает на «Сегодня». Отдельная часть: если на телефонах не заработает,
     *      убирается вместе с app/routers/voice.py, пометка текстом остаётся.
     *      Телефон пишет в своём формате (Android и iPhone — в разных), а на сервер уходит
     *      WAV: его играют оба.
     * ======================================================== */
    const VOICE_MAX_S = 90; // то же число в app/services/voice.py
    const VOICE_RATE = 12000; // для речи хватает, минута — 1,4 МБ
    const voiceUrls = {}; // 'поле:rev' -> blob:, чтобы не качать дважды
    let voiceCard = null; // открытая карточка заказчика: {client, box, reload}
    // Начатая запись: {locId, name, phase: asking | recording | saving | held, recorder, stream,
    // chunks, started, stopped, timer, wav, saving, error}. held — записано, но не на сервере:
    // не отправилось или карточку закрыли во время записи.
    let voiceRec = null;
    let voiceNote = null; // {locId, text} — что не получилось

    function voiceClock(seconds) {
        return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
    }

    // Кнопка «слушать», а после загрузки — плеер телефона.
    function voicePlayHtml(locId, voice, label) {
        const url = voiceUrls[locId + ':' + voice.rev];
        if (url) return '<audio class="voice__audio" controls preload="metadata" src="' + url + '"></audio>';
        return '<button type="button" class="btn btn--outline btn--block voice__play" data-action="voice-play" data-id="' +
            locId + '" data-rev="' + voice.rev + '">' + escapeHtml(label) + ' · ' +
            voiceClock(voice.seconds) + '</button>';
    }

    // Часть карточки поля у руководителя.
    function voiceHtml(loc) {
        const button = (action, cls, label) => '<button type="button" class="btn ' + cls +
            '" data-action="' + action + '" data-id="' + loc.id + '">' + escapeHtml(label) + '</button>';
        const note = voiceNote && voiceNote.locId === loc.id
            ? '<p class="form-error">' + escapeHtml(voiceNote.text) + '</p>' : '';
        const r = voiceRec && voiceRec.locId === loc.id ? voiceRec : null;
        let html;
        if (r && r.phase === 'asking') {
            html = '<p class="voice__status">' + escapeHtml(t('voiceAllow')) + '</p>' +
                button('voice-cancel', 'btn--outline btn--block', t('voiceCancel'));
        } else if (r && r.phase === 'recording') {
            html = '<p class="voice__status voice__status--on">' + escapeHtml(t('voiceRecording')) +
                ' <span data-voice-time>' + voiceClock((Date.now() - r.started) / 1000) + '</span></p>' +
                button('voice-stop', 'btn--primary btn--block', t('voiceStop')) +
                button('voice-cancel', 'btn--outline btn--block', t('voiceCancel'));
        } else if (r && r.phase === 'saving') {
            html = '<p class="voice__status">' + escapeHtml(t('voiceSaving')) + '</p>';
        } else if (r) { // записано, но не сохранено: запись не пропадает
            html = '<p class="form-error">' + escapeHtml(r.error) + '</p>' +
                button('voice-retry', 'btn--primary btn--block', t('voiceRetry')) +
                button('voice-cancel', 'btn--outline btn--block', t('voiceCancel'));
        } else if (loc.voice) {
            html = '<span class="form-label">' + escapeHtml(t('voiceLabel')) + '</span>' +
                voicePlayHtml(loc.id, loc.voice, t('voiceListen')) +
                '<div class="loc__actions">' + button('voice-rec', 'btn-small', t('voiceAgain')) +
                button('voice-del', 'btn-small', t('voiceDelete')) + '</div>';
        } else {
            html = button('voice-rec', 'btn--outline btn--block', t('voiceRecord'));
        }
        return '<div class="voice" data-voice="' + loc.id + '">' + html + note + '</div>';
    }

    // Новая карточка заказчика: старые сообщения об ошибке к ней не относятся.
    function voiceBind(card) {
        voiceCard = card;
        voiceNote = null;
    }

    function voiceShown() { return !!voiceCard && voiceCard.box.isConnected; }

    function voiceLoc(locId) {
        return voiceShown() ? (voiceCard.client.locations || []).find((l) => l.id === locId) : null;
    }

    // Все известные копии поля: ответ приходит и тогда, когда карточку уже закрыли, а
    // открытая заново берёт данные из списка заказчиков.
    function voiceCopies(locId) {
        const clients = (state.clients || []).concat(voiceCard ? [voiceCard.client] : []);
        return clients.flatMap((c) => c.locations || []).filter((l) => l.id === locId);
    }

    function voiceSet(locId, voice) {
        voiceCopies(locId).forEach((l) => { l.voice = voice; });
    }

    // Перерисовывает только голосовое этого поля: набранную пометку и чужой плеер не трогает.
    // Рисует в открытой сейчас карточке — её могли закрыть и открыть заново.
    function voiceRender(locId) {
        const loc = voiceLoc(locId);
        const el = loc && voiceCard.box.querySelector('[data-voice="' + locId + '"]');
        if (el) el.outerHTML = voiceHtml(loc);
    }

    function voiceFail(locId, text) {
        voiceNote = { locId: locId, text: text };
        voiceRender(locId);
    }

    // Микрофон отпускается всегда: иначе телефон показывает, что его всё ещё слушают.
    function voiceRelease(r) {
        clearInterval(r.timer);
        if (r.stream) r.stream.getTracks().forEach((track) => track.stop());
    }

    function voiceCancel() {
        const r = voiceRec;
        if (!r) return;
        voiceRec = null;
        if (r.recorder && r.recorder.state !== 'inactive') r.recorder.stop();
        voiceRelease(r);
        voiceRender(r.locId);
    }

    async function voiceStart(locId) {
        const loc = voiceLoc(locId);
        if (!loc) return;
        // Поле неотправленной записи удалили с другого телефона — сохранять её некуда
        if (voiceRec && voiceRec.phase === 'held' &&
            !(state.clients || []).some((c) => (c.locations || []).some((l) => l.id === voiceRec.locId))) {
            voiceRec = null;
        }
        // Идущая запись другого поля сначала сохраняется; неотправленную решает человек
        if (voiceRec && voiceRec.phase === 'held') {
            toast(t('voiceUnsaved', { name: voiceRec.name }), 'error');
            return;
        }
        if (voiceRec && voiceRec.phase === 'saving' && !voiceLoc(voiceRec.locId)) {
            toast(t('voiceSaving'));
            return;
        }
        if (voiceRec && !(await voiceFinish())) return;
        if (voiceRec || !voiceLoc(locId)) return;
        voiceNote = null;
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) {
            voiceFail(locId, t('voiceUnsupported'));
            return;
        }
        const r = { locId: locId, name: loc.name, phase: 'asking', chunks: [] };
        voiceRec = r;
        // Карточку закрыли или ушли с экрана — микрофон отпускаем
        r.timer = setInterval(() => voiceTick(r), 300);
        voiceRender(locId);
        try {
            r.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
            if (voiceRec !== r) return;
            voiceRec = null;
            voiceRelease(r);
            voiceFail(locId, t('voiceNoMic'));
            return;
        }
        if (voiceRec !== r) { voiceRelease(r); return; } // пока спрашивали, отменили
        try {
            r.recorder = new MediaRecorder(r.stream);
            r.stopped = new Promise((resolve) => { r.recorder.onstop = resolve; });
            r.recorder.ondataavailable = (ev) => { if (ev.data.size) r.chunks.push(ev.data); };
            r.recorder.start();
        } catch (err) {
            voiceRec = null;
            voiceRelease(r);
            voiceFail(locId, t('voiceUnsupported'));
            return;
        }
        r.started = Date.now();
        r.phase = 'recording';
        voiceRender(locId);
    }

    function voiceTick(r) {
        if (voiceRec !== r) { clearInterval(r.timer); return; }
        const gone = !voiceLoc(r.locId); // карточку закрыли или открыли другую
        if (r.phase === 'asking' && gone) { voiceCancel(); return; }
        if (r.phase !== 'recording') return;
        // Карточку закрыли во время записи (или задели фон): сами не сохраняем — прежнее
        // голосовое не заменяется без «Сохранить», — но и не выбрасываем.
        if (gone) { voiceHold(r); return; }
        const seconds = (Date.now() - r.started) / 1000;
        const time = voiceCard.box.querySelector('[data-voice-time]');
        if (time) time.textContent = voiceClock(seconds);
        // время вышло, или телефон сам остановил запись (например, позвонили)
        if (seconds >= VOICE_MAX_S || r.recorder.state === 'inactive') voiceFinish();
    }

    // WAV моно 16 бит из того, что записал телефон.
    async function voiceWav(blob, maxRate, maxSeconds) {
        const Context = window.AudioContext || window.webkitAudioContext;
        const context = new Context();
        let audio;
        try {
            const bytes = await blob.arrayBuffer();
            audio = await new Promise((resolve, reject) => context.decodeAudioData(bytes, resolve, reject));
        } finally {
            context.close();
        }
        const input = audio.getChannelData(0);
        const rate = Math.min(maxRate, audio.sampleRate);
        const step = audio.sampleRate / rate;
        const length = Math.min(Math.floor(input.length / step), maxSeconds * rate);
        const view = new DataView(new ArrayBuffer(44 + length * 2));
        const word = (at, text) => {
            for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
        };
        word(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); word(8, 'WAVE');
        word(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
        view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        word(36, 'data'); view.setUint32(40, length * 2, true);
        for (let i = 0; i < length; i++) {
            const from = Math.floor(i * step);
            const to = Math.max(from + 1, Math.floor((i + 1) * step));
            let sum = 0;
            for (let j = from; j < to; j++) sum += input[j];
            view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 0x7fff, true);
        }
        return { blob: new Blob([view], { type: 'audio/wav' }), seconds: length / rate };
    }

    // Остановить запись, отпустить микрофон и получить WAV. false — записи не вышло.
    async function voiceTake(r) {
        if (r.wav) return true;
        if (r.recorder.state !== 'inactive') r.recorder.stop();
        await r.stopped;
        voiceRelease(r);
        let wav = null;
        try {
            wav = await voiceWav(new Blob(r.chunks, { type: r.recorder.mimeType }), VOICE_RATE, VOICE_MAX_S);
        } catch (err) { /* телефон не смог прочитать свою же запись */ }
        if (voiceRec !== r) return false;
        if (!wav || wav.seconds < 1) {
            voiceRec = null;
            const text = wav ? t('voiceShort') : t('voiceUnsupported');
            if (voiceShown()) voiceFail(r.locId, text);
            else toast(text, 'error');
            return false;
        }
        r.wav = wav.blob;
        return true;
    }

    // Записано, но не на сервере: ждёт «Сохранить» или «Отменить» в карточке поля.
    function voiceKeep(r, text) {
        r.phase = 'held';
        r.error = text;
        if (voiceShown()) voiceRender(r.locId);
        if (!voiceLoc(r.locId)) toast(t('voiceUnsaved', { name: r.name }), 'error');
    }

    function voiceHold(r) {
        r.phase = 'saving';
        r.saving = voiceTake(r).then((ok) => {
            if (ok) voiceKeep(r, t('voiceNotSaved'));
            return false;
        });
    }

    // Остановить и сохранить начатое (так же делают «Сохранить», карта и другая запись).
    // true — сохранено или сохранять нечего.
    function voiceFinish() {
        const r = voiceRec;
        if (!r) return Promise.resolve(true);
        // отправляемое и неотправленное из другой карточки эту не держат
        if ((r.phase === 'saving' || r.phase === 'held') && !voiceLoc(r.locId)) return Promise.resolve(true);
        // неотправленную у свёрнутого поля кнопки других полей сами не отправляют (доска #64)
        if (r.phase === 'held' && !voiceCard.box.querySelector('[data-voice="' + r.locId + '"]')) {
            return Promise.resolve(true);
        }
        if (r.phase === 'saving') return r.saving;
        if (r.phase === 'asking') { voiceCancel(); return Promise.resolve(true); }
        r.phase = 'saving';
        r.saving = voiceSend(r);
        voiceRender(r.locId);
        return r.saving;
    }

    async function voiceSend(r) {
        if (!(await voiceTake(r))) return false;
        let saved;
        try {
            saved = await api.saveVoice(r.locId, r.wav);
        } catch (err) {
            if (voiceRec !== r) return false;
            if (err.status !== 404) { voiceKeep(r, err.message); return false; }
            voiceRec = null; // поле удалили: отправлять некуда
            voiceRender(r.locId);
            toast(err.message, 'error');
            return false;
        }
        if (voiceRec === r) voiceRec = null;
        voiceUrls[r.locId + ':' + saved.rev] = URL.createObjectURL(r.wav);
        voiceSet(r.locId, saved);
        toast(t('voiceSaved'), 'success');
        voiceRender(r.locId);
        return true;
    }

    async function voiceDelete(button, locId) {
        const loc = voiceLoc(locId);
        if (!loc || !loc.voice) return;
        const rev = loc.voice.rev; // удаляем ту запись, которую человек видел
        if (!(await askConfirm(t('voiceDeleteConfirm')))) return;
        voiceNote = null;
        button.disabled = true;
        try {
            await api.deleteVoice(locId, rev);
        } catch (err) {
            voiceNote = { locId: locId, text: err.message };
            // записали новое или ответ потерян — показываем то, что на сервере
            if (voiceShown()) voiceCard.reload().catch(() => voiceRender(locId));
            return;
        }
        toast(t('voiceDeleted'), 'success');
        voiceSet(locId, null);
        voiceRender(locId);
    }

    // Пустой звук на 0,1 с. iPhone даёт плееру играть, только если его запустили прямо из
    // нажатия, а запись к этому времени ещё не скачана.
    function voiceSilence() {
        const view = new DataView(new ArrayBuffer(44 + 1600));
        [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']].forEach(([at, text]) => {
            for (let i = 0; i < 4; i++) view.setUint8(at + i, text.charCodeAt(i));
        });
        view.setUint32(4, 36 + 1600, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
        view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, 1600, true);
        return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
    }

    function voiceStartPlayer(player) {
        const started = player.play();
        if (started) started.catch(() => {}); // не дал играть сам — плеер уже на экране
    }

    async function voicePlay(button) {
        const locId = parseInt(button.getAttribute('data-id'), 10);
        const key = locId + ':' + button.getAttribute('data-rev');
        button.disabled = true;
        const player = document.createElement('audio');
        player.className = 'voice__audio';
        player.controls = true;
        if (!voiceUrls[key]) {
            const silence = voiceSilence();
            player.src = silence;
            voiceStartPlayer(player);
            try {
                const sound = await api.getVoice(locId);
                voiceUrls[key] = URL.createObjectURL(sound);
            } catch (err) {
                button.disabled = false;
                toast(err.message, 'error');
                return;
            } finally {
                URL.revokeObjectURL(silence);
            }
        }
        if (!button.isConnected) return;
        player.src = voiceUrls[key];
        button.replaceWith(player);
        voiceStartPlayer(player);
    }

    function onVoiceAction(action, button) {
        const locId = parseInt(button.getAttribute('data-id'), 10);
        if (action === 'voice-play') voicePlay(button);
        else if (action === 'voice-rec') voiceStart(locId);
        else if (action === 'voice-stop' || action === 'voice-retry') voiceFinish();
        else if (action === 'voice-cancel') voiceCancel();
        else if (action === 'voice-del') voiceDelete(button, locId);
    }
