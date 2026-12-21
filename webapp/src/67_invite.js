    /* ========================================================
     * 19g. Приглашение по ссылке (доска #24, #28): все способы отправки на
     *      виду — WhatsApp и Telegram крупно, SMS, копия и QR поменьше.
     *      Ссылка сама не пускает: человек ещё подтверждает номер.
     * ======================================================== */
    function openInviteSheet(userId, name) {
        const inv = { userId: userId, name: name, data: null, qrOpen: false };
        state.invite = inv;
        openSheet(
            '<div data-testid="invite-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(t('inviteTitle', { name: name })) + '</div>' +
            '<div id="inviteBody"><p class="screen-message">' + escapeHtml(t('loading')) + '</p></div>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button></div>',
            () => { if (state.invite === inv) state.invite = null; refreshAfterInvite(); });
        return loadInvite(false);
    }

    // Под шторкой — список или карточка: состояние «приглашён» в них уже новое.
    function refreshAfterInvite() {
        if (!$('#screenUserSummary').hidden) refreshUserSummary();
        else if (!$('#screenTeam').hidden) reloadPeople();
    }

    async function loadInvite(renew) {
        const inv = state.invite;
        if (!inv) return false;
        try {
            const data = await api.createInvite(inv.userId, renew);
            if (state.invite !== inv) return false; // шторку уже закрыли
            inv.data = data;
            renderInvite(data);
            return true;
        } catch (err) {
            if (state.invite !== inv) return false;
            if (inv.data) toast(err.message, 'error'); // прежняя ссылка остаётся на экране
            else $('#inviteBody').innerHTML = '<p class="form-error" data-testid="invite-error">' +
                escapeHtml(err.message) + '</p>';
            return false;
        }
    }

    function inviteText(d) { return d.message + '\n' + d.link; }

    function renderInvite(d) {
        const inv = state.invite;
        const btn = (action, cls, label) => '<button type="button" class="btn ' + cls +
            '" data-action="' + action + '">' + escapeHtml(label) + '</button>';
        $('#inviteBody').innerHTML =
            '<p class="invite-hint" data-testid="invite-hint">' +
            escapeHtml(t('inviteHint', { name: inv.name })) + '</p>' +
            btn('invite-whatsapp', 'btn--primary btn--block btn--big', t('inviteWhatsapp')) +
            btn('invite-telegram', 'btn--primary btn--block btn--big', t('inviteTelegram')) +
            '<div class="invite-ways invite-ways--three">' +
            btn('invite-sms', 'btn--ghost', 'SMS') +
            btn('invite-copy', 'btn--ghost', t('inviteCopy')) +
            btn('invite-qr', 'btn--ghost', t('inviteQr')) +
            '</div>' +
            // «Новая ссылка» перерисовывает шторку — открытый QR остаётся открытым
            '<div data-testid="invite-qrbox"' + (inv.qrOpen ? '' : ' hidden') + '>' +
            '<img class="invite-qr" data-testid="invite-qr" alt="QR" src="' + escapeHtml(d.qr) + '">' +
            '<p class="form-hint invite-center">' + escapeHtml(t('inviteScan')) + '</p>' +
            '<p class="invite-link" data-testid="invite-link">' + escapeHtml(d.link) + '</p>' +
            '</div>' +
            '<p class="form-hint">' + escapeHtml(t('inviteUntil', {
                date: fmtDateHuman(d.valid_until), phone: d.phone })) + '</p>' +
            '<div class="invite-ways">' +
            btn('invite-renew', 'btn--ghost', t('inviteRenew')) +
            btn('invite-revoke', 'btn--ghost', t('inviteRevoke')) +
            '</div>';
    }

    // QR и ссылка под ним: показать или спрятать
    function showInviteQr(inv, open) {
        const box = $('#inviteBody [data-testid="invite-qrbox"]');
        inv.qrOpen = open;
        box.hidden = !open;
        if (open) box.scrollIntoView({ block: 'nearest' });
    }

    // Ссылка sms: прямо из окна Telegram на Android, судя по коду клиента, не открывается
    // (на телефоне не проверено), поэтому SMS — через свою страницу в браузере телефона. Номер и текст идут после «#»:
    // эта часть адреса не уходит на сервер и не попадает в журналы.
    function smsPageUrl(d) {
        const to = d.phone_intl ? '+' + d.phone_intl : d.phone.replace(/\D/g, '');
        return location.origin + '/app/static/sms.html#' +
            new URLSearchParams({ to: to, text: inviteText(d), lang: state.lang }).toString();
    }

    function openExternal(url, inTelegram) {
        const open = tg && (inTelegram ? tg.openTelegramLink : tg.openLink);
        if (open) open.call(tg, url);
        else window.open(url, '_blank');
    }

    function shareViaTelegram(d) {
        openExternal('https://t.me/share/url?url=' + encodeURIComponent(d.link) +
            '&text=' + encodeURIComponent(d.message), true);
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (err) { /* нет доступа к буферу — пробуем по-старому */ }
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        area.remove();
        return ok;
    }

    // Кнопки шторки (data-action="invite-…"), разводит 80_events.js
    async function onInviteAction(action) {
        const inv = state.invite;
        const d = inv && inv.data;
        if (!d) return;
        if (action === 'invite-telegram') {
            shareViaTelegram(d);
        } else if (action === 'invite-whatsapp') {
            openExternal('https://wa.me/' + d.phone_intl + '?text=' +
                encodeURIComponent(inviteText(d)), false);
        } else if (action === 'invite-sms') {
            openExternal(smsPageUrl(d), false);
        } else if (action === 'invite-qr') {
            showInviteQr(inv, !inv.qrOpen);
        } else if (action === 'invite-copy') {
            if (await copyText(inviteText(d))) toast(t('inviteCopied'), 'success');
            else if (state.invite === inv) {
                showInviteQr(inv, true); // там же видна ссылка — выделить пальцем
                toast(t('inviteCopyFailed'), 'error');
            }
        } else if (action === 'invite-renew' || action === 'invite-revoke') {
            await replaceInvite(inv, action === 'invite-renew');
        }
    }

    // «Новая ссылка» и «Отменить»: старая перестаёт работать, поэтому спрашиваем.
    async function replaceInvite(inv, renew) {
        if (state.inviteBusy) return;
        state.inviteBusy = true;
        const buttons = document.querySelectorAll(
            '#inviteBody [data-action="invite-renew"], #inviteBody [data-action="invite-revoke"]');
        buttons.forEach((b) => { b.disabled = true; });
        try {
            if (!(await askConfirm(t('inviteKillConfirm'))) || state.invite !== inv) return;
            if (renew) {
                if (await loadInvite(true)) toast(t('inviteRenewed'), 'success');
            } else {
                await api.revokeInvite(inv.userId);
                if (state.invite === inv) closeSheet();
                toast(t('inviteRevoked'), 'success');
            }
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            state.inviteBusy = false;
            buttons.forEach((b) => { b.disabled = false; });
        }
    }

