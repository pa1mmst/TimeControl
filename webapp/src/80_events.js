    /* ========================================================
     * 20. Events
     * ======================================================== */
    function bindEvents() {
        // «Назад» Telegram при открытой шторке закрывает её (доска #50).
        if (tg && tg.BackButton) {
            tg.BackButton.onClick(() => {
                if (fieldMap) askCloseFieldMap();
                else if ($('#sheetRoot').innerHTML) closeSheet(true);
                else navBack();
            });
        }
        // Что раскрыто в темах: переживает перерисовку (topicHtml). toggle не всплывает.
        document.addEventListener('toggle', (ev) => {
            const key = ev.target.getAttribute && ev.target.getAttribute('data-topic');
            if (key) state.topics[key] = ev.target.open;
        }, true);
        // Нижние вкладки (кнопки своей роли — renderNav)
        document.querySelectorAll('.bottom-nav__item[data-nav-target]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const target = btn.getAttribute('data-nav-target');
                if (target === 'tasks') {
                    state.doneQuery = '';
                    state.doneLimit = 0;
                    state.donePlace = null;
                    state.done = null;
                    loadTasks();
                }
                else if (target === 'money') { state.payQuery = ''; state.payPlace = null; state.payMonth = null; loadMoney(); }
                else if (target === 'manager-dash') loadManagerDash();
                else if (target === 'team') loadTeam();
                else openWorkerTab(target);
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
        if (btnRetry) {
            btnRetry.addEventListener('click', () => {
                if (state.user) goBackHome();
                else location.reload();
            });
        }
        const btnOpenBot = $('#btnOpenBot');
        if (btnOpenBot) {
            btnOpenBot.addEventListener('click', () => {
                const username = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
                const url = 'https://t.me/' + username;
                if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
                else window.open(url, '_blank');
            });
        }

        // Вход по приглашению (68_join.js)
        $('#btnJoinShare').addEventListener('click', retryJoin);
        $('#btnJoinBot').addEventListener('click', openJoinBot);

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
                else if (action === 'nav-back') navBack();
                else if (action === 'fold') toggleFold(btn);
                else if (action === 'week-days') toggleWeekDays(btn);
                else if (action === 'outbox-open') openOutbox();
                else if (action === 'app-close') closeApp();
                else if (action.indexOf('day-') === 0) onDayAction(action, btn);
                else if (action.indexOf('voice-') === 0) onVoiceAction(action, btn);
                else if (action === 'cmd-open') cmdOpen();
                else if (action === 'announce') openAnnounce();
                else if (action === 'note-original') toggleOriginal(btn);
                else if (action === 'enter-hours') openJobHours(parseInt(id, 10));
                else if (action === 'more-hours') showMoreHours();
                else if (action === 'open-map') {
                    // Внутри Telegram — его открытие ссылок; вне — обычная ссылка.
                    if (tg && tg.openLink) { ev.preventDefault(); tg.openLink(btn.href); }
                }
                else if (action === 'open-reports') { closeSheet(); loadReports(); }
                else if (action === 'pay-advance-open') openAdvanceSheet();
                else if (action === 'mx-enter-hours') {
                    openHoursEntry(parseInt(id, 10), { date: btn.getAttribute('data-date') });
                }
                else if (action === 'reopen-task') reopenTask(parseInt(id, 10), btn);
                else if (action === 'mx-people') openTaskPeople(parseInt(id, 10));
                else if (action === 'mx-finish') finishTaskFromScreen(parseInt(id, 10));
                else if (action === 'finish-task') finishTask(parseInt(id, 10));
                else if (action === 'delete-task') deleteTask(parseInt(id, 10), btn);
                else if (action === 'tasks-more') showMoreDone(btn);
                else if (action === 'finish-task-yes') doFinishTask(parseInt(id, 10));
                else if (action === 'edit-task') editTaskSheet(parseInt(id, 10));
                else if (action === 'close-sheet') closeSheet(true);
                else if (action === 'pay-preview') refreshPayPreview();
                else if (action === 'rep-person') openRepPerson(parseInt(btn.getAttribute('data-user'), 10));
                else if (action === 'rep-client') {
                    openClientReport({ id: parseInt(id, 10), name: btn.getAttribute('data-name') },
                        { start: $('#repStart').value, end: $('#repEnd').value });
                }
                else if (action === 'changes-more') loadChanges();
                else if (action === 'mx-earlier') showEarlierDays();
                else if (action === 'cal-week' || action === 'cal-month') onCalendar(action, btn);
                else if (action === 'pay-week-person') openWeekPerson(parseInt(btn.getAttribute('data-user'), 10));
                else if (action === 'pay-one') openPayOne(parseInt(btn.getAttribute('data-user'), 10), btn.getAttribute('data-week'));
                else if (action === 'pay-everything') openPayOne(parseInt(btn.getAttribute('data-user'), 10), null);
                else if (action === 'pay-all') payAll(btn);
                else if (action === 'pay-mark') markPaid(parseInt(btn.getAttribute('data-row'), 10), btn);
                else if (action === 'pay-advance') createAdvance();
                else if (action === 'pay-person') {
                    savePayPlace();
                    closeSheet();
                    openUserSummary(parseInt(btn.getAttribute('data-user'), 10), state.payWeek, true);
                }
                else if (action === 'given-open') openGivenSheet(null, '');
                else if (action === 'given-more') showMoreGiven();
                else if (action === 'given-entry') openGivenEntry(btn.getAttribute('data-kind'), parseInt(id, 10));
                else if (action === 'given-cancel') {
                    cancelGiven(btn.getAttribute('data-kind'), parseInt(id, 10), btn);
                }
                else if (action.indexOf('inv-') === 0) onInvAction(action, btn);
                else if (action === 'tw-lang') pickTwLang(btn.getAttribute('data-plang'));
                else if (action === 'person-give-item') {
                    giveItemFromCard(parseInt(btn.getAttribute('data-item'), 10),
                        parseInt(btn.getAttribute('data-user'), 10));
                }
                else if (action.indexOf('person-') === 0) onPersonAction(action, btn);
                else if (action.indexOf('invite-') === 0) onInviteAction(action);
                else if (action === 'team-filter') pickTeamFilter(btn.getAttribute('data-value'));
                return;
            }

            // Тап по ячейке «человек × день» на экране задания
            const mxCell = ev.target.closest('[data-mx-user]');
            if (mxCell && state.matrixTaskId) {
                saveMatrixPlace(); // «назад» вернёт к тому же дню
                openHoursEntry(state.matrixTaskId, {
                    date: mxCell.getAttribute('data-mx-date'),
                    userId: parseInt(mxCell.getAttribute('data-mx-user'), 10)
                });
                return;
            }
            // Тап по карточке задания (кроме кнопки внутри; карточки — только у руководителя)
            const taskCard = ev.target.closest('[data-task-id]');
            if (taskCard && !ev.target.closest('[data-action]')) {
                state.matrixView = null; // открыли из списка — снова с последних дней
                if (state.view === 'tasks' && state.tasksSeg === 'done') state.donePlace = window.scrollY;
                openMatrix(parseInt(taskCard.getAttribute('data-task-id'), 10));
                return;
            }
            // Одно касание по человеку — сразу его карточка (доска #19)
            const userCard = ev.target.closest('[data-user-id]');
            if (userCard) {
                openUserSummary(parseInt(userCard.getAttribute('data-user-id'), 10));
                return;
            }
            // Касание по предмету инвентаря — его шторка: сколько, у кого, выдать, докупили
            const itemCard = ev.target.closest('[data-item-id]');
            if (itemCard) {
                openItemSheet(parseInt(itemCard.getAttribute('data-item-id'), 10));
                return;
            }
            const clientCard = ev.target.closest('[data-client-id]');
            if (clientCard && !ev.target.closest('[data-action]')) {
                openClientSheet(parseInt(clientCard.getAttribute('data-client-id'), 10));
                return;
            }
        });

        // v4: назад из матрицы и карточки
        const backMatrix = $('#btnBackMatrix');
        if (backMatrix) backMatrix.addEventListener('click', navBack);
        const backSummary = $('#btnBackSummary');
        if (backSummary) backSummary.addEventListener('click', navBack);

        // Чипы полей в «Изменить задание»
        document.addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-chip]');
            if (!chip) return;
            chip.classList.toggle('chip--on');
        });

        // v5: сегменты «Активные | Завершённые» на «Заданиях»
        document.querySelectorAll('#tasksSegment .segment__btn').forEach((b) => {
            b.addEventListener('click', () => {
                state.tasksSeg = b.getAttribute('data-tasks-seg');
                state.donePlace = null;
                loadTasks();
            });
        });

        // «Найти…» над завершёнными: ищет сервер — по всем, а не только по показанным
        $('#tasksSearch').addEventListener('input', (ev) => searchDone(ev.target.value));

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
        // Нажатие на 4–12 не уводит курсор из поля (клавиатура не прыгает)…
        $('#heQuick').addEventListener('mousedown', (ev) => ev.preventDefault());
        // …а выбранный человек запоминается и на случай, если телефон всё же увёл.
        $('#hePeople').addEventListener('focusin', (ev) => {
            if (!ev.target.classList.contains('he-input') || !state.heCtx) return;
            state.heCtx.sel = parseInt(ev.target.getAttribute('data-user'), 10);
            document.querySelectorAll('#hePeople .he-input').forEach((inp) => {
                inp.classList.toggle('he-input--on', inp === ev.target);
            });
        });
        $('#heQuick').addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-quick]');
            if (!chip) return;
            const v = chip.getAttribute('data-quick');
            if ($('#heSame').checked) {
                const top = $('#heSameVal');
                if (top) { top.value = v; renderHoursEntry(); }
            } else {
                const inputs = document.querySelectorAll('#hePeople .he-input');
                const target = inputs.length === 1 ? inputs[0]
                    : document.querySelector('#hePeople .he-input--on');
                if (!target) { toast(t('hoursPickPerson'), 'error'); return; }
                target.value = v;
                updateSaveState();
            }
        });
        $('#hePeople').addEventListener('input', (ev) => {
            if (ev.target.classList.contains('he-input')) updateSaveState();
        });
        $('#heReason').addEventListener('input', updateSaveState);
        $('#heDate').addEventListener('change', () => {
            heDateLabel();
            heLoadDay($('#heDate').value);
            renderHoursEntry();
        });
        $('#heDateBtn').addEventListener('click', () => $('#heDate').showPicker && $('#heDate').showPicker());
        $('#heSave').addEventListener('click', submitHoursEntry);
        const backHe = $('#btnBackHoursEntry');
        if (backHe) backHe.addEventListener('click', navBack);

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
        const id = parseInt(btn.getAttribute('data-id'), 10);
        if (action === 'day-assign') openDayNew();
        else if (action === 'day-title') dayNewTitle(btn.getAttribute('data-title'));
        else if (action === 'day-field') dayNewField(id);
        else if (action === 'day-no-field') dayNewPlace({ noField: true });
        else if (action === 'day-client') dayNewPlace({ noField: true, clientId: id });
        else if (action === 'day-fields-all') { state.dayNew.all = true; renderDayNewFields(); }
        else if (action === 'day-fields-retry') loadDayNewFields();
        else if (action === 'day-field-new') openFieldNew();
        else if (action === 'day-new-ok') dayNewOk();
        else if (action === 'day-copy') dayCopy(task);
        else if (action === 'day-close-yes') askClose(task, true);
        else if (action === 'day-close-no') askClose(task, false);
        else if (action === 'day-people') openDayPeople(task);
        else if (action === 'day-all') dayToggleAll();
        else if (action === 'day-tick') dayTick(user);
        else if (action === 'day-assign-ok') dayAssignOk();
        else if (action === 'day-add-one') openDayAddOne(user);
        else if (action === 'day-person') openDayPerson(btn.getAttribute('data-day'), task, user);
        else if (action === 'day-hours') openDayHours('today');
        else if (action === 'day-late') dayRun(() => openDayOn(btn.getAttribute('data-date')));
        else if (action === 'day-late-all') dayLateMore();
        else if (action === 'day-split') openDaySplit(state.dayWhich);
        else if (action === 'day-minus') dayStep(task, -0.5);
        else if (action === 'day-plus') dayStep(task, 0.5);
        else if (action === 'day-all-hours') dayAllHours(task);
        else if (action === 'day-hours-done') {
            if (isOld(state.dayAt)) loadManagerDash();
            else renderManagerDash();
        }
    }
