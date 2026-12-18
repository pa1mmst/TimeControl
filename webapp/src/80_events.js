    /* ========================================================
     * 20. Events
     * ======================================================== */
    function bindEvents() {
        if (tg && tg.BackButton) tg.BackButton.onClick(navBack);
        // Нижние вкладки руководителя: Сегодня · Задания · Деньги · Люди
        document.querySelectorAll('.bottom-nav__item[data-nav-target]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const target = btn.getAttribute('data-nav-target');
                if (target === 'tasks') loadTasks();
                else if (target === 'money') loadMoney();
                else if (target === 'manager-dash') loadManagerDash();
                else if (target === 'team') loadTeam();
            });
        });
        // Язык: RU · ES · UK в заголовке «Сегодня» (и на вкладке «Люди»)
        document.querySelectorAll('[data-lang-switch] [data-lang]').forEach((b) => {
            b.addEventListener('click', () => {
                const lang = b.getAttribute('data-lang');
                if (lang !== state.lang) changeLang(lang);
            });
        });

        // Кнопка «Открыть бота» на экране логина (незарегистрированный пользователь)
        const btnRetry = $('#btnRetry');
        if (btnRetry) btnRetry.addEventListener('click', () => { location.reload(); });
        const btnOpenBot = $('#btnOpenBot');
        if (btnOpenBot) {
            btnOpenBot.addEventListener('click', () => {
                const username = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
                const url = 'https://t.me/' + username;
                if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
                else window.open(url, '_blank');
            });
        }

        // Делегированные клики по data-action
        document.addEventListener('click', (ev) => {
            const btn = ev.target.closest('[data-action]');
            if (btn) {
                const action = btn.getAttribute('data-action');
                const id = btn.getAttribute('data-id');
                if (action === 'hint-dismiss') {
                    markHintsSeen(hintRole());
                    document.querySelectorAll('.hints').forEach((el) => el.remove());
                }
                else if (action === 'new-task') openNewTask(false);
                else if (action === 'nav-back') navBack();
                else if (action.indexOf('day-') === 0) onDayAction(action, btn);
                else if (action === 'enter-hours') {
                    if (isManager()) openHoursEntry(parseInt(id, 10));
                    else openWorkerHoursSheet(parseInt(id, 10));
                }
                else if (action === 'open-history') { closeSheet(); loadHistory('week'); }
                else if (action === 'open-money') { closeSheet(); loadMoney(); }
                else if (action === 'open-inventory') { closeSheet(); loadInventoryMine(); }
                else if (action === 'open-reports') { closeSheet(); loadReports(); }
                else if (action === 'pay-advance-open') openAdvanceSheet();
                else if (action === 'mx-enter-hours') openHoursEntry(parseInt(id, 10));
                else if (action === 'mx-finish') finishTaskFromScreen(parseInt(id, 10));
                else if (action === 'finish-task') finishTask(parseInt(id, 10));
                else if (action === 'finish-task-yes') doFinishTask(parseInt(id, 10));
                else if (action === 'edit-task') editTaskSheet(parseInt(id, 10));
                else if (action === 'close-sheet') closeSheet();
                else if (action === 'pay-preview') refreshPayPreview();
                else if (action === 'pay-close') closePayroll();
                else if (action === 'pay-advance') createAdvance();
                else if (action === 'pay-person') openPayPerson(parseInt(btn.getAttribute('data-user'), 10));
                else if (action === 'pay-person-card') {
                    closeSheet();
                    openUserSummary(parseInt(btn.getAttribute('data-user'), 10));
                }
                else if (action === 'assign-item') openAssignSheet(parseInt(id, 10));
                else if (action === 'assign-to') {
                    assignTo(parseInt(btn.getAttribute('data-item'), 10),
                        parseInt(btn.getAttribute('data-user'), 10));
                }
                else if (action === 'return-item') returnItem(parseInt(id, 10));
                else if (action === 'item-writeoff') writeOffItem(parseInt(id, 10));
                else if (action === 'inv-open-person') {
                    openUserSummary(parseInt(btn.getAttribute('data-user'), 10));
                }
                else if (action === 'tw-lang') pickTwLang(btn.getAttribute('data-plang'));
                else if (action === 'person-give-item') {
                    giveItemFromCard(parseInt(btn.getAttribute('data-item'), 10),
                        parseInt(btn.getAttribute('data-user'), 10));
                }
                else if (action.indexOf('person-') === 0) onPersonAction(action, btn);
                return;
            }

            // Тап по ячейке «человек × день» на экране задания
            const mxCell = ev.target.closest('[data-mx-user]');
            if (mxCell && state.matrixTaskId) {
                openHoursEntry(state.matrixTaskId, {
                    date: mxCell.getAttribute('data-mx-date'),
                    userId: parseInt(mxCell.getAttribute('data-mx-user'), 10)
                });
                return;
            }
            // Тап по карточке задания (кроме кнопки внутри; карточки — только у руководителя)
            const taskCard = ev.target.closest('[data-task-id]');
            if (taskCard && !ev.target.closest('[data-action]')) {
                openMatrix(parseInt(taskCard.getAttribute('data-task-id'), 10));
                return;
            }
            // Одно касание по человеку — сразу его карточка (доска #19)
            const userCard = ev.target.closest('[data-user-id]');
            if (userCard) {
                openUserSummary(parseInt(userCard.getAttribute('data-user-id'), 10));
                return;
            }
            // Касание по предмету инвентаря — его шторка «кому выдать»
            const itemCard = ev.target.closest('[data-item-id]');
            if (itemCard) {
                openAssignSheet(parseInt(itemCard.getAttribute('data-item-id'), 10));
                return;
            }
            const clientCard = ev.target.closest('[data-client-id]');
            if (clientCard && !ev.target.closest('[data-action]')) {
                openClientSheet(parseInt(clientCard.getAttribute('data-client-id'), 10));
                return;
            }
        });

        // v4: сегменты истории
        document.querySelectorAll('#histSegment .segment__btn').forEach((b) => {
            b.addEventListener('click', () => loadHistory(b.getAttribute('data-hist')));
        });
        const histApply = $('#histApply');
        if (histApply) histApply.addEventListener('click', () => {
            const from = $('#histFrom').value, to = $('#histTo').value;
            if (!from || !to) return;
            state.histRange = [from, to];
            refreshHistory(from, to);
        });
        // v4: назад из матрицы и карточки
        const backMatrix = $('#btnBackMatrix');
        if (backMatrix) backMatrix.addEventListener('click', navBack);
        const backSummary = $('#btnBackSummary');
        if (backSummary) backSummary.addEventListener('click', navBack);

        // Чипы формы нового задания
        document.addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-chip]');
            if (!chip) return;
            chip.classList.toggle('chip--on');
        });

        // v5: сегменты «Активные | Завершённые» на «Заданиях»
        document.querySelectorAll('#tasksSegment .segment__btn').forEach((b) => {
            b.addEventListener('click', () => {
                state.tasksSeg = b.getAttribute('data-tasks-seg');
                loadTasks();
            });
        });

        // Экран ввода часов
        $('#heSame').addEventListener('change', () => {
            const same = $('#heSame').checked;
            $('#heSameHint').hidden = !same;
            if (same && !$('#heSameVal')) {
                const inp = document.createElement('div');
                inp.className = 'he-input-wrap he-input-wrap--top';
                inp.innerHTML = '<input class="he-input" id="heSameVal" inputmode="decimal" value="8">' +
                    '<span class="he-unit">' + escapeHtml(t('hoursUnit')) + '</span>';
                $('#heQuick').before(inp);
                inp.querySelector('#heSameVal').addEventListener('input', renderHoursEntry);
            } else if (!same) {
                const top = document.querySelector('.he-input-wrap--top');
                if (top) top.remove();
            }
            renderHoursEntry();
        });
        $('#heQuick').addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-quick]');
            if (!chip) return;
            const v = chip.getAttribute('data-quick');
            if ($('#heSame').checked) {
                const top = $('#heSameVal');
                if (top) { top.value = v; renderHoursEntry(); }
            } else {
                const focused = document.activeElement;
                if (focused && focused.classList.contains('he-input')) focused.value = v;
                updateSaveState();
            }
        });
        $('#hePeople').addEventListener('input', (ev) => {
            if (ev.target.classList.contains('he-input')) updateSaveState();
        });
        $('#heReason').addEventListener('input', updateSaveState);
        $('#heDate').addEventListener('change', () => {
            $('#heDateBtn').textContent =
                ($('#heDate').value === todayIso() ? t('today') + ', ' : '') +
                fmtDateHuman($('#heDate').value);
            renderHoursEntry();
        });
        $('#heDateBtn').addEventListener('click', () => $('#heDate').showPicker && $('#heDate').showPicker());
        $('#heSave').addEventListener('click', submitHoursEntry);
        const backHe = $('#btnBackHoursEntry');
        if (backHe) backHe.addEventListener('click', navBack);

        // Форма нового задания
        const form = $('#newTaskForm');
        if (form) form.addEventListener('submit', submitNewTask);
        const clientSel = $('#ntClient');
        if (clientSel) clientSel.addEventListener('change', onClientChange);
        const multi = $('#ntMultiDay');
        if (multi) multi.addEventListener('change', () => {
            $('#ntDateEndField').hidden = !$('#ntMultiDay').checked;
        });

        // Вкладки отчётов
        document.querySelectorAll('#reportsSegment .segment__btn').forEach((b) => {
            b.addEventListener('click', () => {
                state.reportsTab = b.getAttribute('data-reports-tab');
                document.querySelectorAll('#reportsSegment .segment__btn').forEach((x) => {
                    x.classList.toggle('is-active', x === b);
                });
                renderReportsBody();
            });
        });
        // Смена периода в отчётах
        document.addEventListener('change', (ev) => {
            if (ev.target.id === 'repStart' || ev.target.id === 'repEnd') {
                if (state.reportsTab === 'payouts') refreshPayPreview();
                else refreshManagerSummary();
            }
        });

        // Сегменты «Люди · Заказчики · Инвентарь» на вкладке «Люди»
        document.querySelectorAll('#teamSegment .segment__btn').forEach((b) => {
            b.addEventListener('click', () => setTeamTab(b.getAttribute('data-team-tab')));
        });

        // Кнопки шапок экранов
        const backNew = $('#btnBackNewTask');
        if (backNew) backNew.addEventListener('click', navBack);
        // «Добавить …» на вкладке «Люди» — шторка с формой
        const addWorkerBtn = $('#btnAddWorker');
        if (addWorkerBtn) addWorkerBtn.addEventListener('click', openTeamAdd);
        const addClientBtn = $('#btnAddClient');
        if (addClientBtn) addClientBtn.addEventListener('click', openClientAdd);
        const addInvBtn = $('#btnAddItem');
        if (addInvBtn) addInvBtn.addEventListener('click', openItemAdd);
        // «Найти…» над списками людей, заказчиков, инвентаря
        document.querySelectorAll('input[data-search]').forEach((input) => {
            input.addEventListener('input', () => {
                const which = input.getAttribute('data-search');
                if (which === 'team') { state.teamQuery = input.value; renderTeam(); }
                else if (which === 'clients') { state.clientsQuery = input.value; renderClients(); }
                else if (which === 'inventory') { state.invQuery = input.value; renderInventory(); }
            });
        });

    }


    // «Сегодня» руководителя: утро, вечер, люди (64_dash.js)
    function onDayAction(action, btn) {
        const task = parseInt(btn.getAttribute('data-task'), 10);
        const user = parseInt(btn.getAttribute('data-user'), 10);
        if (action === 'day-assign') openDayJob();
        else if (action === 'day-copy') dayCopy();
        else if (action === 'day-job') openDayPeople(task);
        else if (action === 'day-new-job') openNewTask(true);
        else if (action === 'day-all') dayToggleAll();
        else if (action === 'day-tick') dayTick(user);
        else if (action === 'day-assign-ok') dayAssignOk();
        else if (action === 'day-add-one') openDayAddOne(user);
        else if (action === 'day-person') openDayPerson(btn.getAttribute('data-day'), task, user);
        else if (action === 'day-hours') openDayHours();
        else if (action === 'day-minus') dayStep(task, -0.5);
        else if (action === 'day-plus') dayStep(task, 0.5);
        else if (action === 'day-all-hours') dayAllHours(task);
        else if (action === 'day-hours-done') renderManagerDash();
    }
