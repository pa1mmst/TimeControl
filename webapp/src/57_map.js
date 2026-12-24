    /* ========================================================
     * 15. МЕСТО ПОЛЯ (руководитель, доска #55): снимок с воздуха на весь экран.
     *     Нажали — точка стоит; место и культуру подставляют Catastro и SIGPAC через
     *     наш сервер. «Я сейчас здесь» и «№ по кадастру» — маленькими кнопками тут же.
     *     Слой лежит поверх шторки заказчика: набранное в ней не пропадает.
     * ======================================================== */
    const MAP_TILES = 'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
        '&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible' +
        '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg';
    // Источники по их условиям (CC BY 4.0) — на самой карте.
    const MAP_CREDIT = 'PNOA © IGN, CC BY 4.0 scne.es · SIGPAC (FEGA) · D.G. del Catastro';
    const MAP_START = [39.15, -0.44]; // Ла-Рибера: отсюда ведут, пока ни у одного поля нет точки
    const MAP_TAP_ZOOM = 15;          // дальше нажатие только приближает: точка была бы наугад
    const MAX_ACCURACY_M = 50;
    const LEAFLET = '/app/static/vendor/leaflet/';

    let fieldMap = null; // открытая карта, см. openFieldMap
    let leafletLoading = null;

    function loadLeaflet() {
        if (window.L) return Promise.resolve();
        if (!leafletLoading) {
            leafletLoading = new Promise((resolve, reject) => {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = LEAFLET + 'leaflet.css?v=1.9.4';
                const script = document.createElement('script');
                script.src = LEAFLET + 'leaflet.js?v=1.9.4';
                script.onload = () => resolve();
                script.onerror = () => { leafletLoading = null; script.remove(); reject(new Error()); };
                document.head.appendChild(css);
                document.head.appendChild(script);
            });
        }
        return leafletLoading;
    }

    function cropName(key) {
        if (!key) return '';
        const name = t('crop.' + key);
        return name === 'crop.' + key ? '' : name;
    }

    // «Pla de Corbera, Alzira (Valencia) · цитрусовые»
    function autoPlace(loc) {
        return [loc.place, cropName(loc.crop)].filter(Boolean).join(' · ');
    }

    function hasPoint(loc) {
        return loc.lat !== null && loc.lat !== undefined && loc.lon !== null && loc.lon !== undefined;
    }

    // client — заказчик из state.clients, loc — его поле; onSaved — после сохранения.
    function openFieldMap(client, loc, onSaved) {
        closeFieldMap();
        const root = $('#mapRoot');
        const m = {
            clientId: client.id, locId: loc.id, onSaved: onSaved,
            point: hasPoint(loc) ? { lat: loc.lat, lon: loc.lon } : null,
            moved: false,
            place: loc.place || null, crop: loc.crop || null,
            manual: loc.address || '', savedText: loc.address || '',
            keepManual: false, seq: 0, timer: null, pending: false, saving: false,
            unresolved: false, // точку поставили, а ответа баз о ней ещё нет
            checkPin: false,   // телефон не сообщил точность
            searching: 0,      // seq идущего поиска по номеру
            searchError: '',   // чем кончился поиск: не теряется за ответом о нажатой точке
            map: null, marker: null
        };
        fieldMap = m;
        root.innerHTML =
            '<div class="fmap" role="dialog" aria-modal="true">' +
            '<div class="fmap__head"><span class="fmap__title">' + escapeHtml(loc.name) + '</span>' +
            '<button type="button" class="btn btn-small" data-map="close">' + escapeHtml(t('close')) + '</button></div>' +
            '<div class="fmap__stage"><div class="fmap__map" id="fmapMap"></div>' +
            '<button type="button" class="fmap__tool fmap__tool--left" data-map="here">' +
            escapeHtml(t('mapHere')) + '</button>' +
            '<button type="button" class="fmap__tool fmap__tool--right" data-map="number">' +
            escapeHtml(t('mapByNumber')) + '</button></div>' +
            '<div class="fmap__bottom">' +
            '<p class="fmap__msg" id="fmapMsg" role="status">' + escapeHtml(t('mapHint')) + '</p>' +
            '<div id="fmapMain">' +
            '<textarea id="fmapText" rows="2" maxlength="1000" placeholder="' + escapeHtml(t('mapTextPh')) + '"></textarea>' +
            '<button type="button" class="btn btn--primary btn--block" id="fmapSave" data-map="save">' +
            escapeHtml(t('save')) + '</button></div>' +
            '<form id="fmapNumber" class="form" hidden></form>' +
            '</div></div>';
        const text = root.querySelector('#fmapText');
        text.addEventListener('input', () => {
            const value = text.value;
            m.manual = value.trim() === autoPlace(m) ? '' : value;
        });
        root.querySelector('.fmap').addEventListener('click', onMapAction);
        root.querySelector('#fmapNumber').addEventListener('submit', findByNumber);
        mapText();
        // Свайп вниз не должен закрывать приложение, пока двигают карту
        if (tg && typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes();
        navSync();
        startMap(m, client);
    }

    function closeFieldMap() {
        const m = fieldMap;
        if (!m) return;
        fieldMap = null;
        clearTimeout(m.timer);
        if (m.map) m.map.remove();
        $('#mapRoot').innerHTML = '';
        if (tg && typeof tg.enableVerticalSwipes === 'function') tg.enableVerticalSwipes();
        navSync();
    }

    // «Закрыть», «назад» Telegram и Escape: несохранённое не теряется молча.
    async function askCloseFieldMap() {
        const m = fieldMap;
        if (!m) return;
        const changed = m.moved || m.manual.trim() !== m.savedText;
        if (changed && !(await askConfirm(t('closeUnsaved')))) return;
        if (fieldMap === m) closeFieldMap();
    }

    async function startMap(m, client) {
        try {
            await loadLeaflet();
        } catch (err) {
            if (fieldMap === m) mapMessage(t('mapLoadFailed'));
            return;
        }
        if (fieldMap !== m) return;
        const L = window.L;
        // Начинаем у точки поля, соседнего поля или любого другого: хозяйства рядом
        const near = (client.locations || []).find(hasPoint) ||
            (state.clients || []).reduce((found, c) => found || (c.locations || []).find(hasPoint), null);
        const map = L.map('fmapMap', { zoomControl: false });
        L.control.zoom({ position: 'bottomleft' }).addTo(map);
        map.attributionControl.setPrefix(false);
        L.tileLayer(MAP_TILES, { maxZoom: 20, maxNativeZoom: 19, attribution: MAP_CREDIT }).addTo(map);
        if (m.point) map.setView([m.point.lat, m.point.lon], 18);
        else if (near) map.setView([near.lat, near.lon], MAP_TAP_ZOOM);
        else map.setView(MAP_START, 13);
        m.map = map;
        if (m.point) drawPin(m);
        map.on('click', (ev) => {
            const at = ev.latlng.wrap();
            if (map.getZoom() < MAP_TAP_ZOOM) {
                map.setView(at, MAP_TAP_ZOOM + 1);
                mapMessage(t('mapZoomHint'));
                return;
            }
            setPoint(at.lat, at.lng);
        });
    }

    function drawPin(m) {
        const L = window.L;
        if (!m.map || !m.point) return;
        const at = [m.point.lat, m.point.lon];
        if (m.marker) { m.marker.setLatLng(at); return; }
        m.marker = L.marker(at, {
            draggable: true,
            icon: L.divIcon({
                className: 'fmap-pin', iconSize: [34, 44], iconAnchor: [17, 43],
                html: '<svg viewBox="0 0 34 44" aria-hidden="true"><path d="M17 43S2 27.5 2 17a15 15 0 0 1 30 0c0 10.5-15 26-15 26z" ' +
                    'fill="#C81E1E" stroke="#fff" stroke-width="3"/><circle cx="17" cy="17" r="5.5" fill="#fff"/></svg>'
            })
        }).addTo(m.map);
        m.marker.on('dragend', () => {
            const at = m.marker.getLatLng().wrap();
            // Точку подвинули ко въезду: описание поля остаётся. Спрашиваем базы, только
            // если описания ещё нет.
            setPoint(at.lat, at.lng, { keep: !!(m.place || m.crop) && !m.pending });
        });
    }

    function setPoint(lat, lon, opts) {
        const m = fieldMap;
        if (!m) return;
        m.point = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
        m.moved = true;
        drawPin(m);
        m.checkPin = false;
        m.searchError = '';
        mapText();
        if (opts && opts.keep) { mapMessage(''); return; }
        m.place = null;
        m.crop = null;
        m.unresolved = true;
        lookUp();
    }

    function lookUp() {
        const m = fieldMap;
        const seq = ++m.seq;
        clearTimeout(m.timer);
        mapPending(true);
        mapText();
        // Несколько быстрых нажатий — один запрос: Catastro не любит частых
        m.timer = setTimeout(async () => {
            let found = null;
            let failure = '';
            try {
                found = await api.geoPoint(m.point.lat, m.point.lon);
            } catch (err) {
                failure = err.message;
            }
            if (fieldMap !== m || seq !== m.seq) return;
            applyFound(found, failure);
        }, 600);
    }

    async function applyFound(found, failure) {
        const m = fieldMap;
        m.place = (found && found.place) || null;
        m.crop = (found && found.crop) || null;
        m.unresolved = false;
        mapPending(false);
        mapText();
        const empty = !m.place && !m.crop;
        mapMessage([
            m.searchError || failure || (empty ? (found.failed ? t('mapServicesDown') : t('mapNoData')) : ''),
            m.checkPin ? t('mapCheckPin') : ''
        ].filter(Boolean).join(' '));
        // Свой текст руководителя без вопроса не заменяем
        const auto = autoPlace(m);
        const own = m.manual.trim();
        if (!own || !auto || own === auto || m.keepManual) return;
        const seq = m.seq;
        const replace = await askConfirm(t('mapReplaceConfirm', { text: auto }));
        if (fieldMap !== m || seq !== m.seq) return;
        if (replace) m.manual = '';
        else m.keepManual = true;
        mapText();
    }

    function mapText() {
        const box = $('#fmapText');
        if (!box) return;
        box.value = fieldMap.manual || autoPlace(fieldMap);
        // Без точки «Открыть карту» ищет по этому тексту, и он ушёл бы работнику: пишут
        // после того, как точка стоит.
        box.readOnly = !fieldMap.point;
    }

    function mapMessage(text) {
        const el = $('#fmapMsg');
        if (!el) return;
        el.textContent = text;
        el.hidden = !text;
    }

    // Пока ищем, «Сохранить» ждёт: иначе точка сохранится с описанием прежней.
    function mapPending(busy) {
        fieldMap.pending = busy;
        const btn = $('#fmapSave');
        if (btn) btn.disabled = busy;
        if (busy) mapMessage(t('mapSearching'));
    }

    function onMapAction(ev) {
        const btn = ev.target.closest('[data-map]');
        if (!btn || !fieldMap) return;
        const what = btn.getAttribute('data-map');
        if (what === 'close') askCloseFieldMap();
        else if (what === 'save') saveFieldPlace();
        else if (what === 'here') pointHere(btn);
        else if (what === 'number') openNumberForm();
        else if (what === 'number-back') { showNumberForm(false); dropSearch(); }
    }

    async function saveFieldPlace() {
        const m = fieldMap;
        if (!m || m.pending || m.saving) return;
        const body = {};
        // Текст, который не трогали, не отправляем: другой мог его поправить за это время
        if (m.manual.trim() !== m.savedText.trim()) body.address = m.manual.trim() || null;
        if (m.moved) {
            Object.assign(body, { lat: m.point.lat, lon: m.point.lon, place: m.place, crop: m.crop });
        }
        const btn = $('#fmapSave');
        m.saving = true;
        btn.disabled = true;
        try {
            await api.updateLocation(m.clientId, m.locId, body);
        } catch (err) {
            if (fieldMap !== m) return;
            m.saving = false;
            btn.disabled = false;
            mapMessage(err.message);
            return;
        }
        if (fieldMap !== m) return;
        closeFieldMap();
        toast(t('mapSaved'), 'success');
        m.onSaved();
    }

    /* --- «Я сейчас здесь»: Telegram, иначе сам телефон --- */
    function browserLocation() {
        return new Promise((resolve, reject) => {
            if (!navigator.geolocation) { reject(new Error('none')); return; }
            navigator.geolocation.getCurrentPosition(
                (pos) => resolve({
                    lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy
                }),
                (err) => reject(new Error(err.code === 1 ? 'denied' : 'none')),
                { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
        });
    }

    function phoneLocation() {
        const lm = tg && tg.LocationManager;
        if (!lm || typeof tg.isVersionAtLeast !== 'function' || !tg.isVersionAtLeast('8.0')) {
            return browserLocation();
        }
        // Доступ уже не дали — Telegram сам не переспросит, открываем его настройки
        if (lm.isInited && lm.isAccessRequested && !lm.isAccessGranted) {
            lm.openSettings();
            return Promise.reject(new Error('denied'));
        }
        return new Promise((resolve, reject) => {
            let done = false;
            const once = (fn) => (value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                fn(value);
            };
            // Старый клиент может не ответить вовсе — тогда спрашиваем телефон напрямую
            const timer = setTimeout(once(() => browserLocation().then(resolve, reject)), 30000);
            const ask = () => {
                if (!lm.isLocationAvailable) { once(() => browserLocation().then(resolve, reject))(); return; }
                lm.getLocation(once((data) => {
                    if (!data) { reject(new Error('denied')); return; }
                    resolve({ lat: data.latitude, lon: data.longitude, accuracy: data.horizontal_accuracy });
                }));
            };
            if (lm.isInited) ask();
            else lm.init(ask);
        });
    }

    async function pointHere(btn) {
        const m = fieldMap;
        btn.disabled = true;
        showNumberForm(false);
        dropSearch(); // нажали позже, чем «Найти»: идущий поиск по номеру больше не ждём
        mapMessage(t('mapSearching'));
        const seq = m.seq;
        const point = m.point;
        let at = null;
        let failure = '';
        try {
            at = await phoneLocation();
        } catch (err) {
            failure = err.message === 'denied' ? t('mapDenied') : t('mapNoLocation');
        }
        if (fieldMap !== m) return;
        btn.disabled = false;
        // Пока телефон думал, точку выбрали сами: поздний ответ её не переставляет
        if (seq !== m.seq || point !== m.point) return;
        if (!at) { mapMessage(failure); return; }
        if (m.map) m.map.setView([at.lat, at.lon], 18);
        if (at.accuracy > MAX_ACCURACY_M) {
            mapMessage(t('mapInaccurate', { m: Math.round(at.accuracy) }));
            return;
        }
        setPoint(at.lat, at.lon);
        m.checkPin = at.accuracy === null || at.accuracy === undefined;
    }

    /* --- «№ по кадастру»: провинция, муниципалитет, polígono, parcela --- */
    function showNumberForm(show) {
        const form = $('#fmapNumber');
        if (!form) return;
        form.hidden = !show;
        $('#fmapMain').hidden = show;
    }

    function optionList(values, selected) {
        return values.map((v) => '<option value="' + escapeHtml(v) + '"' +
            (v === selected ? ' selected' : '') + '>' + escapeHtml(v) + '</option>').join('');
    }

    async function openNumberForm() {
        const m = fieldMap;
        const form = $('#fmapNumber');
        mapMessage('');
        showNumberForm(true);
        if (form.innerHTML) {
            // список муниципалитетов не загрузился — пробуем ещё раз
            if ($('#fmapTown').disabled) loadTowns($('#fmapProvince').value);
            return;
        }
        const field = (label, control) => '<label class="form-field"><span class="form-label">' +
            escapeHtml(label) + '</span>' + control + '</label>';
        // Polígono и Parcela — названия полей кадастра, на всех языках одни
        form.innerHTML =
            field(t('mapProvince'), '<select id="fmapProvince"></select>') +
            field(t('mapTown'), '<select id="fmapTown"></select>') +
            '<div class="fmap__pair">' +
            field('Polígono', '<input type="text" id="fmapPolygon" inputmode="numeric" autocomplete="off">') +
            field('Parcela', '<input type="text" id="fmapParcel" inputmode="numeric" autocomplete="off">') +
            '</div>' +
            '<button type="submit" class="btn btn--primary btn--block" id="fmapFind">' + escapeHtml(t('mapFind')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-map="number-back">' +
            escapeHtml(t('cancel')) + '</button>';
        const province = form.querySelector('#fmapProvince');
        province.addEventListener('change', () => loadTowns(province.value));
        try {
            const provinces = await api.geoProvinces();
            if (fieldMap !== m) return;
            const chosen = state.geoProvince || 'VALENCIA';
            province.innerHTML = optionList(provinces, chosen);
            await loadTowns(chosen);
        } catch (err) {
            if (fieldMap !== m) return;
            form.innerHTML = ''; // следующее нажатие загрузит заново
            showNumberForm(false);
            mapMessage(err.message);
        }
    }

    async function loadTowns(province) {
        const m = fieldMap;
        const select = $('#fmapTown');
        select.innerHTML = '';
        select.disabled = true;
        try {
            const towns = await api.geoTowns(province);
            if (fieldMap !== m || $('#fmapProvince').value !== province) return;
            select.innerHTML = '<option value=""></option>' + optionList(towns, state.geoTown);
            select.disabled = false;
        } catch (err) {
            if (fieldMap === m) mapMessage(err.message);
        }
    }

    // Идущий поиск по номеру отменили или не нашли: его ответ больше не ждём. Если он
    // перебил вопрос о нажатой точке, спрашиваем о ней заново.
    function dropSearch() {
        const m = fieldMap;
        if (!m.searching || m.searching !== m.seq) return; // поиска нет или его уже перебили
        m.searching = 0;
        m.seq++;
        if (m.unresolved) { lookUp(); return; }
        mapPending(false);
        mapMessage('');
    }

    async function findByNumber(ev) {
        ev.preventDefault();
        const m = fieldMap;
        const province = $('#fmapProvince').value;
        const town = $('#fmapTown').value;
        const polygon = $('#fmapPolygon').value.trim();
        const parcel = $('#fmapParcel').value.trim();
        if (!town || !/^[1-9]\d{0,4}$/.test(polygon) || !/^[1-9]\d{0,4}$/.test(parcel)) {
            mapMessage(t('mapNumberBad'));
            return;
        }
        state.geoProvince = province;
        state.geoTown = town;
        const btn = $('#fmapFind');
        btn.disabled = true;
        const seq = ++m.seq;
        m.searching = seq;
        m.searchError = '';
        clearTimeout(m.timer);
        mapPending(true);
        let found = null;
        let failure = '';
        try {
            found = await api.geoParcel(province, town, polygon, parcel);
        } catch (err) {
            failure = err.message;
        }
        if (fieldMap !== m) return;
        btn.disabled = false;
        if (seq !== m.seq) return; // пока искали, нажали на снимок
        if (!found) {
            dropSearch();
            m.searchError = failure;
            mapMessage(failure);
            return;
        }
        m.searching = 0;
        m.checkPin = false;
        showNumberForm(false);
        m.point = { lat: found.lat, lon: found.lon };
        m.moved = true;
        if (m.map) m.map.setView([found.lat, found.lon], 18);
        drawPin(m);
        await applyFound(found, '');
    }

