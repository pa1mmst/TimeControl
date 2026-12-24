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
    let voiceCard = null; // открытая карточка заказчика: {client, box, render, reload}
    // Идущая запись: {locId, card, phase: asking | recording | saving | failed, recorder,
    // stream, chunks, started, stopped, timer, wav, saving, error}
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
        } else if (r) { // не отправилось: запись не пропадает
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
        return '<div class="voice">' + html + note + '</div>';
    }

    function voiceRender(card) {
        if (card.box.isConnected) card.render();
    }

    function voiceFail(locId, card, text) {
        voiceNote = { locId: locId, text: text };
        voiceRender(card);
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
        voiceRender(r.card);
    }

    async function voiceStart(locId) {
        const card = voiceCard;
        if (!card) return;
        // Запись другого поля сначала сохраняется
        if (voiceRec && !(await voiceFinish())) return;
        if (voiceRec || !card.box.isConnected) return;
        voiceNote = null;
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) {
            voiceFail(locId, card, t('voiceUnsupported'));
            return;
        }
        const r = { locId: locId, card: card, phase: 'asking', chunks: [] };
        voiceRec = r;
        // Шторку закрыли или ушли с экрана — запись бросаем и микрофон отпускаем
        r.timer = setInterval(() => voiceTick(r), 300);
        voiceRender(card);
        try {
            r.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
            if (voiceRec !== r) return;
            voiceRec = null;
            voiceRelease(r);
            voiceFail(locId, card, t('voiceNoMic'));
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
            voiceFail(locId, card, t('voiceUnsupported'));
            return;
        }
        r.started = Date.now();
        r.phase = 'recording';
        voiceRender(card);
    }

    function voiceTick(r) {
        if (voiceRec !== r) { clearInterval(r.timer); return; }
        if (r.phase !== 'saving' && !r.card.box.isConnected) { voiceCancel(); return; }
        if (r.phase !== 'recording') return;
        const seconds = (Date.now() - r.started) / 1000;
        const time = r.card.box.querySelector('[data-voice-time]');
        if (time) time.textContent = voiceClock(seconds);
        // время вышло, или телефон сам остановил запись (например, позвонили)
        if (seconds >= VOICE_MAX_S || r.recorder.state === 'inactive') voiceFinish();
    }

    // WAV моно 16 бит из того, что записал телефон.
    async function voiceWav(blob) {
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
        const rate = Math.min(VOICE_RATE, audio.sampleRate);
        const step = audio.sampleRate / rate;
        const length = Math.min(Math.floor(input.length / step), VOICE_MAX_S * rate);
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

    // Остановить и сохранить начатое (так же делают «Сохранить», карта и другая запись).
    // true — сохранено или сохранять нечего.
    function voiceFinish() {
        const r = voiceRec;
        if (!r) return Promise.resolve(true);
        if (r.phase === 'saving') return r.saving;
        if (r.phase === 'asking') { voiceCancel(); return Promise.resolve(true); }
        r.phase = 'saving';
        voiceRender(r.card);
        r.saving = voiceSend(r);
        return r.saving;
    }

    async function voiceSend(r) {
        if (!r.wav) {
            if (r.recorder.state !== 'inactive') r.recorder.stop();
            await r.stopped;
            voiceRelease(r);
            let wav = null;
            try {
                wav = await voiceWav(new Blob(r.chunks, { type: r.recorder.mimeType }));
            } catch (err) { /* телефон не смог прочитать свою же запись */ }
            if (voiceRec !== r) return true;
            if (!wav || wav.seconds < 1) {
                voiceRec = null;
                voiceFail(r.locId, r.card, wav ? t('voiceShort') : t('voiceUnsupported'));
                return false;
            }
            r.wav = wav.blob;
        }
        let saved;
        try {
            saved = await api.saveVoice(r.locId, r.wav);
        } catch (err) {
            if (voiceRec !== r) return false;
            if (!r.card.box.isConnected) { // шторку уже закрыли — сказать всё равно надо
                voiceRec = null;
                toast(t('voiceLost'), 'error');
                return false;
            }
            r.phase = 'failed';
            r.error = err.message;
            clearInterval(r.timer);
            r.timer = setInterval(() => voiceTick(r), 300);
            voiceRender(r.card);
            return false;
        }
        if (voiceRec === r) voiceRec = null;
        voiceUrls[r.locId + ':' + saved.rev] = URL.createObjectURL(r.wav);
        const loc = (r.card.client.locations || []).find((l) => l.id === r.locId);
        if (loc) loc.voice = saved;
        toast(t('voiceSaved'), 'success');
        voiceRender(r.card);
        return true;
    }

    async function voiceDelete(locId) {
        const card = voiceCard;
        const loc = card && (card.client.locations || []).find((l) => l.id === locId);
        if (!loc || !loc.voice) return;
        const rev = loc.voice.rev; // удаляем ту запись, которую человек видел
        if (!(await askConfirm(t('voiceDeleteConfirm')))) return;
        voiceNote = null;
        try {
            await api.deleteVoice(locId, rev);
            toast(t('voiceDeleted'), 'success');
        } catch (err) {
            voiceNote = { locId: locId, text: err.message };
        }
        if (card.box.isConnected) card.reload().catch(() => {});
    }

    async function voicePlay(button) {
        const locId = parseInt(button.getAttribute('data-id'), 10);
        const key = locId + ':' + button.getAttribute('data-rev');
        button.disabled = true;
        try {
            if (!voiceUrls[key]) voiceUrls[key] = URL.createObjectURL(await api.getVoice(locId));
        } catch (err) {
            button.disabled = false;
            toast(err.message, 'error');
            return;
        }
        if (!button.isConnected) return;
        const player = document.createElement('audio');
        player.className = 'voice__audio';
        player.controls = true;
        player.src = voiceUrls[key];
        button.replaceWith(player);
        // Телефон может не дать играть без второго нажатия — плеер уже на экране.
        const started = player.play();
        if (started) started.catch(() => {});
    }

    function onVoiceAction(action, button) {
        const locId = parseInt(button.getAttribute('data-id'), 10);
        if (action === 'voice-play') voicePlay(button);
        else if (action === 'voice-rec') voiceStart(locId);
        else if (action === 'voice-stop' || action === 'voice-retry') voiceFinish();
        else if (action === 'voice-cancel') voiceCancel();
        else if (action === 'voice-del') voiceDelete(locId);
    }
