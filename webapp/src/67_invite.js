    /* ========================================================
     * 19g. Приглашение по ссылке (доска #24): одна кнопка «Отправить»,
     *      остальное (QR, WhatsApp, SMS…) — в «Других способах».
     *      Ссылка сама не пускает: человек ещё подтверждает номер.
     * ======================================================== */
    function openInviteSheet(userId, name) {
        const inv = { userId: userId, data: null };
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
        const btn = (action, cls, label) => '<button type="button" class="btn ' + cls +
            '" data-action="' + action + '">' + escapeHtml(label) + '</button>';
        const to = d.phone_intl ? '+' + d.phone_intl : d.phone.replace(/\D/g, '');
        const sms = 'sms:' + to + '?&body=' + encodeURIComponent(inviteText(d));
        const more = $('#inviteBody .invite-more'); // новая ссылка не сворачивает
        $('#inviteBody').innerHTML =
            btn('invite-share', 'btn--primary btn--block btn--big', t('inviteSend')) +
            '<p class="form-hint">' + escapeHtml(t('inviteUntil', {
                date: fmtDateHuman(d.valid_until), phone: d.phone })) + '</p>' +
            '<details class="invite-more" data-testid="invite-more"' +
            (more && more.open ? ' open' : '') + '>' +
            '<summary>' + escapeHtml(t('inviteMore')) + '</summary>' +
            '<img class="invite-qr" data-testid="invite-qr" alt="QR" src="' + escapeHtml(d.qr) + '">' +
            '<p class="form-hint invite-center">' + escapeHtml(t('inviteScan')) + '</p>' +
            '<div class="invite-ways">' +
            btn('invite-telegram', 'btn--ghost', 'Telegram') +
            btn('invite-whatsapp', 'btn--ghost', 'WhatsApp') +
            '<a class="btn btn--ghost" data-testid="invite-sms" href="' + escapeHtml(sms) + '">SMS</a>' +
            btn('invite-copy', 'btn--ghost', t('inviteCopy')) +
            '</div>' +
            '<p class="invite-link" data-testid="invite-link">' + escapeHtml(d.link) + '</p>' +
            '<div class="invite-ways">' +
            btn('invite-renew', 'btn--ghost', t('inviteRenew')) +
            btn('invite-revoke', 'btn--ghost', t('inviteRevoke')) +
            '</div></details>';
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
        if (action === 'invite-share') {
            if (!navigator.share) { shareViaTelegram(d); return; }
            if (state.inviteSharing) return; // двойное касание: окно уже открыто
            state.inviteSharing = true;
            try {
                await navigator.share({ text: inviteText(d) });
            } catch (err) {
                if (!err || err.name !== 'AbortError') shareViaTelegram(d);
            } finally {
                state.inviteSharing = false;
            }
        } else if (action === 'invite-telegram') {
            shareViaTelegram(d);
        } else if (action === 'invite-whatsapp') {
            openExternal('https://wa.me/' + d.phone_intl + '?text=' +
                encodeURIComponent(inviteText(d)), false);
        } else if (action === 'invite-copy') {
            if (await copyText(inviteText(d))) toast(t('inviteCopied'), 'success');
            else toast(t('inviteCopyFailed'), 'error');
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

