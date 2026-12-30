/* Собрано tools/build_webapp.py из webapp/src и webapp/i18n.json — не править вручную.
 * Пересобрать: python tools/build_webapp.py */
/* ============================================================
 * Time Control — Telegram Mini App
 * Исходники: webapp/src/*.js (этот файл открывает IIFE, 90_init.js
 * закрывает) + webapp/i18n.json; webapp/app.js собирает
 * tools/build_webapp.py.
 *
 * Экраны по ролям, bottom sheet'ы, ввод часов из задания.
 * Все тексты — только через словари I18N (ru/uk/es).
 * API base относительный ("/api"); роутер work_entries смонтирован
 * без префикса /api, пути /work-entries чинятся в api.request.
 * ============================================================ */

(function () {
    'use strict';

    /* ========================================================
     * 1. Telegram WebApp bridge
     * ======================================================== */
    const tg = window.Telegram ? window.Telegram.WebApp : null;

    /* ========================================================
     * 2. Configuration
     * ======================================================== */
    const CONFIG = {
        apiBase: (window.APP_CONFIG && window.APP_CONFIG.apiBase) || '/api',
        defaultLang: 'ru',
        // username бота для кнопки «Открыть бота» (без @); можно переопределить
        // через window.APP_CONFIG.botUsername, вписав в index.html перед app.js
        botUsername: (window.APP_CONFIG && window.APP_CONFIG.botUsername) || 'agrofirmbot'
    };

    /* ========================================================
     * 3. Application state
     * ======================================================== */
    const state = {
        lang: CONFIG.defaultLang,
        user: null,
        view: 'loading',
        tasks: null,        // активные задания (TaskShortOut)
        clients: null,
        users: null,
        inventory: null,
        reportsTab: 'summary',
        detailTask: null,   // задание в открытом листе
        heCtx: null,        // контекст экрана ввода часов
        meToday: null,      // экран работника: «Сегодня» (/me/today)
        meHist: null,       //   часы (/me/history); money — деньги и вещи
        meHistError: '', moneyError: '', // не загрузились — текст вместо блока
        histShown: 0,       //   сколько строк часов показано
        workerSeq: 0,       //   номер загрузки: старый ответ не затирает свежий
        moneySeq: 0,        //   то же для денег: листание недель не ждёт часов
        myWeek: null,       //   показанная неделя работника (null — текущая)
        payWeek: null,      // показанная неделя руководителя (null — текущая)
        cardWeek: null,     // показанная неделя в карточке человека (null — текущая)
        myMonth: null, payMonth: null, cardMonth: null, // месяц календаря, если листали
        matrixTaskId: null, // задание открытой матрицы
        summaryUserId: null, // человек открытой карточки
        summary: null,      // его данные (/users/{id}/summary) — для кнопок карточки
        topics: {},         // какие темы раскрыты («card.money»: true), см. topicHtml и foldHtml
        usersInactive: null, // кто больше не работает (внизу «Людей»)
        teamTab: 'people',  // активный сегмент вкладки «Люди»
        teamQuery: '', clientsQuery: '', invQuery: '', // поле «Найти…» над списками
        teamWaiting: false, // в «Людях» показаны только те, кто ещё не зашёл
        invite: null,       // открытая шторка приглашения (67_invite.js)
        join: null,         // экран входа по приглашению (68_join.js)
        inviteBusy: false,
        payMarking: false,  // идёт отметка «Выплачено»
        dayAt: null,        // доска #46: какого числа загружен день руководителя
        dayPast: null,      // доска #61: открытый прошлый день (раньше вчера)
        dayLateAll: false,  //   показаны все дни без часов, а не только последние
        meTodayAt: null,    //   и «Сегодня» работника
        sessionExpired: false,
        watching: false,    // подписки на возврат в приложение уже стоят
        navStack: []        // стек экранов для Telegram BackButton
    };

    /* ========================================================
     * 4. i18n — ru / uk / es
     * Тексты — в webapp/i18n.json; сборка подставляет их вместо метки.
     * Ключ запрашивается литералом t('ключ') или data-i18n="ключ" — так его
     * видит tests/test_frontend_i18n.py; собранные на лету ключи — только
     * с префиксами «status.» и «payout.».
     * ======================================================== */
    const I18N = {
        "ru": {
            "givenForWeek": "за {r}",
            "givenPaidOn": "Выплачено {d}.",
            "givenAdvanceOn": "Выдан {d}.",
            "givenCancelPayoutBtn": "Отменить выплату",
            "givenCancelAdvanceBtn": "Отменить аванс",
            "repRowSub": "{h} · заработано {sum}",
            "repTapPerson": "Нажмите на человека",
            "jobNoPeople": "людей пока нет",
            "jobToday": "сегодня {h}",
            "jobTodayNone": "сегодня часов нет",
            "splitNoteJob": "0 ч — на этом поле не были. Если у кого-то часы другие, нажмите кнопку ниже.",
            "splitByPeople": "По людям или за другой день",
            "nfClientsAll": "Показать всех ({n})",
            "otherJobHours": "Уже есть {n} ч за этот день на другой работе. Проверьте и запишите заново.",
            "outboxBarNote": "Проверьте: не всем записано. Нажмите, чтобы посмотреть.",
            "outboxSeen": "Понятно",
            "outboxNotKept": "Вход устарел, а телефон не дал сохранить часы. Запишите их на бумаге, закройте приложение и откройте снова.",
            "closeUnsaved": "На экране есть несохранённое. Сначала нажмите «Сохранить» или «Готово». Всё равно закрыть?",
            "moveAgainConfirm": "Это уже записано: в прошлый раз ответ не дошёл. Записать ещё раз?",
            "navTasks": "Работы",
            "loading": "Загрузка...",
            "loginTitle": "Вход",
            "loginStep1": "Откройте @{bot}",
            "loginStep2": "Нажмите «Поделиться»",
            "loginStep3": "Дождитесь одобрения руководителя",
            "loginSubtitle": "Проверка данных пользователя...",
            "network.error": "Ошибка сети. Проверьте подключение.",
            "sessionExpired": "Вход устарел. Закройте приложение и откройте его снова.",
            "closeApp": "Закрыть приложение",
            "outboxSaved": "Сохранено в телефоне. Отправится само, когда будет связь.",
            "outboxSavedExpired": "Сохранено в телефоне. Закройте приложение и откройте снова — отправится само.",
            "outboxKeepOpen": "Не отправлено. Не закрывайте приложение: отправится, когда будет связь.",
            "outboxBar": "Не отправлено: {n}. Отправится само, когда будет связь.",
            "outboxBarFailed": "Не записано: {n}. Нажмите, чтобы посмотреть.",
            "outboxTitle": "Ещё не отправлено",
            "outboxEmpty": "Всё отправлено.",
            "outboxAll": "Всем",
            "outboxSendNow": "Отправить сейчас",
            "outboxRemove": "Убрать",
            "outboxRemoveConfirm": "Убрать? Эти часы не запишутся.",
            "outboxRefused": "Не записано: {why}",
            "outboxSent": "Отправлено: {n}",
            "notSentMark": "не отправлено",
            "offlineOld": "Нет связи, а на экране были вчерашние данные. Когда появится связь, откройте «Сегодня» снова.",
            "role.manager": "Руководитель",
            "role.worker": "Работник",
            "role.unknown": "Пользователь",
            "back": "← Назад",
            "save": "Сохранить",
            "saved": "Сохранено",
            "close": "Закрыть",
            "cancel": "Отмена",
            "empty": "Пока пусто",
            "error": "Ошибка",
            "tasksTitle": "Работы",
            "status.draft": "черновик",
            "status.active": "активна",
            "status.done": "завершена",
            "status.cancelled": "отменена",
            "taskClient": "Заказчик",
            "taskLocations": "Поля",
            "taskDates": "Даты",
            "taskDescr": "Описание",
            "totalHours": "Часы всего",
            "totalEarned": "Заработано всего",
            "enterHours": "Записать часы",
            "finishTask": "Завершить работу",
            "editTask": "Редактировать",
            "finishConfirm": "Работа выполнена? Часы за прошлые дни записать всё равно можно, а саму работу — вернуть в активные",
            "finish": "Завершить",
            "taskFinished": "Работа завершена",
            "taskTitle": "Название",
            "taskDateStart": "Дата",
            "taskDateEnd": "По дату",
            "noLocations": "Полей пока нет",
            "taskNeedsClient": "Выберите заказчика",
            "hoursEntryTitle": "Часы за работу",
            "hoursSameAll": "Всем одинаково",
            "hoursSameHint": "Одна цифра всем, у кого ещё нет часов за этот день. Уже записанные часы не меняются.",
            "hoursReason": "Почему меняете часы?",
            "hoursReasonHint": "Например: ошибся при вводе, работали до обеда",
            "hoursHintEmpty": "Введите часы хотя бы одному человеку",
            "hoursHintReason": "Укажите причину изменения",
            "hoursSaved": "Часы сохранены",
            "alreadyEntered": "уже внесено {n} ч",
            "today": "Сегодня",
            "hoursUnit": "ч",
            "errorTitle": "Не удалось загрузить",
            "retry": "Повторить",
            "hoursBad": "Впишите часы числом, например 8 или 7,5 (не больше 24)",
            "rateBad": "Впишите ставку числом, например 12 или 12,50",
            "rateNoneShort": "нет ставки",
            "rateNone": "Ставка не указана — часы считаются по 0 €",
            "rateNotSet": "не указана",
            "rateSet": "Указать ставку",
            "rateRequired": "Впишите ставку: пустая или 0 не сохраняется",
            "rateAddWithout": "Ставка не указана. Пока её нет, часы считаются по 0 €. Добавить без ставки?",
            "rateFrom": "Новая ставка действует с",
            "rateFromAll": "Без даты — на все дни.",
            "rateFromHint": "Уже записанные часы не меняются",
            "rateMoveConfirm": "Ставка {sum} действует с {date}. Для более ранних дней останется прежняя. Так?",
            "zeroHours": "Часов по 0 €: {h}",
            "zeroHoursSum": "Часов по 0 €: {h}. По ставке это {sum}",
            "zeroRecalc": "Пересчитать",
            "zeroConfirm": "{name}: посчитать по ставке {h}? Долг вырастет на {sum}.",
            "zeroDone": "Пересчитано: +{sum}",
            "dayNoRate": "Без ставки, часы по 0 €: {names}",
            "hoursPickPerson": "Сначала нажмите на поле нужного человека",
            "dayOverLimit": "Не записано, вышло бы больше 24 ч за день: {names}",
            "advRepeated": "Этот аванс уже был записан, второй раз не добавлен",
            "advAgainConfirm": "{name}, {sum}: такой аванс уже записан (тогда не дошёл ответ). Выдать ещё один такой же?",
            "reportsTitle": "Отчёты",
            "tabPayouts": "Выплаты",
            "tabReports": "Итоги",
            "teamTabPeople": "Люди",
            "teamTabInventory": "Инвентарь",
            "topicData": "Данные",
            "topicAbout": "О заказчике",
            "topicJob": "Работа",
            "topicCrew": "Люди и часы",
            "topicStock": "На складе",
            "topicWho": "У кого",
            "clientAboutSum": "название, заметка",
            "fieldsOne": "{n} поле",
            "fieldsFew": "{n} поля",
            "fieldsMany": "{n} полей",
            "lastEntryOn": "Последняя запись: {d}",
            "repTasksTotal": "Всего работ",
            "repTasksActive": "Активных",
            "repTasksDone": "Завершённых",
            "repHoursTotal": "Часов всего",
            "repPayroll": "Заработано за период",
            "repByWorker": "По людям",
            "repByClient": "По заказчикам",
            "repMyHours": "Мои часы: {n} ч",
            "repEmpty": "За период нет данных",
            "payPreview": "Проверить расчёт",
            "payrollEmpty": "Нет данных за период",
            "payStart": "Начало",
            "payEnd": "Конец",
            "teamTitle": "Люди",
            "teamAdd": "Добавить человека",
            "clientsAdd": "Добавить заказчика",
            "itemAdd": "Добавить предмет",
            "workerName": "Имя",
            "workerPhone": "Телефон",
            "workerRate": "Ставка/час",
            "profile.active": "Работает",
            "profile.inactive": "Больше не работает",
            "clientsTitle": "Заказчики",
            "clientName": "Имя или название",
            "clientNotes": "Заметка (можно пусто)",
            "locationName": "Новое поле",
            "locationDelete": "Удалить",
            "locSetPlace": "Указать место",
            "voiceRecord": "Записать голосовое",
            "voiceAllow": "Разрешите микрофон, если телефон спросит…",
            "voiceRecording": "Идёт запись",
            "voiceStop": "Стоп и сохранить",
            "voiceCancel": "Отменить",
            "voiceSaving": "Сохраняем…",
            "voiceRetry": "Сохранить запись",
            "voiceNotSaved": "Запись не сохранена.",
            "voiceUnsaved": "Голосовое для поля «{name}» не сохранено. Откройте карточку заказчика.",
            "voiceLabel": "Голосовое: как проехать",
            "voiceListen": "Слушать",
            "voiceAgain": "Записать заново",
            "voiceDelete": "Удалить голосовое",
            "voiceDeleteConfirm": "Удалить голосовое?",
            "voiceSaved": "Голосовое сохранено",
            "voiceDeleted": "Голосовое удалено",
            "voiceShort": "Запись слишком короткая.",
            "voiceNoMic": "Телефон не дал микрофон. Разрешите его для Telegram в настройках телефона или напишите, как проехать, текстом.",
            "voiceUnsupported": "Записать здесь не получилось. Напишите, как проехать, текстом.",
            "locNoteAdd": "Написать, как проехать",
            "locNoteEdit": "Изменить «как проехать»",
            "locNoteLabel": "Как проехать — это увидит работник",
            "locNotePh": "Где въезд, когда ехать",
            "locNoteSave": "Сохранить пометку",
            "locNoteForWorker": "Работник прочтёт:",
            "locNoPoint": "Точки на карте нет",
            "locHasLink": "Есть ссылка на карту",
            "locHasPoint": "Точка на карте есть",
            "mapHere": "Я сейчас здесь",
            "mapByNumber": "№ по кадастру",
            "mapHint": "Нажмите на поле на снимке",
            "mapCheckPin": "Телефон не сообщил точность: проверьте точку на снимке.",
            "mapZoomHint": "Теперь нажмите на поле ещё раз",
            "mapSearching": "Ищу место…",
            "mapServicesDown": "Испанские базы не отвечают. Точку можно сохранить, описание напишите сами.",
            "mapNoData": "Для этой точки данных нет. Точку можно сохранить, описание напишите сами.",
            "mapTextPh": "Место и культура",
            "mapReplaceConfirm": "Заменить ваш текст на «{text}»?",
            "mapInaccurate": "Телефон определяет место неточно (±{m} м), точка не поставлена. Нажмите ещё раз или нажмите на снимок.",
            "mapDenied": "Приложению не разрешили узнать, где вы. Разрешите это в настройках или нажмите на снимок.",
            "mapNoLocation": "Телефон не смог определить место. Нажмите на снимок.",
            "mapLoadFailed": "Карта не загрузилась. Проверьте связь и откройте ещё раз.",
            "mapProvince": "Провинция",
            "mapTown": "Муниципалитет",
            "mapFind": "Найти",
            "mapNumberBad": "Выберите муниципалитет и впишите оба числа.",
            "mapSaved": "Место сохранено",
            "todayHowTo": "Как проехать",
            "crop.citrus": "цитрусовые",
            "crop.orange": "апельсины",
            "crop.mandarin": "мандарины",
            "crop.lemon": "лимоны",
            "crop.grapefruit": "грейпфруты",
            "crop.fruit": "фруктовые",
            "crop.nuts": "орехи",
            "crop.olive": "оливки",
            "crop.vine": "виноградник",
            "crop.arable": "пашня",
            "crop.vegetables": "огород",
            "crop.greenhouse": "теплицы",
            "crop.almond": "миндаль",
            "crop.carob": "рожковое дерево",
            "crop.rice": "рис",
            "crop.wheat": "пшеница",
            "crop.corn": "кукуруза",
            "crop.barley": "ячмень",
            "crop.fallow": "под паром",
            "crop.sunflower": "подсолнечник",
            "crop.alfalfa": "люцерна",
            "crop.potato": "картофель",
            "crop.grape": "виноград",
            "crop.peach": "персики",
            "crop.nectarine": "нектарины",
            "crop.apricot": "абрикосы",
            "crop.pear": "груши",
            "crop.apple": "яблоки",
            "crop.cherry": "черешня",
            "crop.plum": "сливы",
            "crop.walnut": "грецкий орех",
            "crop.pistachio": "фисташки",
            "crop.pepper": "перец",
            "crop.melon": "дыни",
            "crop.lettuce": "салат",
            "crop.watermelon": "арбузы",
            "crop.onion": "лук",
            "crop.artichoke": "артишоки",
            "crop.tomato": "помидоры",
            "crop.kiwi": "киви",
            "crop.persimmon": "хурма",
            "crop.loquat": "мушмула",
            "crop.pomegranate": "гранаты",
            "crop.fig": "инжир",
            "crop.avocado": "авокадо",
            "locationAdded": "Поле добавлено",
            "locationDeleted": "Поле удалено",
            "clientSaved": "Сохранено",
            "itemName": "Что за предмет?",
            "pickHolder": "Кому выдать?",
            "inventoryEmpty": "Пока нет предметов. Нажмите «Добавить предмет»",
            "navHours": "Часы",
            "navMoney": "Деньги",
            "todayTitle": "Сегодня",
            "todayNoTasks": "Сегодня работы нет",
            "todayNotPlaced": "На сегодня вас ещё не назначили",
            "todayHoursLabel": "Записано сегодня",
            "hint.dismiss": "Понятно",
            "hint.m1": "Утром нажмите «Назначить работу», вечером — «Записать часы за сегодня».",
            "payRowEarned": "Заработано",
            "payRowAdvances": "Авансы",
            "myMoney": "Мои деньги",
            "language": "Язык",
            "moneyTitle": "Деньги",
            "moneyGiveAdvance": "Выдать аванс",
            "advWho": "Кому",
            "advAmountLabel": "Сумма, €",
            "advDateLabel": "Дата",
            "advAmountError": "Впишите сумму числом больше нуля, например 20 или 12,50",
            "advSaved": "Аванс выдан",
            "moneyHours": "Часы",
            "moneyEarned": "Заработано",
            "moneyRate": "Ставка/час",
            "moneyInventory": "Инвентарь на руках",
            "moneyNoInventory": "Инвентаря на руках нет",
            "dashTitle": "Сегодня",
            "tasksNone": "Работ нет.",
            "tasksMore": "Показать ещё",
            "jobNoHoursPlaced": "Часов нет · назначали {d}",
            "jobNoHoursCreated": "Часов нет · создана {d}",
            "segActive": "Активные",
            "segDone": "Завершённые",
            "moneyOpenReports": "Отчёты",
            "webapp_not_registered": "Вы ещё не в системе. Откройте бота и отправьте свой номер — после одобрения руководителем появится доступ.",
            "webapp_deactivated": "Доступ отключён. Обратитесь к руководителю.",
            "open_bot_btn": "Открыть бота",
            "sumLastEntries": "Последние записи",
            "sumNoEntries": "Записей нет",
            "profile.status": "Статус",
            "authFailed": "Не удалось войти. Закройте приложение и откройте его снова из меню бота.",
            "openViaBot": "Откройте приложение через меню бота в Telegram.",
            "advWhoPick": "Выберите человека",
            "advWhoError": "Выберите, кому аванс",
            "hoursSameAllDone": "У всех уже есть часы за этот день. Чтобы изменить, снимите «Всем одинаково».",
            "moneyRest": "Остальные: {n}",
            "personOwedNow": "Должны сейчас",
            "advGiveSum": "Выдать аванс {sum}",
            "dashOfTotal": "{b} из {a}",
            "peopleOne": "{n} человек",
            "peopleFew": "{n} человека",
            "peopleMany": "{n} человек",
            "jobsOne": "{n} работа",
            "jobsFew": "{n} работы",
            "jobsMany": "{n} работ",
            "dayEmptyTitle": "На сегодня работа ещё не назначена",
            "dayAssign": "Назначить работу",
            "annTitle": "Написать людям",
            "annTo": "Кому",
            "annAll": "Всем",
            "annJob": "Одной работе",
            "annPerson": "Одному человеку",
            "annNoJobs": "Сегодня и завтра на работы никто не поставлен.",
            "annText": "Что передать",
            "annHint": "Пишите как обычно, переведём сами.",
            "annHintVoice": "Можно и в микрофон: «Объяви всем: …»",
            "annNext": "Дальше",
            "annNeedTo": "Выберите, кому.",
            "annNeedText": "Напишите, что передать.",
            "annTranslating": "Переводим…",
            "annCount": "Получат: {n}",
            "annNoOne": "Никто не получит",
            "annLang.ru": "По-русски",
            "annLang.uk": "По-украински",
            "annLang.es": "По-испански",
            "annUntranslated": "Перевода нет: получат ваш текст.",
            "annNoTelegram": "Не получат, нет Telegram: {names}",
            "annNoTg": "нет Telegram",
            "annSend": "Отправить",
            "annBack": "Назад",
            "annSent": "Отправлено: {n}",
            "annAgainConfirm": "Это уже отправлено: в прошлый раз ответ не дошёл. Отправить ещё раз?",
            "annYours": "Вы написали",
            "showOriginal": "Оригинал",
            "hideOriginal": "Скрыть оригинал",
            "dayAtWork": "на работе",
            "dayHoursWritten": "часы записаны",
            "dayHoursWrittenOf": "часы записаны у {b} из {a}",
            "dayNoHours": "нет часов",
            "dayOff": "Не на работе:",
            "dayWriteHours": "Записать часы за сегодня",
            "dayChangeHours": "Изменить часы за сегодня",
            "dayYesterday": "Вчера",
            "dayYesterdayNobody": "Вчера никто не работал.",
            "dayTapPerson": "Нажмите на человека, чтобы поправить его часы.",
            "dayPeopleTitle": "Кто едет?",
            "dayAll": "Все {n}",
            "dayManagerTag": "руководитель",
            "dayAssignN": "Назначить: {n}",
            "dayTickPeople": "Отметьте людей",
            "dayAssigned": "{n} на «{job}»",
            "dayPickJobFor": "На какую работу сегодня?",
            "dayHoursTitle": "Часы за сегодня",
            "dayAllBy": "Всем по",
            "dayWriteAll": "Записать всем по {h}",
            "dayWrittenAll": "Записано: {n} по {h}",
            "dayKeptOwn": "Свои часы остались: {names}",
            "dayHoursNote": "У кого было меньше или больше — нажмите на человека и поставьте его часы.",
            "dayDone": "Готово",
            "askTitle": "Работу закончили?",
            "askTitleMany": "Какие работы закончили?",
            "askSaved": "Часы уже записаны.",
            "askSavedMany": "Часы уже записаны. Отметьте законченные.",
            "askYes": "Да, закончили",
            "askYesN": "Да, закончили: {n}",
            "askNo": "Нет, ещё продолжим",
            "askNoAll": "Нет, всё продолжим",
            "askQuiet": "{job}: никого не было {days}. Закрыть?",
            "daysOne": "{n} день",
            "daysFew": "{n} дня",
            "daysMany": "{n} дней",
            "dayOtherHours": "Другое число часов",
            "dayOtherPh": "например 6,5",
            "dayWrite": "Записать",
            "dayNotWorkedDone": "{name}: не работал(а)",
            "dayHoursSaved": "{name}: {h}",
            "dayHistoryNote": "Все изменения сохраняются в истории: кто, когда и что поменял.",
            "dayPersonToday": "Сегодня, {d} · {job}",
            "dayPersonYesterday": "Вчера, {d} · {job}",
            "dayNotWorkedToday": "Сегодня не работал(а)",
            "dayNotWorked": "Не работал(а)",
            "searchPh": "Найти…",
            "searchNothing": "Ничего не найдено",
            "appLanguage": "Ваш язык в приложении",
            "teamEmpty": "Пока никого нет. Нажмите «Добавить человека»",
            "teamInactive": "Больше не работают: {n}",
            "personLang": "Язык человека",
            "workerPhoneHint": "По этому номеру бот узнает человека: войти можно только с Telegram на этом номере. Пишите с кодом страны: +34…, +380…",
            "workerPhoneShort": "Номер неполный — нужно не меньше 9 цифр",
            "inviteTitle": "Приглашение для {name}",
            "inviteScan": "Пусть наведёт камеру телефона на код.",
            "inviteHint": "Отправьте ссылку. {name} нажмёт на неё, потом «Поделиться» — и войдёт.",
            "inviteWhatsapp": "Отправить в WhatsApp",
            "inviteTelegram": "Отправить в Telegram",
            "inviteQr": "QR-код",
            "joinTitle": "Вас пригласили",
            "joinAsk": "Нажмите «Поделиться» — и всё.",
            "joinShare": "Поделиться",
            "joinWait": "Проверяем…",
            "joinWrongPhone": "Это приглашение для другого номера. Обратитесь к руководителю.",
            "joinDead": "Эта ссылка больше не работает. Попросите руководителя прислать новую.",
            "joinFailed": "Не получилось. Нажмите ещё раз.",
            "joinOld": "Нажмите «Открыть бота», потом кнопку внизу экрана.",
            "inviteSend": "Пригласить",
            "inviteCopy": "Скопировать ссылку",
            "inviteCopied": "Скопировано",
            "inviteCopyFailed": "Не получилось скопировать — выделите ссылку пальцем",
            "inviteUntil": "Ссылка действует до {date} и срабатывает один раз. Войти можно только с Telegram на номере {phone}.",
            "inviteRenew": "Новая ссылка",
            "inviteRevoke": "Отменить ссылку",
            "inviteKillConfirm": "Эта ссылка перестанет работать, даже если вы её уже отправили. Продолжить?",
            "inviteRenewed": "Новая ссылка готова",
            "inviteRevoked": "Ссылка отменена",
            "inviteState.invited": "Приглашён, ещё не зашёл",
            "inviteState.expired": "Приглашение истекло",
            "inviteState.none": "Ещё не зашёл",
            "teamFilterAll": "Все",
            "teamFilterWaiting": "Ещё не зашли: {n}",
            "personInviteHint": "Отправьте приглашение: человек откроет ссылку и нажмёт «Поделиться».",
            "personTgOff": "Отключить Telegram",
            "personTgOffConfirm": "Отключить Telegram у {name}? Приложение перестанет открываться с этого аккаунта. Если вошёл не тот человек, сначала исправьте телефон в карточке: с тем же номером он войдёт снова.",
            "personTgOffDone": "Telegram отключён",
            "personAdded": "Добавлен(а): {name}",
            "personGoneNote": "Больше не работает — в списках не показывается",
            "personNoPhone": "не указан",
            "personTgYes": "уже в боте",
            "personTgNo": "ещё не в боте",
            "personTgHint": "Чтобы войти: открыть бота @{bot} и нажать «Поделиться». Номер должен совпасть с телефоном выше.",
            "personEdit": "Изменить имя, ставку, телефон",
            "personDeactivate": "Отметить: больше не работает",
            "personDeactivateConfirm": "{name} больше не работает? Имя уйдёт из списков, часы и деньги сохранятся. Вернуть можно внизу вкладки «Люди».",
            "personDeactivateItems": "На руках: {items} — не забудьте забрать.",
            "personDeactivated": "Убрано из списка: {name}",
            "personRestore": "Вернуть в список",
            "personRestored": "Снова в списке: {name}",
            "personLeftOffer": "С этим телефоном раньше работал(а) {name}. Прежние часы и деньги — в старой карточке.",
            "personLeftManager": "Это карточка руководителя: вернутся и права руководителя.",
            "personLeftRate": "Новая ставка {sum} — с сегодняшнего дня.",
            "personLeftRestore": "Вернуть старую карточку",
            "personLeftNew": "Это другой человек — добавить",
            "invGive": "Выдать предмет",
            "invGiveTo": "Выдать: {name}",
            "invPickItem": "Какой предмет?",
            "invNothingToGive": "На складе пусто. Добавьте предметы или нажмите «Докупили» на вкладке «Инвентарь».",
            "invMoved": "{item} → {name}",
            "invToStock": "На склад",
            "invStock": "На складе",
            "invPassTo": "Кому передать?",
            "itemNamePh": "Например: секатор, перчатки (пары)",
            "clientsEmpty": "Пока нет заказчиков. Нажмите «Добавить заказчика»",
            "locationDeleteConfirm": "Удалить поле «{name}»?",
            "fieldAdd": "＋ Добавить поле",
            "locRename": "Изменить название",
            "locNameSave": "Сохранить название",
            "locNameTaken": "У этого заказчика уже есть поле с таким названием.",
            "locationDeleteJob": "Оно стоит в активной работе {jobs} и пропадёт из неё.",
            "locationDeleteJobs": "Оно стоит в активных работах {jobs} и пропадёт из них.",
            "locationDeleteMore": "и ещё {n}",
            "locationDeletePeople": "Сегодня туда назначено: {n}.",
            "clientAddNext": "Дальше — поля",
            "clientAdded": "Заказчик добавлен. Теперь добавьте его поля",
            "personTgNoPhone": "Впишите телефон (кнопка ниже) — по нему бот узнает человека, когда он войдёт.",
            "invPcs": "{n} шт.",
            "invTotal": "Всего {n}",
            "invInStock": "на складе {n}",
            "invInStockNow": "Сейчас на складе: {n} шт.",
            "invViewItems": "Предметы",
            "invViewPeople": "У кого что",
            "invGiveShort": "Выдать",
            "invGiveFromStock": "Выдать со склада",
            "invRestock": "Докупили",
            "invRestockTitle": "Докупили: {item}",
            "invRestockOk": "Добавить на склад: {n} шт.",
            "invRestocked": "{item}: на складе стало {n} шт.",
            "invNobodyHas": "Пока ни у кого",
            "invTakeAll": "Забрать у всех на склад",
            "invTakeAllConfirm": "«{item}»: вернуть на склад всё, что на руках ({n} шт.)?",
            "invTookAll": "{item}: всё на складе, {n} шт.",
            "invWriteOffStock": "Списать со склада (сломаны или потеряны)",
            "invWriteOffTitle": "Списать: {item}",
            "invWriteOffNote": "Сломаны или потеряны — уберём из счёта.",
            "invWriteOffOk": "Списать {n} шт.",
            "invWrittenOffN": "{item}: списано {n} шт.",
            "invDelete": "Удалить предмет из списка",
            "invDeleteConfirm": "Удалить «{item}» совсем? Все {n} шт. пропадут из списка.",
            "invDeleted": "Удалено: {item}",
            "invOnHands": "{name}: на руках {n} шт.",
            "invHowMany": "Сколько?",
            "invReturnN": "Вернуть на склад: {n} шт.",
            "invReturnedN": "{item}: {n} шт. снова на складе ({name})",
            "invPassN": "Передать другому: {n} шт.",
            "invBrokeN": "Списать {n} шт. (сломал или потерял)",
            "invBrokeConfirm": "«{item}»: списать {n} шт. ({name})? Они пропадут из счёта.",
            "invGiveTitle": "Выдать: {item}",
            "invPassTitle": "Передать: {item}",
            "invEach": "Сколько штук каждому",
            "invWho": "Кому",
            "invAllOnJob": "Всем на «{job}»: {n}",
            "invAllToday": "Всем, кто сегодня на работе: {n}",
            "invEveryone": "Всем: {n}",
            "invHas": "уже есть {n} шт.",
            "invTickPeople": "Отметьте, кому",
            "invGiveOk": "Выдать по {each} шт. — {people}, всего {total}",
            "invPassOk": "Передать по {each} шт. — {people}, всего {total}",
            "invShort": "Не хватает: есть {have} шт., а нужно {need}",
            "invGiven": "{item}: выдано {total} шт. — {people}",
            "invPassed": "{item}: передано {total} шт. — {people}",
            "invKeepStockBtn": "Оставить на складе",
            "invQty": "Сколько штук?",
            "invAddHint": "Купили партию — впишите, сколько всего. Потом сразу можно раздать.",
            "invAddedN": "Добавлено: {item}, {n} шт.",
            "invMerged": "«{item}» уже был — добавили {n} шт., на складе стало {stock}",
            "invPassShort": "Передать",
            "todayField": "Поле",
            "todayMap": "Открыть карту",
            "myHours": "Мои часы",
            "myHoursEmpty": "Часов пока нет",
            "hoursChanged": "Руководитель изменил: было {was}, стало {now}",
            "givenTitle": "История выплат",
            "givenTitleMine": "Мои выплаты",
            "givenEmpty": "Выплат пока не было",
            "givenAdvance": "аванс",
            "givenPayout": "выплата",
            "givenPayoutWeek": "выплата за {r}",
            "givenCancelled": "отменено {d}",
            "givenCancelledBy": "отменено {d} · {name}",
            "givenCancelPayoutConfirm": "Отменить выплату {sum}? {name}, {d}. Эта сумма вернётся в долг.",
            "givenCancelAdvanceConfirm": "Отменить аванс {sum}? {name}, {d}. Он больше не будет вычитаться.",
            "givenCancelDone": "Отменено",
            "givenMore": "Показать ещё",
            "givenAll": "Показать всё",
            "repPaid": "Выплачено",
            "repToPayNow": "К выплате сейчас",
            "repAhead": "Выдано вперёд",
            "showOlder": "Показать раньше",
            "myItems": "У меня на руках",
            "payUnpaidTitle": "Расчёт закрыт, деньги не выплачены",
            "payMarkPaid": "Выплачено",
            "payMarkConfirm": "{name}: {sum} за расчёт {d}. Деньги выплачены?",
            "payEverything": "Выплатить всё ({sum})",
            "payGiven": "Сколько выплатили",
            "payRestNote": "Если выплатили только часть, остальное останется долгом.",
            "payRestWeekNote": "Если выплатили только часть, остальное останется долгом за эту неделю.",
            "payGive": "Выплачено {sum}",
            "payAmountError": "Впишите сумму числом, например 20 или 12,50: больше нуля и не больше {sum}",
            "payWeekAll": "Отметить: всем выплачено",
            "weekAllPaidThis": "За эту неделю всем выплачено",
            "weekAllPaid": "За {r} всем выплачено",
            "weekPaidNoHours": "Часы за эту неделю записаны не всем.",
            "weekPaidNoRate": "Есть часы без ставки: деньги за них не посчитаны.",
            "payWeekAllConfirm": "{r}. Выплатили за эту неделю всем: {n} чел., {sum}?",
            "payMarked": "Отмечено: выплачено",
            "weekThis": "Эта неделя",
            "weekPayTotal": "Всего к выплате",
            "payRounding": "Копейки округления",
            "weekAhead": "выдано вперёд {sum}",
            "weekNothing": "За эту неделю ничего нет",
            "weekStartLabel": "Неделя начинается с",
            "weekStartSaved": "Начало недели сохранено",
            "weekStatusPaid": "выплачено {d}",
            "matrixNoPeople": "На этой работе пока никого нет",
            "matrixNoDays": "Дней с часами пока нет",
            "reopenTask": "Вернуть в активные",
            "taskDelete": "Удалить работу",
            "taskDeleteConfirm": "Удалить работу «{job}»?",
            "taskDeleteField": "Поле: {field}",
            "taskDeletePeople": "Туда назначено: {n}",
            "taskDeleteNobody": "Туда никто не назначен",
            "taskDeleted": "Работа удалена",
            "taskDeleteUnsent": "Часы по этой работе ещё в телефоне и не отправлены. Удалить нельзя.",
            "taskDeleteHasHours": "В этой работе уже есть часы. Удалить нельзя, можно завершить.",
            "taskReopened": "Работа снова в активных",
            "taskDoneUntil": "Завершена. Часы можно записать за дни до {d} включительно",
            "taskDoneClosed": "Завершена. Чтобы записать часы, верните работу в активные",
            "taskClientMoves": "Часы этой работы в отчётах перейдут к новому заказчику",
            "dayLateTitle": "Часы не записаны",
            "dayLateJob": "{job}: нет часов, {n}",
            "dayLateMore": "Показать ещё {n}",
            "dayHoursTitlePast": "Часы за прошлый день",
            "dayPastNobody": "В этот день никого не было.",
            "dayPastNote": "Нажмите на человека, чтобы поставить его часы или отметить, что его не было.",
            "askNotAll": "Часы записаны не всем.",
            "askNotAllMany": "Часы записаны не всем. Отметьте законченные.",
            "askNoHours": "Нет часов: {names}",
            "askNoHoursDay": "Нет часов за {d}: {names}",
            "dayHoursTitleY": "Часы за вчера",
            "tabChanges": "Изменения",
            "changesTitle": "Кто что менял",
            "changesMore": "Показать ещё",
            "changesEmpty": "Пока никто ничего не менял",
            "repByField": "По полям",
            "repNoField": "Без поля",
            "repSeveralFields": "несколько полей",
            "matrixEarlier": "‹ Раньше",
            "invDeleteHeld": "«{item}» на руках: {who}. Удалить можно только со склада. Забрать у всех на склад?",
            "dayNewTitle": "Работа на сегодня",
            "dnWhat": "Что делаем",
            "dnOther": "Другое…",
            "dnTitlePh": "например, сбор апельсинов",
            "dnFieldNew": "＋ Новое поле",
            "dnClientOf": "заказчик: {name}",
            "dnNoField": "Без поля",
            "dnAllFields": "Показать все поля: {n}",
            "dnNeedWhat": "Напишите, что делаем",
            "dnNeedField": "Выберите поле",
            "dnWhoSame": "отмечены те, кто на «{job}»",
            "dnWhoYesterday": "отмечены те, кто был вчера",
            "dnWhoDay": "отмечены те, кто был {d}",
            "nfOptional": "можно позже",
            "nfName": "Название поля",
            "nfWhere": "Место на карте",
            "nfMapHint": "На карте, кнопкой «Я сейчас здесь» или по номеру кадастра.",
            "nfClientAdd": "＋ Новый заказчик",
            "nfAlready": "Уже есть, нажмите, чтобы взять:",
            "nfNeedName": "Напишите название поля",
            "nfNeedClient": "Напишите имя заказчика",
            "nfFieldExists": "У этого заказчика уже есть такое поле. Нажмите на него под названием.",
            "nfClientExists": "Такой заказчик уже есть. Нажмите на него под именем.",
            "nfReturn": "Потом вернётесь к назначению: поле уже будет выбрано.",
            "askTitleField": "Поле закончили?",
            "askTitleFields": "Какие поля закончили?",
            "dayEditPeople": "Изменить людей",
            "dayUnplaceAll": "Снять всех с этой работы",
            "dayUnplaced": "Сегодня никого на «{job}»",
            "dayTodaySame": "Сегодня туда же",
            "dayLastTitle": "Последний рабочий день",
            "dayJobDone": "Работа закончена",
            "dayJobToday": "Сегодня уже назначена",
            "dayJobNotToday": "Сегодня эта работа не идёт",
            "dayCopySkipped": "Не поставлены, отключены: {names}",
            "dayOtherJob": "Другая работа",
            "dayAlso": "сегодня ещё: {job}",
            "dayTotal": "всего за день: {h}",
            "dayNotHere": "На этом поле не был(а)",
            "dayNotHereDone": "{name}: не был(а) на «{job}»",
            "splitOwn": "записано отдельно",
            "splitSum": "Всего за день: {h}",
            "splitNote": "0 ч — на этом поле не были. Если у одного человека иначе, закройте окошко и нажмите на него.",
            "splitSave": "Записать всё",
            "splitSaved": "Записано: {n}",
            "taskPeopleToday": "Кто едет сегодня",
            "weekLast": "Прошлая неделя",
            "weeksAgoOne": "{n} неделю назад",
            "weeksAgoFew": "{n} недели назад",
            "weeksAgoMany": "{n} недель назад",
            "weekTitle": "{name}: {days}",
            "calDue": "к выплате",
            "calNotGiven": "не выплачено",
            "calPaid": "✓ выплачено",
            "allPaid": "Всё выплачено",
            "allPaidNoHours": "Часы записаны не за все дни.",
            "weekByAdvance": "из них авансом {sum}",
            "weekAdvanceOver": "Аванс {sum}: на {over} больше, чем заработано за неделю",
            "calOwedMe": "вам должны",
            "calSettled": "посчитано",
            "sumDue": "К выплате за эту неделю",
            "sumOwedMe": "Вам должны за эту неделю",
            "sumPaid": "Выплачено за эту неделю",
            "sumSettled": "Посчитано за эту неделю",
            "stNotPaid": "ещё не выплачено",
            "stPaidNoDate": "выплачено",
            "stSettled": "выплата ещё не отмечена",
            "factAdvance": "Аванс",
            "factGiven": "Уже выплачено",
            "factGivenMine": "Уже получили",
            "daysShow": "Показать по дням",
            "daysHide": "Скрыть дни",
            "daysLeft": "Осталось выплатить",
            "daysLeftMine": "Осталось получить",
            "daysOwedBefore": "Долг с прошлых расчётов",
            "dayRate": "по {rate}/ч",
            "dayRateNone": "без ставки",
            "owedMeNow": "Всего вам должны сейчас",
            "otherWeeksDue": "За другие недели ещё не выплачено: {sum}",
            "openCard": "Открыть карточку человека",
            "crOpen": "Отчёт заказчику",
            "crTitle": "Отчёт для {name}",
            "crThisWeek": "Эта неделя",
            "crLastWeek": "Прошлая неделя",
            "crThisMonth": "Этот месяц",
            "crLastMonth": "Прошлый месяц",
            "crCustom": "Свои даты",
            "crNameEs": "«{name}» по-испански",
            "crRemember": "Спросит один раз и запомнит.",
            "crEditNames": "Поправить названия по-испански",
            "crUntranslated": "Нет перевода: {names}. Заказчик увидит это как есть.",
            "crNoHours": "{date}: часы не записаны — {people}.",
            "crMoreDays": "И ещё дней: {n}.",
            "crNotIncluded": "В отчёт это не вошло.",
            "crLong": "Отчёт длинный: в Telegram или WhatsApp он может уйти не целиком. Надёжнее файл PDF.",
            "crTooLong": "Отчёт слишком длинный для сообщения. Отправьте файл PDF или выберите меньше дней.",
            "crWhat": "Что уйдёт",
            "crTotal": "Всего {hours}. Денег и ставок в отчёте нет.",
            "crEmpty": "За эти даты у этого заказчика нет часов.",
            "crTelegram": "Отправить в Telegram",
            "crWhatsApp": "Отправить в WhatsApp",
            "crPdf": "Файл PDF",
            "crPdfSent": "PDF пришёл вам в чат с ботом. Перешлите его заказчику.",
            "cmdOpen": "Голосовой ввод",
            "cmdMicWait": "Включаю микрофон…",
            "cmdSpeak": "Говорите",
            "cmdExamples": "Например:",
            "cmdExample1": "«Всем на обрезке по восемь часов»",
            "cmdExample2": "«Ахмеду аванс пятьдесят евро»",
            "cmdExample3": "«Сколько я должен Ахмеду?»",
            "cmdReady": "Готово",
            "cmdType": "Написать текстом",
            "cmdThinking": "Сейчас разберусь…",
            "cmdHeard": "Вы сказали: «{text}»",
            "cmdEdit": "Исправить",
            "cmdEditTitle": "Что спросить или записать",
            "cmdUnclear": "Не получилось понять",
            "cmdFailed": "Не получилось",
            "cmdAgain": "Сказать ещё раз",
            "cmdOthers": "Остальные",
            "cmdFind": "Найти…",
            "cmdNoOne": "Ничего похожего",
            "cmdBadValue": "Не подходит. Проверьте и впишите ещё раз",
            "cmdSkip": "Это не записывать",
            "cmdDrop": "Убрать",
            "cmdCheck": "Записать?",
            "cmdNothing": "Записывать нечего",
            "cmdWriting": "Записываю…",
            "cmdPartly": "Записалось не всё",
            "cmdYes": "Да, записать",
            "cmdNo": "Нет, сказать ещё раз",
            "cmdWritten": "Записано",
            "cmdWas": "было {v} →",
            "cmdWontWrite": "Не запишется: {why}",
            "cmdStepNow": "Записываю…",
            "cmdStepDone": "Записано",
            "cmdStepDoneWho": "Записано: {names}",
            "cmdStepFailedWho": "Не записано: {name}. {why}",
            "cmdStepLost": "ответа нет, записалось ли, неизвестно",
            "cmdStepLater": "ещё не записано",
            "cmdMaybe": "Возможно, это уже записано: ответ на первую отправку потерялся. Проверьте. ({why})",
            "cmdPast": "Прошлая запись не закончена",
            "cmdFinish": "Дописать",
            "cmdForget": "Не дописывать",
            "cmdLostHint": "Связь пропала. Кнопка «Дописать» отправит только остаток, дважды ничего не запишется.",
            "cmdPastAt": "Начато: {when}.",
            "cmdStepFailed": "Не записано: {why}",
            "cmdNeedsFirst": "сначала должно записаться то, что выше",
            "cmdKept": "часы тем временем изменили у: {names}",
            "cmdNoMic": "Телефон не дал микрофон. Разрешите его для Telegram в настройках телефона или напишите текстом.",
            "cmdNoRecord": "Записать звук здесь не получилось. Напишите текстом.",
            "cmdAskMore": "Спросить ещё",
            "cmdDelete": "Удалить?",
            "cmdGone": "Исчезнет насовсем, вернуть нельзя",
            "cmdYesDelete": "Да, удалить",
            "cmdYesBoth": "Да, записать и удалить",
            "cmdGo": "Открыть: {what}",
            "cmdGo.invite": "приглашение для {name}",
            "cmdGo.client_report": "отчёт для {name}"
        },
        "uk": {
            "givenForWeek": "за {r}",
            "givenPaidOn": "Виплачено {d}.",
            "givenAdvanceOn": "Видано {d}.",
            "givenCancelPayoutBtn": "Скасувати виплату",
            "givenCancelAdvanceBtn": "Скасувати аванс",
            "repRowSub": "{h} · зароблено {sum}",
            "repTapPerson": "Натисніть на людину",
            "jobNoPeople": "людей поки немає",
            "jobToday": "сьогодні {h}",
            "jobTodayNone": "сьогодні годин немає",
            "splitNoteJob": "0 год — на цьому полі не були. Якщо в когось години інші, натисніть кнопку нижче.",
            "splitByPeople": "По людях або за інший день",
            "nfClientsAll": "Показати всіх ({n})",
            "otherJobHours": "За цей день уже є {n} год на іншій роботі. Перевірте й запишіть знову.",
            "outboxBarNote": "Перевірте: записано не всім. Натисніть, щоб подивитися.",
            "outboxSeen": "Зрозуміло",
            "outboxNotKept": "Вхід застарів, а телефон не дав зберегти години. Запишіть їх на папері, закрийте застосунок і відкрийте знову.",
            "closeUnsaved": "На екрані є незбережене. Спочатку натисніть «Зберегти» або «Готово». Все одно закрити?",
            "moveAgainConfirm": "Це вже записано: минулого разу відповідь не дійшла. Записати ще раз?",
            "navTasks": "Роботи",
            "loading": "Завантаження...",
            "loginTitle": "Вхід",
            "loginStep1": "Відкрийте @{bot}",
            "loginStep2": "Натисніть «Поділитися»",
            "loginStep3": "Дочекайтеся схвалення керівника",
            "loginSubtitle": "Перевірка даних користувача...",
            "network.error": "Помилка мережі. Перевірте з'єднання.",
            "sessionExpired": "Вхід застарів. Закрийте застосунок і відкрийте його знову.",
            "closeApp": "Закрити застосунок",
            "outboxSaved": "Збережено в телефоні. Надішлеться саме, коли буде зв'язок.",
            "outboxSavedExpired": "Збережено в телефоні. Закрийте застосунок і відкрийте знову — надішлеться саме.",
            "outboxKeepOpen": "Не надіслано. Не закривайте застосунок: надішлеться, коли буде зв'язок.",
            "outboxBar": "Не надіслано: {n}. Надішлеться саме, коли буде зв'язок.",
            "outboxBarFailed": "Не записано: {n}. Натисніть, щоб подивитися.",
            "outboxTitle": "Ще не надіслано",
            "outboxEmpty": "Усе надіслано.",
            "outboxAll": "Всім",
            "outboxSendNow": "Надіслати зараз",
            "outboxRemove": "Прибрати",
            "outboxRemoveConfirm": "Прибрати? Ці години не запишуться.",
            "outboxRefused": "Не записано: {why}",
            "outboxSent": "Надіслано: {n}",
            "notSentMark": "не надіслано",
            "offlineOld": "Немає зв'язку, а на екрані були вчорашні дані. Коли з'явиться зв'язок, відкрийте «Сьогодні» знову.",
            "role.manager": "Керівник",
            "role.worker": "Працівник",
            "role.unknown": "Користувач",
            "back": "← Назад",
            "save": "Зберегти",
            "saved": "Збережено",
            "close": "Закрити",
            "cancel": "Скасувати",
            "empty": "Поки порожньо",
            "error": "Помилка",
            "tasksTitle": "Роботи",
            "status.draft": "чернетка",
            "status.active": "активна",
            "status.done": "завершена",
            "status.cancelled": "скасована",
            "taskClient": "Замовник",
            "taskLocations": "Поля",
            "taskDates": "Дати",
            "taskDescr": "Опис",
            "totalHours": "Годин разом",
            "totalEarned": "Зароблено разом",
            "enterHours": "Записати години",
            "finishTask": "Завершити роботу",
            "editTask": "Редагувати",
            "finishConfirm": "Роботу виконано? Години за минулі дні все одно можна записати, а саму роботу — повернути в активні",
            "finish": "Завершити",
            "taskFinished": "Роботу завершено",
            "taskTitle": "Назва",
            "taskDateStart": "Дата",
            "taskDateEnd": "До дати",
            "noLocations": "Полів поки немає",
            "taskNeedsClient": "Оберіть замовника",
            "hoursEntryTitle": "Години за роботу",
            "hoursSameAll": "Усім однаково",
            "hoursSameHint": "Одна цифра всім, у кого ще немає годин за цей день. Уже записані години не змінюються.",
            "hoursReason": "Чому змінюєте години?",
            "hoursReasonHint": "Наприклад: помилився при введенні, працювали до обіду",
            "hoursHintEmpty": "Введіть години хоча б одній людині",
            "hoursHintReason": "Вкажіть причину зміни",
            "hoursSaved": "Години збережено",
            "alreadyEntered": "вже внесено {n} год",
            "today": "Сьогодні",
            "hoursUnit": "год",
            "errorTitle": "Не вдалося завантажити",
            "retry": "Повторити",
            "hoursBad": "Впишіть години числом, наприклад 8 або 7,5 (не більше 24)",
            "rateBad": "Впишіть ставку числом, наприклад 12 або 12,50",
            "rateNoneShort": "немає ставки",
            "rateNone": "Ставку не вказано — години рахуються по 0 €",
            "rateNotSet": "не вказана",
            "rateSet": "Вказати ставку",
            "rateRequired": "Впишіть ставку: порожня або 0 не зберігається",
            "rateAddWithout": "Ставку не вказано. Поки її немає, години рахуються по 0 €. Додати без ставки?",
            "rateFrom": "Нова ставка діє з",
            "rateFromAll": "Без дати — на всі дні.",
            "rateFromHint": "Уже записані години не змінюються",
            "rateMoveConfirm": "Ставка {sum} діє з {date}. Для раніших днів залишиться попередня. Так?",
            "zeroHours": "Годин по 0 €: {h}",
            "zeroHoursSum": "Годин по 0 €: {h}. За ставкою це {sum}",
            "zeroRecalc": "Перерахувати",
            "zeroConfirm": "{name}: порахувати за ставкою {h}? Борг зросте на {sum}.",
            "zeroDone": "Перераховано: +{sum}",
            "dayNoRate": "Без ставки, години по 0 €: {names}",
            "hoursPickPerson": "Спочатку натисніть на поле потрібної людини",
            "dayOverLimit": "Не записано, вийшло б понад 24 год за день: {names}",
            "advRepeated": "Цей аванс уже був записаний, вдруге не додано",
            "advAgainConfirm": "{name}, {sum}: такий аванс уже записано (тоді не дійшла відповідь). Видати ще один такий самий?",
            "reportsTitle": "Звіти",
            "tabPayouts": "Виплати",
            "tabReports": "Підсумки",
            "teamTabPeople": "Люди",
            "teamTabInventory": "Інвентар",
            "topicData": "Дані",
            "topicAbout": "Про замовника",
            "topicJob": "Робота",
            "topicCrew": "Люди й години",
            "topicStock": "На складі",
            "topicWho": "У кого",
            "clientAboutSum": "назва, нотатка",
            "fieldsOne": "{n} поле",
            "fieldsFew": "{n} поля",
            "fieldsMany": "{n} полів",
            "lastEntryOn": "Останній запис: {d}",
            "repTasksTotal": "Усього робіт",
            "repTasksActive": "Активних",
            "repTasksDone": "Завершених",
            "repHoursTotal": "Годин всього",
            "repPayroll": "Зароблено за період",
            "repByWorker": "За людьми",
            "repByClient": "За замовниками",
            "repMyHours": "Мої години: {n} год",
            "repEmpty": "За період немає даних",
            "payPreview": "Перевірити розрахунок",
            "payrollEmpty": "Немає даних за період",
            "payStart": "Початок",
            "payEnd": "Кінець",
            "teamTitle": "Люди",
            "teamAdd": "Додати людину",
            "clientsAdd": "Додати замовника",
            "itemAdd": "Додати предмет",
            "workerName": "Ім'я",
            "workerPhone": "Телефон",
            "workerRate": "Ставка/год",
            "profile.active": "Працює",
            "profile.inactive": "Більше не працює",
            "clientsTitle": "Замовники",
            "clientName": "Ім’я або назва",
            "clientNotes": "Нотатка (можна порожньо)",
            "locationName": "Нове поле",
            "locationDelete": "Видалити",
            "locSetPlace": "Вказати місце",
            "voiceRecord": "Записати голосове",
            "voiceAllow": "Дозвольте мікрофон, якщо телефон запитає…",
            "voiceRecording": "Триває запис",
            "voiceStop": "Стоп і зберегти",
            "voiceCancel": "Скасувати",
            "voiceSaving": "Зберігаємо…",
            "voiceRetry": "Зберегти запис",
            "voiceNotSaved": "Запис не збережено.",
            "voiceUnsaved": "Голосове для поля «{name}» не збережено. Відкрийте картку замовника.",
            "voiceLabel": "Голосове: як проїхати",
            "voiceListen": "Слухати",
            "voiceAgain": "Записати заново",
            "voiceDelete": "Видалити голосове",
            "voiceDeleteConfirm": "Видалити голосове?",
            "voiceSaved": "Голосове збережено",
            "voiceDeleted": "Голосове видалено",
            "voiceShort": "Запис занадто короткий.",
            "voiceNoMic": "Телефон не дав доступу до мікрофона. Дозвольте його для Telegram у налаштуваннях телефону або напишіть, як проїхати, текстом.",
            "voiceUnsupported": "Записати тут не вдалося. Напишіть, як проїхати, текстом.",
            "locNoteAdd": "Написати, як проїхати",
            "locNoteEdit": "Змінити «як проїхати»",
            "locNoteLabel": "Як проїхати — це побачить працівник",
            "locNotePh": "Де заїзд, коли їхати",
            "locNoteSave": "Зберегти примітку",
            "locNoteForWorker": "Працівник прочитає:",
            "locNoPoint": "Точки на карті немає",
            "locHasLink": "Є посилання на карту",
            "locHasPoint": "Точка на карті є",
            "mapHere": "Я зараз тут",
            "mapByNumber": "№ за кадастром",
            "mapHint": "Натисніть на поле на знімку",
            "mapCheckPin": "Телефон не повідомив точність: перевірте точку на знімку.",
            "mapZoomHint": "Тепер натисніть на поле ще раз",
            "mapSearching": "Шукаю місце…",
            "mapServicesDown": "Іспанські бази не відповідають. Точку можна зберегти, опис напишіть самі.",
            "mapNoData": "Для цієї точки даних немає. Точку можна зберегти, опис напишіть самі.",
            "mapTextPh": "Місце і культура",
            "mapReplaceConfirm": "Замінити ваш текст на «{text}»?",
            "mapInaccurate": "Телефон визначає місце неточно (±{m} м), точку не поставлено. Натисніть ще раз або натисніть на знімок.",
            "mapDenied": "Застосунку не дозволили дізнатися, де ви. Дозвольте це в налаштуваннях або натисніть на знімок.",
            "mapNoLocation": "Телефон не зміг визначити місце. Натисніть на знімок.",
            "mapLoadFailed": "Карта не завантажилась. Перевірте зв’язок і відкрийте ще раз.",
            "mapProvince": "Провінція",
            "mapTown": "Муніципалітет",
            "mapFind": "Знайти",
            "mapNumberBad": "Виберіть муніципалітет і впишіть обидва числа.",
            "mapSaved": "Місце збережено",
            "todayHowTo": "Як проїхати",
            "crop.citrus": "цитрусові",
            "crop.orange": "апельсини",
            "crop.mandarin": "мандарини",
            "crop.lemon": "лимони",
            "crop.grapefruit": "грейпфрути",
            "crop.fruit": "фруктові",
            "crop.nuts": "горіхи",
            "crop.olive": "оливки",
            "crop.vine": "виноградник",
            "crop.arable": "рілля",
            "crop.vegetables": "город",
            "crop.greenhouse": "теплиці",
            "crop.almond": "мигдаль",
            "crop.carob": "ріжкове дерево",
            "crop.rice": "рис",
            "crop.wheat": "пшениця",
            "crop.corn": "кукурудза",
            "crop.barley": "ячмінь",
            "crop.fallow": "під паром",
            "crop.sunflower": "соняшник",
            "crop.alfalfa": "люцерна",
            "crop.potato": "картопля",
            "crop.grape": "виноград",
            "crop.peach": "персики",
            "crop.nectarine": "нектарини",
            "crop.apricot": "абрикоси",
            "crop.pear": "груші",
            "crop.apple": "яблука",
            "crop.cherry": "черешня",
            "crop.plum": "сливи",
            "crop.walnut": "волоський горіх",
            "crop.pistachio": "фісташки",
            "crop.pepper": "перець",
            "crop.melon": "дині",
            "crop.lettuce": "салат",
            "crop.watermelon": "кавуни",
            "crop.onion": "цибуля",
            "crop.artichoke": "артишоки",
            "crop.tomato": "помідори",
            "crop.kiwi": "ківі",
            "crop.persimmon": "хурма",
            "crop.loquat": "мушмула",
            "crop.pomegranate": "гранати",
            "crop.fig": "інжир",
            "crop.avocado": "авокадо",
            "locationAdded": "Поле додано",
            "locationDeleted": "Поле видалено",
            "clientSaved": "Збережено",
            "itemName": "Що за предмет?",
            "pickHolder": "Кому видати?",
            "inventoryEmpty": "Поки немає предметів. Натисніть «Додати предмет»",
            "navHours": "Години",
            "navMoney": "Гроші",
            "todayTitle": "Сьогодні",
            "todayNoTasks": "Сьогодні роботи немає",
            "todayNotPlaced": "На сьогодні вас ще не призначили",
            "todayHoursLabel": "Записано сьогодні",
            "hint.dismiss": "Зрозуміло",
            "hint.m1": "Зранку натисніть «Призначити роботу», увечері — «Записати години за сьогодні».",
            "payRowEarned": "Зароблено",
            "payRowAdvances": "Аванси",
            "myMoney": "Мої гроші",
            "language": "Мова",
            "moneyTitle": "Гроші",
            "moneyGiveAdvance": "Видати аванс",
            "advWho": "Кому",
            "advAmountLabel": "Сума, €",
            "advDateLabel": "Дата",
            "advAmountError": "Впишіть суму числом більше нуля, наприклад 20 або 12,50",
            "advSaved": "Аванс видано",
            "moneyHours": "Години",
            "moneyEarned": "Зароблено",
            "moneyRate": "Ставка/год",
            "moneyInventory": "Інвентар на руках",
            "moneyNoInventory": "Інвентарю на руках немає",
            "dashTitle": "Сьогодні",
            "tasksNone": "Робіт немає.",
            "tasksMore": "Показати ще",
            "jobNoHoursPlaced": "Годин немає · призначали {d}",
            "jobNoHoursCreated": "Годин немає · створена {d}",
            "segActive": "Активні",
            "segDone": "Завершені",
            "moneyOpenReports": "Звіти",
            "webapp_not_registered": "Вас ще немає в системі. Відкрийте бота та надішліть свій номер — після схвалення керівником з'явиться доступ.",
            "webapp_deactivated": "Доступ вимкнено. Зверніться до керівника.",
            "open_bot_btn": "Відкрити бота",
            "sumLastEntries": "Останні записи",
            "sumNoEntries": "Записів немає",
            "profile.status": "Статус",
            "authFailed": "Не вдалося увійти. Закрийте застосунок і відкрийте його знову з меню бота.",
            "openViaBot": "Відкрийте застосунок через меню бота в Telegram.",
            "advWhoPick": "Оберіть людину",
            "advWhoError": "Оберіть, кому аванс",
            "hoursSameAllDone": "У всіх уже є години за цей день. Щоб змінити, зніміть «Усім однаково».",
            "moneyRest": "Інші: {n}",
            "personOwedNow": "Винні зараз",
            "advGiveSum": "Видати аванс {sum}",
            "dashOfTotal": "{b} з {a}",
            "peopleOne": "{n} людина",
            "peopleFew": "{n} людини",
            "peopleMany": "{n} людей",
            "jobsOne": "{n} робота",
            "jobsFew": "{n} роботи",
            "jobsMany": "{n} робіт",
            "dayEmptyTitle": "На сьогодні роботу ще не призначено",
            "dayAssign": "Призначити роботу",
            "annTitle": "Написати людям",
            "annTo": "Кому",
            "annAll": "Усім",
            "annJob": "Одній роботі",
            "annPerson": "Одній людині",
            "annNoJobs": "Сьогодні й завтра на роботи нікого не поставлено.",
            "annText": "Що передати",
            "annHint": "Пишіть як зазвичай, перекладемо самі.",
            "annHintVoice": "Можна й у мікрофон: «Оголоси всім: …»",
            "annNext": "Далі",
            "annNeedTo": "Виберіть, кому.",
            "annNeedText": "Напишіть, що передати.",
            "annTranslating": "Перекладаємо…",
            "annCount": "Отримають: {n}",
            "annNoOne": "Ніхто не отримає",
            "annLang.ru": "Російською",
            "annLang.uk": "Українською",
            "annLang.es": "Іспанською",
            "annUntranslated": "Перекладу немає: отримають ваш текст.",
            "annNoTelegram": "Не отримають, немає Telegram: {names}",
            "annNoTg": "немає Telegram",
            "annSend": "Надіслати",
            "annBack": "Назад",
            "annSent": "Надіслано: {n}",
            "annAgainConfirm": "Це вже надіслано: минулого разу відповідь не дійшла. Надіслати ще раз?",
            "annYours": "Ви написали",
            "showOriginal": "Оригінал",
            "hideOriginal": "Сховати оригінал",
            "dayAtWork": "на роботі",
            "dayHoursWritten": "години записано",
            "dayHoursWrittenOf": "години записано в {b} з {a}",
            "dayNoHours": "немає годин",
            "dayOff": "Не на роботі:",
            "dayWriteHours": "Записати години за сьогодні",
            "dayChangeHours": "Змінити години за сьогодні",
            "dayYesterday": "Учора",
            "dayYesterdayNobody": "Учора ніхто не працював.",
            "dayTapPerson": "Натисніть на людину, щоб виправити її години.",
            "dayPeopleTitle": "Хто їде?",
            "dayAll": "Усі {n}",
            "dayManagerTag": "керівник",
            "dayAssignN": "Призначити: {n}",
            "dayTickPeople": "Позначте людей",
            "dayAssigned": "{n} на «{job}»",
            "dayPickJobFor": "На яку роботу сьогодні?",
            "dayHoursTitle": "Години за сьогодні",
            "dayAllBy": "Усім по",
            "dayWriteAll": "Записати всім по {h}",
            "dayWrittenAll": "Записано: {n} по {h}",
            "dayKeptOwn": "Свої години залишились: {names}",
            "dayHoursNote": "У кого було менше чи більше — натисніть на людину й поставте її години.",
            "dayDone": "Готово",
            "askTitle": "Роботу закінчили?",
            "askTitleMany": "Які роботи закінчили?",
            "askSaved": "Години вже записані.",
            "askSavedMany": "Години вже записані. Позначте закінчені.",
            "askYes": "Так, закінчили",
            "askYesN": "Так, закінчили: {n}",
            "askNo": "Ні, ще продовжимо",
            "askNoAll": "Ні, все продовжимо",
            "askQuiet": "{job}: нікого не було {days}. Закрити?",
            "daysOne": "{n} день",
            "daysFew": "{n} дні",
            "daysMany": "{n} днів",
            "dayOtherHours": "Інша кількість годин",
            "dayOtherPh": "наприклад 6,5",
            "dayWrite": "Записати",
            "dayNotWorkedDone": "{name}: не працював(ла)",
            "dayHoursSaved": "{name}: {h}",
            "dayHistoryNote": "Усі зміни зберігаються в історії: хто, коли і що змінив.",
            "dayPersonToday": "Сьогодні, {d} · {job}",
            "dayPersonYesterday": "Учора, {d} · {job}",
            "dayNotWorkedToday": "Сьогодні не працював(ла)",
            "dayNotWorked": "Не працював(ла)",
            "searchPh": "Знайти…",
            "searchNothing": "Нічого не знайдено",
            "appLanguage": "Ваша мова в застосунку",
            "teamEmpty": "Поки нікого немає. Натисніть «Додати людину»",
            "teamInactive": "Більше не працюють: {n}",
            "personLang": "Мова людини",
            "workerPhoneHint": "За цим номером бот упізнає людину: увійти можна лише з Telegram на цьому номері. Пишіть з кодом країни: +34…, +380…",
            "workerPhoneShort": "Номер неповний — потрібно не менше 9 цифр",
            "inviteTitle": "Запрошення для {name}",
            "inviteScan": "Нехай наведе камеру телефона на код.",
            "inviteHint": "Надішліть посилання. {name} натисне на нього, потім «Поділитися» — і увійде.",
            "inviteWhatsapp": "Надіслати у WhatsApp",
            "inviteTelegram": "Надіслати в Telegram",
            "inviteQr": "QR-код",
            "joinTitle": "Вас запросили",
            "joinAsk": "Натисніть «Поділитися» — і все.",
            "joinShare": "Поділитися",
            "joinWait": "Перевіряємо…",
            "joinWrongPhone": "Це запрошення для іншого номера. Зверніться до керівника.",
            "joinDead": "Це посилання більше не працює. Попросіть керівника надіслати нове.",
            "joinFailed": "Не вдалося. Натисніть ще раз.",
            "joinOld": "Натисніть «Відкрити бота», потім кнопку внизу екрана.",
            "inviteSend": "Запросити",
            "inviteCopy": "Скопіювати посилання",
            "inviteCopied": "Скопійовано",
            "inviteCopyFailed": "Не вдалося скопіювати — виділіть посилання пальцем",
            "inviteUntil": "Посилання діє до {date} і спрацьовує один раз. Увійти можна лише з Telegram на номері {phone}.",
            "inviteRenew": "Нове посилання",
            "inviteRevoke": "Скасувати посилання",
            "inviteKillConfirm": "Це посилання перестане працювати, навіть якщо ви його вже надіслали. Продовжити?",
            "inviteRenewed": "Нове посилання готове",
            "inviteRevoked": "Посилання скасовано",
            "inviteState.invited": "Запрошений, ще не зайшов",
            "inviteState.expired": "Запрошення минуло",
            "inviteState.none": "Ще не зайшов",
            "teamFilterAll": "Усі",
            "teamFilterWaiting": "Ще не зайшли: {n}",
            "personInviteHint": "Надішліть запрошення: людина відкриє посилання і натисне «Поділитися».",
            "personTgOff": "Відключити Telegram",
            "personTgOffConfirm": "Відключити Telegram у {name}? Застосунок перестане відкриватися з цього акаунта. Якщо увійшла не та людина, спершу виправте телефон у картці: з тим самим номером вона увійде знову.",
            "personTgOffDone": "Telegram відключено",
            "personAdded": "Додано: {name}",
            "personGoneNote": "Більше не працює — у списках не показується",
            "personNoPhone": "не вказано",
            "personTgYes": "вже в боті",
            "personTgNo": "ще не в боті",
            "personTgHint": "Щоб увійти: відкрити бота @{bot} і натиснути «Поділитися». Номер має збігатися з телефоном вище.",
            "personEdit": "Змінити ім’я, ставку, телефон",
            "personDeactivate": "Позначити: більше не працює",
            "personDeactivateConfirm": "{name} більше не працює? Ім’я зникне зі списків, години й гроші збережуться. Повернути можна внизу вкладки «Люди».",
            "personDeactivateItems": "На руках: {items} — не забудьте забрати.",
            "personDeactivated": "Прибрано зі списку: {name}",
            "personRestore": "Повернути до списку",
            "personRestored": "Знову в списку: {name}",
            "personLeftOffer": "З цим телефоном раніше працював(ла) {name}. Колишні години та гроші — у старій картці.",
            "personLeftManager": "Це картка керівника: повернуться і права керівника.",
            "personLeftRate": "Нова ставка {sum} — з сьогоднішнього дня.",
            "personLeftRestore": "Повернути стару картку",
            "personLeftNew": "Це інша людина — додати",
            "invGive": "Видати предмет",
            "invGiveTo": "Видати: {name}",
            "invPickItem": "Який предмет?",
            "invNothingToGive": "На складі порожньо. Додайте предмети або натисніть «Докупили» на вкладці «Інвентар».",
            "invMoved": "{item} → {name}",
            "invToStock": "На склад",
            "invStock": "На складі",
            "invPassTo": "Кому передати?",
            "itemNamePh": "Наприклад: секатор, рукавиці (пари)",
            "clientsEmpty": "Поки немає замовників. Натисніть «Додати замовника»",
            "locationDeleteConfirm": "Видалити поле «{name}»?",
            "fieldAdd": "＋ Додати поле",
            "locRename": "Змінити назву",
            "locNameSave": "Зберегти назву",
            "locNameTaken": "У цього замовника вже є поле з такою назвою.",
            "locationDeleteJob": "Воно стоїть в активній роботі {jobs} і зникне з неї.",
            "locationDeleteJobs": "Воно стоїть в активних роботах {jobs} і зникне з них.",
            "locationDeleteMore": "та ще {n}",
            "locationDeletePeople": "Сьогодні туди призначено: {n}.",
            "clientAddNext": "Далі — поля",
            "clientAdded": "Замовника додано. Тепер додайте його поля",
            "personTgNoPhone": "Впишіть телефон (кнопка нижче) — за ним бот упізнає людину, коли вона увійде.",
            "invPcs": "{n} шт.",
            "invTotal": "Усього {n}",
            "invInStock": "на складі {n}",
            "invInStockNow": "Зараз на складі: {n} шт.",
            "invViewItems": "Предмети",
            "invViewPeople": "У кого що",
            "invGiveShort": "Видати",
            "invGiveFromStock": "Видати зі складу",
            "invRestock": "Докупили",
            "invRestockTitle": "Докупили: {item}",
            "invRestockOk": "Додати на склад: {n} шт.",
            "invRestocked": "{item}: на складі стало {n} шт.",
            "invNobodyHas": "Поки ні в кого",
            "invTakeAll": "Забрати в усіх на склад",
            "invTakeAllConfirm": "«{item}»: повернути на склад усе, що на руках ({n} шт.)?",
            "invTookAll": "{item}: усе на складі, {n} шт.",
            "invWriteOffStock": "Списати зі складу (зламані або загублені)",
            "invWriteOffTitle": "Списати: {item}",
            "invWriteOffNote": "Зламані або загублені — приберемо з рахунку.",
            "invWriteOffOk": "Списати {n} шт.",
            "invWrittenOffN": "{item}: списано {n} шт.",
            "invDelete": "Видалити предмет зі списку",
            "invDeleteConfirm": "Видалити «{item}» зовсім? Усі {n} шт. зникнуть зі списку.",
            "invDeleted": "Видалено: {item}",
            "invOnHands": "{name}: на руках {n} шт.",
            "invHowMany": "Скільки?",
            "invReturnN": "Повернути на склад: {n} шт.",
            "invReturnedN": "{item}: {n} шт. знову на складі ({name})",
            "invPassN": "Передати іншому: {n} шт.",
            "invBrokeN": "Списати {n} шт. (зламав або загубив)",
            "invBrokeConfirm": "«{item}»: списати {n} шт. ({name})? Вони зникнуть з рахунку.",
            "invGiveTitle": "Видати: {item}",
            "invPassTitle": "Передати: {item}",
            "invEach": "Скільки штук кожному",
            "invWho": "Кому",
            "invAllOnJob": "Усім на «{job}»: {n}",
            "invAllToday": "Усім, хто сьогодні на роботі: {n}",
            "invEveryone": "Усім: {n}",
            "invHas": "вже має {n} шт.",
            "invTickPeople": "Позначте, кому",
            "invGiveOk": "Видати по {each} шт. — {people}, усього {total}",
            "invPassOk": "Передати по {each} шт. — {people}, усього {total}",
            "invShort": "Не вистачає: є {have} шт., а треба {need}",
            "invGiven": "{item}: видано {total} шт. — {people}",
            "invPassed": "{item}: передано {total} шт. — {people}",
            "invKeepStockBtn": "Залишити на складі",
            "invQty": "Скільки штук?",
            "invAddHint": "Купили партію — впишіть, скільки всього. Потім одразу можна роздати.",
            "invAddedN": "Додано: {item}, {n} шт.",
            "invMerged": "«{item}» уже був — додали {n} шт., на складі стало {stock}",
            "invPassShort": "Передати",
            "todayField": "Поле",
            "todayMap": "Відкрити карту",
            "myHours": "Мої години",
            "myHoursEmpty": "Годин поки немає",
            "hoursChanged": "Керівник змінив: було {was}, стало {now}",
            "givenTitle": "Історія виплат",
            "givenTitleMine": "Мої виплати",
            "givenEmpty": "Виплат поки не було",
            "givenAdvance": "аванс",
            "givenPayout": "виплата",
            "givenPayoutWeek": "виплата за {r}",
            "givenCancelled": "скасовано {d}",
            "givenCancelledBy": "скасовано {d} · {name}",
            "givenCancelPayoutConfirm": "Скасувати виплату {sum}? {name}, {d}. Ця сума повернеться в борг.",
            "givenCancelAdvanceConfirm": "Скасувати аванс {sum}? {name}, {d}. Він більше не відніматиметься.",
            "givenCancelDone": "Скасовано",
            "givenMore": "Показати ще",
            "givenAll": "Показати все",
            "repPaid": "Виплачено",
            "repToPayNow": "До виплати зараз",
            "repAhead": "Видано наперед",
            "showOlder": "Показати раніше",
            "myItems": "У мене на руках",
            "payUnpaidTitle": "Розрахунок закрито, гроші не виплачені",
            "payMarkPaid": "Виплачено",
            "payMarkConfirm": "{name}: {sum} за розрахунок {d}. Гроші виплачені?",
            "payEverything": "Виплатити все ({sum})",
            "payGiven": "Скільки виплатили",
            "payRestNote": "Якщо виплатили лише частину, решта залишиться боргом.",
            "payRestWeekNote": "Якщо виплатили лише частину, решта залишиться боргом за цей тиждень.",
            "payGive": "Виплачено {sum}",
            "payAmountError": "Впишіть суму числом, наприклад 20 або 12,50: більше нуля і не більше {sum}",
            "payWeekAll": "Позначити: усім виплачено",
            "weekAllPaidThis": "За цей тиждень всім виплачено",
            "weekAllPaid": "За {r} всім виплачено",
            "weekPaidNoHours": "Години за цей тиждень записані не всім.",
            "weekPaidNoRate": "Є години без ставки: гроші за них не пораховані.",
            "payWeekAllConfirm": "{r}. Виплатили за цей тиждень всім: {n} осіб, {sum}?",
            "payMarked": "Позначено: виплачено",
            "weekThis": "Цей тиждень",
            "weekPayTotal": "Разом до виплати",
            "payRounding": "Копійки округлення",
            "weekAhead": "видано наперед {sum}",
            "weekNothing": "За цей тиждень нічого немає",
            "weekStartLabel": "Тиждень починається з",
            "weekStartSaved": "Початок тижня збережено",
            "weekStatusPaid": "виплачено {d}",
            "matrixNoPeople": "На цій роботі поки нікого немає",
            "matrixNoDays": "Днів з годинами поки немає",
            "reopenTask": "Повернути в активні",
            "taskDelete": "Видалити роботу",
            "taskDeleteConfirm": "Видалити роботу «{job}»?",
            "taskDeleteField": "Поле: {field}",
            "taskDeletePeople": "Туди призначено: {n}",
            "taskDeleteNobody": "Туди нікого не призначено",
            "taskDeleted": "Роботу видалено",
            "taskDeleteUnsent": "Години за цією роботою ще в телефоні й не надіслані. Видалити не можна.",
            "taskDeleteHasHours": "У цій роботі вже є години. Видалити не можна, можна завершити.",
            "taskReopened": "Робота знову в активних",
            "taskDoneUntil": "Завершена. Години можна записати за дні до {d} включно",
            "taskDoneClosed": "Завершена. Щоб записати години, поверніть роботу в активні",
            "taskClientMoves": "Години цієї роботи у звітах перейдуть до нового замовника",
            "dayLateTitle": "Години не записано",
            "dayLateJob": "{job}: немає годин, {n}",
            "dayLateMore": "Показати ще {n}",
            "dayHoursTitlePast": "Години за минулий день",
            "dayPastNobody": "Цього дня нікого не було.",
            "dayPastNote": "Натисніть на людину, щоб поставити її години або позначити, що її не було.",
            "askNotAll": "Години записано не всім.",
            "askNotAllMany": "Години записано не всім. Позначте закінчені.",
            "askNoHours": "Немає годин: {names}",
            "askNoHoursDay": "Немає годин за {d}: {names}",
            "dayHoursTitleY": "Години за вчора",
            "tabChanges": "Зміни",
            "changesTitle": "Хто що змінював",
            "changesMore": "Показати ще",
            "changesEmpty": "Поки ніхто нічого не змінював",
            "repByField": "По полях",
            "repNoField": "Без поля",
            "repSeveralFields": "кілька полів",
            "matrixEarlier": "‹ Раніше",
            "invDeleteHeld": "«{item}» на руках: {who}. Видалити можна лише зі складу. Забрати в усіх на склад?",
            "dayNewTitle": "Робота на сьогодні",
            "dnWhat": "Що робимо",
            "dnOther": "Інше…",
            "dnTitlePh": "наприклад, збір апельсинів",
            "dnFieldNew": "＋ Нове поле",
            "dnClientOf": "замовник: {name}",
            "dnNoField": "Без поля",
            "dnAllFields": "Показати всі поля: {n}",
            "dnNeedWhat": "Напишіть, що робимо",
            "dnNeedField": "Оберіть поле",
            "dnWhoSame": "позначені ті, хто на «{job}»",
            "dnWhoYesterday": "позначені ті, хто був учора",
            "dnWhoDay": "позначені ті, хто був {d}",
            "nfOptional": "можна пізніше",
            "nfName": "Назва поля",
            "nfWhere": "Місце на карті",
            "nfMapHint": "На карті, кнопкою «Я зараз тут» або за номером кадастру.",
            "nfClientAdd": "＋ Новий замовник",
            "nfAlready": "Уже є, натисніть, щоб узяти:",
            "nfNeedName": "Напишіть назву поля",
            "nfNeedClient": "Напишіть ім’я замовника",
            "nfFieldExists": "У цього замовника вже є таке поле. Натисніть на нього під назвою.",
            "nfClientExists": "Такий замовник уже є. Натисніть на нього під ім’ям.",
            "nfReturn": "Потім повернетесь до призначення: поле вже буде обране.",
            "askTitleField": "Поле закінчили?",
            "askTitleFields": "Які поля закінчили?",
            "dayEditPeople": "Змінити людей",
            "dayUnplaceAll": "Зняти всіх із цієї роботи",
            "dayUnplaced": "Сьогодні нікого на «{job}»",
            "dayTodaySame": "Сьогодні туди ж",
            "dayLastTitle": "Останній робочий день",
            "dayJobDone": "Роботу закінчено",
            "dayJobToday": "На сьогодні вже призначена",
            "dayJobNotToday": "Сьогодні ця робота не триває",
            "dayCopySkipped": "Не поставлені, відключені: {names}",
            "dayOtherJob": "Інша робота",
            "dayAlso": "сьогодні ще: {job}",
            "dayTotal": "усього за день: {h}",
            "dayNotHere": "На цьому полі не був(ла)",
            "dayNotHereDone": "{name}: не був(ла) на «{job}»",
            "splitOwn": "записано окремо",
            "splitSum": "Усього за день: {h}",
            "splitNote": "0 год — на цьому полі не були. Якщо в однієї людини інакше, закрийте віконце й натисніть на неї.",
            "splitSave": "Записати все",
            "splitSaved": "Записано: {n}",
            "taskPeopleToday": "Хто їде сьогодні",
            "weekLast": "Минулий тиждень",
            "weeksAgoOne": "{n} тиждень тому",
            "weeksAgoFew": "{n} тижні тому",
            "weeksAgoMany": "{n} тижнів тому",
            "weekTitle": "{name}: {days}",
            "calDue": "до виплати",
            "calNotGiven": "не виплачено",
            "calPaid": "✓ виплачено",
            "allPaid": "Усе виплачено",
            "allPaidNoHours": "Години записані не за всі дні.",
            "weekByAdvance": "з них авансом {sum}",
            "weekAdvanceOver": "Аванс {sum}: на {over} більше, ніж зароблено за тиждень",
            "calOwedMe": "вам винні",
            "calSettled": "пораховано",
            "sumDue": "До виплати за цей тиждень",
            "sumOwedMe": "Вам винні за цей тиждень",
            "sumPaid": "Виплачено за цей тиждень",
            "sumSettled": "Пораховано за цей тиждень",
            "stNotPaid": "ще не виплачено",
            "stPaidNoDate": "виплачено",
            "stSettled": "виплату ще не позначено",
            "factAdvance": "Аванс",
            "factGiven": "Вже виплачено",
            "factGivenMine": "Вже отримали",
            "daysShow": "Показати по днях",
            "daysHide": "Сховати дні",
            "daysLeft": "Залишилося виплатити",
            "daysLeftMine": "Залишилося отримати",
            "daysOwedBefore": "Борг з минулих розрахунків",
            "dayRate": "по {rate}/год",
            "dayRateNone": "без ставки",
            "owedMeNow": "Усього вам винні зараз",
            "otherWeeksDue": "За інші тижні ще не виплачено: {sum}",
            "openCard": "Відкрити картку людини",
            "crOpen": "Звіт замовнику",
            "crTitle": "Звіт для {name}",
            "crThisWeek": "Цей тиждень",
            "crLastWeek": "Минулий тиждень",
            "crThisMonth": "Цей місяць",
            "crLastMonth": "Минулий місяць",
            "crCustom": "Свої дати",
            "crNameEs": "«{name}» іспанською",
            "crRemember": "Запитає один раз і запам’ятає.",
            "crEditNames": "Виправити назви іспанською",
            "crUntranslated": "Немає перекладу: {names}. Замовник побачить це як є.",
            "crNoHours": "{date}: години не записані — {people}.",
            "crMoreDays": "І ще днів: {n}.",
            "crNotIncluded": "У звіт це не увійшло.",
            "crLong": "Звіт довгий: у Telegram чи WhatsApp він може піти не повністю. Надійніше файл PDF.",
            "crTooLong": "Звіт задовгий для повідомлення. Надішліть файл PDF або виберіть менше днів.",
            "crWhat": "Що буде надіслано",
            "crTotal": "Усього {hours}. Грошей і ставок у звіті немає.",
            "crEmpty": "За ці дати в цього замовника немає годин.",
            "crTelegram": "Надіслати в Telegram",
            "crWhatsApp": "Надіслати у WhatsApp",
            "crPdf": "Файл PDF",
            "crPdfSent": "PDF прийшов вам у чат із ботом. Перешліть його замовнику.",
            "cmdOpen": "Голосове введення",
            "cmdMicWait": "Вмикаю мікрофон…",
            "cmdSpeak": "Говоріть",
            "cmdExamples": "Наприклад:",
            "cmdExample1": "«Усім на обрізці по вісім годин»",
            "cmdExample2": "«Ахмеду аванс п’ятдесят євро»",
            "cmdExample3": "«Скільки я винен Ахмеду?»",
            "cmdReady": "Готово",
            "cmdType": "Написати текстом",
            "cmdThinking": "Зараз розберуся…",
            "cmdHeard": "Ви сказали: «{text}»",
            "cmdEdit": "Виправити",
            "cmdEditTitle": "Що запитати або записати",
            "cmdUnclear": "Не вдалося зрозуміти",
            "cmdFailed": "Не вдалося",
            "cmdAgain": "Сказати ще раз",
            "cmdOthers": "Інші",
            "cmdFind": "Знайти…",
            "cmdNoOne": "Нічого схожого",
            "cmdBadValue": "Не підходить. Перевірте і впишіть ще раз",
            "cmdSkip": "Це не записувати",
            "cmdDrop": "Прибрати",
            "cmdCheck": "Записати?",
            "cmdNothing": "Записувати нічого",
            "cmdWriting": "Записую…",
            "cmdPartly": "Записалося не все",
            "cmdYes": "Так, записати",
            "cmdNo": "Ні, сказати ще раз",
            "cmdWritten": "Записано",
            "cmdWas": "було {v} →",
            "cmdWontWrite": "Не запишеться: {why}",
            "cmdStepNow": "Записую…",
            "cmdStepDone": "Записано",
            "cmdStepDoneWho": "Записано: {names}",
            "cmdStepFailedWho": "Не записано: {name}. {why}",
            "cmdStepLost": "відповіді немає, чи записалося, невідомо",
            "cmdStepLater": "ще не записано",
            "cmdMaybe": "Можливо, це вже записано: відповідь на першу відправку загубилася. Перевірте. ({why})",
            "cmdPast": "Минулий запис не закінчено",
            "cmdFinish": "Дописати",
            "cmdForget": "Не дописувати",
            "cmdLostHint": "Зв’язок зник. Кнопка «Дописати» надішле лише решту, двічі нічого не запишеться.",
            "cmdPastAt": "Почато: {when}.",
            "cmdStepFailed": "Не записано: {why}",
            "cmdNeedsFirst": "спочатку має записатися те, що вище",
            "cmdKept": "години тим часом змінили в: {names}",
            "cmdNoMic": "Телефон не дав доступу до мікрофона. Дозвольте його для Telegram у налаштуваннях телефону або напишіть текстом.",
            "cmdNoRecord": "Записати звук тут не вдалося. Напишіть текстом.",
            "cmdAskMore": "Запитати ще",
            "cmdDelete": "Видалити?",
            "cmdGone": "Зникне назавжди, повернути не можна",
            "cmdYesDelete": "Так, видалити",
            "cmdYesBoth": "Так, записати і видалити",
            "cmdGo": "Відкрити: {what}",
            "cmdGo.invite": "запрошення для {name}",
            "cmdGo.client_report": "звіт для {name}"
        },
        "es": {
            "givenForWeek": "de {r}",
            "givenPaidOn": "Pagado el {d}.",
            "givenAdvanceOn": "Entregado el {d}.",
            "givenCancelPayoutBtn": "Anular el pago",
            "givenCancelAdvanceBtn": "Anular el adelanto",
            "repRowSub": "{h} · ganado {sum}",
            "repTapPerson": "Pulse una persona",
            "jobNoPeople": "sin personas todavía",
            "jobToday": "hoy {h}",
            "jobTodayNone": "hoy sin horas",
            "splitNoteJob": "0 h: no estuvo en este campo. Si alguien tiene otras horas, pulse el botón de abajo.",
            "splitByPeople": "Por persona o de otro día",
            "nfClientsAll": "Ver todos ({n})",
            "otherJobHours": "Ese día ya hay {n} h en otro trabajo. Revise y vuelva a anotar.",
            "outboxBarNote": "Revise: no se anotó a todos. Toque para ver.",
            "outboxSeen": "Entendido",
            "outboxNotKept": "La sesión ha caducado y el teléfono no ha podido guardar las horas. Apúntelas en papel, cierre la aplicación y ábrala de nuevo.",
            "closeUnsaved": "Hay datos sin guardar en la pantalla. Primero pulse «Guardar» o «Listo». ¿Cerrar de todos modos?",
            "moveAgainConfirm": "Esto ya está anotado: la vez anterior no llegó la respuesta. ¿Anotarlo otra vez?",
            "navTasks": "Trabajos",
            "loading": "Cargando...",
            "loginTitle": "Entrar",
            "loginStep1": "Abra @{bot}",
            "loginStep2": "Pulse «Compartir»",
            "loginStep3": "Espere la aprobación del responsable",
            "loginSubtitle": "Comprobando datos del usuario...",
            "network.error": "Error de red. Compruebe la conexión.",
            "sessionExpired": "La sesión caducó. Cierre la aplicación y ábrala de nuevo.",
            "closeApp": "Cerrar la aplicación",
            "outboxSaved": "Guardado en el teléfono. Se enviará solo cuando haya conexión.",
            "outboxSavedExpired": "Guardado en el teléfono. Cierre la aplicación y ábrala de nuevo: se enviará solo.",
            "outboxKeepOpen": "Sin enviar. No cierre la aplicación: se enviará cuando haya conexión.",
            "outboxBar": "Sin enviar: {n}. Se enviará solo cuando haya conexión.",
            "outboxBarFailed": "No anotado: {n}. Toque para verlo.",
            "outboxTitle": "Aún sin enviar",
            "outboxEmpty": "Todo enviado.",
            "outboxAll": "A todos",
            "outboxSendNow": "Enviar ahora",
            "outboxRemove": "Quitar",
            "outboxRemoveConfirm": "¿Quitar? Estas horas no se anotarán.",
            "outboxRefused": "No anotado: {why}",
            "outboxSent": "Enviado: {n}",
            "notSentMark": "sin enviar",
            "offlineOld": "Sin conexión, y en la pantalla había datos de ayer. Cuando haya conexión, abra «Hoy» de nuevo.",
            "role.manager": "Gerente",
            "role.worker": "Trabajador",
            "role.unknown": "Usuario",
            "back": "← Atrás",
            "save": "Guardar",
            "saved": "Guardado",
            "close": "Cerrar",
            "cancel": "Cancelar",
            "empty": "Aún vacío",
            "error": "Error",
            "tasksTitle": "Trabajos",
            "status.draft": "borrador",
            "status.active": "activo",
            "status.done": "terminado",
            "status.cancelled": "cancelado",
            "taskClient": "Cliente",
            "taskLocations": "Campos",
            "taskDates": "Fechas",
            "taskDescr": "Descripción",
            "totalHours": "Horas totales",
            "totalEarned": "Total ganado",
            "enterHours": "Registrar horas",
            "finishTask": "Terminar trabajo",
            "editTask": "Editar",
            "finishConfirm": "¿Trabajo terminado? Las horas de días anteriores se pueden anotar igualmente, y el trabajo se puede volver a activar",
            "finish": "Terminar",
            "taskFinished": "Trabajo terminado",
            "taskTitle": "Título",
            "taskDateStart": "Fecha",
            "taskDateEnd": "Hasta",
            "noLocations": "Aún no hay campos",
            "taskNeedsClient": "Elija un cliente",
            "hoursEntryTitle": "Horas de trabajo",
            "hoursSameAll": "Igual para todos",
            "hoursSameHint": "Una cifra para todos los que aún no tienen horas ese día. Las horas ya registradas no cambian.",
            "hoursReason": "¿Por qué cambia las horas?",
            "hoursReasonHint": "Por ejemplo: me equivoqué al registrar, trabajamos hasta el mediodía",
            "hoursHintEmpty": "Introduzca horas para al menos una persona",
            "hoursHintReason": "Indique el motivo del cambio",
            "hoursSaved": "Horas guardadas",
            "alreadyEntered": "ya registrado {n} h",
            "today": "Hoy",
            "hoursUnit": "h",
            "errorTitle": "No se pudo cargar",
            "retry": "Reintentar",
            "hoursBad": "Escriba las horas como número, por ejemplo 8 o 7,5 (máximo 24)",
            "rateBad": "Escriba la tarifa como número, por ejemplo 12 o 12,50",
            "rateNoneShort": "sin tarifa",
            "rateNone": "Sin tarifa: las horas se cuentan a 0 €",
            "rateNotSet": "sin indicar",
            "rateSet": "Poner tarifa",
            "rateRequired": "Escriba la tarifa: vacía o 0 no se guarda",
            "rateAddWithout": "No ha puesto la tarifa. Sin ella las horas se cuentan a 0 €. ¿Añadir sin tarifa?",
            "rateFrom": "La nueva tarifa vale desde",
            "rateFromAll": "Sin fecha: para todos los días.",
            "rateFromHint": "Las horas ya anotadas no cambian",
            "rateMoveConfirm": "La tarifa {sum} vale desde el {date}. Los días anteriores siguen con la anterior. ¿Correcto?",
            "zeroHours": "Horas a 0 €: {h}",
            "zeroHoursSum": "Horas a 0 €: {h}. Con la tarifa son {sum}",
            "zeroRecalc": "Recalcular",
            "zeroConfirm": "{name}: ¿calcular {h} con la tarifa? La deuda sube {sum}.",
            "zeroDone": "Recalculado: +{sum}",
            "dayNoRate": "Sin tarifa, horas a 0 €: {names}",
            "hoursPickPerson": "Primero toque la casilla de la persona",
            "dayOverLimit": "Sin registrar, pasaría de 24 h en el día: {names}",
            "advRepeated": "Este adelanto ya estaba registrado, no se ha añadido otra vez",
            "advAgainConfirm": "{name}, {sum}: este adelanto ya está registrado (entonces no llegó la respuesta). ¿Entregar otro igual?",
            "reportsTitle": "Informes",
            "tabPayouts": "Pagos",
            "tabReports": "Resumen",
            "teamTabPeople": "Personas",
            "teamTabInventory": "Inventario",
            "topicData": "Datos",
            "topicAbout": "Sobre el cliente",
            "topicJob": "Trabajo",
            "topicCrew": "Personas y horas",
            "topicStock": "En almacén",
            "topicWho": "Quién tiene",
            "clientAboutSum": "nombre, nota",
            "fieldsOne": "{n} campo",
            "fieldsFew": "{n} campos",
            "fieldsMany": "{n} campos",
            "lastEntryOn": "Último registro: {d}",
            "repTasksTotal": "Trabajos totales",
            "repTasksActive": "Activos",
            "repTasksDone": "Terminados",
            "repHoursTotal": "Horas totales",
            "repPayroll": "Ganado en el período",
            "repByWorker": "Por personas",
            "repByClient": "Por clientes",
            "repMyHours": "Mis horas: {n} h",
            "repEmpty": "Sin datos para el período",
            "payPreview": "Revisar cálculo",
            "payrollEmpty": "Sin datos para el período",
            "payStart": "Inicio",
            "payEnd": "Fin",
            "teamTitle": "Personas",
            "teamAdd": "Añadir persona",
            "clientsAdd": "Añadir cliente",
            "itemAdd": "Añadir objeto",
            "workerName": "Nombre",
            "workerPhone": "Teléfono",
            "workerRate": "Tarifa/hora",
            "profile.active": "Trabaja",
            "profile.inactive": "Ya no trabaja",
            "clientsTitle": "Clientes",
            "clientName": "Nombre",
            "clientNotes": "Nota (opcional)",
            "locationName": "Nuevo campo",
            "locationDelete": "Eliminar",
            "locSetPlace": "Indicar el lugar",
            "voiceRecord": "Grabar un audio",
            "voiceAllow": "Permita el micrófono si el teléfono lo pide…",
            "voiceRecording": "Grabando",
            "voiceStop": "Parar y guardar",
            "voiceCancel": "Cancelar",
            "voiceSaving": "Guardando…",
            "voiceRetry": "Guardar la grabación",
            "voiceNotSaved": "La grabación no se guardó.",
            "voiceUnsaved": "El audio del campo «{name}» no se guardó. Abra la ficha del cliente.",
            "voiceLabel": "Audio: cómo llegar",
            "voiceListen": "Escuchar",
            "voiceAgain": "Grabar de nuevo",
            "voiceDelete": "Borrar el audio",
            "voiceDeleteConfirm": "¿Borrar el audio?",
            "voiceSaved": "Audio guardado",
            "voiceDeleted": "Audio borrado",
            "voiceShort": "La grabación es demasiado corta.",
            "voiceNoMic": "El teléfono no ha dado acceso al micrófono. Permítalo a Telegram en los ajustes del teléfono o escriba cómo llegar.",
            "voiceUnsupported": "Aquí no se pudo grabar. Escriba cómo llegar.",
            "locNoteAdd": "Escribir cómo llegar",
            "locNoteEdit": "Cambiar «cómo llegar»",
            "locNoteLabel": "Cómo llegar: lo verá el trabajador",
            "locNotePh": "Dónde está la entrada, cuándo ir",
            "locNoteSave": "Guardar la nota",
            "locNoteForWorker": "El trabajador leerá:",
            "locNoPoint": "Sin punto en el mapa",
            "locHasLink": "Tiene un enlace de mapa",
            "locHasPoint": "Punto marcado en el mapa",
            "mapHere": "Estoy aquí",
            "mapByNumber": "Nº catastral",
            "mapHint": "Toque el campo en la foto",
            "mapCheckPin": "El teléfono no indica la precisión: compruebe el punto en la foto.",
            "mapZoomHint": "Ahora toque el campo otra vez",
            "mapSearching": "Buscando el lugar…",
            "mapServicesDown": "Las bases oficiales no responden. Puede guardar el punto y escribir la descripción.",
            "mapNoData": "No hay datos para este punto. Puede guardar el punto y escribir la descripción.",
            "mapTextPh": "Lugar y cultivo",
            "mapReplaceConfirm": "¿Cambiar su texto por «{text}»?",
            "mapInaccurate": "El teléfono no sabe bien dónde está (±{m} m); no se ha marcado el punto. Pulse otra vez o toque la foto.",
            "mapDenied": "La aplicación no tiene permiso para saber dónde está. Permítalo en los ajustes o toque la foto.",
            "mapNoLocation": "El teléfono no sabe dónde está. Toque la foto.",
            "mapLoadFailed": "El mapa no se ha cargado. Revise la conexión y ábralo de nuevo.",
            "mapProvince": "Provincia",
            "mapTown": "Municipio",
            "mapFind": "Buscar",
            "mapNumberBad": "Elija el municipio y escriba los dos números.",
            "mapSaved": "Lugar guardado",
            "todayHowTo": "Cómo llegar",
            "crop.citrus": "cítricos",
            "crop.orange": "naranjas",
            "crop.mandarin": "mandarinas",
            "crop.lemon": "limones",
            "crop.grapefruit": "pomelos",
            "crop.fruit": "frutales",
            "crop.nuts": "frutos secos",
            "crop.olive": "olivos",
            "crop.vine": "viñedo",
            "crop.arable": "tierra de labor",
            "crop.vegetables": "huerta",
            "crop.greenhouse": "invernadero",
            "crop.almond": "almendros",
            "crop.carob": "algarrobos",
            "crop.rice": "arroz",
            "crop.wheat": "trigo",
            "crop.corn": "maíz",
            "crop.barley": "cebada",
            "crop.fallow": "barbecho",
            "crop.sunflower": "girasol",
            "crop.alfalfa": "alfalfa",
            "crop.potato": "patatas",
            "crop.grape": "uva",
            "crop.peach": "melocotones",
            "crop.nectarine": "nectarinas",
            "crop.apricot": "albaricoques",
            "crop.pear": "peras",
            "crop.apple": "manzanas",
            "crop.cherry": "cerezas",
            "crop.plum": "ciruelas",
            "crop.walnut": "nueces",
            "crop.pistachio": "pistachos",
            "crop.pepper": "pimientos",
            "crop.melon": "melones",
            "crop.lettuce": "lechugas",
            "crop.watermelon": "sandías",
            "crop.onion": "cebollas",
            "crop.artichoke": "alcachofas",
            "crop.tomato": "tomates",
            "crop.kiwi": "kiwis",
            "crop.persimmon": "caquis",
            "crop.loquat": "nísperos",
            "crop.pomegranate": "granadas",
            "crop.fig": "higos",
            "crop.avocado": "aguacates",
            "locationAdded": "Campo añadido",
            "locationDeleted": "Campo eliminado",
            "clientSaved": "Guardado",
            "itemName": "¿Qué objeto es?",
            "pickHolder": "¿A quién entregar?",
            "inventoryEmpty": "Aún no hay objetos. Pulse «Añadir objeto»",
            "navHours": "Horas",
            "navMoney": "Dinero",
            "todayTitle": "Hoy",
            "todayNoTasks": "Hoy no hay trabajo",
            "todayNotPlaced": "Todavía no le han asignado trabajo para hoy",
            "todayHoursLabel": "Registrado hoy",
            "hint.dismiss": "Entendido",
            "hint.m1": "Por la mañana pulse «Asignar trabajo»; por la tarde, «Registrar las horas de hoy».",
            "payRowEarned": "Ganado",
            "payRowAdvances": "Adelantos",
            "myMoney": "Mi dinero",
            "language": "Idioma",
            "moneyTitle": "Dinero",
            "moneyGiveAdvance": "Dar adelanto",
            "advWho": "Para quién",
            "advAmountLabel": "Importe, €",
            "advDateLabel": "Fecha",
            "advAmountError": "Escriba un importe mayor que cero, por ejemplo 20 o 12,50",
            "advSaved": "Adelanto entregado",
            "moneyHours": "Horas",
            "moneyEarned": "Ganado",
            "moneyRate": "Tarifa/hora",
            "moneyInventory": "Inventario en mano",
            "moneyNoInventory": "Sin inventario en mano",
            "dashTitle": "Hoy",
            "tasksNone": "No hay trabajos.",
            "tasksMore": "Mostrar más",
            "jobNoHoursPlaced": "Sin horas · asignado {d}",
            "jobNoHoursCreated": "Sin horas · creado {d}",
            "segActive": "Activos",
            "segDone": "Terminados",
            "moneyOpenReports": "Informes",
            "webapp_not_registered": "Aún no está en el sistema. Abra el bot y envíe su número — cuando el responsable lo apruebe, tendrá acceso.",
            "webapp_deactivated": "Acceso desactivado. Contacte al responsable.",
            "open_bot_btn": "Abrir el bot",
            "sumLastEntries": "Últimos registros",
            "sumNoEntries": "Sin registros",
            "profile.status": "Estado",
            "authFailed": "No se pudo entrar. Cierre la aplicación y ábrala de nuevo desde el menú del bot.",
            "openViaBot": "Abra la aplicación desde el menú del bot en Telegram.",
            "advWhoPick": "Elija una persona",
            "advWhoError": "Elija para quién es el adelanto",
            "hoursSameAllDone": "Todos ya tienen horas ese día. Para cambiarlas, desmarque «Igual para todos».",
            "moneyRest": "Resto: {n}",
            "personOwedNow": "Se le debe ahora",
            "advGiveSum": "Dar adelanto de {sum}",
            "dashOfTotal": "{b} de {a}",
            "peopleOne": "{n} persona",
            "peopleFew": "{n} personas",
            "peopleMany": "{n} personas",
            "jobsOne": "{n} trabajo",
            "jobsFew": "{n} trabajos",
            "jobsMany": "{n} trabajos",
            "dayEmptyTitle": "Hoy todavía no hay trabajo asignado",
            "dayAssign": "Asignar trabajo",
            "annTitle": "Escribir a la gente",
            "annTo": "Para quién",
            "annAll": "A todos",
            "annJob": "A un trabajo",
            "annPerson": "A una persona",
            "annNoJobs": "Hoy y mañana no hay nadie puesto en ningún trabajo.",
            "annText": "Qué decirles",
            "annHint": "Escriba como siempre, lo traducimos.",
            "annHintVoice": "También por el micrófono: «Avisa a todos: …»",
            "annNext": "Siguiente",
            "annNeedTo": "Elija a quién.",
            "annNeedText": "Escriba qué decirles.",
            "annTranslating": "Traduciendo…",
            "annCount": "Lo recibirán: {n}",
            "annNoOne": "No lo recibirá nadie",
            "annLang.ru": "En ruso",
            "annLang.uk": "En ucraniano",
            "annLang.es": "En español",
            "annUntranslated": "No hay traducción: recibirán su texto.",
            "annNoTelegram": "No lo recibirán, sin Telegram: {names}",
            "annNoTg": "sin Telegram",
            "annSend": "Enviar",
            "annBack": "Atrás",
            "annSent": "Enviado: {n}",
            "annAgainConfirm": "Esto ya se envió: la vez anterior no llegó la respuesta. ¿Enviarlo otra vez?",
            "annYours": "Usted escribió",
            "showOriginal": "Ver original",
            "hideOriginal": "Ocultar original",
            "dayAtWork": "trabajando",
            "dayHoursWritten": "horas registradas",
            "dayHoursWrittenOf": "horas registradas: {b} de {a}",
            "dayNoHours": "sin horas",
            "dayOff": "Hoy no trabajan:",
            "dayWriteHours": "Registrar las horas de hoy",
            "dayChangeHours": "Cambiar las horas de hoy",
            "dayYesterday": "Ayer",
            "dayYesterdayNobody": "Ayer no trabajó nadie.",
            "dayTapPerson": "Toque a una persona para corregir sus horas.",
            "dayPeopleTitle": "¿Quién va?",
            "dayAll": "Todos: {n}",
            "dayManagerTag": "responsable",
            "dayAssignN": "Asignar: {n}",
            "dayTickPeople": "Marque a las personas",
            "dayAssigned": "{n} en «{job}»",
            "dayPickJobFor": "¿En qué trabajo hoy?",
            "dayHoursTitle": "Horas de hoy",
            "dayAllBy": "A todos",
            "dayWriteAll": "Registrar a todos {h}",
            "dayWrittenAll": "Registrado: {n}, {h} cada uno",
            "dayKeptOwn": "Se quedan sus propias horas: {names}",
            "dayHoursNote": "Si alguien trabajó menos o más, tóquelo y ponga sus horas.",
            "dayDone": "Listo",
            "askTitle": "¿Trabajo terminado?",
            "askTitleMany": "¿Qué trabajos están terminados?",
            "askSaved": "Las horas ya están registradas.",
            "askSavedMany": "Las horas ya están registradas. Marque los trabajos terminados.",
            "askYes": "Sí, terminado",
            "askYesN": "Sí, terminados: {n}",
            "askNo": "No, seguimos",
            "askNoAll": "No, seguimos con todo",
            "askQuiet": "{job}: nadie desde hace {days}. ¿Cerrar?",
            "daysOne": "{n} día",
            "daysFew": "{n} días",
            "daysMany": "{n} días",
            "dayOtherHours": "Otro número de horas",
            "dayOtherPh": "por ejemplo 6,5",
            "dayWrite": "Registrar",
            "dayNotWorkedDone": "{name}: no trabajó",
            "dayHoursSaved": "{name}: {h}",
            "dayHistoryNote": "Todos los cambios quedan en el historial: quién, cuándo y qué se cambió.",
            "dayPersonToday": "Hoy, {d} · {job}",
            "dayPersonYesterday": "Ayer, {d} · {job}",
            "dayNotWorkedToday": "Hoy no trabajó",
            "dayNotWorked": "No trabajó",
            "searchPh": "Buscar…",
            "searchNothing": "No se encontró nada",
            "appLanguage": "Su idioma en la app",
            "teamEmpty": "Aún no hay nadie. Pulse «Añadir persona»",
            "teamInactive": "Ya no trabajan: {n}",
            "personLang": "Idioma de la persona",
            "workerPhoneHint": "Con este número el bot reconoce a la persona: solo se entra con el Telegram de este número. Escríbalo con el prefijo: +34…, +380…",
            "workerPhoneShort": "El número está incompleto: hacen falta al menos 9 cifras",
            "inviteTitle": "Invitación para {name}",
            "inviteScan": "Que apunte la cámara del móvil al código.",
            "inviteHint": "Envíe el enlace. {name} lo toca, luego pulsa «Compartir» y entra.",
            "inviteWhatsapp": "Enviar por WhatsApp",
            "inviteTelegram": "Enviar por Telegram",
            "inviteQr": "Código QR",
            "joinTitle": "Le han invitado",
            "joinAsk": "Pulse «Compartir» y listo.",
            "joinShare": "Compartir",
            "joinWait": "Comprobando…",
            "joinWrongPhone": "Esta invitación es para otro número. Hable con el responsable.",
            "joinDead": "Este enlace ya no funciona. Pida al responsable uno nuevo.",
            "joinFailed": "No ha funcionado. Pulse otra vez.",
            "joinOld": "Pulse «Abrir el bot» y después el botón de abajo.",
            "inviteSend": "Invitar",
            "inviteCopy": "Copiar enlace",
            "inviteCopied": "Copiado",
            "inviteCopyFailed": "No se pudo copiar: seleccione el enlace con el dedo",
            "inviteUntil": "El enlace vale hasta {date} y funciona una sola vez. Solo se puede entrar con el Telegram del número {phone}.",
            "inviteRenew": "Enlace nuevo",
            "inviteRevoke": "Anular enlace",
            "inviteKillConfirm": "Este enlace dejará de funcionar, aunque ya lo haya enviado. ¿Continuar?",
            "inviteRenewed": "El enlace nuevo está listo",
            "inviteRevoked": "Enlace anulado",
            "inviteState.invited": "Invitado, aún no ha entrado",
            "inviteState.expired": "La invitación caducó",
            "inviteState.none": "Aún no ha entrado",
            "teamFilterAll": "Todos",
            "teamFilterWaiting": "Sin entrar: {n}",
            "personInviteHint": "Envíe la invitación: la persona abre el enlace y pulsa «Compartir».",
            "personTgOff": "Desconectar Telegram",
            "personTgOffConfirm": "¿Desconectar el Telegram de {name}? La aplicación dejará de abrirse desde esa cuenta. Si ha entrado otra persona, corrija antes el teléfono en la ficha: con el mismo número volverá a entrar.",
            "personTgOffDone": "Telegram desconectado",
            "personAdded": "Añadido/a: {name}",
            "personGoneNote": "Ya no trabaja — no aparece en las listas",
            "personNoPhone": "no indicado",
            "personTgYes": "ya está en el bot",
            "personTgNo": "aún no está en el bot",
            "personTgHint": "Para entrar: abrir el bot @{bot} y pulsar «Compartir». El número debe coincidir con el teléfono de arriba.",
            "personEdit": "Cambiar nombre, tarifa, teléfono",
            "personDeactivate": "Marcar: ya no trabaja",
            "personDeactivateConfirm": "¿{name} ya no trabaja? Saldrá de las listas; las horas y el dinero se guardan. Se puede recuperar al final de la pestaña «Personas».",
            "personDeactivateItems": "Tiene: {items} — no olvide recogerlo.",
            "personDeactivated": "Quitado de la lista: {name}",
            "personRestore": "Volver a la lista",
            "personRestored": "De nuevo en la lista: {name}",
            "personLeftOffer": "Con este teléfono trabajó antes {name}. Sus horas y dinero anteriores están en la ficha antigua.",
            "personLeftManager": "Es la ficha de un responsable: recupera también los permisos de responsable.",
            "personLeftRate": "Nueva tarifa {sum}: desde hoy.",
            "personLeftRestore": "Recuperar la ficha antigua",
            "personLeftNew": "Es otra persona: añadir",
            "invGive": "Entregar un objeto",
            "invGiveTo": "Entregar a: {name}",
            "invPickItem": "¿Qué objeto?",
            "invNothingToGive": "El almacén está vacío. Añada objetos o pulse «Compramos más» en la pestaña «Inventario».",
            "invMoved": "{item} → {name}",
            "invToStock": "Al almacén",
            "invStock": "En almacén",
            "invPassTo": "¿A quién pasarlo?",
            "itemNamePh": "Por ejemplo: tijeras, guantes (pares)",
            "clientsEmpty": "Aún no hay clientes. Pulse «Añadir cliente»",
            "locationDeleteConfirm": "¿Eliminar el campo «{name}»?",
            "fieldAdd": "＋ Añadir campo",
            "locRename": "Cambiar el nombre",
            "locNameSave": "Guardar el nombre",
            "locNameTaken": "El cliente ya tiene un campo con ese nombre.",
            "locationDeleteJob": "Está en el trabajo activo {jobs} y desaparecerá de él.",
            "locationDeleteJobs": "Está en los trabajos activos {jobs} y desaparecerá de ellos.",
            "locationDeleteMore": "y {n} más",
            "locationDeletePeople": "Asignados allí hoy: {n}.",
            "clientAddNext": "Siguiente: campos",
            "clientAdded": "Cliente añadido. Ahora añada sus campos",
            "personTgNoPhone": "Escriba el teléfono (botón de abajo): con él el bot reconocerá a la persona al entrar.",
            "invPcs": "{n} uds.",
            "invTotal": "Total {n}",
            "invInStock": "en almacén {n}",
            "invInStockNow": "Ahora en almacén: {n} uds.",
            "invViewItems": "Objetos",
            "invViewPeople": "Quién tiene qué",
            "invGiveShort": "Entregar",
            "invGiveFromStock": "Entregar del almacén",
            "invRestock": "Compramos más",
            "invRestockTitle": "Compramos más: {item}",
            "invRestockOk": "Añadir al almacén: {n} uds.",
            "invRestocked": "{item}: ahora hay {n} en almacén",
            "invNobodyHas": "Nadie lo tiene aún",
            "invTakeAll": "Recoger todo al almacén",
            "invTakeAllConfirm": "«{item}»: ¿devolver al almacén todo lo repartido ({n} uds.)?",
            "invTookAll": "{item}: todo en almacén, {n} uds.",
            "invWriteOffStock": "Dar de baja del almacén (rotos o perdidos)",
            "invWriteOffTitle": "Dar de baja: {item}",
            "invWriteOffNote": "Rotos o perdidos: se quitan de la cuenta.",
            "invWriteOffOk": "Dar de baja {n} uds.",
            "invWrittenOffN": "{item}: {n} uds. dadas de baja",
            "invDelete": "Quitar el objeto de la lista",
            "invDeleteConfirm": "¿Quitar «{item}» del todo? Las {n} uds. desaparecerán de la lista.",
            "invDeleted": "Quitado: {item}",
            "invOnHands": "{name} tiene {n} uds.",
            "invHowMany": "¿Cuántas?",
            "invReturnN": "Devolver al almacén: {n} uds.",
            "invReturnedN": "{item}: {n} uds. de vuelta al almacén ({name})",
            "invPassN": "Pasar a otra persona: {n} uds.",
            "invBrokeN": "Dar de baja {n} uds. (roto o perdido)",
            "invBrokeConfirm": "«{item}»: ¿dar de baja {n} uds. ({name})? Se quitan de la cuenta.",
            "invGiveTitle": "Entregar: {item}",
            "invPassTitle": "Pasar: {item}",
            "invEach": "Cuántas a cada uno",
            "invWho": "A quién",
            "invAllOnJob": "A todos en «{job}»: {n}",
            "invAllToday": "A todos los que trabajan hoy: {n}",
            "invEveryone": "A todos: {n}",
            "invHas": "ya tiene {n} uds.",
            "invTickPeople": "Marque a quién",
            "invGiveOk": "Entregar {each} a cada uno — {people}, total {total}",
            "invPassOk": "Pasar {each} a cada uno — {people}, total {total}",
            "invShort": "No alcanza: hay {have} uds. y hacen falta {need}",
            "invGiven": "{item}: entregadas {total} uds. — {people}",
            "invPassed": "{item}: pasadas {total} uds. — {people}",
            "invKeepStockBtn": "Dejar en almacén",
            "invQty": "¿Cuántas unidades?",
            "invAddHint": "Si compró un lote, escriba cuántas en total. Luego podrá repartirlas.",
            "invAddedN": "Añadido: {item}, {n} uds.",
            "invMerged": "«{item}» ya existía: +{n} uds., ahora hay {stock} en almacén",
            "invPassShort": "Pasar",
            "todayField": "Campo",
            "todayMap": "Abrir el mapa",
            "myHours": "Mis horas",
            "myHoursEmpty": "Todavía no hay horas",
            "hoursChanged": "El responsable lo cambió: antes {was}, ahora {now}",
            "givenTitle": "Historial de pagos",
            "givenTitleMine": "Mis pagos",
            "givenEmpty": "Todavía no hay pagos",
            "givenAdvance": "adelanto",
            "givenPayout": "pago",
            "givenPayoutWeek": "pago de {r}",
            "givenCancelled": "anulado el {d}",
            "givenCancelledBy": "anulado el {d} · {name}",
            "givenCancelPayoutConfirm": "¿Anular el pago de {sum}? {name}, {d}. Este importe volverá a la deuda.",
            "givenCancelAdvanceConfirm": "¿Anular el adelanto de {sum}? {name}, {d}. Ya no se descontará.",
            "givenCancelDone": "Anulado",
            "givenMore": "Mostrar más",
            "givenAll": "Mostrar todo",
            "repPaid": "Pagado",
            "repToPayNow": "A pagar ahora",
            "repAhead": "Pagado por adelantado",
            "showOlder": "Ver días anteriores",
            "myItems": "Tengo en mano",
            "payUnpaidTitle": "Cuenta cerrada, falta pagar",
            "payMarkPaid": "Pagado",
            "payMarkConfirm": "{name}: {sum}, cuenta del {d}. ¿Ya está pagado?",
            "payEverything": "Pagar todo ({sum})",
            "payGiven": "Cuánto se ha pagado",
            "payRestNote": "Si solo se paga una parte, el resto queda pendiente.",
            "payRestWeekNote": "Si solo se paga una parte, el resto de esta semana queda pendiente.",
            "payGive": "Pagado {sum}",
            "payAmountError": "Escriba la cantidad como número, por ejemplo 20 o 12,50: mayor que cero y no mayor que {sum}",
            "payWeekAll": "Marcar: pagado a todos",
            "weekAllPaidThis": "Esta semana está pagado a todos",
            "weekAllPaid": "{r}: pagado a todos",
            "weekPaidNoHours": "Faltan horas de algunas personas en esta semana.",
            "weekPaidNoRate": "Hay horas sin tarifa: ese dinero no está calculado.",
            "payWeekAllConfirm": "{r}. ¿Se ha pagado esta semana a todos: {n} pers., {sum}?",
            "payMarked": "Marcado como pagado",
            "weekThis": "Esta semana",
            "weekPayTotal": "Total a pagar",
            "payRounding": "Céntimos de redondeo",
            "weekAhead": "pagado por adelantado {sum}",
            "weekNothing": "Esta semana no hay nada",
            "weekStartLabel": "La semana empieza el",
            "weekStartSaved": "Inicio de semana guardado",
            "weekStatusPaid": "pagado el {d}",
            "matrixNoPeople": "En este trabajo todavía no hay nadie",
            "matrixNoDays": "Todavía no hay días con horas",
            "reopenTask": "Volver a activar",
            "taskDelete": "Eliminar trabajo",
            "taskDeleteConfirm": "¿Eliminar el trabajo «{job}»?",
            "taskDeleteField": "Campo: {field}",
            "taskDeletePeople": "Asignados: {n}",
            "taskDeleteNobody": "No hay nadie asignado",
            "taskDeleted": "Trabajo eliminado",
            "taskDeleteUnsent": "Las horas de este trabajo siguen en el teléfono sin enviar. No se puede eliminar.",
            "taskDeleteHasHours": "Este trabajo ya tiene horas. No se puede eliminar, sí terminar.",
            "taskReopened": "El trabajo está activo otra vez",
            "taskDoneUntil": "Terminado. Se pueden anotar horas de días hasta el {d} incluido",
            "taskDoneClosed": "Terminado. Para anotar horas, vuelva a activar el trabajo",
            "taskClientMoves": "En los informes, las horas de este trabajo pasarán al nuevo cliente",
            "dayLateTitle": "Horas sin registrar",
            "dayLateJob": "{job}: sin horas, {n}",
            "dayLateMore": "Mostrar {n} más",
            "dayHoursTitlePast": "Horas de un día anterior",
            "dayPastNobody": "Ese día no hubo nadie.",
            "dayPastNote": "Toque a una persona para poner sus horas o marcar que no estuvo.",
            "askNotAll": "Faltan las horas de algunas personas.",
            "askNotAllMany": "Faltan las horas de algunas personas. Marque los trabajos terminados.",
            "askNoHours": "Sin horas: {names}",
            "askNoHoursDay": "Sin horas del {d}: {names}",
            "dayHoursTitleY": "Horas de ayer",
            "tabChanges": "Cambios",
            "changesTitle": "Quién cambió qué",
            "changesMore": "Ver más",
            "changesEmpty": "Todavía no hay cambios",
            "repByField": "Por campo",
            "repNoField": "Sin campo",
            "repSeveralFields": "varios campos",
            "matrixEarlier": "‹ Antes",
            "invDeleteHeld": "«{item}» está repartido: {who}. Solo se puede quitar desde el almacén. ¿Recoger todo al almacén?",
            "dayNewTitle": "Trabajo de hoy",
            "dnWhat": "Qué hacemos",
            "dnOther": "Otro…",
            "dnTitlePh": "por ejemplo, recoger naranjas",
            "dnFieldNew": "＋ Campo nuevo",
            "dnClientOf": "cliente: {name}",
            "dnNoField": "Sin campo",
            "dnAllFields": "Ver todos los campos: {n}",
            "dnNeedWhat": "Escriba qué hacemos",
            "dnNeedField": "Elija un campo",
            "dnWhoSame": "marcados los de «{job}»",
            "dnWhoYesterday": "marcados los de ayer",
            "dnWhoDay": "marcados los del {d}",
            "nfOptional": "se puede después",
            "nfName": "Nombre del campo",
            "nfWhere": "Lugar en el mapa",
            "nfMapHint": "En el mapa, con «Estoy aquí» o por el número catastral.",
            "nfClientAdd": "＋ Cliente nuevo",
            "nfAlready": "Ya existe, toque para usarlo:",
            "nfNeedName": "Escriba el nombre del campo",
            "nfNeedClient": "Escriba el nombre del cliente",
            "nfFieldExists": "Este cliente ya tiene ese campo. Tóquelo debajo del nombre.",
            "nfClientExists": "Ese cliente ya existe. Tóquelo debajo del nombre.",
            "nfReturn": "Después volverá a la asignación con el campo ya elegido.",
            "askTitleField": "¿Campo terminado?",
            "askTitleFields": "¿Qué campos están terminados?",
            "dayEditPeople": "Cambiar personas",
            "dayUnplaceAll": "Quitar a todos de este trabajo",
            "dayUnplaced": "Hoy nadie en «{job}»",
            "dayTodaySame": "Hoy al mismo sitio",
            "dayLastTitle": "Último día de trabajo",
            "dayJobDone": "Trabajo terminado",
            "dayJobToday": "Ya está asignado hoy",
            "dayJobNotToday": "Este trabajo no está activo hoy",
            "dayCopySkipped": "Sin colocar, dados de baja: {names}",
            "dayOtherJob": "Otro trabajo",
            "dayAlso": "hoy también: {job}",
            "dayTotal": "total del día: {h}",
            "dayNotHere": "No estuvo en este campo",
            "dayNotHereDone": "{name}: no estuvo en «{job}»",
            "splitOwn": "registrado aparte",
            "splitSum": "Total del día: {h}",
            "splitNote": "0 h: no estuvieron en ese campo. Si una persona tiene otras horas, cierre la ventana y tóquela.",
            "splitSave": "Registrar todo",
            "splitSaved": "Registrado: {n}",
            "taskPeopleToday": "Quién va hoy",
            "weekLast": "Semana pasada",
            "weeksAgoOne": "Hace {n} semana",
            "weeksAgoFew": "Hace {n} semanas",
            "weeksAgoMany": "Hace {n} semanas",
            "weekTitle": "{name}: {days}",
            "calDue": "por pagar",
            "calNotGiven": "sin pagar",
            "calPaid": "✓ pagado",
            "allPaid": "Todo pagado",
            "allPaidNoHours": "Faltan horas de algunos días.",
            "weekByAdvance": "de ello, {sum} como adelanto",
            "weekAdvanceOver": "Adelanto de {sum}: {over} más de lo ganado en la semana",
            "calOwedMe": "le deben",
            "calSettled": "calculado",
            "sumDue": "Por pagar de esta semana",
            "sumOwedMe": "Le deben por esta semana",
            "sumPaid": "Pagado de esta semana",
            "sumSettled": "Calculado de esta semana",
            "stNotPaid": "aún sin pagar",
            "stPaidNoDate": "pagado",
            "stSettled": "pago aún sin marcar",
            "factAdvance": "Adelanto",
            "factGiven": "Ya pagado",
            "factGivenMine": "Ya ha cobrado",
            "daysShow": "Ver por días",
            "daysHide": "Ocultar los días",
            "daysLeft": "Falta por pagar",
            "daysLeftMine": "Le falta cobrar",
            "daysOwedBefore": "Deuda de cuentas anteriores",
            "dayRate": "a {rate}/h",
            "dayRateNone": "sin tarifa",
            "owedMeNow": "En total le deben ahora",
            "otherWeeksDue": "De otras semanas falta pagar: {sum}",
            "openCard": "Abrir la ficha",
            "crOpen": "Informe para el cliente",
            "crTitle": "Informe para {name}",
            "crThisWeek": "Esta semana",
            "crLastWeek": "Semana pasada",
            "crThisMonth": "Este mes",
            "crLastMonth": "Mes pasado",
            "crCustom": "Otras fechas",
            "crNameEs": "«{name}» en español",
            "crRemember": "Se pregunta una vez y se guarda.",
            "crEditNames": "Corregir los nombres en español",
            "crUntranslated": "Sin traducir: {names}. El cliente lo verá así.",
            "crNoHours": "{date}: horas sin apuntar — {people}.",
            "crMoreDays": "Y días más: {n}.",
            "crNotIncluded": "No está en el informe.",
            "crLong": "El informe es largo: en Telegram o WhatsApp puede llegar incompleto. Mejor el archivo PDF.",
            "crTooLong": "El informe es demasiado largo para un mensaje. Envíe el archivo PDF o elija menos días.",
            "crWhat": "Lo que se enviará",
            "crTotal": "Total: {hours}. El informe no lleva dinero ni tarifas.",
            "crEmpty": "En estas fechas este cliente no tiene horas.",
            "crTelegram": "Enviar por Telegram",
            "crWhatsApp": "Enviar por WhatsApp",
            "crPdf": "Archivo PDF",
            "crPdfSent": "El PDF está en su chat con el bot. Reenvíelo al cliente.",
            "cmdOpen": "Entrada por voz",
            "cmdMicWait": "Encendiendo el micrófono…",
            "cmdSpeak": "Hable",
            "cmdExamples": "Por ejemplo:",
            "cmdExample1": "«Todos en la poda, ocho horas»",
            "cmdExample2": "«A Ahmed, un adelanto de cincuenta euros»",
            "cmdExample3": "«¿Cuánto le debo a Ahmed?»",
            "cmdReady": "Listo",
            "cmdType": "Escribirlo",
            "cmdThinking": "Un momento…",
            "cmdHeard": "Ha dicho: «{text}»",
            "cmdEdit": "Corregir",
            "cmdEditTitle": "Qué preguntar o registrar",
            "cmdUnclear": "No se ha entendido",
            "cmdFailed": "No ha funcionado",
            "cmdAgain": "Decirlo otra vez",
            "cmdOthers": "Los demás",
            "cmdFind": "Buscar…",
            "cmdNoOne": "Nada parecido",
            "cmdBadValue": "No es válido. Compruébelo y escríbalo otra vez",
            "cmdSkip": "No registrar esto",
            "cmdDrop": "Quitar",
            "cmdCheck": "¿Registrar?",
            "cmdNothing": "No hay nada que registrar",
            "cmdWriting": "Registrando…",
            "cmdPartly": "No se ha registrado todo",
            "cmdYes": "Sí, registrar",
            "cmdNo": "No, decirlo otra vez",
            "cmdWritten": "Registrado",
            "cmdWas": "antes {v} →",
            "cmdWontWrite": "No se registrará: {why}",
            "cmdStepNow": "Registrando…",
            "cmdStepDone": "Registrado",
            "cmdStepDoneWho": "Registrado: {names}",
            "cmdStepFailedWho": "Sin registrar: {name}. {why}",
            "cmdStepLost": "sin respuesta, no se sabe si se ha registrado",
            "cmdStepLater": "aún sin registrar",
            "cmdMaybe": "Puede que ya esté registrado: se perdió la respuesta del primer envío. Compruébelo. ({why})",
            "cmdPast": "El registro anterior quedó a medias",
            "cmdFinish": "Terminar",
            "cmdForget": "No terminarlo",
            "cmdLostHint": "Se cortó la conexión. «Terminar» envía solo lo que falta; nada se registra dos veces.",
            "cmdPastAt": "Empezado: {when}.",
            "cmdStepFailed": "Sin registrar: {why}",
            "cmdNeedsFirst": "primero tiene que registrarse lo de arriba",
            "cmdKept": "mientras tanto han cambiado las horas de: {names}",
            "cmdNoMic": "El teléfono no ha dado acceso al micrófono. Permítalo a Telegram en los ajustes del teléfono o escríbalo.",
            "cmdNoRecord": "Aquí no se pudo grabar el sonido. Escríbalo.",
            "cmdAskMore": "Preguntar otra cosa",
            "cmdDelete": "¿Eliminar?",
            "cmdGone": "Desaparecerá para siempre, no se puede recuperar",
            "cmdYesDelete": "Sí, eliminar",
            "cmdYesBoth": "Sí, registrar y eliminar",
            "cmdGo": "Abrir: {what}",
            "cmdGo.invite": "invitación para {name}",
            "cmdGo.client_report": "informe para {name}"
        }
    };

    function t(key, vars) {
        const dict = I18N[state.lang] || I18N[CONFIG.defaultLang];
        let s = (dict && dict[key] !== undefined) ? dict[key]
            : (I18N.ru[key] !== undefined ? I18N.ru[key] : key);
        if (vars) {
            Object.keys(vars).forEach((k) => {
                s = s.replace('{' + k + '}', vars[k]);
            });
        }
        return s;
    }

    function normalizeLang(lang) {
        if (!lang) return CONFIG.defaultLang;
        const l = String(lang).toLowerCase();
        if (l.indexOf('uk') === 0) return 'uk';
        if (l.indexOf('es') === 0) return 'es';
        return 'ru';
    }

    /* ========================================================
     * 5. Utilities
     * ======================================================== */
    // Значок «место» в том же линейном стиле, что значки нижней панели (вместо эмодзи 📍).
    const PIN_ICON = '<svg class="icon-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5.4-6.5 11-6.5 11z"/>' +
        '<circle cx="12" cy="10" r="2.3"/></svg>';

    function escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function $(sel) { return document.querySelector(sel); }

    function setList(id, html) {
        const el = $('#' + id);
        if (el) el.innerHTML = html;
    }

    function isManager() {
        return !!(state.user && state.user.is_manager);
    }

    function roleLabel(user) {
        if (!user) return t('role.unknown');
        return user.is_manager ? t('role.manager') : t('role.worker');
    }

    function statusLabel(status) { return t('status.' + status); }

    function num(v) {
        const n = parseFloat(v);
        return isNaN(n) ? 0 : n;
    }

    // Число, набранное руками (часы, деньги): «7,5» и «7.5» — семь с половиной. Всё
    // непонятное («8:30», «1.000», «7 ч») — NaN, а не та часть, что удалось прочитать.
    function parseDecimalInput(raw) {
        const s = String(raw === null || raw === undefined ? '' : raw).trim();
        return /^(\d+([.,]\d{0,2})?|[.,]\d{1,2})$/.test(s) ? parseFloat(s.replace(',', '.')) : NaN;
    }

    function hoursInRange(v) { return v > 0 && v <= 24; }

    function localeTag() {
        return state.lang === 'uk' ? 'uk-UA' : state.lang === 'es' ? 'es-ES' : 'ru-RU';
    }

    // Часы для показа: «8», «7,5» — одним видом на всех экранах (доска #50).
    function fmtHoursNum(v) {
        return num(v).toLocaleString(localeTag(), { maximumFractionDigits: 2 });
    }

    // То же с единицей: «8 ч», «7,5 ч».
    function fmtHoursUnit(v) { return fmtHoursNum(v) + ' ' + t('hoursUnit'); }

    // «Сегодня» — по зоне хозяйства (её присылает /users/me), а не по зоне телефона:
    // у руководителя в другой стране около полуночи уже другая дата. Считаем на каждый
    // вызов, чтобы открытое через полночь приложение не застряло на вчера.
    function todayIso() {
        const me = state.user;
        if (me && me.tz) {
            try {
                const parts = {};
                new Intl.DateTimeFormat('en-US', {
                    timeZone: me.tz, year: 'numeric', month: '2-digit', day: '2-digit'
                }).formatToParts(new Date()).forEach((p) => { parts[p.type] = p.value; });
                return parts.year + '-' + parts.month + '-' + parts.day;
            } catch (e) {
                // телефон не знает эту зону — берём дату, присланную сервером
                return me.today;
            }
        }
        return isoOf(new Date()); // до ответа сервера (первая отрисовка) — часы телефона
    }

    function fmtDateHuman(iso) {
        if (!iso) return '';
        const loc = state.lang === 'uk' ? 'uk-UA'
            : state.lang === 'es' ? 'es-ES' : 'ru-RU';
        try {
            return new Date(iso + 'T00:00:00').toLocaleDateString(loc, {
                day: 'numeric', month: 'short'
            });
        } catch (e) { return iso; }
    }

    function fmtDateRange(a, b) {
        if (a && b && a !== b) return fmtDateHuman(a) + ' — ' + fmtDateHuman(b);
        if (a) return fmtDateHuman(a);
        return '';
    }

    /* ========================================================
     * Тёмная тема Telegram + подсказки первого запуска
     * ======================================================== */
    function hexToRgb(h) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
        if (!m) return null;
        const n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgbToHex(c) {
        return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    }
    function relLum(c) {
        const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
    }
    function contrastOf(a, b) {
        const la = relLum(a), lb = relLum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    function mixRgb(a, b, k) { return a.map((v, i) => v + (b[i] - v) * k); }

    const THEME_VARS = ['--bg', '--band', '--surface', '--surface-2', '--text', '--muted'];

    // Цвета из tg.themeParams поверх тёмной палитры; слабые по контрасту — отбрасываем.
    // Цвет кнопок Telegram не берём: главная кнопка у нас всегда зелёная (docs/design/look.md).
    function applyTheme() {
        const root = document.documentElement;
        THEME_VARS.forEach((v) => root.style.removeProperty(v));
        const dark = !!(tg && tg.colorScheme === 'dark');
        if (!dark) {
            delete root.dataset.theme;
        } else {
            root.dataset.theme = 'dark';
            const p = (tg && tg.themeParams) || {};
            const base = { bg: [0x17, 0x21, 0x2B], surface: [0x1F, 0x2C, 0x3A], text: [0xF1, 0xF5, 0xF9] };
            let bg = hexToRgb(p.bg_color);
            if (!bg || relLum(bg) > 0.2) bg = null;
            const eff = bg || base.bg;
            const set = (name, c) => root.style.setProperty(name, rgbToHex(c));
            if (bg) {
                set('--bg', bg);
                set('--band', mixRgb(bg, [0, 0, 0], 0.35));
            }
            let text = hexToRgb(p.text_color);
            if (text && contrastOf(text, eff) >= 7) set('--text', text); else text = base.text;
            let surf = hexToRgb(p.secondary_bg_color);
            if (surf && relLum(surf) <= 0.2 && contrastOf(surf, eff) < 1.6) {
                set('--surface', surf);
            } else if (bg) {
                surf = mixRgb(bg, text, 0.06); set('--surface', surf);
            } else surf = base.surface;
            const surf2 = mixRgb(surf, text, 0.08);
            if (bg) set('--surface-2', surf2);
            const hint = hexToRgb(p.hint_color);
            const s2 = bg ? surf2 : [0x2A, 0x3A, 0x4B];
            // на выбранной неделе (--sel) тоже есть серые числа
            const sel = hexToRgb(getComputedStyle(root).getPropertyValue('--sel').trim());
            if (hint && contrastOf(hint, eff) >= 4.5 && contrastOf(hint, surf) >= 4.5 &&
                contrastOf(hint, s2) >= 4.5 && (!sel || contrastOf(hint, sel) >= 4.5)) set('--muted', hint);
        }
        // Полоса Telegram над приложением — того же цвета, что заголовок экрана под ней.
        const band = getComputedStyle(root).getPropertyValue('--band').trim();
        if (tg && tg.setHeaderColor && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')) {
            try { tg.setHeaderColor(band); } catch (e) { /* клиент без своего цвета */ }
        }
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', band || '#E8E8E4');
    }

    const hintsSeenMem = {};
    // Подсказка только руководителю: у работника нажимать нечего (доска #27).
    function hintRole() { return 'manager'; }
    function hintsSeen(role) {
        if (hintsSeenMem[role]) return true;
        try { return localStorage.getItem('hintsSeen:' + role) === '1'; } catch (e) { return false; }
    }
    function markHintsSeen(role) {
        hintsSeenMem[role] = true;
        try { localStorage.setItem('hintsSeen:' + role, '1'); } catch (e) { /* нет storage */ }
    }
    // Одна строка подсказки над делом (доска #11, п. 16): работа видна с первого экрана.
    function hintsHtml() {
        if (hintsSeen(hintRole())) return '';
        return '<div class="hints hints--one" data-testid="hints">' +
            '<p class="hint" data-testid="hint">' + escapeHtml(t('hint.m1')) + '</p>' +
            '<button type="button" class="btn btn--ghost hints__ok" data-action="hint-dismiss">' +
            escapeHtml(t('hint.dismiss')) + '</button></div>';
    }

    // Сообщение внизу экрана, над кнопками (доска #74). Ошибку видно дольше, касание убирает
    // любое. Телефон вибрирует: «получилось» и «не получилось» — по-разному.
    const TOAST_MS = 3500;
    const TOAST_ERROR_MS = 7000;
    let toastTimer = null;
    let toastSeq = 0; // номер показанного: отложенное сообщение не закрывает более новое
    function toast(message, kind) {
        toastSeq++;
        let el = document.getElementById('toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'toast';
            el.addEventListener('click', () => { el.hidden = true; });
            $('#toastRoot').appendChild(el);
        }
        el.textContent = message;
        el.className = 'toast' + (kind ? ' toast--' + kind : '');
        el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        el.hidden = false;
        toastPlace(el);
        if (kind) haptic(kind);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? TOAST_ERROR_MS : TOAST_MS);
    }

    // Над нижней кнопкой экрана или вкладками; при открытой шторке — вверху, чтобы не
    // закрыть её кнопки.
    function toastPlace(el) {
        const sheet = !!$('#sheetRoot').innerHTML || !!fieldMap;
        const bars = sheet ? [] : Array.from(document.querySelectorAll(
            '.screen:not([hidden]) .day-sticky, .screen:not([hidden]) .he-sticky, ' +
            '.screen:not([hidden]) [data-action="day-hours-done"], #bottomNav'));
        const top = bars.map((b) => b.getBoundingClientRect())
            .filter((r) => r.height && r.bottom > window.innerHeight / 2)
            .reduce((min, r) => Math.min(min, r.top), window.innerHeight);
        el.style.top = sheet ? 'calc(12px + env(safe-area-inset-top))' : 'auto';
        el.style.bottom = sheet ? 'auto' : (window.innerHeight - top + 10) + 'px';
    }

    function toastMove() {
        const el = document.getElementById('toast');
        if (el && !el.hidden) toastPlace(el);
    }

    function haptic(kind) {
        if (!tg || !tg.HapticFeedback || !tg.isVersionAtLeast || !tg.isVersionAtLeast('6.1')) return;
        try { tg.HapticFeedback.notificationOccurred(kind); } catch (e) { /* телефон не умеет */ }
    }

    // «Нет связи»: экран, который из-за неё не открылся, сам пишет об этом — второе такое же
    // сообщение поверх не нужно. Если это было написано ещё до нажатия — нужно: иначе новое
    // нажатие как будто молчит.
    // Экран шлёт несколько запросов сразу — их ошибки подряд считаются одной.
    let netFailAt = 0;
    function toastNetwork() {
        const seq = toastSeq;
        const text = t('network.error');
        const said = () => Array.from(document.querySelectorAll(
            '.screen:not([hidden]), #sheetRoot')).some((el) => el.innerText.indexOf(text) !== -1);
        const before = Date.now() - netFailAt > 1500 && said();
        netFailAt = Date.now();
        setTimeout(() => {
            if (toastSeq !== seq) return;
            if (!before && said()) haptic('error'); else toast(text, 'error');
        }, 60);
    }
    /* ========================================================
     * 5c. Доска #46: часы руководителя сначала кладутся в телефон, потом
     *     отправляются. Нет связи или устарел вход — ждут и уходят сами; повтор
     *     не создаёт вторую запись (сервер сверяет то, что было на экране).
     *     Отказ по самим данным остаётся в списке, пока руководитель не уберёт;
     *     так же — кого «Всем по», дошедшее позже, оставило как было (note).
     * ======================================================== */
    const OUTBOX_KEY = 'tc_outbox';
    const SEND_TIMEOUT_MS = 15000;
    const OUTBOX_RETRY_MS = 20000;
    let outboxMem = null;   // localStorage недоступен — очередь живёт, пока открыто приложение
    let outboxRun = null;
    const outboxFresh = new Set(); // только что нажатое и ещё не получившее ответ — в полоску не попадает

    function storeLoad(key, fallback) {
        try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
    }
    function storeSave(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }
    function newId() {
        return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
    }

    function outboxAll() {
        const items = outboxMem || storeLoad(OUTBOX_KEY, []);
        return Array.isArray(items) ? items : [];
    }
    function outboxWrite(items) {
        outboxMem = storeSave(OUTBOX_KEY, items) ? null : items;
        renderOutboxBar();
    }
    // Только свои: в телефоне мог до этого работать другой руководитель.
    function outboxMine() {
        const uid = state.user && state.user.id;
        return outboxAll().filter((it) => it.uid === uid);
    }
    // Ещё не отправленные: без отказа (error) и без замечания об отправленном (note).
    function outboxWaiting() { return outboxMine().filter((x) => !x.error && !x.note); }
    function outboxRemove(id) { outboxWrite(outboxAll().filter((it) => it.id !== id)); }
    function outboxMark(id, patch) {
        outboxWrite(outboxAll().map((it) => (it.id === id ? Object.assign({}, it, patch) : it)));
    }

    // Нет ответа, устарел вход или сбой сервера — ждём. Остальное — отказ по самим данным.
    function outboxStops(err) {
        return !err.status || err.status === 401 || err.status >= 500;
    }

    async function outboxSend(it) {
        const b = it.body;
        const post = (path, body, method) => api.request(path,
            { method: method || 'POST', body: body, quiet: true, timeout: SEND_TIMEOUT_MS });
        if (it.kind === 'job') return post('/day/hours', b);
        if (it.kind === 'person') return post('/day/person-hours', b);
        // 'entry' — экран «Часы за работу»: все записи человека за этот день
        const entries = await api.request('/work-entries?user_id=' + entry_id(b.user_id) +
            '&date_from=' + b.work_date + '&date_to=' + b.work_date,
            { quiet: true, timeout: SEND_TIMEOUT_MS });
        const mine = entries.find((e) => e.task_id === b.task_id);
        if (mine && num(mine.hours) === num(b.hours)) return {}; // записано: ответ тогда не дошёл
        const refuse = (message) => { const err = new Error(message); err.status = 409; throw err; };
        if (num(mine && mine.hours) !== num(b.was)) {
            refuse(t('alreadyEntered', { n: fmtHoursNum(mine && mine.hours) }));
        }
        // Пока отправка ждала, человеку записали часы на другой работе: день не удваиваем.
        const other = entries.reduce((sum, e) => (e.task_id === b.task_id ? sum : sum + num(e.hours)), 0);
        if (num(b.hours) > 0 && other > num(b.other)) refuse(t('otherJobHours', { n: fmtHoursNum(other) }));
        if (mine) {
            return post('/work-entries/' + entry_id(mine.id),
                { hours: b.hours, reason: b.reason, was: String(num(mine.hours)) }, 'PATCH');
        }
        return post('/work-entries', {
            task_id: b.task_id, work_date: b.work_date, hours: b.hours, user_id: b.user_id
        });
    }

    // Часы человека за день на других работах — как их знает телефон (вместе с неотправленным).
    function otherHours(date, taskId, userId, entries) {
        const byTask = {};
        entries.forEach((e) => {
            if (e.user_id === userId && e.work_date === date) byTask[e.task_id] = num(e.hours);
        });
        outboxWaiting().forEach((op) => {
            const b = op.body;
            if (b.work_date === date && (op.kind === 'job' ? userId in b.seen : b.user_id === userId)) {
                byTask[b.task_id] = num(b.hours);
            }
        });
        delete byTask[taskId];
        return Object.keys(byTask).reduce((sum, k) => sum + byTask[k], 0);
    }

    // День «Сегодня» / «Вчера» в виде записей — для otherHours.
    function dayEntriesOf(day) {
        const out = [];
        (day.jobs || []).forEach((j) => j.people.forEach((p) => out.push({
            user_id: p.user_id, task_id: j.task_id, work_date: day.date, hours: p.hours })));
        return out;
    }

    // Одна отправка за раз, по порядку записи. Ответ — id -> {item, res} отправленных.
    function outboxFlush() {
        if (!outboxRun) outboxRun = outboxLoop().finally(() => { outboxRun = null; });
        return outboxRun;
    }

    async function outboxLoop() {
        const sent = {};
        for (;;) {
            const it = outboxWaiting()[0];
            if (!it) break;
            try {
                const res = await outboxSend(it);
                sent[it.id] = { item: it, res: res };
                // «Всем по», дошедшее позже: кого оставили как было — не теряется вместе с тостом.
                const note = it.kind === 'job' && !outboxFresh.has(it.id) ? jobNotes(res) : '';
                if (note) outboxMark(it.id, { note: note });
                else outboxRemove(it.id);
            } catch (err) {
                if (outboxStops(err)) break;
                outboxMark(it.id, { error: err.message });
            }
        }
        return sent;
    }

    // Отправка по нажатию. ops: [{kind, body, label}]. Отказ по только что нажатому
    // в списке не копится: руководитель видит его сразу.
    async function outboxSubmit(ops) {
        const items = ops.map((op) => Object.assign({ id: newId(), uid: state.user.id }, op));
        items.forEach((it) => outboxFresh.add(it.id));
        outboxWrite(outboxAll().concat(items));
        let done;
        try {
            done = await outboxFlush();
        } finally {
            items.forEach((it) => outboxFresh.delete(it.id));
            renderOutboxBar();
        }
        const out = { sent: [], refused: [], queued: 0 };
        const left = outboxAll();
        items.forEach((item) => {
            const it = left.find((x) => x.id === item.id);
            if (!it) out.sent.push(done[item.id] || { item: item, res: {} });
            else if (it.error) { out.refused.push(it); outboxRemove(it.id); }
            else out.queued++;
        });
        return out;
    }

    function outboxSavedText() {
        if (state.sessionExpired) return outboxMem ? t('outboxNotKept') : t('outboxSavedExpired');
        return outboxMem ? t('outboxKeepOpen') : t('outboxSaved');
    }

    // Что «Всем по N» оставило как было — по ответу сервера.
    function jobNotes(res) {
        const kept = ((res && res.kept) || []).map((k) =>
            k.hours !== null && k.hours !== undefined ? k.name + ' ' + fmtHoursUnit(num(k.hours)) : k.name);
        return [kept.length ? t('dayKeptOwn', { names: kept.join(', ') }) : '',
            ((res && res.over) || []).length
                ? t('dayOverLimit', { names: res.over.map((o) => o.name).join(', ') }) : ''
        ].filter(Boolean).join('. ');
    }

    // Фоновая отправка: появилась сеть, приложение снова на экране, таймер.
    async function outboxSync() {
        renderOutboxBar();
        const before = state.user && isManager() ? outboxWaiting().length : 0;
        if (!before) return false;
        const sent = Object.values(await outboxFlush());
        if (sent.length) {
            toast(t('outboxSent', { n: sent.length }), 'success');
            state.tasks = null;
        }
        return outboxWaiting().length < before;
    }

    // Что ещё ждёт по этой работе за этот день.
    function pendingFor(date, taskId) {
        return outboxWaiting().filter((x) => x.body.work_date === date && x.body.task_id === taskId);
    }

    // Строка человека на «Сегодня» после одной ждущей отправки — так же, как решит сервер.
    // other — часы этого человека за день на других работах.
    function applyOp(p, op, other) {
        const b = op.body;
        if (op.kind === 'job') {
            if (!(p.user_id in b.seen) || p.own || p.off) return p;
            if (num(p.hours) !== num(b.seen[p.user_id]) && num(p.hours) !== num(b.hours)) return p;
            // часы на другой работе «Всем по» не пишет (окошко со всеми полями — пишет, доска #57)
            if (!b.whole_day && !num(p.hours) && other > 0) return p;
            // больше 24 ч за день не пишет никто
            if (num(b.hours) > num(p.hours) && other + num(b.hours) > 24) return p;
            return Object.assign({}, p, { hours: b.hours, pending: true });
        }
        if (b.user_id !== p.user_id) return p;
        const off = !num(b.hours);
        return Object.assign({}, p, { hours: b.hours, own: !off, off: off, pending: true });
    }

    // Отправка op поверх списка работ дня.
    function applyToJobs(jobs, op) {
        const other = (uid) => jobs.reduce((sum, j) => (j.task_id === op.body.task_id ? sum
            : j.people.reduce((s, p) => (p.user_id === uid ? s + num(p.hours) : s), sum)), 0);
        return jobs.map((j) => (j.task_id !== op.body.task_id ? j
            : Object.assign({}, j, { people: j.people.map((p) => applyOp(p, op, other(p.user_id))) })));
    }

    // День (сегодня или вчера) вместе с тем, что ещё не отправлено.
    function dayShown(day) {
        const ops = outboxWaiting().filter((x) => x.body.work_date === day.date);
        if (!ops.length) return day;
        const jobs = ops.reduce(applyToJobs, day.jobs || []);
        // «Часы записаны» — на всех полях человека, а не на одном из них.
        const filled = {};
        let total = 0;
        jobs.forEach((j) => j.people.filter((p) => !p.off).forEach((p) => {
            total += num(p.hours);
            filled[p.user_id] = filled[p.user_id] !== false && num(p.hours) > 0;
        }));
        return Object.assign({}, day, { jobs: jobs, hours_total: total, people_count: Object.keys(filled).length,
            with_hours: Object.keys(filled).filter((id) => filled[id]).length });
    }

    // which: today, yesterday или дата прошлого дня: открытого из забытых (доска #61) или
    // последнего рабочего (доска #71).
    function dayOf(which) {
        if (which === 'today' || which === 'yesterday') return dayShown(state.day[which]);
        const past = [state.dayPast, state.day.last_day].find((x) => x && x.date === which);
        return dayShown(past || { date: which, jobs: [] });
    }

    // Перечитать день после отправки. Связь пропала снова — отправленное оставляем на экране.
    async function dayReload(out) {
        try {
            await dayRefresh();
        } catch (err) {
            out.sent.forEach((s) => {
                const res = s.res || {};
                const left = new Set((res.kept || []).concat(res.over || []).map((k) => k.user_id));
                [state.day.today, state.day.yesterday, state.day.last_day, state.dayPast]
                    .concat(state.day.late).forEach((day) => {
                    if (!day || day.date !== s.item.body.work_date) return;
                    day.jobs = applyToJobs(day.jobs, s.item).map((j) => Object.assign({}, j, {
                        people: j.people.map((p) => (left.has(p.user_id) && p.pending
                            ? Object.assign({}, p, { hours: null, pending: false })
                            : Object.assign(p, { pending: false })))
                    }));
                });
            });
        }
    }

    // Полоска «не отправлено» сверху любого экрана руководителя.
    function renderOutboxBar() {
        const bar = $('#outboxBar');
        if (!bar) return;
        const items = state.user && isManager()
            ? outboxMine().filter((x) => !outboxFresh.has(x.id)) : [];
        const failed = items.filter((x) => x.error).length;
        const noted = items.filter((x) => x.note).length;
        bar.hidden = !items.length;
        bar.classList.toggle('app-bar--warn', !!(failed || noted));
        if (items.length) {
            bar.textContent = failed ? t('outboxBarFailed', { n: failed })
                : noted ? t('outboxBarNote') : t('outboxBar', { n: items.length });
        }
    }

    function openOutbox() {
        const items = outboxMine();
        const row = (it) => {
            const l = it.label || {};
            return '<div class="outbox-row" data-testid="outbox-row">' +
                '<b>' + escapeHtml([l.who || t('outboxAll'), fmtHoursUnit(l.h)].join(' — ')) + '</b>' +
                '<span class="muted with-mark">' + (l.job ? jobMark(l.job) : '') + '<span>' +
                escapeHtml([l.job, fmtDateHuman(it.body.work_date)].filter(Boolean).join(' · ')) + '</span></span>' +
                (it.error
                    ? '<span class="warn-text">' + escapeHtml(t('outboxRefused', { why: it.error })) + '</span>'
                    : it.note
                        ? '<span class="warn-text">' + escapeHtml(it.note) + '</span>'
                        : '<span class="muted">' + escapeHtml(t('notSentMark')) + '</span>') +
                '<button type="button" class="btn btn-small" data-outbox-remove="' + escapeHtml(it.id) + '"' +
                (it.note ? ' data-outbox-seen' : '') + '>' +
                escapeHtml(it.note ? t('outboxSeen') : t('outboxRemove')) + '</button></div>';
        };
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('outboxTitle')) + '</h3>' +
            (items.length ? items.map(row).join('')
                : '<p class="muted">' + escapeHtml(t('outboxEmpty')) + '</p>') +
            '<div class="sheet__actions">' +
            (items.some((x) => !x.note && !x.error) ? '<button type="button" class="btn btn--primary btn--block" data-outbox-send>' +
                escapeHtml(t('outboxSendNow')) + '</button>' : '') +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button></div>');
        sheet.addEventListener('click', async (ev) => {
            const remove = ev.target.closest('[data-outbox-remove]');
            if (remove) {
                if (!remove.hasAttribute('data-outbox-seen') &&
                    !(await askConfirm(t('outboxRemoveConfirm')))) return;
                outboxRemove(remove.getAttribute('data-outbox-remove'));
                closeSheet();
                await refreshShown();
                return;
            }
            const send = ev.target.closest('[data-outbox-send]');
            if (!send) return;
            send.disabled = true;
            await outboxSync();
            closeSheet();
            if (outboxWaiting().length) toast(outboxSavedText(), 'error');
            await refreshShown();
        });
    }

    /* ========================================================
     * 5d. Ключ отправки (доска #46): повтор после потерянного ответа сервер не
     *     записывает второй раз. Ключ формы живёт до ответа вместе с набранным —
     *     и после того, как приложение закрыли и открыли снова.
     * ======================================================== */
    const KEYS_KEY = 'tc_send_keys';
    const KEY_LIFE_MS = 24 * 3600e3;
    let keysMem = null;

    function keysLoad() {
        const all = keysMem || storeLoad(KEYS_KEY, {});
        Object.keys(all).forEach((k) => { if (Date.now() - all[k].at > KEY_LIFE_MS) delete all[k]; });
        return all;
    }
    function keysSave(all) { keysMem = storeSave(KEYS_KEY, all) ? null : all; }
    function keyScope(scope) { return (state.user ? state.user.id : 0) + '|' + scope; }

    function keyDrop(scope) {
        const all = keysLoad();
        delete all[keyScope(scope)];
        keysSave(all);
    }

    // Открытая шторка — одна «форма»: повтор из неё точно повтор, из другой — может и нет.
    function formNow() {
        const sheet = document.querySelector('#sheetRoot .sheet');
        if (!sheet) return '';
        if (!sheet.dataset.sendForm) sheet.dataset.sendForm = newId();
        return sheet.dataset.sendForm;
    }

    function keyFromOtherForm(scope) {
        const rec = keysLoad()[keyScope(scope)];
        return !!rec && (!rec.form || rec.form !== formNow()); // без шторки — не угадываем
    }

    async function sendOnce(scope, send) {
        const all = keysLoad();
        const k = keyScope(scope);
        if (!all[k]) { all[k] = { id: newId(), at: Date.now(), form: formNow() }; keysSave(all); }
        try {
            const res = await send(all[k].id);
            keyDrop(scope);
            return res;
        } catch (err) {
            // Отказ по самим данным — ничего не записано. Без ответа, при сбое или
            // устаревшем входе прошлая отправка могла дойти: ключ остаётся.
            if ([400, 403, 404, 409, 422].indexOf(err.status) !== -1) keyDrop(scope);
            throw err;
        }
    }

    // То же для отправки без ключа: повтор ей не страшен, а набранное терять нельзя.
    function draftSet(scope, values) {
        const all = keysLoad();
        all[keyScope(scope)] = { at: Date.now(), draft: values };
        keysSave(all);
    }
    // Набранное в форме, которая не дошла до сервера; отказ по данным его не хранит.
    function draftKeep(scope, values) {
        const all = keysLoad();
        const k = keyScope(scope);
        if (!all[k]) return;
        all[k].draft = values;
        keysSave(all);
    }
    function draftOf(scope) {
        const rec = keysLoad()[keyScope(scope)];
        return (rec && rec.draft) || null;
    }

    /* ========================================================
     * 5e. Доска #46: долго открытое приложение и возвращение в него.
     * ======================================================== */
    // Вход Telegram устарел: сказать простыми словами, что делать. Набранное на экране
    // не трогаем; часы уже лежат в телефоне.
    function sessionExpired() {
        state.sessionExpired = true;
        const bar = $('#sessionBar');
        if (bar) bar.hidden = false;
        const retry = $('#btnRetry');
        if (retry) retry.hidden = true; // перезагрузка страницы нового входа не даёт
    }

    // Набрано на экране и ещё никуда не сохранено.
    function hasTyped() {
        return Array.from(document.querySelectorAll(
            '.screen:not([hidden]) input, .screen:not([hidden]) textarea, #sheetRoot input, #sheetRoot textarea'))
            .some((el) => ['text', 'tel', 'number', 'textarea'].indexOf(el.type) !== -1 &&
                el.offsetParent !== null && el.value.trim() !== '' &&
                (el.value !== el.defaultValue || el.classList.contains('he-input')));
    }

    async function closeApp() {
        if (hasTyped() && !(await askConfirm(t('closeUnsaved')))) return;
        if (tg && typeof tg.close === 'function') tg.close();
    }

    // Показанное загружено не сегодня — под «Сегодня» его не оставляем.
    function isOld(loadedOn) { return !!loadedOn && loadedOn !== todayIso(); }

    const DAY_VIEWS = ['manager-dash', 'day-hours', 'day-new', 'day-people'];

    // Не обновилось — то, что осталось со вчера, убираем из «Сегодня».
    function dropOldDay() {
        if (isOld(state.dayAt) && DAY_VIEWS.indexOf(state.view) !== -1) renderManagerDash();
    }

    // Перечитать открытый экран руководителя. Без связи на нём остаётся то, что было.
    async function refreshShown() {
        if (!isManager()) return;
        const view = state.view;
        // «Сегодня, 22 декабря» на следующий день — уже неправда; дату сами не меняем.
        if (view === 'hours-entry') heDateLabel();
        const sheetOpen = () => !!$('#sheetRoot').innerHTML;
        try {
            // Проба связи и входа; заодно свежие «сегодня» и зона.
            state.user = await api.request('/users/me', { quiet: true, timeout: SEND_TIMEOUT_MS });
        } catch (err) {
            dropOldDay();
            return;
        }
        if (state.view !== view) return;
        renderScreenDates();
        try {
            if (DAY_VIEWS.indexOf(view) !== -1) {
                const newDay = isOld(state.dayAt);
                const placed = view === 'day-people' && !newDay ? dayPickPlaced() : null;
                await dayRefresh();
                if (placed && state.view === view) dayPickSync(placed);
                if (state.view !== view || (sheetOpen() && !newDay)) return;
                if (view === 'manager-dash') renderManagerDash();
                else if (view === 'day-hours') renderDayHours();
                else if (view === 'day-new') { if (state.dayNew.failed) loadDayNewFields(); else renderDayNew(); }
                else renderDayPeople();
                return;
            }
            // Открытую шторку и формы с набранным не перерисовываем.
            if (sheetOpen()) return;
            // Во вкладке «Люди» прежние списки остаются, пока не придут свежие: на соседнем сегменте
            // и в поиске иначе «Пока никого нет».
            if (view !== 'team') state.users = state.clients = null;
            state.tasks = null;
            // Место на экране сохраняем: эти загрузки прокручивают к началу.
            const y = window.scrollY;
            const wrap = $('#matrixBody .matrix-wrap');
            const x = wrap ? wrap.scrollLeft : 0;
            const backTo = () => { if (state.view === view) window.scrollTo(0, y); };
            if (view === 'tasks') { await loadTasks(); backTo(); }
            else if (view === 'money') { await refreshMoneyTable(); backTo(); }
            else if (view === 'team') {
                // Людей — на любом сегменте: при переключении на «Люди» они не перечитываются.
                await fetchPeople();
                if (state.teamTab === 'clients') { state.clients = await api.getClients(); renderClients(); }
                else if (state.teamTab === 'inventory') await refreshInventory();
            } else if (view === 'matrix') {
                await openMatrix(state.matrixTaskId);
                backTo();
                const now = $('#matrixBody .matrix-wrap');
                if (now) now.scrollLeft = x;
            }
            else if (view === 'user-summary') await refreshUserSummary();
        } catch (err) { dropOldDay(); /* иначе тихо: на экране остаётся то, что было */ }
    }

    async function onAppShown() {
        if (document.visibilityState !== 'visible' || !state.user) return;
        if (!isManager()) { await refreshWorkerOnShow(); return; }
        await outboxSync();
        await refreshShown();
    }

    // Один раз за запуск: сеть появилась, приложение снова на экране, таймер очереди.
    function watchApp() {
        if (state.watching) return;
        state.watching = true;
        document.addEventListener('visibilitychange', onAppShown);
        if (tg && typeof tg.onEvent === 'function') tg.onEvent('activated', onAppShown);
        window.addEventListener('online', () => {
            if (!isManager()) return;
            outboxSync().then((sent) => { if (sent) refreshShown(); });
        });
        setInterval(() => {
            if (document.visibilityState !== 'visible' || !isManager()) return;
            if (outboxWaiting().length) outboxSync().then((sent) => { if (sent) refreshShown(); });
            // приложение на экране пережило полночь
            if (state.view === 'hours-entry') heDateLabel();
            if (isOld(state.dayAt) && DAY_VIEWS.indexOf(state.view) !== -1) refreshShown();
        }, OUTBOX_RETRY_MS);
    }

    /* ========================================================
     * 6. Bottom sheets
     * ======================================================== */
    function openSheet(html, onClose) {
        const root = $('#sheetRoot');
        if (cmdOnTop()) cmdClosed(cmd); // окно, которого ждали, легло поверх голоса: микрофон отпускаем
        root.innerHTML =
            '<div class="sheet__backdrop"></div>' +
            '<div class="sheet" role="dialog">' +
            '<div class="sheet__handle"></div>' + html + '</div>';
        const backdrop = root.querySelector('.sheet__backdrop');
        backdrop.addEventListener('click', () => closeSheet(true));
        state._sheetClose = onClose || null;
        toastMove(); // сообщение, показанное до окна, не закрывает его кнопки
        navSync();
        return root.querySelector('.sheet');
    }

    // byHand — закрывает сам человек. Остальные вызовы при открытом голосе — поздние ответы на прежние
    // нажатия и догрузившиеся экраны: своего окна у них уже нет, а голос прервать нельзя (доска #78).
    function closeSheet(byHand) {
        if (cmdOnTop() && !byHand) return;
        const root = $('#sheetRoot');
        root.innerHTML = '';
        // Закрытое окно откроется как в первый раз; раскрытое на экране под ним остаётся.
        Object.keys(state.topics).forEach((k) => { if (!/^(card|day|my|rep)\./.test(k)) delete state.topics[k]; });
        const cb = state._sheetClose;
        state._sheetClose = null;
        navSync();
        if (cb) cb();
    }

    // Выход из окна кнопкой, а не только касанием мимо него (доска #62): «Отмена» там,
    // где что-то заполняют или выбирают, «Закрыть» — где только смотрят.
    function sheetExitHtml(key) {
        return '<button type="button" class="btn btn--ghost btn--block sheet__exit" data-action="close-sheet">' +
            escapeHtml(t(key || 'cancel')) + '</button>';
    }

    // Да/нет перед необратимым шагом: окно Telegram (в старом клиенте — window.confirm).
    function askConfirm(msg) {
        return new Promise((resolve) => {
            try {
                if (tg && typeof tg.showConfirm === 'function') {
                    tg.showConfirm(msg, (ok) => resolve(!!ok));
                    return;
                }
            } catch (err) { /* старый клиент Telegram без showConfirm */ }
            resolve(window.confirm(msg));
        });
    }

    // Поле «Найти…» над длинным списком: пусто — показываем всё.
    function matchesQuery(text, query) {
        const q = String(query || '').trim().toLowerCase();
        return !q || String(text || '').toLowerCase().indexOf(q) !== -1;
    }

    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape') return;
        if (fieldMap) askCloseFieldMap(); // карта лежит поверх шторки
        else if ($('#sheetRoot').innerHTML) closeSheet(true);
    });

    /* ========================================================
     * 7. API client (initData — единственный способ авторизации)
     * ======================================================== */
    function entry_id(value) {
        const n = parseInt(value, 10);
        if (!n || n < 1) throw new Error('bad id');
        return n;
    }

    const REQUEST_TIMEOUT_MS = 30000;

    const api = {
        async request(path, options) {
            options = options || {};
            const base = CONFIG.apiBase.replace(/\/+$/, '');
            const url = (path.indexOf('/work-entries') === 0)
                ? base.replace(/\/api$/, '') + path
                : base + path;
            // raw — файл как есть (голосовое, доска #55); blob — ответ файлом.
            const headers = { 'Content-Type': options.raw ? options.raw.type : 'application/json' };
            if (tg && tg.initData) headers['X-Telegram-Init-Data'] = tg.initData;
            if (options.headers) Object.assign(headers, options.headers);

            let response;
            let text;
            // Слабая связь «висит» без конца: через время это тоже «нет связи».
            const abort = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = abort && setTimeout(() => abort.abort(), options.timeout || REQUEST_TIMEOUT_MS);
            try {
                response = await fetch(url, {
                    method: options.method || 'GET',
                    headers: headers,
                    signal: abort ? abort.signal : undefined,
                    body: options.raw || (options.body !== undefined ? JSON.stringify(options.body) : undefined)
                });
                if (options.blob && response.ok) return await response.blob();
                text = await response.text();
            } catch (err) {
                if (!options.quiet) toastNetwork();
                throw new Error(t('network.error'));
            } finally {
                if (timer) clearTimeout(timer);
            }
            let data = null;
            if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
            if (!response.ok) {
                let detail = data && data.detail ? data.detail : 'HTTP ' + response.status;
                if (typeof detail !== 'string') detail = JSON.stringify(detail);
                const err = new Error(detail);
                err.data = data;
                // код ошибки от API (напр. 401 not_registered/deactivated)
                if (data && data.detail && typeof data.detail === 'object' && data.detail.code) {
                    err.code = data.detail.code;
                }
                err.status = response.status;
                if (response.status === 401 && response.headers.get('X-Auth') === 'expired') {
                    err.message = t('sessionExpired');
                    sessionExpired();
                }
                throw err;
            }
            return data;
        },
        getMe() { return this.request('/users/me'); },
        setLang(lang) {
            return this.request('/me/lang', { method: 'PATCH', body: { lang: lang } });
        },
        getTasks() { return this.request('/tasks?status=active'); },
        finishedTasks(query, limit) {
            return this.request('/tasks/finished?q=' + encodeURIComponent(query) + '&limit=' + limit);
        },
        readTask(taskId) {
            return this.request('/tasks/' + entry_id(taskId), { quiet: true });
        },
        deleteTask(taskId, seen) {
            return this.request('/tasks/' + entry_id(taskId) + '?seen=' + encodeURIComponent(seen),
                { method: 'DELETE', quiet: true });
        },
        getEntries(params) {
            return this.request('/work-entries' + (params ? '?' + params : ''));
        },
        getUsers() { return this.request('/users'); },
        // и те, кто больше не работает (для «Больше не работают» внизу «Людей»)
        getUsersAll() { return this.request('/users?include_inactive=true'); },
        deactivateUser(userId) {
            return this.request('/users/' + entry_id(userId), { method: 'DELETE' });
        },
        getClients() { return this.request('/clients'); },
        getInventory() { return this.request('/inventory'); },
        getPayouts() { return this.request('/payroll/payouts'); },
        // Создание и движение вещей: повтор после потерянного ответа — тот же ключ.
        once(scope, path, body) {
            return sendOnce(scope, (id) => this.request(path,
                { method: 'POST', body: Object.assign({}, body, { request_id: id }) }));
        },
        // одно нажатие: тот же повтор — это те же самые путь и данные
        onceSame(path, body) { return this.once(path + JSON.stringify(body), path, body); },
        // Склад: «уже записано» на ключ из прошлой шторки может значить и повтор,
        // и такое же движение ещё раз — спрашиваем человека.
        async askRepeat(scope, path, body, question) {
            const older = keyFromOtherForm(scope);
            const res = await this.once(scope, path, body);
            if (res.repeated && older && await askConfirm(question || t('moveAgainConfirm'))) {
                return this.once(scope, path, body);
            }
            return res;
        },
        moveSame(path, body) { return this.askRepeat(path + JSON.stringify(body), path, body); },
        createEntry(body) { return this.request('/work-entries', { method: 'POST', body: body }); },
        updateEntry(entryId, body) {
            return this.request('/work-entries/' + entry_id(entryId), { method: 'PATCH', body: body });
        },
        taskSummary(taskId) {
            return this.request('/work-entries/task/' + entry_id(taskId) + '/summary');
        },
        taskEntries(taskId) {
            return this.request('/work-entries?task_id=' + entry_id(taskId));
        },
        updateTask(taskId, body) {
            return this.request('/tasks/' + entry_id(taskId), { method: 'PATCH', body: body });
        },
        createUser(body) { return this.once('form:person', '/users', body); },
        // вход по приглашению: человек ещё не пользователь
        inviteOpen() { return this.request('/invite/open', { method: 'POST' }); },
        inviteState() { return this.request('/invite/state'); },
        createInvite(userId, renew) {
            return this.request('/users/' + entry_id(userId) + '/invite',
                { method: 'POST', body: { renew: !!renew } });
        },
        revokeInvite(userId) {
            return this.request('/users/' + entry_id(userId) + '/invite', { method: 'DELETE' });
        },
        disconnectTelegram(userId) {
            return this.request('/users/' + entry_id(userId) + '/telegram', { method: 'DELETE' });
        },
        updateUser(userId, body) {
            return this.request('/users/' + entry_id(userId), { method: 'PATCH', body: body });
        },
        recalcZeroRate(userId, body) {
            return this.request('/users/' + entry_id(userId) + '/recalc-zero-rate',
                { method: 'POST', body: body });
        },
        createClient(body) { return this.once('form:client', '/clients', body); },
        updateClient(clientId, body) {
            return this.request('/clients/' + entry_id(clientId), { method: 'PATCH', body: body });
        },
        createLocation(clientId, body) {
            return this.onceSame('/clients/' + entry_id(clientId) + '/locations', body);
        },
        saveVoice(locId, wav) {
            return this.request('/voice/' + entry_id(locId), { method: 'PUT', raw: wav, timeout: 120000, quiet: true });
        },
        getVoice(locId) {
            return this.request('/voice/' + entry_id(locId), { blob: true, timeout: 120000, quiet: true });
        },
        deleteVoice(locId, rev) {
            return this.request('/voice/' + entry_id(locId) + '?rev=' + rev, { method: 'DELETE' });
        },
        updateLocation(clientId, locationId, body) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId), { method: 'PATCH', body: body });
        },
        locationUse(clientId, locationId) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId) + '/use');
        },
        deleteLocation(clientId, locationId, seen) {
            return this.request('/clients/' + entry_id(clientId) +
                '/locations/' + entry_id(locationId) + '?seen=' + encodeURIComponent(seen), { method: 'DELETE' });
        },
        // Место поля (доска #55): ошибки показывает сама карта, без всплывающих сообщений.
        geoPoint(lat, lon) { return this.request('/geo/point?lat=' + lat + '&lon=' + lon, { quiet: true }); },
        geoProvinces() { return this.request('/geo/provinces', { quiet: true }); },
        geoTowns(province) {
            return this.request('/geo/towns?province=' + encodeURIComponent(province), { quiet: true });
        },
        geoParcel(province, town, polygon, parcel) {
            return this.request('/geo/parcel?province=' + encodeURIComponent(province) +
                '&town=' + encodeURIComponent(town) + '&polygon=' + polygon + '&number=' + parcel,
                { quiet: true });
        },
        deleteItem(itemId) {
            return this.request('/inventory/' + entry_id(itemId), { method: 'DELETE' });
        },
        createItem(body) { return this.askRepeat('form:item', '/inventory', body); },
        giveItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/give', body);
        },
        returnItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/return', body);
        },
        restockItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/restock', body);
        },
        writeOffItem(itemId, body) {
            return this.moveSame('/inventory/' + entry_id(itemId) + '/write-off', body);
        },
        updateItem(itemId, body) {
            return this.request('/inventory/' + entry_id(itemId), { method: 'PATCH', body: body });
        },
        weekStart() { return this.request('/payroll/week-start'); },
        repSummary(start, end) { return this.request('/reports/summary?start=' + start + '&end=' + end); },
        repUser(userId, start, end) {
            return this.request('/reports/user/' + entry_id(userId) + '?start=' + start + '&end=' + end);
        },
        repClientEs(clientId, start, end) {
            return this.request('/reports/client-es/' + entry_id(clientId) + '?start=' + start + '&end=' + end);
        },
        // suggested — запомнить подсказку приложения: молча и не поверх набранного человеком
        saveEsName(source, es, suggested) {
            return this.request('/reports/es-names', { method: 'PUT',
                body: { source: source, es: es, only_new: !!suggested }, quiet: !!suggested });
        },
        // PDF приходит в чат с ботом; ждём, пока Telegram его примет
        sendClientPdf(clientId, body) {
            return this.request('/reports/client-es/' + entry_id(clientId) + '/pdf',
                { method: 'POST', body: body, timeout: 60000 });
        },
        repChanges(before) { return this.request('/reports/changes' + (before ? '?before=' + before : '')); },
        payPreview(start, end) {
            return this.request('/payroll/preview?start=' + start + '&end=' + end);
        },
        payWeeks(week) { return this.request('/payroll/weeks' + (week ? '?week=' + week : '')); },
        setWeekStart(body) { return this.request('/payroll/week-start', { method: 'PUT', body: body }); },
        setPayoutStatus(payoutId, body) {
            return this.request('/payroll/payouts/' + entry_id(payoutId), { method: 'PATCH', body: body });
        },
        pay(body) { return this.request('/payroll/pay', { method: 'POST', body: body }); },
        createAdvance(body) { return this.request('/payroll/advances', { method: 'POST', body: body }); },
        payHistory(userId, limit) {
            return this.request('/payroll/history?limit=' + limit + (userId ? '&user_id=' + entry_id(userId) : ''));
        },
        cancelPayout(id) { return this.request('/payroll/payouts/' + entry_id(id) + '/cancel', { method: 'POST' }); },
        cancelAdvance(id) { return this.request('/payroll/advances/' + entry_id(id) + '/cancel', { method: 'POST' }); },
        // --- v4: агрегатные эндпоинты ---
        meToday() { return this.request('/me/today'); },
        meHistory(from, to) {
            const p = [];
            if (from) p.push('date_from=' + from);
            if (to) p.push('date_to=' + to);
            return this.request('/me/history' + (p.length ? '?' + p.join('&') : ''));
        },
        meMoney(week) { return this.request('/me/money' + (week ? '?week=' + week : '')); },
        // День руководителя (доска #16)
        day(date) {
            return this.request('/day' + (date ? '?work_date=' + date : ''), { timeout: SEND_TIMEOUT_MS });
        },
        // Работа находится или создаётся вместе с расстановкой; повтор ничего не удваивает.
        dayJob(body) { return this.request('/day/job', { method: 'POST', body: body }); },
        dayAssign(body) { return this.request('/day/assign', { method: 'POST', body: body }); },
        dayCopy(body) { return this.request('/day/copy', { method: 'POST', body: body }); },
        // Доска #52: о каких из записанных работ спросить «Закончили?»; тихо — без связи не спрашиваем.
        dayAskFinished(jobs) {
            return this.request('/day/ask-finished',
                { method: 'POST', body: { jobs: jobs }, quiet: true, timeout: SEND_TIMEOUT_MS });
        },
        dayKeepOpen(taskIds) {
            return this.request('/day/keep-open', { method: 'POST', body: { task_ids: taskIds } });
        },
        taskMatrix(taskId) {
            return this.request('/tasks/' + entry_id(taskId) + '/matrix');
        },
        userSummary(userId, week) {
            return this.request('/users/' + entry_id(userId) + '/summary' + (week ? '?week=' + week : ''));
        }
    };

    /* ========================================================
     * 8. Роутер: showScreen + renderNav по роли
     * ======================================================== */
    // Внутри Telegram «назад» — только его BackButton (доска #11, шаг 6):
    // зелёные ссылки «← Назад» прячутся. Вне Telegram (или в старом клиенте
    // без BackButton) ссылки остаются.
    function hasTgBack() {
        return !!(tg && tg.initData && tg.BackButton &&
            (typeof tg.isVersionAtLeast !== 'function' || tg.isVersionAtLeast('6.1')));
    }

    function renderNav() {
        // Одна нижняя панель на обе роли (доска #27), кнопки — свои у каждой:
        // руководитель: Сегодня · Задания · Деньги · Люди (доска #11, шаг 6: без ☰);
        // работник: Сегодня · Часы · Деньги · Инвентарь.
        document.body.classList.toggle('tg-back', hasTgBack());
        const role = isManager() ? 'manager' : 'worker';
        const nav = $('#bottomNav');
        if (nav) nav.hidden = false;
        document.querySelectorAll('.bottom-nav__item').forEach((btn) => {
            btn.hidden = btn.getAttribute('data-nav-role') !== role;
        });
        $('#navMic').hidden = !(isManager() && state.commandOn);
    }

    /* --- Навигация: стек экранов + Telegram BackButton --- */
    const MANAGER_TABS = ['manager-dash', 'tasks', 'money', 'team'];
    const WORKER_TABS = ['today', 'my-hours', 'my-money', 'my-items'];

    function isRootScreen(name) {
        return (isManager() ? MANAGER_TABS : WORKER_TABS).indexOf(name) !== -1;
    }

    function navSync() {
        if (!tg || !tg.BackButton) return;
        const sheet = $('#sheetRoot').innerHTML; // со шторкой «назад» нужен и на вкладке
        if (state.navStack.length > 1 || sheet || fieldMap) tg.BackButton.show();
        else tg.BackButton.hide();
    }

    function navTrack(name) {
        if (isRootScreen(name)) {
            state.navStack = [name];
            return;
        }
        const idx = state.navStack.indexOf(name);
        if (idx >= 0) state.navStack = state.navStack.slice(0, idx + 1);
        else state.navStack.push(name);
    }

    function navReset() {
        state.navStack = [];
        navSync();
    }

    function rerenderScreen(name) {
        switch (name) {
            case 'today':
            case 'my-hours':
            case 'my-money':
            case 'my-items': return openWorkerTab(name);
            case 'manager-dash': return loadManagerDash();
            case 'day-new': renderDayNew(); showScreen(name); return null;
            case 'day-people': renderDayPeople(); showScreen(name); return null;
            case 'day-hours': renderDayHours(); showScreen(name); return null;
            case 'tasks': return loadTasks();
            case 'money': return loadMoney();
            case 'team': return loadTeam(state.teamTab || 'people');
            case 'reports': return loadReports();
            case 'matrix': return openMatrix(state.matrixTaskId);
            case 'user-summary': return openUserSummary(state.summaryUserId, state.cardWeek);
            default: showScreen(name); return null;
        }
    }

    // Один «назад» для BackButton и экранных кнопок «← Назад».
    // opts.openTask — вместо шторки задания (нажатие передаёт сюда событие, у него такого нет).
    function navBack(opts) {
        const stack = state.navStack;
        if (stack.length < 2) return goBackHome();
        const leaving = stack.pop();
        const prev = stack[stack.length - 1];
        // с экрана задания (матрицы) и с «Сегодня» лист задания не нужен:
        // там и так видно, кто с часами
        const tid = leaving === 'hours-entry' && state.heCtx &&
            prev !== 'matrix' && prev !== 'manager-dash'
            ? state.heCtx.task.id : null;
        if (leaving === 'hours-entry') state.heCtx = null;
        const done = Promise.resolve(rerenderScreen(prev));
        const openTask = (opts && opts.openTask) || openTaskSheet;
        if (!tid) return done;
        return done.then(async () => {
            // «Закончили?» (доска #52) главнее шторки задания: ждём, спросят ли. За это время
            // могли уйти на другой экран или открыть другую шторку — их не перебиваем.
            const view = state.view;
            await askComing;
            return state.view === view && !$('#sheetRoot').innerHTML ? openTask(tid) : null;
        });
    }

    function showScreen(name) {
        if (['loading', 'login', 'error', 'invite'].indexOf(name) === -1) navTrack(name);
        else if (name !== 'loading') state.navStack = [];
        navSync();
        document.querySelectorAll('.screen').forEach((s) => {
            s.hidden = s.getAttribute('data-screen-name') !== name;
        });
        // Подсвечена вкладка, с которой пришли: экран задания — «Задания»,
        // отчёты — «Деньги», карточка человека — откуда открыта.
        const tab = state.navStack[0] || name;
        document.querySelectorAll('.bottom-nav__item').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-nav-target') === tab);
        });
        if (name !== state.view) {
            // Новый экран — темы как в первый раз. Раскрытые работы «Сегодня» остаются: изменили
            // людей, вернулись — та же работа раскрыта.
            Object.keys(state.topics).forEach((k) => { if (k.indexOf('day.') !== 0) delete state.topics[k]; });
        }
        closeFieldMap(); // карта поля лежит поверх шторки и уходит вместе с ней
        closeSheet();
        renderScreenDates(); // приложение могли не закрывать с прошлого дня
        state.view = name;
        window.scrollTo(0, 0);
        toastMove(); // сообщение с прошлого экрана не закрывает кнопку этого
        askOnScreen(name); // доска #52
    }

    function applyI18n() {
        document.querySelectorAll('[data-i18n]').forEach((el) => {
            el.textContent = t(el.getAttribute('data-i18n'));
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
        });
        document.querySelectorAll('[data-i18n-label]').forEach((el) => {
            el.setAttribute('aria-label', t(el.getAttribute('data-i18n-label')));
        });
        // Переключатель RU · ES · UK: подсвечен текущий язык
        document.querySelectorAll('[data-lang-switch]').forEach((group) => {
            group.setAttribute('aria-label', t('language'));
            group.querySelectorAll('[data-lang]').forEach((b) => {
                const on = b.getAttribute('data-lang') === state.lang;
                b.classList.toggle('is-active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        });
        document.documentElement.lang = state.lang;
        renderScreenDates();
        renderLoginSteps();
        renderOutboxBar();
    }

    // Шапки нет: дата («четверг, 10 декабря») — под заголовком «Сегодня»
    function renderScreenDates() {
        const loc = state.lang === 'uk' ? 'uk-UA'
            : state.lang === 'es' ? 'es-ES' : 'ru-RU';
        let dateStr = '';
        try {
            dateStr = new Date(todayIso() + 'T00:00:00').toLocaleDateString(loc, {
                weekday: 'long', day: 'numeric', month: 'long'
            });
        } catch (e) { dateStr = todayIso(); }
        document.querySelectorAll('[data-screen-date]').forEach((el) => {
            el.textContent = dateStr;
        });
    }

    function renderLoginSteps() {
        const bot = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
        const texts = [t('loginStep1', { bot: bot }), t('loginStep2'), t('loginStep3')];
        texts.forEach((txt, i) => {
            const li = $('#loginStep' + (i + 1));
            if (li) li.textContent = txt;
        });
    }

    /* ========================================================
     * 9. Общие куски экранов: периоды, карточка задания, плитка итога
     * ======================================================== */
    function isoOf(d) {
        return d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    // Сколько людей на работе и сколько часов за сегодня — одной строкой (доска #75): все
    // имена подряд растягивали карточку на пол-экрана, они видны внутри работы.
    function jobPeopleHtml(task, today) {
        const n = (task.workers || []).length;
        return '<div class="card-sub card-people" data-testid="job-people"><span><b>' +
            escapeHtml(n ? peopleCount(n) : t('jobNoPeople')) + '</b>' +
            (today === undefined ? '' : ' · ' + escapeHtml(today > 0
                ? t('jobToday', { h: fmtHoursUnit(today) }) : t('jobTodayNone'))) + '</span></div>';
    }

    function taskCardHtml(task) {
        const parts = [];
        if (task.client_name) parts.push(escapeHtml(task.client_name));
        if (task.location_names && task.location_names.length) {
            parts.push(escapeHtml(task.location_names.join(', ')));
        }
        const sub = parts.join(' · ');
        return '<div class="card card--tap ' + jobCls(task.title) + '" data-task-id="' + task.id +
            '" role="button" tabindex="0">' + jobArtHtml(task.title) + GO_ICON +
            '<div class="card-title">' + escapeHtml(task.title) + '</div>' +
            (sub ? '<div class="card-sub"><span>' + sub + '</span></div>' : '') +
            jobPeopleHtml(task, num(task.hours_today)) +
            '<button class="btn btn--block card__enter" data-action="enter-hours" data-id="' + task.id + '">' +
            escapeHtml(t('enterHours')) + '</button></div>';
    }

    // «3 декабря 2026», «3 – 5 декабря 2026»: месяц словом и год всегда — просьба владельца
    // (доска #65), за год набираются сотни работ и даты разных лет нельзя путать.
    function fmtJobDays(a, b) {
        const full = (iso) => dateOf(iso).toLocaleDateString(localeTag(),
            { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$|\s*р\.$/, '');
        if (a === b) return full(a);
        if (a.slice(0, 7) === b.slice(0, 7)) return dateOf(a).getDate() + ' – ' + full(b);
        return (a.slice(0, 4) === b.slice(0, 4) ? fmtDayMonth(a, true) : full(a)) + ' – ' + full(b);
    }

    function jobWhen(task) {
        const range = fmtJobDays(task.date_from, task.date_to);
        if (task.date_kind === 'worked') return range;
        return task.date_kind === 'placed' ? t('jobNoHoursPlaced', { d: range })
            : t('jobNoHoursCreated', { d: range });
    }

    // Завершённая работа (доска #65): поле — так же крупно, как название, и когда там были.
    function doneCardHtml(task) {
        const line = (html, cls) => (html
            ? '<div class="' + (cls || 'card-sub') + '"><span>' + html + '</span></div>' : '');
        return '<div class="card card--tap ' + jobCls(task.title) + '" data-task-id="' + task.id +
            '" role="button" tabindex="0">' + jobArtHtml(task.title) + GO_ICON +
            line(escapeHtml(task.location_names.join(', ')), 'card-title card-field') +
            '<div class="card-title">' + escapeHtml(task.title) + '</div>' +
            line(escapeHtml(jobWhen(task)), 'card-sub card-when') +
            line(escapeHtml(task.client_name || '')) +
            jobPeopleHtml(task) +
            '</div>';
    }

    /* ========================================================
     * 9a. Темы там, где на одном экране их несколько (доска #73).
     *     Правила — docs/design/sections.md. Вид целиком здесь и в styles.css
     *     («ТЕМЫ»), чтобы менять его на всех экранах сразу.
     * ======================================================== */
    const topicIcon = (paths) => '<svg class="topic__icon" viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ' +
        'aria-hidden="true">' + paths + '</svg>';
    const TOPIC_ICONS = {
        money: topicIcon('<circle cx="12" cy="12" r="9"/><path d="M12 6v12M15 9.5c0-1.4-1.3-2-3-2s-3 .6-3 2 1.3 1.8 3 2.2 3 .9 3 2.3-1.3 2-3 2-3-.6-3-2"/>'),
        box: topicIcon('<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
        hours: topicIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
        people: topicIcon('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.3 3.3 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>'),
        field: topicIcon('<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
        job: topicIcon('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>')
    };

    // Одна тема: крупный заголовок, строка с главным (sum — готовый HTML) и своя рамка;
    // всё, что к теме относится, — в body. key — «экран.тема»: что раскрыто, помнит
    // state.topics, и перерисовка этого не сбивает. open — раскрыта, пока не нажимали.
    // clip — длинный перечень: в строке темы не больше двух строк. Предупреждения не режем.
    function topicHtml(o) {
        const open = o.key in state.topics ? state.topics[o.key] : !!o.open;
        return '<details class="topic" data-topic="' + o.key + '"' + (open ? ' open' : '') + '>' +
            '<summary class="topic__head">' + TOPIC_ICONS[o.icon] +
            '<span class="topic__main"><span class="topic__title">' + escapeHtml(o.title) + '</span>' +
            '<span class="topic__sum' + (o.clip ? ' topic__sum--clip' : '') + '">' + o.sum + '</span></span>' +
            '<span class="chev" aria-hidden="true">›</span></summary>' +
            '<div class="topic__body">' + o.body + '</div></details>';
    }

    // Строка, которая раскрывается на месте (доска #74): в ней главное, внутри — люди.
    // key и open — как у topicHtml; head и body — готовый HTML; under — кнопка или строка,
    // видная и у свёрнутой; attrs — атрибуты всего блока; job — название работы, если строка о ней.
    function foldHtml(o) {
        const open = o.key in state.topics ? state.topics[o.key] : !!o.open;
        return '<div class="fold' + (open ? ' is-open' : '') + '" ' + o.attrs + '>' +
            '<button type="button" class="fold__head' + (o.job ? ' ' + jobCls(o.job) : '') +
            '" data-action="fold" data-fold="' + o.key + '" aria-expanded="' + open + '">' +
            (o.job ? jobArtHtml(o.job) : '') + '<span class="fold__main">' + o.head + '</span>' +
            (o.job ? GO_ICON : '<span class="chev" aria-hidden="true">›</span>') + '</button>' + (o.under || '') +
            '<div class="fold__body"' + (open ? '' : ' hidden') + '>' + o.body + '</div></div>';
    }

    // Стрелка на блоке своего цвета: белая плашка — «нажимается».
    const GO_ICON = '<span class="go" aria-hidden="true"><span class="chev"></span></span>';

    // Раскрыть или свернуть, не перерисовывая экран: место и прокрутка остаются.
    function toggleFold(btn) {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        state.topics[btn.getAttribute('data-fold')] = open;
        btn.setAttribute('aria-expanded', open);
        btn.parentElement.classList.toggle('is-open', open);
        btn.parentElement.querySelector('.fold__body').hidden = !open;
    }

    // Значки на двух главных кнопках «Сегодня» — в стиле нижней панели.
    const btnIcon = (paths) => '<svg class="btn__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    const PLUS_ICON = btnIcon('<path d="M12 5v14M5 12h14"/>');
    const CLOCK_ICON = btnIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>');

    /* ========================================================
     * 9b. Возврат на «домашний» экран по роли
     * ======================================================== */
    function goBackHome() {
        if (isManager()) loadManagerDash();
        else loadToday();
    }

    // Плитка-итог с числом (количество заданий в отчёте).
    function statCell(label, count) {
        return '<div class="stat"><span class="stat__value">' + count +
            '</span><span class="stat__label">' + escapeHtml(label) + '</span></div>';
    }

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
        [/пропол|сорняк|бур.?ян|[пв][оиы]сад|посев|посів|сажа|саджа|садін|садит|рас+ад|розсад|(^|\s)полоть|deshierb|desbro[cz]|escard|maleza|plant|siembr|\b(re)?sembr/, 'sprout'],
        [/опрыск|обприск|удобр|добрив|fumig|pulveriz|tratamient|abon/, 'spray'],
        [/(^|\s)(по|за|раз|вы)груз|вантаж|упаков|пакуван|ящик|\bcarga|descarg|envas|\bcajas?\b/, 'crate'],
        [/трактор|вспаш|пахот|оранк|культив|перевоз|перевез|tractor|\barar|\blabra|transport/, 'tractor'],
        [/сбор(?!к)|собир|урож|збір|збир|врож|recog|recolec|cosech/, 'basket']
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
    /* ========================================================
     * 10. Список заданий (вкладка руководителя)
     * ======================================================== */
    const DONE_PAGE = 30;   // «Завершённые» показываем порциями (доска #65)
    let doneTimer = null;

    async function loadTasks() {
        showScreen('tasks');
        // v5 §3.2: сегменты Активные | Завершённые
        if (!state.tasksSeg) state.tasksSeg = 'active';
        document.querySelectorAll('#tasksSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active',
                b.getAttribute('data-tasks-seg') === state.tasksSeg);
        });
        if (state.tasksSeg === 'done') return loadDone();
        syncSearch('tasksSearch', 0, '');
        try {
            const tasks = await api.getTasks();
            if (state.tasksSeg !== 'active') return;
            state.tasks = tasks;
            renderTasks();
        } catch (err) {
            if (state.tasksSeg !== 'active') return;
            setList('tasksList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    // Ответ, пришедший после нового набора в поиске или смены сегмента, отбрасывается.
    // typing — позвал поиск: до ответа на экране остаётся то, что было (иначе поле поиска
    // пропадало бы из-под пальцев, пока в нём стирают).
    async function loadDone(typing) {
        const token = state.doneToken = (state.doneToken || 0) + 1;
        const current = () => state.doneToken === token && state.tasksSeg === 'done';
        const query = state.doneQuery || '';
        // Под «Завершёнными» не остаются активные работы, пока идёт ответ; уже прочитанное
        // показываем сразу, только если оно про тот же поиск.
        if (!typing) {
            if (state.done && state.done.query === query) renderDone();
            else setList('tasksList', '<p class="screen-message">' + escapeHtml(t('loading')) + '</p>');
        }
        try {
            const done = await api.finishedTasks(query, state.doneLimit || DONE_PAGE);
            if (!current()) return;
            state.done = Object.assign(done, { query: query });
            renderDone();
            if (state.donePlace !== null && state.donePlace !== undefined && state.view === 'tasks') {
                window.scrollTo(0, state.donePlace); // вернулись из работы — на то же место
                state.donePlace = null;
            }
        } catch (err) {
            if (!current()) return;
            setList('tasksList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function searchDone(value) {
        state.doneQuery = value;
        state.doneLimit = DONE_PAGE;
        state.donePlace = null;
        state.doneToken = (state.doneToken || 0) + 1; // идущий ответ уже не про это
        clearTimeout(doneTimer);
        doneTimer = setTimeout(() => {
            if (state.view === 'tasks' && state.tasksSeg === 'done') loadDone(true);
        }, 300);
    }

    async function showMoreDone(btn) {
        btn.disabled = true;
        const before = state.doneLimit || DONE_PAGE;
        state.doneLimit = before + DONE_PAGE;
        const token = state.doneToken = (state.doneToken || 0) + 1;
        const query = state.doneQuery || '';
        try {
            const done = await api.finishedTasks(query, state.doneLimit);
            if (state.doneToken !== token || state.tasksSeg !== 'done') return;
            state.done = Object.assign(done, { query: query });
            renderDone();
        } catch (err) {
            if (state.doneToken !== token) return;
            state.doneLimit = before;
            btn.disabled = false;
            if (err.status) toast(err.message, 'error');
        }
    }

    function assignButtonHtml(cls) {
        return '<button type="button" class="btn btn--primary' + cls + '" data-action="day-assign">' +
            escapeHtml(t('dayAssign')) + '</button>';
    }

    function noTasksHtml() {
        return '<div class="empty"><div class="empty__text">' + escapeHtml(t('tasksNone')) + '</div>' +
            assignButtonHtml('') + '</div>';
    }

    function renderDone() {
        const done = state.done;
        if (!done) return;
        const query = (state.doneQuery || '').trim();
        syncSearch('tasksSearch', done.total, state.doneQuery || '');
        if (!done.items.length) {
            setList('tasksList', query
                ? '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>' : noTasksHtml());
            return;
        }
        setList('tasksList', (query ? '' : assignButtonHtml(' btn--block tasks-new')) +
            done.items.map(doneCardHtml).join('') +
            (done.total > done.items.length
                ? '<button type="button" class="btn btn--outline btn--block" data-action="tasks-more" ' +
                  'data-testid="tasks-more">' + escapeHtml(t('tasksMore')) + '</button>' : ''));
    }

    function renderTasks() {
        if (state.tasksSeg === 'done') return renderDone();
        const tasks = sortTasksByTitle((state.tasks || []).filter((tk) => tk.status === 'active'));
        if (!tasks.length) {
            setList('tasksList', noTasksHtml());
            return;
        }
        setList('tasksList', assignButtonHtml(' btn--block tasks-new') + tasks.map(taskCardHtml).join(''));
    }
    /* ========================================================
     * 11. Лист задания (bottom sheet, руководитель: открывается после
     *     ввода часов из списка заданий, см. navBack)
     * ======================================================== */
    function chipHtml(kind, id, name, on) {
        return '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" data-chip="' + kind + '" data-id="' + id + '">' + escapeHtml(name) + '</button>';
    }

    async function openTaskSheet(taskId) {
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' +
            sheetExitHtml('close'));
        try {
            const [task, summary] = await Promise.all([
                api.request('/tasks/' + entry_id(taskId)),
                api.taskSummary(taskId).catch(() => null)
            ]);
            state.detailTask = task;
            const canEnter = task.status === 'active';

            const workers = (task.assignments || []).map((a) => {
                const su = summary && summary.by_user.find(
                    (u) => u.user_id === a.user.id);
                return '<div class="row-line">' +
                    '<span class="row-line__name">' + escapeHtml(a.user.name) +
                    '</span>' +
                    (su ? '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(su.total_hours)) + '</span>' : '') +
                    '</div>';
            }).join('');

            const totalHours = summary ? summary.total_hours : 0;
            // Суммы по людям посчитал бэкенд; итога по заданию API не отдаёт — складываем.
            const totalEarned = summary
                ? summary.by_user.reduce((s, u) => s + num(u.total_amount), 0) : 0;

            const parts = [];
            if (task.client) parts.push(escapeHtml(task.client.name));
            if (task.locations && task.locations.length) {
                parts.push(task.locations.map((l) => escapeHtml(l.name)).join(', '));
            }

            const about =
                '<div class="card-sub"><span class="badge badge--' + escapeHtml(task.status) + '">' +
                escapeHtml(statusLabel(task.status)) + '</span></div>' +
                (parts.length ? '<div class="card-sub"><span>' + parts.join(' · ') + '</span></div>' : '') +
                ((task.date_start || task.date_end)
                    ? '<div class="card-sub"><span>' + escapeHtml(t('taskDates')) + ': ' +
                      escapeHtml(fmtDateRange(task.date_start, task.date_end)) + '</span></div>' : '') +
                (task.description ? '<div class="card-sub"><span>' + escapeHtml(task.description) + '</span></div>' : '');
            const crew =
                (workers || '<p class="screen-message">' + escapeHtml(t('empty')) + '</p>') +
                '<div class="sheet__totals">' +
                '<div class="row-line"><span>' + escapeHtml(t('totalHours')) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(totalHours)) + '</span></div>' +
                '<div class="row-line"><span>' + escapeHtml(t('totalEarned')) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(fmtMoneyShort(totalEarned)) + '</span></div>' +
                '</div>' +
                (canEnter
                    ? '<button class="btn btn--primary btn--block he-save" data-action="enter-hours" data-id="' + task.id + '">' +
                      escapeHtml(t('enterHours')) + '</button>'
                    : '');

            // Две темы (доска #73): кто работает и сколько — и сама работа. Что делается
            // со всей работой (завершить, изменить, удалить) — под ними.
            const html =
                jobHeadHtml(task.title) +
                topicHtml({ key: 'job.crew', icon: 'people', title: t('topicCrew'), open: true,
                    sum: escapeHtml(peopleCount((task.assignments || []).length) +
                        (summary ? ' · ' + fmtHoursUnit(totalHours) : '')),
                    body: crew }) +
                topicHtml({ key: 'job.job', icon: 'job', title: t('topicJob'),
                    sum: parts.join(' · ') || escapeHtml(statusLabel(task.status)), clip: true, body: about }) +
                '<div class="sheet__actions">' +
                (canEnter
                    ? '<button class="btn btn--ghost btn--block" data-action="finish-task" data-id="' + task.id + '">' +
                      escapeHtml(t('finishTask')) + '</button>'
                    : '') +
                (task.status === 'done'
                    ? '<button class="btn btn--ghost btn--block" data-action="reopen-task" data-id="' + task.id + '">' +
                      escapeHtml(t('reopenTask')) + '</button>'
                    : '') +
                '<button class="btn btn--ghost btn--block" data-action="edit-task" data-id="' + task.id + '">' +
                escapeHtml(t('editTask')) + '</button>' +
                deleteTaskButtonHtml(task) +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>' +
                '</div>';
            sheet.innerHTML = html;
        } catch (err) {
            sheet.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>';
        }
    }

    // Доска #65: удалить можно работу, в которой нет ни одной записи часов (решает сервер).
    function deleteTaskButtonHtml(task) {
        return task.has_hours === false
            ? '<button type="button" class="btn btn--danger btn--block" data-action="delete-task" data-id="' +
              task.id + '" data-testid="task-delete">' + escapeHtml(t('taskDelete')) + '</button>'
            : '';
    }

    // Часы по этой работе, ещё не отправленные из этого телефона (кем бы ни записаны).
    function hoursWaitingFor(taskId) {
        return outboxAll().some((x) => !x.error && !x.note && x.body.task_id === taskId);
    }

    // Окно Telegram принимает не больше 256 знаков, поэтому длинные названия обрезаются.
    function taskDeleteAsk(task) {
        const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
        const fields = (task.locations || []).map((l) => l.name).join(', ');
        const people = (task.assignments || []).length;
        return [t('taskDeleteConfirm', { job: cut(task.title, 60) }),
            fields ? t('taskDeleteField', { field: cut(fields, 80) }) : '',
            people ? t('taskDeletePeople', { n: peopleCount(people) }) : t('taskDeleteNobody')
        ].filter(Boolean).join('\n').slice(0, 256);
    }

    async function deleteTask(taskId, btn) {
        if (hoursWaitingFor(taskId)) {
            toast(t('taskDeleteUnsent'), 'error');
            return;
        }
        const view = state.view;
        const inSheet = !!btn.closest('#sheetRoot');
        // Ушли с этой работы, пока ждали ответа, — экран под руками не меняем.
        const here = () => state.view === view && btn.isConnected;
        btn.disabled = true;
        try {
            const task = await api.readTask(taskId); // вопрос — о том, что в работе сейчас
            if (!here()) return;
            if (task.has_hours) {
                toast(t('taskDeleteHasHours'), 'error');
                await showTaskAgain(taskId, inSheet);
                return;
            }
            if (!(await askConfirm(taskDeleteAsk(task))) || !here()) return;
            if (hoursWaitingFor(taskId)) {
                toast(t('taskDeleteUnsent'), 'error');
                return;
            }
            await api.deleteTask(taskId, task.delete_seen);
            toast(t('taskDeleted'), 'success');
            state.tasks = null;
            if (here()) await leaveDeletedTask();
        } catch (err) {
            toast(err.message, 'error');
            if (!here()) return;
            if (err.status === 404) await leaveDeletedTask();       // удалили с другого телефона
            else if (err.status === 409) await showTaskAgain(taskId, inSheet);
        } finally {
            btn.disabled = false;
        }
    }

    async function showTaskAgain(taskId, inSheet) {
        if (inSheet) await openTaskSheet(taskId);
        else await openMatrix(taskId);
    }

    async function leaveDeletedTask() {
        if (state.view === 'matrix') return navBack();
        closeSheet();
        if (state.view === 'tasks') return loadTasks();
        if (state.view === 'manager-dash') return loadManagerDash();
        return goBackHome();
    }

    function finishTask(taskId) {
        openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('finishTask')) + '</div>' +
            '<p class="screen-message">' + escapeHtml(t('finishConfirm')) + '</p>' +
            '<div class="sheet__actions">' +
            '<button class="btn btn--primary btn--block" data-action="finish-task-yes" data-id="' + taskId + '">' +
            escapeHtml(t('finish')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) + '</button>' +
            '</div>');
    }

    async function doFinishTask(taskId) {
        try {
            await api.updateTask(taskId, { status: 'done' });
            toast(t('taskFinished'), 'success');
            closeSheet();
            state.tasks = null;
            if (state.view === 'manager-dash') loadManagerDash();
            else if (state.view === 'tasks') loadTasks();
            else goBackHome();
        } catch (err) {
            closeSheet();
            toast(err.message, 'error');
        }
    }

    async function reopenTask(taskId, btn) {
        btn.disabled = true;
        try {
            await api.updateTask(taskId, { status: 'active' });
            toast(t('taskReopened'), 'success');
            closeSheet();
            state.tasks = null;
            if (state.view === 'matrix') await openMatrix(taskId);
            else if (state.view === 'tasks') await loadTasks();
        } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
        }
    }

    async function editTaskSheet(taskId) {
        const task = state.detailTask;
        if (!task || task.id !== taskId) return;
        const sheet = openSheet(
            '<form id="taskEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskTitle')) + '</span>' +
            '<input type="text" id="teTitle" value="' + escapeHtml(task.title) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDescr')) + '</span>' +
            '<textarea id="teDescr" rows="2">' + escapeHtml(task.description || '') + '</textarea></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskClient')) + '</span>' +
            '<select id="teClient" disabled></select></label>' +
            '<p class="muted" id="teClientNote" hidden>' + escapeHtml(t('taskClientMoves')) + '</p>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('taskLocations')) + '</span>' +
            '<div class="chip-row" id="teLocations"></div></div>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDateStart')) + '</span>' +
            '<input type="date" id="teStart" value="' + escapeHtml(task.date_start || '') + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('taskDateEnd')) + '</span>' +
            '<input type="date" id="teEnd" value="' + escapeHtml(task.date_end || '') + '"></label>' +
            '<p class="form-error" id="teError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            sheetExitHtml() +
            '</form>');
        const errEl = sheet.querySelector('#teError');
        const select = sheet.querySelector('#teClient');
        const box = sheet.querySelector('#teLocations');
        const chosen = new Set((task.locations || []).map((l) => l.id));
        // Поля отправляем только когда список показан: иначе сохранение их бы стёрло.
        let shownFor = null;
        const showLocations = async () => {
            const clientId = parseInt(select.value, 10);
            shownFor = null;
            box.innerHTML = '';
            try {
                const locations = await api.request('/clients/' + entry_id(clientId) + '/locations');
                if (parseInt(select.value, 10) !== clientId) return;
                box.innerHTML = locations.length
                    ? locations.map((l) => chipHtml('te-location', l.id, l.name, chosen.has(l.id))).join('')
                    : '<p class="muted">' + escapeHtml(t('noLocations')) + '</p>';
                shownFor = clientId;
            } catch (err) {
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        };
        select.addEventListener('change', () => {
            sheet.querySelector('#teClientNote').hidden =
                parseInt(select.value, 10) === task.client_id;
            showLocations();
        });
        sheet.querySelector('#taskEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            errEl.hidden = true;
            const submit = ev.target.querySelector('[type="submit"]');
            submit.disabled = true;
            const body = {
                title: sheet.querySelector('#teTitle').value.trim(),
                description: sheet.querySelector('#teDescr').value.trim() || null,
                date_start: sheet.querySelector('#teStart').value || null,
                date_end: sheet.querySelector('#teEnd').value || null
            };
            // Заказчика отправляем и пока его поля не загрузились (или не загрузятся).
            const clientId = select.disabled ? null : parseInt(select.value, 10);
            if (clientId) body.client_id = clientId;
            if (clientId && shownFor === clientId) {
                body.location_ids = Array.from(box.querySelectorAll('.chip--on'))
                    .map((c) => parseInt(c.getAttribute('data-id'), 10));
            }
            try {
                await api.updateTask(task.id, body);
                toast(t('saved'), 'success');
                closeSheet();
                state.tasks = null;
                if (state.view === 'matrix') await openMatrix(task.id);
                else if (!cmdOnTop()) await openTaskSheet(task.id); // пока сохраняли, начали говорить
            } catch (err) {
                submit.disabled = false;
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
        try {
            // Вместе с неактивными: заказчик этого задания мог быть отключён.
            const clients = await api.request('/clients?include_inactive=true');
            select.innerHTML = clients
                .filter((c) => c.is_active || c.id === task.client_id)
                .map((c) => '<option value="' + c.id + '"' + (c.id === task.client_id ? ' selected' : '') +
                    '>' + escapeHtml(c.name) + '</option>').join('');
            select.disabled = false;
            await showLocations();
        } catch (err) {
            errEl.textContent = err.message;
            errEl.hidden = false;
        }
    }

    /* ========================================================
     * 12. ЭКРАН «ЧАСЫ ЗА РАБОТУ» (полноэкранный; только руководитель,
     *     у работника ввод в bottom sheet, см. 13b)
     * ======================================================== */
    async function openHoursEntry(taskId, opts) {
        closeSheet();
        showScreen('hours-entry');
        $('#heError').hidden = true;
        $('#heReasonField').hidden = true;
        $('#heSame').checked = false;
        // Поле «всем одинаково» от прошлого раза убираем вместе с галочкой.
        const top = document.querySelector('.he-input-wrap--top');
        if (top) top.remove();
        $('#heSameHint').hidden = true;
        delete $('#hePeople').dataset.typedFor; // набранное в прошлый раз не переносим
        opts = opts || {};
        const heDay = opts.date || todayIso();
        $('#heDate').value = heDay;
        heDateLabel();
        $('#heTaskTitle').textContent = '...';

        try {
            state.heCtx = Object.assign({ onlyUser: opts.userId || null }, await heFetch(taskId, heDay));
            $('#heTaskTitle').innerHTML = jobHeadHtml(state.heCtx.task.title);
            renderHoursEntry();
        } catch (err) {
            $('#heError').textContent = err.message;
            $('#heError').hidden = false;
        }
    }

    async function heFetch(taskId, date) {
        const [task, entries, users, dayEntries] = await Promise.all([
            api.request('/tasks/' + entry_id(taskId)),
            api.taskEntries(taskId),
            api.getUsersAll(),
            heDayEntries(date).catch(() => null)
        ]);
        return {
            task: task, entries: entries, dayEntries: dayEntries,
            // доска #45: отключённым часы пишутся только за дни до отключения
            users: new Map(users.map((u) => [u.id, u])),
            // доска #44: кому часы запишутся по 0 €
            noRate: new Set(users.filter((u) => !num(u.hourly_rate)).map((u) => u.id))
        };
    }

    // Свежие записи под набранным (доска #78). Не прочиталось — остаётся как было.
    async function heRefresh() {
        const ctx = state.heCtx;
        if (!ctx || ctx.saving) return;
        try {
            const fresh = await heFetch(ctx.task.id, $('#heDate').value);
            if (state.heCtx !== ctx || ctx.saving) return;
            Object.assign(ctx, fresh);
            renderHoursEntry();
        } catch (err) { /* «Сохранить» всё равно сверит записи с сервером */ }
    }

    function heDateLabel() {
        const date = $('#heDate').value;
        $('#heDateBtn').textContent = (date === todayIso() ? t('today') + ', ' : '') + fmtDateHuman(date);
    }

    // Все записи за день по всем работам: видно, где человек уже записан.
    function heDayEntries(date) {
        return api.request('/work-entries?date_from=' + date + '&date_to=' + date,
            { quiet: true, timeout: SEND_TIMEOUT_MS }).then((list) => ({ date: date, list: list }));
    }

    // Другой день на экране: пока есть связь, читаем, где в этот день записаны люди.
    function heLoadDay(date) {
        const ctx = state.heCtx;
        if (ctx) heDayEntries(date).then((d) => { ctx.dayEntries = d; }, () => {});
    }

    // Что телефон знает о часах этого дня: прочитанное с сервера, иначе «Сегодня» / «Вчера».
    function heKnownEntries(ctx, date) {
        if (ctx.dayEntries && ctx.dayEntries.date === date) return ctx.dayEntries.list;
        const day = state.day && [state.day.today, state.day.yesterday].find((d) => d.date === date);
        return day ? dayEntriesOf(day) : [];
    }

    function renderHoursEntry() {
        const ctx = state.heCtx;
        if (!ctx) return;
        const same = $('#heSame').checked;
        const date = $('#heDate').value;
        const existing = heExisting(ctx, date);
        ctx.existing = existing;

        const people = hePeopleOn(ctx, date);
        const box = $('#hePeople');
        if (!people.length) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(t('empty')) + '</p>';
            return;
        }
        const sameVal = $('#heSameVal') ? parseDecimalInput($('#heSameVal').value) : 8;
        // Набранное переживает перерисовку (после частичной записи), но не смену дня.
        const key = ctx.task.id + '|' + date;
        const typed = {};
        if (box.dataset.typedFor === key) {
            box.querySelectorAll('.he-input').forEach((inp) => {
                typed[inp.getAttribute('data-user')] = inp.value;
            });
        }
        box.dataset.typedFor = key;
        box.innerHTML = people.map((u) => {
            const has = existing[u.id] !== undefined;
            const badge = has
                ? '<span class="badge badge--wait">' + escapeHtml(t('alreadyEntered', { n: fmtHoursNum(existing[u.id]) }) +
                    (heWaiting(ctx, date, u.id) ? ' · ' + t('notSentMark') : '')) + '</span>'
                : '';
            // «Всем одинаково» не трогает уже записанные часы: у таких людей
            // показываем их цифру, а не общую.
            const field = same
                ? '<span class="he-val he-val--grey"' + (has ? ' data-kept="1"' : '') + '>' +
                  escapeHtml(has ? fmtHoursNum(existing[u.id])
                      : hoursInRange(sameVal) ? fmtHoursNum(sameVal) : '—') + '</span>'
                : '<div class="he-input-wrap"><input class="he-input' +
                  (ctx.sel === u.id ? ' he-input--on' : '') + '" inputmode="decimal" ' +
                  'data-user="' + u.id + '" data-was="' + (has ? existing[u.id] : '') + '" ' +
                  'value="' + escapeHtml(typed[u.id] || '') + '" placeholder="—"><span class="he-unit">' + escapeHtml(t('hoursUnit')) + '</span></div>';
            return '<div class="row-line he-row">' +
                '<span class="row-line__name">' + escapeHtml(u.name) + badge +
                (ctx.noRate.has(u.id)
                    ? '<span class="badge badge--wait">' + escapeHtml(t('rateNoneShort')) + '</span>' : '') +
                '</span>' + field +
                '</div>';
        }).join('');
        updateSaveState();
    }

    // Кто на экране за этот день: назначенные на задание, кроме отключённых раньше
    // этого дня без часов за него (сервер им новые часы не запишет).
    function hePeopleOn(ctx, date) {
        const has = heExisting(ctx, date);
        const assigned = (ctx.task.assignments || []).map((a) => a.user);
        // Часы без назначения (старые данные) тоже можно поправить.
        const extra = Object.keys(has).map(Number)
            .filter((id) => !assigned.some((u) => u.id === id) && ctx.users.has(id))
            .map((id) => ctx.users.get(id));
        return assigned.concat(extra)
            .filter((u) => !ctx.onlyUser || u.id === ctx.onlyUser)
            .filter((u) => {
                const full = ctx.users.get(u.id);
                return !full || full.is_active || has[u.id] !== undefined ||
                    (!!full.left_on && date <= full.left_on);
            });
    }

    function heExisting(ctx, date) {
        const existing = {};
        (ctx.entries || []).forEach((e) => {
            if (e.work_date === date) existing[e.user_id] = num(e.hours);
        });
        // Часы, которые ещё не отправлены, на экране уже стоят (доска #46).
        pendingFor(date, ctx.task.id).forEach((op) => {
            if (op.kind !== 'job') { existing[op.body.user_id] = num(op.body.hours); return; }
            Object.keys(op.body.seen).forEach((uid) => {
                if (num(existing[uid]) === num(op.body.seen[uid])) existing[uid] = num(op.body.hours);
            });
        });
        return existing;
    }

    function heWaiting(ctx, date, userId) {
        return pendingFor(date, ctx.task.id).some((op) =>
            op.kind === 'job' ? userId in op.body.seen : op.body.user_id === userId);
    }

    function heValues() {
        const same = $('#heSame').checked;
        if (same) {
            const v = $('#heSameVal') ? parseDecimalInput($('#heSameVal').value) : 0;
            return { same: true, value: v };
        }
        const vals = {};
        document.querySelectorAll('#hePeople .he-input').forEach((inp) => {
            if (inp.value.trim() !== '') {
                vals[parseInt(inp.getAttribute('data-user'), 10)] = parseDecimalInput(inp.value);
            }
        });
        return { same: false, values: vals };
    }

    function heName(userId) {
        const u = state.heCtx.users.get(Number(userId));
        return u ? u.name : '#' + userId;
    }

    // Что исправить: текст про первое непонятное поле или null. Само поле помечается.
    function heBadInput() {
        let message = null;
        document.querySelectorAll('#screenHoursEntry .he-input').forEach((inp) => {
            const v = parseDecimalInput(inp.value);
            // 0 — «не работал(а)»: только там, где часы уже записаны.
            const zero = v === 0 && !!inp.getAttribute('data-was');
            const bad = inp.value.trim() !== '' && !hoursInRange(v) && !zero;
            inp.classList.toggle('he-input--bad', bad);
            if (bad && !message) {
                const uid = inp.getAttribute('data-user');
                message = (uid ? heName(uid) + ': ' : '') + t('hoursBad');
            }
        });
        return message;
    }

    function heHasChanges() {
        const ctx = state.heCtx;
        if (!ctx) return false;
        const v = heValues();
        if (v.same) return v.value > 0 && heSameTargets().length > 0;
        return Object.keys(v.values).some((uid) => {
            const was = ctx.existing[uid];
            return was === undefined || num(was) !== v.values[uid];
        });
    }

    // Кому «Всем одинаково» запишет часы: тем, кто на экране (с ячейки «Часы по дням» —
    // один человек), и у кого за этот день ещё нет записи.
    function heSameTargets() {
        const ctx = state.heCtx;
        if (!ctx) return [];
        return hePeopleOn(ctx, $('#heDate').value)
            .filter((u) => (ctx.existing || {})[u.id] === undefined);
    }

    function heNeedsReason() {
        const ctx = state.heCtx;
        if (!ctx) return false;
        const v = heValues();
        if (v.same) return false; // групповой ввод — только новые записи
        return Object.keys(v.values).some((uid) => {
            const was = ctx.existing[uid];
            return was !== undefined && num(was) !== v.values[uid];
        });
    }

    function updateSaveState() {
        const save = $('#heSave');
        const hint = $('#heHint');
        const reasonField = $('#heReasonField');
        const needReason = heNeedsReason();
        reasonField.hidden = !needReason;
        const bad = heBadInput();
        const hasAny = heHasChanges();
        const reasonOk = !needReason || $('#heReason').value.trim().length > 0;
        save.disabled = !!(state.heCtx && state.heCtx.saving) || !!bad || !(hasAny && reasonOk);
        const allDone = $('#heSame').checked && !heSameTargets().length;
        hint.textContent = bad || (save.disabled
            ? (allDone ? t('hoursSameAllDone')
                : hasAny ? t('hoursHintReason') : t('hoursHintEmpty'))
            : '');
    }

    // Отказ по одному человеку не останавливает остальных; общую причину не повторяем.
    function heFailText(failed) {
        // Часть отказов сервер уже подписал именем («Пётр: …») — второй раз не подписываем.
        return Array.from(failed, ([message, names]) =>
            names.length === 1 && message.indexOf(names[0] + ': ') === 0
                ? message : names.join(', ') + ': ' + message).join('; ');
    }

    async function submitHoursEntry() {
        const ctx = state.heCtx;
        if (!ctx || ctx.saving) return;
        const errEl = $('#heError');
        errEl.hidden = true;
        const date = $('#heDate').value;
        const reason = $('#heReason').value.trim() || null;
        const v = heValues();
        if (heBadInput()) { updateSaveState(); return; }
        const shown = ctx.existing || {};
        const btn = $('#heSave');
        ctx.saving = true;
        btn.disabled = true;

        try {
            // Перечитываем записи перед сохранением: прошлая попытка могла записать часть
            // людей, а ответ — не дойти. Без связи — по тому, что на экране.
            try {
                ctx.entries = await api.request('/work-entries?task_id=' + entry_id(ctx.task.id),
                    { quiet: true, timeout: SEND_TIMEOUT_MS });
                ctx.dayEntries = await heDayEntries(date);
            } catch (err) {
                if (!outboxStops(err)) throw err;
            }
            const now = heExisting(ctx, date);
            ctx.existing = now;
            const failed = new Map(); // текст отказа -> имена
            const fail = (uid, message) =>
                failed.set(message, (failed.get(message) || []).concat(heName(uid)));
            const ops = [];
            const add = (uid, hours, was) => ops.push({
                kind: 'entry',
                body: { task_id: ctx.task.id, work_date: date, user_id: uid,
                    hours: hours.toFixed(2), was: was === undefined ? null : was, reason: reason,
                    other: otherHours(date, ctx.task.id, uid, heKnownEntries(ctx, date)) },
                label: { job: ctx.task.title, who: heName(uid), h: hours }
            });
            if (v.same) {
                // Одна цифра тем, у кого за этот день ещё нет часов; уже записанные
                // не меняются (их правят по одному, с причиной).
                heSameTargets().forEach((u) => add(u.id, v.value));
            } else {
                Object.keys(v.values).map(Number).forEach((uid) => {
                    const hours = v.values[uid];
                    const was = now[uid];
                    if (was === hours) return;
                    // Пока экран был открыт, часы этому человеку записали или поменяли:
                    // молча не переписываем, сначала показываем.
                    if (was !== shown[uid]) fail(uid, t('alreadyEntered', { n: fmtHoursNum(was) }));
                    else if (was !== undefined && !reason) fail(uid, t('hoursHintReason'));
                    else add(uid, hours, was);
                });
            }
            const out = await outboxSubmit(ops);
            out.refused.forEach((it) => fail(it.body.user_id, it.error));
            state.tasks = null;
            // Доска #52: записанное запоминаем и тогда, когда часть людей не записалась.
            out.sent.forEach((s) => {
                if (num(s.item.body.hours) > 0) askNote(ctx.task.id, date, s.item.body.was === null);
            });
            if (failed.size) throw new Error(heFailText(failed));
            ctx.saving = false;
            if (out.queued) toast(outboxSavedText(), 'error');
            else toast(t('hoursSaved'), 'success');
            // Доска #52: о работе спрашиваем одновременно с возвратом, шторка задания ждёт ответа.
            const asking = askTake();
            let taskId = null;
            // Возврат туда, откуда пришли (экран задания или список); экран
            // перерисовывается и только потом, если нужно, открывается лист
            // задания — без гонки с showScreen -> closeSheet.
            const stack = state.navStack;
            if (stack[stack.length - 1] === 'hours-entry') {
                await navBack({ openTask: (id) => { taskId = id; } });
            } else { state.heCtx = null; await Promise.resolve(goBackHome()); }
            state.heCtx = null;
            const view = state.view;
            const ask = await asking;
            const under = taskId && state.view === view ? () => openTaskSheet(taskId) : null;
            if (!askShow(ask, view, under) && under && !$('#sheetRoot').innerHTML) under();
        } catch (err) {
            // Часть людей могла записаться: перечитываем записи и показываем, у кого
            // часы уже есть; набранное остаётся, «Сохранить» допишет остальных.
            ctx.saving = false;
            try { ctx.entries = await api.taskEntries(ctx.task.id); } catch (e) { /* покажем исходную ошибку */ }
            renderHoursEntry();
            errEl.textContent = err.message;
            errEl.hidden = false;
            updateSaveState();
        }
    }

    /* ========================================================
     * 12b. Доска #52: «Работу закончили?» — после записи часов (шторка) и на
     *      «Сегодня» о работах, где два дня никого не было (карточки). Само ничего
     *      не закрывается. О записанной работе спрашивать ли, решает сервер
     *      (/day/ask-finished); здесь — когда спросить.
     * ======================================================== */
    const askPending = new Map(); // «работа|день» -> записано, ещё не спрошено
    let askFrom = null;           // экран, на котором записывают: пока на нём, не перебиваем
    let askComing = null;         // идущий вопрос с вкладки: шторка задания ждёт его (navBack)

    // Часы записаны и дошли до сервера. За вчера спрашиваем только о записанных впервые:
    // правка прошлого дня — не повод. Дни раньше вчера отсеивает сервер.
    function askNote(taskId, date, isNew) {
        if (date !== todayIso() && !isNew) return;
        askPending.set(taskId + '|' + date, { task_id: taskId, work_date: date, on: todayIso() });
        askFrom = state.view;
    }

    // Часы на этих работах есть у всех — спрашиваем, не дожидаясь ухода с экрана.
    function askIfFilled(jobs) {
        if (jobs.every((j) => j.people.every((p) => num(p.hours) > 0 || p.off))) askFlush();
    }

    // Зовёт showScreen: ушли с экрана записи и открыли вкладку — пора.
    function askOnScreen(name) {
        if (name === 'loading') return;
        if (name !== askFrom) askFrom = null;
        if (!askFrom && askPending.size && MANAGER_TABS.indexOf(name) !== -1) {
            askComing = new Promise((resolve) => setTimeout(() => askFlush().finally(resolve), 0));
        }
    }

    // Ответ на отправку пришёл: остались на экране, с которого нажали (from), — спрашиваем,
    // когда заполнены jobs(); уже открыли вкладку — сейчас.
    function askAfterSave(from, jobs) {
        if (state.view === from) askIfFilled(jobs());
        // На другом экране ввода не перебиваем: спросим на следующей вкладке.
        else if (MANAGER_TABS.indexOf(state.view) !== -1) askFlush();
    }

    // Забрать записанное и узнать, о каких работах спросить.
    async function askTake() {
        const taken = Array.from(askPending.values()).filter((x) => x.on === todayIso());
        askPending.clear();
        let jobs = [];
        if (taken.length) {
            try {
                jobs = (await api.dayAskFinished(
                    taken.map((x) => ({ task_id: x.task_id, work_date: x.work_date })))).jobs;
            } catch (err) { /* без связи не спрашиваем: спросит «Сегодня» через два дня */ }
        }
        return { taken: taken, jobs: jobs };
    }

    // У кого часов нет, кроме тех, чьи ещё ждут отправки из телефона (доска #61).
    function askMissing(j) {
        if (!j.missing) return [];
        const sent = pendingFor(j.missing.date, j.task_id);
        return j.missing.people.filter((p) => !sent.some((op) =>
            (op.kind === 'job' ? p.user_id in op.body.seen : op.body.user_id === p.user_id)));
    }

    // Показать вопрос там, где спросили (view), или на вкладке. Открыта другая шторка или
    // экран — не перебиваем: записанное ждёт следующей вкладки.
    function askShow(ask, view, under) {
        if (!ask.jobs.length) return false;
        // Под «загрузкой» шторку закроет открывающийся экран — тоже ждём.
        if (state.view !== 'loading' && !$('#sheetRoot').innerHTML &&
                (state.view === view || MANAGER_TABS.indexOf(state.view) !== -1)) {
            openAskSheet(ask.jobs, under);
            return true;
        }
        ask.taken.forEach((x) => askPending.set(x.task_id + '|' + x.work_date, x));
        askFrom = null;
        return false;
    }

    // Один вопрос обо всём записанном.
    async function askFlush() {
        const view = state.view;
        askShow(await askTake(), view);
    }

    // Одна работа — две кнопки; несколько — галочками, какие закончили.
    // under — шторка, вместо которой спросили: вернётся, если ничего не завершили.
    function openAskSheet(jobs, under) {
        let finished = false;
        let stale = false; // ответ записался не весь: экран под шторкой перечитать
        const closed = () => {
            const view = state.view;
            setTimeout(() => {
                if (state.view !== view) return;
                if (stale) refreshShown();
                else if (under && !finished && !$('#sheetRoot').innerHTML) under();
            }, 0);
        };
        const many = jobs.length > 1;
        const field = (j) => dayPlace(j) !== j.title;
        // Поле — главное, что отличает работы дня (доска #57); без поля — название.
        const name = (j) => escapeHtml(dayPlace(j));
        const sub = (j) => escapeHtml(field(j) ? [j.title, j.client_name].filter(Boolean).join(' · ') : dayWhere(j));
        const title = jobs.every(field) ? (many ? t('askTitleFields') : t('askTitleField'))
            : (many ? t('askTitleMany') : t('askTitle'));
        const picked = new Set();
        const ids = jobs.map((j) => j.task_id);
        // «Часы уже записаны» — только когда они есть у всех назначенных (доска #61).
        const late = jobs.filter((j) => askMissing(j).length);
        const lateDay = late.map((j) => j.missing.date).sort().pop();
        const noHours = (j) => {
            const names = askMissing(j).map((p) => p.name).join(', ');
            if (!names) return '';
            return '<span class="warn-text" data-testid="ask-missing">' + escapeHtml(j.missing.date === todayIso()
                ? t('askNoHours', { names: names })
                : t('askNoHoursDay', { names: names, d: fmtDateHuman(j.missing.date) })) + '</span>';
        };
        const saved = late.length ? (many ? t('askNotAllMany') : t('askNotAll'))
            : many ? t('askSavedMany') : t('askSaved');
        const yesText = () => (many && picked.size ? t('askYesN', { n: picked.size }) : t('askYes'));
        const row = (j) => '<button type="button" class="day-check" role="checkbox" aria-checked="false" ' +
            'data-testid="ask-tick" data-ask-tick="' + j.task_id + '">' +
            '<span class="day-box" aria-hidden="true"></span>' +
            jobMark(j.title) + '<span class="day-row__who"><b>' + name(j) + '</b>' +
            (sub(j) ? '<span>' + sub(j) + '</span>' : '') + noHours(j) + '</span></button>';
        const sheet = openSheet(
            '<div data-testid="ask-sheet">' +
            '<h3 class="sheet__title">' + escapeHtml(title) + '</h3>' +
            (many ? '' : '<p class="with-mark">' + jobMark(jobs[0].title) + '<span><b>' + name(jobs[0]) + '</b>' +
                (sub(jobs[0]) ? ' · ' + sub(jobs[0]) : '') + '</span></p>') +
            '<p class="muted">' + escapeHtml(saved) + '</p>' +
            (many || !late.length ? '' : '<p>' + noHours(jobs[0]) + '</p>') +
            (many ? '<div class="day-checks">' + jobs.map(row).join('') + '</div>' : '') +
            '<div class="sheet__actions">' +
            (late.length ? '<button type="button" class="btn btn--primary btn--block btn--big" data-ask-write ' +
                'data-testid="ask-write">' + escapeHtml(t('enterHours')) + '</button>' : '') +
            '<button type="button" class="btn ' + (late.length ? 'btn--outline' : 'btn--primary') +
            ' btn--block btn--big" data-ask="yes" ' +
            'data-testid="ask-yes"' + (many ? ' disabled' : '') + '>' + escapeHtml(yesText()) + '</button>' +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-ask="no" ' +
            'data-testid="ask-no">' + escapeHtml(many ? t('askNoAll') : t('askNo')) + '</button>' +
            '</div></div>', closed);
        sheet.addEventListener('click', (ev) => {
            const tick = ev.target.closest('[data-ask-tick]');
            if (tick) {
                const id = parseInt(tick.getAttribute('data-ask-tick'), 10);
                if (picked.has(id)) picked.delete(id); else picked.add(id);
                const on = picked.has(id);
                tick.classList.toggle('is-on', on);
                tick.setAttribute('aria-checked', String(on));
                tick.querySelector('.day-box').textContent = on ? '✓' : '';
                const yes = sheet.querySelector('[data-ask="yes"]');
                yes.disabled = !picked.size;
                yes.textContent = yesText();
                return;
            }
            if (ev.target.closest('[data-ask-write]')) {
                dayRun(async () => {
                    // С экрана задания «Сегодня» могло быть не загружено или устареть.
                    try { await dayRefresh(); } catch (err) { if (!state.day || isOld(state.dayAt)) throw err; }
                    if (!sheet.isConnected) return;
                    finished = true; // шторка задания под вопросом не нужна: идём записывать
                    closeSheet();
                    await openDayOn(lateDay);
                });
                return;
            }
            const b = ev.target.closest('[data-ask]');
            if (!b) return;
            const done = b.getAttribute('data-ask') === 'no' ? [] : many ? Array.from(picked) : ids;
            const buttons = Array.from(sheet.querySelectorAll('button')).filter((x) => !x.disabled);
            dayRun(async () => {
                buttons.forEach((x) => { x.disabled = true; });
                finished = done.length > 0;
                try {
                    await askAnswer(done, ids.filter((id) => done.indexOf(id) === -1));
                } catch (err) {
                    finished = false;
                    stale = done.length > 0; // часть работ могла завершиться
                    buttons.forEach((x) => { x.disabled = false; });
                    if (stale && !sheet.isConnected) refreshShown();
                    throw err;
                }
                stale = false;
                // Пока ждали, шторку могли закрыть и открыть другую — чужую не закрываем.
                if (sheet.isConnected) closeSheet();
                await refreshShown();
            });
        });
    }

    // Завершённую работу «Сегодня» больше не предлагает — сразу, не дожидаясь перечитывания:
    // за это время успевают нажать «Готово» (доска #61).
    function dayDropJob(taskId) {
        const d = state.day;
        if (!d) return;
        [[d, 'open_jobs'], [d, 'quiet_jobs'], [d.again, 'jobs']].forEach(([box, key]) => {
            box[key] = box[key].filter((j) => j.task_id !== taskId);
        });
        // Карточки дней остаются, но уже «Работа закончена» (доска #71).
        [d.today, d.yesterday, d.last_day].forEach((day) => {
            ((day && day.jobs) || []).forEach((j) => { if (j.task_id === taskId) j.done = true; });
        });
    }

    // «Да» завершает работу, о неотмеченных записывается «ещё продолжим».
    async function askAnswer(done, keep) {
        try {
            for (const id of done) {
                await api.updateTask(id, { status: 'done' });
                dayDropJob(id);
            }
            if (keep.length) await api.dayKeepOpen(keep);
        } finally { state.tasks = null; }
        if (done.length) toast(t('taskFinished'), 'success');
    }

    // «Сегодня»: работы, где никого не было. Ждёт отправки что-то по работе — не спрашиваем.
    function askCardsHtml(d) {
        const waiting = new Set(outboxWaiting().map((op) => op.body.task_id));
        return (d.quiet_jobs || []).filter((j) => !waiting.has(j.task_id)).map((j) => {
            const job = [j.title, dayWhere(j)].filter(Boolean).join(', ');
            const button = (cls, action, key) => '<button type="button" class="btn btn--block btn--big ' +
                cls + '" data-action="' + action + '" data-task="' + j.task_id + '" data-testid="' +
                action + '">' + escapeHtml(key) + '</button>';
            return '<div class="card ask-card" data-testid="ask-card" data-task="' + j.task_id + '">' +
                '<p class="with-mark">' + jobMark(j.title) + '<span>' +
                escapeHtml(t('askQuiet', { job: job, days: daysCount(j.quiet_days) })) + '</span></p>' +
                button('btn--outline', 'day-close-yes', t('askYes')) +
                button('btn--outline', 'day-close-no', t('askNo')) + '</div>';
        }).join('');
    }

    // Ответ на карточке.
    function askClose(taskId, finished) {
        return dayRun(async () => {
            await askAnswer(finished ? [taskId] : [], finished ? [] : [taskId]);
            await dayRefresh();
            dayRerender();
        });
    }

    /* ========================================================
     * 13c. Язык. Переключатель RU · ES · UK — на виду, в заголовке «Сегодня»
     *      руководителя и работника (доска #11), и ещё на вкладке «Люди».
     * ======================================================== */
    // Смена языка: сохраняем на сервере, затем применяем и перерисовываем экран
    async function changeLang(value) {
        const lang = normalizeLang(value);
        try {
            await api.setLang(lang);
        } catch (err) {
            if (err.status) toast(err.message, 'error');
        }
        state.lang = lang;
        applyI18n();
        const v = state.view;
        if (v === 'tasks') renderTasks();
        else if (v === 'team') {
            if (state.users) renderTeam();
            if (state.clients) renderClients();
            if (state.inventory) renderInventory();
        }
        else if (v === 'today') renderToday();
        else if (v.indexOf('my-') === 0) openWorkerTab(v);
        else if (v === 'money') renderMoney();
        else if (v === 'manager-dash') { closeSheet(); renderManagerDash(); }
        else if (v === 'reports') renderReportsBody();
        else rerenderScreen(v);
    }
    /* ========================================================
     * 13. «Работа на сегодня» (доска #57): что делаем, какое поле, кто едет — один
     *     экран и одна отправка (/api/day/job). Задание сервер находит или создаёт сам.
     *     Нового поля или заказчика нет в списке — шторка поверх, выбранное не пропадает.
     * ======================================================== */
    const FIELDS_FIRST = 5; // строк полей сразу, остальные — поиском или «Показать все»
    const CLIENTS_FIRST = 5; // заказчиков в «Новом поле» сразу, остальные — «Показать всех»

    function sameName(a, b) {
        const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        return norm(a) === norm(b);
    }

    // onlyUser — «Не на работе: имя ＋»: отмечен только он.
    function openDayNew(onlyUser) {
        return dayRun(async () => {
            const from = state.view;
            if (!state.day || isOld(state.dayAt)) await dayRefresh();
            if (state.view !== from) return; // пока грузилось, ушли на другой экран
            const d = state.day;
            const titles = d.recent_titles || [];
            const inCrew = (id) => (d.crew || []).some((c) => c.user_id === id);
            // Люди — с последнего сегодняшнего поля, а утром — кто был в прошлый рабочий день.
            const last = d.today.jobs.filter((j) => j.people.some((p) => p.placed)).pop();
            const crew = d.last_crew || { date: null, user_ids: [] };
            const n = {
                title: (last && titles.find((x) => sameName(x, last.title))) || titles[0] || '',
                other: !titles.length, query: '', all: false,
                locId: null, clientId: null, noField: false,
                who: last ? t('dnWhoSame', { job: dayPlace(last) })
                    : crew.date === d.prev_date ? t('dnWhoYesterday')
                        : t('dnWhoDay', { d: fmtDay(crew.date) })
            };
            let ids = last ? last.people.filter((p) => p.placed).map((p) => p.user_id) : crew.user_ids;
            // Набранное, которое не дошло до сервера, возвращается (доска #46).
            const draft = onlyUser ? null : draftOf('form:dayjob');
            if (draft && draft.date === d.date) { Object.assign(n, draft.form); ids = draft.ids; n.who = ''; }
            if (onlyUser) { ids = [onlyUser]; n.who = ''; }
            ids = ids.filter(inCrew);
            if (!ids.length) n.who = '';
            state.dayNew = n;
            state.dayPick = { picked: new Set(ids) };
            showScreen('day-new');
            state.clients = null; // список перечитывается: новое поле ляжет в свежий
            loadDayNewFields();
        });
    }

    async function loadDayNewFields() {
        const n = state.dayNew;
        n.failed = '';
        renderDayNew();
        try {
            state.clients = await api.getClients();
            if (!dayNewFields().some((f) => f.loc.id === n.locId)) n.locId = null; // поле из черновика удалили
        } catch (err) { n.failed = err.message; }
        if (state.dayNew === n && state.view === 'day-new') { renderDayNewFields(); renderDayNewOk(); }
    }

    // Все поля всех заказчиков: недавние первыми.
    function dayNewFields() {
        const order = new Map((state.day.recent_fields || []).map((id, i) => [id, i]));
        const at = (f) => (order.has(f.loc.id) ? order.get(f.loc.id) : order.size);
        return (state.clients || [])
            .flatMap((c) => (c.locations || []).map((l) => ({ client: c, loc: l })))
            .sort((a, b) => at(a) - at(b) || a.loc.name.localeCompare(b.loc.name, localeTag()));
    }

    function renderDayNew() {
        if (!state.dayNew) { goBackHome(); return; }
        const n = state.dayNew;
        const part = (title, note, id) => '<h3 class="dn-title">' + escapeHtml(title) +
            (note ? ' <span class="muted">— ' + escapeHtml(note) + '</span>' : '') + '</h3><div id="' + id + '"></div>';
        $('#dayNewBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(fmtDay(state.day.date, 'long')) + '</p>' +
            part(t('dnWhat'), '', 'dnWhat') +
            '<h3 class="dn-title">' + escapeHtml(t('todayField')) + '</h3>' +
            '<input type="search" class="search-field" id="dnQuery" autocomplete="off" hidden ' +
            'placeholder="' + escapeHtml(t('searchPh')) + '" value="' + escapeHtml(n.query) + '">' +
            '<div id="dnFields"></div>' +
            '<button type="button" class="btn btn--outline btn--block btn--big" id="dnFieldNew" data-action="day-field-new" ' +
            'data-testid="day-field-new">' + escapeHtml(t('dnFieldNew')) + '</button>' +
            part(t('dayPeopleTitle'), n.who, 'dnWho') +
            '<div class="day-sticky" id="dnOk"></div>';
        $('#dnQuery').addEventListener('input', (ev) => { n.query = ev.target.value; renderDayNewFields(); });
        renderDayNewWhat();
        renderDayNewFields();
        renderDayNewWho();
    }

    function renderDayNewWhat() {
        const n = state.dayNew;
        const chip = (value, label, on) => '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" aria-pressed="' + on + '" data-action="day-title" data-testid="day-title" data-title="' +
            escapeHtml(value) + '">' + (value ? jobMark(value) : '') + escapeHtml(label) + '</button>';
        const titles = state.day.recent_titles || [];
        $('#dnWhat').innerHTML =
            (titles.length ? '<div class="chip-row">' +
                titles.map((x) => chip(x, x, !n.other && x === n.title)).join('') +
                chip('', t('dnOther'), n.other) + '</div>' : '') +
            (n.other ? '<div class="form-field"><input type="text" id="dnTitle" autocomplete="off" aria-label="' +
                escapeHtml(t('dnWhat')) + '" placeholder="' + escapeHtml(t('dnTitlePh')) + '" value="' +
                escapeHtml(n.title) + '"></div>' : '');
        const input = $('#dnTitle');
        if (input) input.addEventListener('input', () => { n.title = input.value; renderDayNewOk(); });
    }

    function dayNewTitle(value) {
        const n = state.dayNew;
        n.other = !value;
        n.title = value;
        renderDayNewWhat();
        renderDayNewOk();
        if (n.other) $('#dnTitle').focus();
    }

    function dayRadio(on, attrs, name, sub) {
        return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="radio" aria-checked="' +
            on + '" ' + attrs + '><span class="day-box day-box--round" aria-hidden="true"></span>' +
            '<span class="day-row__who"><b>' + escapeHtml(name) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') + '</span></button>';
    }

    function renderDayNewFields() {
        const n = state.dayNew;
        const box = $('#dnFields');
        const fields = dayNewFields();
        $('#dnQuery').hidden = fields.length <= FIELDS_FIRST;
        $('#dnFieldNew').hidden = !state.clients;
        if (!state.clients) {
            box.innerHTML = '<p class="muted">' + escapeHtml(n.failed || t('loading')) + '</p>' +
                (n.failed ? '<button type="button" class="btn btn--ghost btn--block" data-action="day-fields-retry">' +
                    escapeHtml(t('retry')) + '</button>' : '');
            return;
        }
        const found = fields.filter((f) => matchesQuery(f.loc.name + ' ' + f.client.name, n.query));
        const all = n.all || !!n.query.trim();
        // Выбранное поле остаётся на виду, даже если оно не из первых.
        const shown = all ? found : found.filter((f, i) => i < FIELDS_FIRST || f.loc.id === n.locId);
        const client = (c) => '<button type="button" class="chip' + (n.clientId === c.id ? ' chip--on' : '') +
            '" aria-pressed="' + (n.clientId === c.id) + '" data-action="day-client" data-id="' + c.id + '">' +
            escapeHtml(c.name) + '</button>';
        box.innerHTML =
            '<div class="day-checks" role="radiogroup" aria-label="' + escapeHtml(t('todayField')) + '">' +
            shown.map((f) => dayRadio(f.loc.id === n.locId,
                'data-testid="day-field" data-action="day-field" data-id="' + f.loc.id + '"',
                f.loc.name, t('dnClientOf', { name: f.client.name }))).join('') +
            (fields.length && !found.length ? '<p class="muted">' + escapeHtml(t('searchNothing')) + '</p>' : '') +
            (state.clients.length ? dayRadio(n.noField, 'data-testid="day-no-field" data-action="day-no-field"',
                t('dnNoField')) : '') + '</div>' +
            (n.noField ? '<p class="form-label">' + escapeHtml(t('taskClient')) + '</p><div class="chip-row">' +
                state.clients.map(client).join('') + '</div>' : '') +
            (shown.length < found.length
                ? '<button type="button" class="day-link" data-action="day-fields-all">' +
                  escapeHtml(t('dnAllFields', { n: found.length })) + '</button>' : '');
    }

    function dayNewPlace(patch) {
        Object.assign(state.dayNew, { locId: null, clientId: null, noField: false }, patch);
        renderDayNewFields();
        renderDayNewOk();
    }

    function dayNewField(locId) {
        const f = dayNewFields().find((x) => x.loc.id === locId);
        if (f) dayNewPlace({ locId: f.loc.id, clientId: f.client.id });
    }

    // Старый поиск не прячет поле, взятое в шторке.
    function dayNewShowAll() {
        state.dayNew.query = '';
        $('#dnQuery').value = '';
    }

    function renderDayNewWho() {
        $('#dnWho').innerHTML = dayChecksHtml(null);
        renderDayNewOk();
    }

    function renderDayNewOk() {
        const n = state.dayNew;
        const count = state.dayPick.picked.size;
        const missing = !n.title.trim() ? t('dnNeedWhat')
            : !n.noField && !n.locId ? t('dnNeedField')
                : !n.clientId ? t('taskNeedsClient')
                    : !count ? t('dayTickPeople') : '';
        $('#dnOk').innerHTML = '<button type="button" class="btn btn--primary btn--block btn--big" ' +
            'data-action="day-new-ok" data-testid="day-new-ok"' + (missing ? ' disabled' : '') + '>' +
            escapeHtml(missing || t('dayAssignN', { n: peopleCount(count) })) + '</button>';
    }

    function dayNewOk() {
        const n = state.dayNew;
        const ids = Array.from(state.dayPick.picked);
        const field = dayNewFields().find((f) => f.loc.id === n.locId);
        return dayRun(async () => {
            const date = state.day.date;
            try {
                await api.dayJob({ work_date: date, title: n.title.trim(), client_id: n.clientId,
                    location_id: n.locId, user_ids: ids });
            } catch (err) {
                if (outboxStops(err)) {
                    draftSet('form:dayjob', { date: date, ids: ids, form: { title: n.title, other: n.other,
                        locId: n.locId, clientId: n.clientId, noField: n.noField } });
                }
                throw err;
            }
            keyDrop('form:dayjob');
            state.tasks = null;
            try { await dayRefresh(); } catch (err) { /* назначено, а день не перечитался: увидят, когда появится связь */ }
            // Уже ушли на другой экран — не возвращаем.
            if (state.view === 'day-new') renderManagerDash();
            toast(t('dayAssigned', { n: peopleCount(ids.length),
                job: field ? field.loc.name : n.title.trim() }), 'success');
        });
    }

    /* --- «＋ Новое поле»: поле и, если надо, заказчик — не уходя с экрана --- */
    // Обязательны название поля и заказчик. Карте и голосовому нужно поле на сервере,
    // поэтому нажатие на них сначала сохраняет набранное.
    // card — открыта из карточки заказчика (доска #64): заказчик известен, а после закрытия
    // card.done(созданное поле, выбранное из похожих) возвращает в карточку.
    function openFieldNew(card) {
        if (!state.clients) return;
        const nf = { client: card ? card.client : null, isNew: !card && !state.clients.length,
            loc: null, notes: '' };
        const fields = () => (card
            ? (card.client.locations || []).map((l) => ({ client: card.client, loc: l }))
            : dayNewFields());
        let taken = null; // взяли похожее поле вместо нового
        const optional = ' <span class="muted">— ' + escapeHtml(t('nfOptional')) + '</span>';
        const label = (text, extra) => '<span class="form-label">' + escapeHtml(text) + (extra || '') + '</span>';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('locationName')) + '</h3>' +
            '<form id="fieldNewForm" class="form" data-testid="field-new">' +
            '<label class="form-field">' + label(t('nfName')) +
            '<input type="text" id="nfName" autocomplete="off"></label><div id="nfNameSame"></div>' +
            '<div id="nfClient"></div>' +
            '<div id="nfClientNew" hidden><label class="form-field">' + label(t('clientName')) +
            '<input type="text" id="nfClientName" autocomplete="off"></label><div id="nfClientSame"></div>' +
            '<label class="form-field">' + label(t('clientNotes')) +
            '<textarea id="nfClientNotes" rows="2"></textarea></label></div>' +
            '<div class="form-field">' + label(t('nfWhere'), optional) + '<div id="nfPlace"></div></div>' +
            '<label class="form-field">' + label(t('locNoteLabel')) +
            '<textarea id="nfNote" rows="2" maxlength="1000" placeholder="' + escapeHtml(t('locNotePh')) +
            '"></textarea></label>' +
            '<p class="form-error" id="nfError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block btn--big" id="nfDone">' +
            escapeHtml(t('dayDone')) + '</button>' + sheetExitHtml() +
            (card ? '' : '<p class="muted">' + escapeHtml(t('nfReturn')) + '</p>') + '</form>',
            () => {
                if (card) card.done(nf.loc, taken);
                else if (nf.loc && state.view === 'day-new') { dayNewShowAll(); dayNewField(nf.loc.id); }
            });
        const el = (id) => sheet.querySelector('#' + id);
        const placeBox = el('nfPlace');
        const showErr = (text) => { el('nfError').textContent = text || ''; el('nfError').hidden = !text; };

        const chip = (id, name, on) => '<button type="button" class="chip' + (on ? ' chip--on' : '') +
            '" aria-pressed="' + on + '" data-nf-client="' + id + '">' + escapeHtml(name) + '</button>';
        // Заказчиков бывает много (доска #75): сначала пять — у чьих полей недавно работали,
        // остальные по «Показать всех». Выбранный всегда на виду.
        let allClients = false;
        const clientChips = () => {
            const used = new Set((state.day && state.day.recent_fields) || []);
            const first = dayNewFields().filter((f) => used.has(f.loc.id)).map((f) => f.client);
            const list = Array.from(new Set(first.concat(state.clients.slice()
                .sort((a, b) => a.name.localeCompare(b.name, localeTag())))));
            const shown = allClients ? list : list.filter((c, i) => i < CLIENTS_FIRST || nf.client === c);
            return shown.map((c) => chip(c.id, c.name, nf.client === c)).join('') +
                (shown.length < list.length
                    ? '<button type="button" class="chip" data-nf-all data-testid="nf-clients-all">' +
                      escapeHtml(t('nfClientsAll', { n: list.length })) + '</button>' : '');
        };
        const renderClient = () => {
            // Поле или новый заказчик уже на сервере: «Отмена» их бы не отменила.
            sheet.querySelector('.sheet__exit').textContent = t(nf.loc || nf.made ? 'close' : 'cancel');
            // Поле уже сохранено — заказчика у него не меняют.
            el('nfClient').innerHTML = '<div class="form-field">' + label(t('taskClient')) + (nf.loc || card
                ? '<b>' + escapeHtml(nf.client.name) + '</b>'
                : '<div class="chip-row">' + clientChips() +
                  chip('', t('nfClientAdd'), nf.isNew) + '</div>') + '</div>';
            el('nfClientNew').hidden = !(nf.isNew || nf.made);
            el('nfClientName').readOnly = !!nf.made;
        };
        const renderPlace = () => {
            placeBox.innerHTML = (nf.loc ? fieldWhereHtml(nf.loc) : '') +
                '<button type="button" class="btn btn--outline btn--block" data-nf="map">' + PIN_ICON +
                escapeHtml(t('locSetPlace')) + '</button>' +
                '<p class="muted day-note">' + escapeHtml(t('nfMapHint')) + '</p>' +
                (nf.loc ? voiceHtml(nf.loc)
                    : '<button type="button" class="btn btn--outline btn--block" data-nf="voice">' +
                      escapeHtml(t('voiceRecord')) + '</button>');
        };
        // Похожее уже есть — предложить его, чтобы не было двойников.
        const same = (id, rows) => {
            rows.sort((a, b) => b.exact - a.exact);
            el(id).innerHTML = rows.length ? '<div class="nf-same"><span class="muted">' + escapeHtml(t('nfAlready')) +
                '</span>' + rows.slice(0, 3).map((r) => '<button type="button" class="day-link" ' + r.attrs + '>' +
                escapeHtml(r.text) + '</button>').join('') + '</div>' : '';
        };
        const showSame = () => {
            const name = el('nfName').value.trim();
            const who = el('nfClientName').value.trim();
            same('nfNameSame', nf.loc || name.length < 2 ? [] : fields()
                .filter((f) => matchesQuery(f.loc.name, name))
                .map((f) => ({ attrs: 'data-nf-take="' + f.loc.id + '"', exact: sameName(f.loc.name, name),
                    text: f.loc.name + ' · ' + f.client.name })));
            same('nfClientSame', nf.client || who.length < 2 ? [] : state.clients
                .filter((c) => matchesQuery(c.name, who))
                .map((c) => ({ attrs: 'data-nf-client="' + c.id + '"', exact: sameName(c.name, who), text: c.name })));
        };
        const reload = async () => {
            const locs = await api.request('/clients/' + entry_id(nf.client.id) + '/locations');
            nf.client.locations = locs;
            nf.loc = locs.find((l) => l.id === nf.loc.id) || nf.loc;
            renderPlace();
        };

        // Чего не хватает, чтобы завести поле; пусто — всё есть.
        const missing = () => {
            const name = el('nfName').value.trim();
            if (!name) { el('nfName').focus(); return t('nfNeedName'); }
            if (nf.loc) return '';
            if (!nf.client && !nf.isNew) return t('taskNeedsClient');
            if (nf.client) {
                return nf.client.locations.some((l) => sameName(l.name, name)) ? t('nfFieldExists') : '';
            }
            const who = el('nfClientName').value.trim();
            if (!who) { el('nfClientName').focus(); return t('nfNeedClient'); }
            return state.clients.some((c) => sameName(c.name, who)) ? t('nfClientExists') : '';
        };
        const store = async () => {
            const name = el('nfName').value.trim();
            if (!nf.client) {
                const made = await api.onceSame('/clients', { name: el('nfClientName').value.trim() });
                made.locations = made.locations || [];
                state.clients.push(made);
                Object.assign(nf, { client: made, isNew: false, made: true });
                renderClient();
            }
            if (!nf.loc) {
                const loc = await api.createLocation(nf.client.id, { name: name });
                nf.client.locations.push(loc);
                nf.loc = loc;
                // закрыли, не дождавшись: голосовое уже принадлежит открытой карточке
                if (sheet.isConnected) voiceBind({ client: nf.client, box: placeBox, reload: reload });
                renderClient();
                renderPlace();
                showSame();
            }
            // Остальное — правкой: повтор после обрыва связи не заведёт второе поле.
            const notes = el('nfClientNotes').value.trim();
            if (nf.made && notes !== nf.notes) {
                await api.updateClient(nf.client.id, { notes: notes || null });
                nf.client.notes = notes || null;
                nf.notes = notes;
            }
            const patch = {};
            const note = el('nfNote').value.trim();
            if (name !== nf.loc.name) patch.name = name;
            if (note !== (nf.loc.note || '')) patch.note = note || null;
            if (Object.keys(patch).length) {
                await api.updateLocation(nf.client.id, nf.loc.id, patch);
                Object.assign(nf.loc, patch);
            }
        };
        let saving = null; // идущее сохранение: второе касание ждёт его
        const save = () => {
            if (saving) return saving;
            const text = missing();
            if (text) { showErr(text); return Promise.resolve(false); }
            // Прошлую ошибку убираем после ответа: без её строки «Готово» уезжает вверх, и второе
            // касание попадает на «Закрыть».
            const busy = (on) => sheet.querySelectorAll('input, textarea').forEach((x) => {
                x.readOnly = on || (x.id === 'nfClientName' && !!nf.made);
            });
            busy(true);
            el('nfDone').disabled = true;
            const run = store().then(() => { showErr(''); return true; }, (err) => { showErr(err.message); return false; });
            saving = run;
            return run.then((ok) => {
                saving = null;
                busy(false);
                el('nfDone').disabled = false;
                // Шторку закрыли, не дождавшись: поле уже есть в списке, выбор не трогаем.
                if (!sheet.isConnected && state.view === 'day-new') renderDayNewFields();
                // то же в карточке заказчика, открытой заново
                if (!sheet.isConnected && card && voiceShown() && voiceCard.client.id === card.client.id) {
                    voiceCard.reload().catch(() => {});
                }
                return ok;
            });
        };

        sheet.addEventListener('input', (ev) => {
            if (ev.target.id === 'nfName' || ev.target.id === 'nfClientName') { showErr(''); showSame(); }
        });
        sheet.addEventListener('click', async (ev) => {
            const take = ev.target.closest('[data-nf-take]');
            if (take) {
                const id = parseInt(take.getAttribute('data-nf-take'), 10);
                if (card) taken = id;
                closeSheet();
                if (!card) {
                    dayNewShowAll();
                    dayNewField(id);
                }
                return;
            }
            if (ev.target.closest('[data-nf-all]')) { allClients = true; renderClient(); return; }
            const who = ev.target.closest('[data-nf-client]');
            if (who) {
                if (saving || nf.client && nf.made) return;
                const id = parseInt(who.getAttribute('data-nf-client'), 10);
                nf.client = state.clients.find((c) => c.id === id) || null;
                nf.isNew = !nf.client;
                showErr('');
                renderClient();
                showSame();
                if (nf.isNew) el('nfClientName').focus();
                return;
            }
            const btn = ev.target.closest('[data-nf]');
            if (!btn || !(await save()) || !sheet.isConnected) return;
            if (btn.getAttribute('data-nf') === 'voice') { voiceStart(nf.loc.id); return; }
            if (!(await voiceFinish()) || !sheet.isConnected) return;
            openFieldMap(nf.client, nf.loc, () => { reload().catch((err) => showErr(err.message)); });
        });
        el('fieldNewForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            if (!(await save()) || !(await voiceFinish()) || !sheet.isConnected) return;
            closeSheet();
            toast(t('locationAdded'), 'success');
        });
        renderClient();
        renderPlace();
        el('nfName').focus();
    }

    /* ========================================================
     * 16c. «НАПИСАТЬ ЛЮДЯМ» (доска #82): кому и что → проверка (кто получит, на каком языке)
     *      → «Отправить». Без «Отправить» ничего не уходит. Переводит сервер.
     * ======================================================== */
    const ANN_MAX = 1000;        // то же в app/routers/messages.py
    const ANN_WAIT_MS = 60000;   // сервер ждёт перевод до 40 с
    const ANN_FEW = 7;           // столько людей видно без «Найти…»
    const MEGA_ICON = btnIcon('<path d="M4 10v4h3l9 5V5l-9 5H4zM19.5 9a4 4 0 0 1 0 6M7 14l1.5 6H11"/>');
    let ann = null; // открытое окно; новое открытие — новый объект, и поздний ответ его не заменит

    // pre — что уже сказано голосом: {to, task_id, user_id, text}.
    function openAnnounce(pre) {
        const a = ann = Object.assign({ to: null, task_id: null, user_id: null, text: '' }, pre || {});
        const sheet = openSheet('<div data-testid="ann-sheet" data-ann-box></div>', () => { if (ann === a) ann = null; });
        a.box = sheet.querySelector('[data-ann-box]');
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-ann]');
            if (b && annLive(a) && !a.busy) annClick(a, b);
        });
        sheet.addEventListener('input', (ev) => {
            if (ev.target.matches('[data-ann-text]')) {
                a.text = ev.target.value;
                a.error = '';
                const said = a.box.querySelector('[data-testid="ann-error"]');
                if (said) said.remove();
            } else if (ev.target.matches('[data-ann-find]')) {
                a.box.querySelector('[data-ann-people]').innerHTML = annPeopleHtml(a, ev.target.value);
            }
        });
        annLoad(a);
    }

    function annLive(a) { return ann === a && a.box.isConnected; }

    async function annLoad(a) {
        a.box.innerHTML = annWaitHtml(t('annTitle'));
        try {
            a.options = await api.request('/messages/options', { quiet: true });
        } catch (err) {
            if (!annLive(a)) return;
            a.box.innerHTML = '<h3 class="sheet__title">' + escapeHtml(t('annTitle')) + '</h3>' +
                '<p class="form-error">' + escapeHtml(err.message) + '</p><div class="sheet__actions">' +
                annBtn('btn--primary', 'load', t('retry')) + '</div>' + sheetExitHtml();
            return;
        }
        if (!annLive(a)) return;
        if (annTarget(a) && a.text.trim()) annPreview(a);
        else annCompose(a);
    }

    // Выбрано ли, кому: «одной работе» без работы — ещё нет.
    function annTarget(a) {
        if (a.to === 'all') return true;
        if (a.to === 'job') return a.options.jobs.some((j) => j.id === a.task_id);
        return a.to === 'person' && a.options.people.some((p) => p.id === a.user_id);
    }

    function annBtn(cls, act, text, more) {
        return '<button type="button" class="btn btn--block btn--big ' + cls + '" data-ann="' + act +
            '" data-testid="ann-' + act + '"' + (more || '') + '>' + escapeHtml(text) + '</button>';
    }

    function annWaitHtml(title) {
        return '<h3 class="sheet__title" role="status">' + escapeHtml(title) + '</h3>' +
            '<div class="cmd-think"><span class="spinner"></span></div>' + sheetExitHtml();
    }

    function annChip(act, value, label, on, mark) {
        return '<button type="button" class="chip' + (on ? ' chip--on' : '') + '" data-ann="' + act +
            '" data-value="' + escapeHtml(String(value)) + '" aria-pressed="' + !!on + '" data-testid="ann-' + act + '">' +
            (mark || '') + escapeHtml(label) + '</button>';
    }

    function annPeopleHtml(a, query) {
        const rows = a.options.people.filter((p) => matchesQuery(p.name, query));
        if (!rows.length) return '<p class="muted">' + escapeHtml(t('cmdNoOne')) + '</p>';
        return '<div class="day-checks">' + rows.map((p) => {
            const on = p.id === a.user_id;
            return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" data-ann="man" data-value="' +
                p.id + '" role="radio" aria-checked="' + on + '" data-testid="ann-man">' +
                '<span class="day-box day-box--round" aria-hidden="true"></span><span class="day-row__who"><b>' +
                escapeHtml(p.name) + '</b>' + (p.telegram ? '' : '<span>' + escapeHtml(t('annNoTg')) + '</span>') +
                '</span></button>';
        }).join('') + '</div>';
    }

    function annCompose(a) {
        a.preview = null;
        let which = '';
        if (a.to === 'job') {
            which = a.options.jobs.length
                ? '<div class="chip-row ann-which">' + a.options.jobs.map((j) => annChip('task', j.id,
                    j.title + ' · ' + j.count, j.id === a.task_id, jobMark(j.title))).join('') + '</div>'
                : '<p class="muted" data-testid="ann-no-jobs">' + escapeHtml(t('annNoJobs')) + '</p>';
        } else if (a.to === 'person') {
            which = '<div class="ann-which">' + (a.options.people.length > ANN_FEW
                ? '<input type="search" class="search-field" data-ann-find placeholder="' + escapeHtml(t('cmdFind')) +
                  '" data-testid="ann-find">' : '') +
                '<div data-ann-people>' + annPeopleHtml(a, '') + '</div></div>';
        }
        a.box.innerHTML = '<h3 class="sheet__title">' + escapeHtml(t('annTitle')) + '</h3>' +
            '<h4 class="sheet__h3">' + escapeHtml(t('annTo')) + '</h4><div class="chip-row">' +
            [['all', t('annAll')], ['job', t('annJob')], ['person', t('annPerson')]].map((x) =>
                annChip('to', x[0], x[1], a.to === x[0])).join('') + '</div>' + which +
            '<div class="form"><h4 class="sheet__h3">' + escapeHtml(t('annText')) + '</h4>' +
            '<textarea rows="4" maxlength="' + ANN_MAX + '" data-ann-text aria-label="' + escapeHtml(t('annText')) +
            '" data-testid="ann-text">' + escapeHtml(a.text) + '</textarea></div>' +
            '<p class="muted">' + escapeHtml(t('annHint') + (state.commandOn ? ' ' + t('annHintVoice') : '')) + '</p>' +
            (a.error ? '<p class="form-error" role="alert" data-testid="ann-error">' + escapeHtml(a.error) + '</p>' : '') +
            '<div class="sheet__actions">' + annBtn('btn--primary', 'next', t('annNext')) + '</div>' + sheetExitHtml();
    }

    function annBody(a) {
        return { to: a.to, task_id: a.to === 'job' ? a.task_id : null,
            user_id: a.to === 'person' ? a.user_id : null, text: a.text.trim() };
    }

    function annScroll(a) {
        const sheet = a.box.closest('.sheet');
        if (sheet) sheet.scrollTop = 0;
    }

    // why — что сказать над проверкой (список людей поменялся).
    async function annPreview(a, why) {
        a.error = '';
        a.busy = true;
        a.box.innerHTML = annWaitHtml(t('annTranslating'));
        annScroll(a);
        try {
            const res = await api.request('/messages/preview',
                { method: 'POST', body: annBody(a), quiet: true, timeout: ANN_WAIT_MS });
            if (!annLive(a)) return;
            a.preview = res;
            annCheck(a, why);
        } catch (err) {
            if (!annLive(a)) return;
            a.error = err.message;
            annCompose(a);
        } finally {
            a.busy = false;
        }
    }

    function annCheck(a, why) {
        const p = a.preview;
        const n = p.seen.length;
        a.box.innerHTML = '<h3 class="sheet__title" data-testid="ann-title">' +
            escapeHtml(n ? t('annCount', { n: peopleCount(n) }) : t('annNoOne')) + '</h3>' +
            (why ? '<p class="form-error" role="alert">' + escapeHtml(why) + '</p>' : '') +
            // Ниже переводы — своё, что сказано или написано, тоже видно (числа сверить).
            (p.groups.some((g) => g.text !== a.text.trim())
                ? '<div class="cmd-step" data-testid="ann-yours"><h4>' + escapeHtml(t('annYours')) + '</h4>' +
                  '<p class="ann-msg">' + escapeHtml(a.text.trim()) + '</p></div>' : '') +
            p.groups.map((g) => '<div class="cmd-step" data-testid="ann-group" data-lang="' + escapeHtml(g.lang) + '"><h4>' +
                escapeHtml(t('annLang.' + g.lang) + ' · ' + g.names.length) + '</h4>' +
                '<p class="ann-msg">' + escapeHtml(g.text) + '</p>' +
                '<p class="muted">' + escapeHtml(g.names.join(', ')) + '</p>' +
                (g.translated ? '' : '<p class="warn-text" data-testid="ann-untranslated">' +
                    escapeHtml(t('annUntranslated')) + '</p>') + '</div>').join('') +
            (p.no_telegram.length ? '<p class="warn-text" data-testid="ann-no-telegram">' +
                escapeHtml(t('annNoTelegram', { names: p.no_telegram.join(', ') })) + '</p>' : '') +
            '<div class="sheet__actions">' + (n ? annBtn('btn--primary', 'send', t('annSend')) : '') +
            annBtn('btn--outline', 'back', t('annBack')) + '</div>' + sheetExitHtml();
        annScroll(a);
    }

    // Пока отправка идёт, «Назад» и «Отмена» тоже заблокированы: уйдёт всё равно.
    function annLock(a, on) {
        a.busy = on;
        a.box.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    }

    async function annSend(a) {
        annLock(a, true);
        try {
            // Тот же текст тем же людям из другого окна («Обед!» днём и вечером) спрашиваем,
            // а не молча считаем повтором.
            const body = Object.assign(annBody(a), { seen: a.preview.seen });
            const res = await api.askRepeat('/messages/send' + JSON.stringify(body), '/messages/send',
                body, t('annAgainConfirm'));
            if (annLive(a)) closeSheet(true);
            toast(t('annSent', { n: peopleCount(res.sent) }), 'success');
        } catch (err) {
            if (!annLive(a)) { toast(err.message, 'error'); return; }
            annLock(a, false);
            if (err.status === 409) annPreview(a, err.message);
            else if (err.status) toast(err.message, 'error');
        }
    }

    function annClick(a, b) {
        const act = b.getAttribute('data-ann');
        const value = b.getAttribute('data-value');
        if (act === 'load') annLoad(a);
        else if (act === 'to' || act === 'task' || act === 'man') {
            if (act === 'to') a.to = value;
            else if (act === 'task') a.task_id = Number(value);
            else a.user_id = Number(value);
            a.error = '';
            const sheet = a.box.closest('.sheet');
            const at = sheet.scrollTop;
            annCompose(a);
            sheet.scrollTop = at;
        } else if (act === 'next') {
            a.error = !annTarget(a) ? t('annNeedTo') : !a.text.trim() ? t('annNeedText') : '';
            if (a.error) annCompose(a);
            else annPreview(a);
        } else if (act === 'back') annCompose(a);
        else if (act === 'send') annSend(a);
    }
    /* ========================================================
     * 14. ДЕНЬГИ РУКОВОДИТЕЛЯ: вкладки (Выплаты | Отчёты)
     * ======================================================== */
    async function loadReports(tab) {
        showScreen('reports');
        state.reportsTab = tab || 'payouts';
        document.querySelectorAll('#reportsSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-reports-tab') === state.reportsTab);
        });
        renderReportsBody();
    }

    function renderReportsBody() {
        const body = $('#reportsBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        if (state.reportsTab === 'payouts') renderPayoutsTab(body);
        else if (state.reportsTab === 'changes') renderChangesTab(body);
        else renderManagerSummary(body);
    }

    // Перечитать открытую вкладку за те же даты (доска #78).
    async function refreshReports() {
        if ($('#payData')) await refreshPayPreview();
        else if ($('#repData')) await refreshManagerSummary();
        else if (state.reportsTab === 'changes') renderReportsBody();
    }

    function periodPickerHtml(start, end) {
        return '<div class="form-row">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payStart')) + '</span>' +
            '<input type="date" id="repStart" value="' + start + '"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payEnd')) + '</span>' +
            '<input type="date" id="repEnd" value="' + end + '"></label>' +
            '</div>';
    }

    // Даты и пустое место под данные. Неделя — та же, что в «Деньгах» (доска #50).
    // false — пока грузили, открыли другую вкладку отчётов.
    async function renderPeriod(body, tab, rest) {
        try {
            const w = await api.weekStart();
            if (state.reportsTab !== tab) return false;
            body.innerHTML = periodPickerHtml(w.week_start, w.week_end) + rest;
            return true;
        } catch (err) {
            if (state.reportsTab === tab) {
                body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
            }
            return false;
        }
    }

    async function renderManagerSummary(body) {
        if (await renderPeriod(body, 'summary', '<div id="repData"></div>')) {
            await refreshManagerSummary();
        }
    }

    // Строка «название — часы»; длинное название переносится, а не обрезается.
    function repLineHtml(name, note, hours, job) {
        return '<div class="row-line">' + (job ? jobMark(job) : '') + '<span class="rep-name">' + escapeHtml(name) +
            (note ? '<span class="rep-note muted">' + escapeHtml(note) + '</span>' : '') + '</span>' +
            '<span class="row-line__meta">' + escapeHtml(fmtHoursUnit(hours)) + '</span></div>';
    }

    async function refreshManagerSummary() {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const box = $('#repData');
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const r = await api.repSummary(start, end);
            const mine = r.people.find((p) => p.user_id === state.user.id);
            const none = '<p class="screen-message">' + escapeHtml(t('repEmpty')) + '</p>';
            const stat = (value, label) => '<div class="stat"><span class="stat__value">' +
                escapeHtml(value) + '</span><span class="stat__label">' + escapeHtml(label) + '</span></div>';
            box.innerHTML =
                '<div class="stat-row stat-row--2">' +
                statCell(t('repTasksTotal'), r.jobs.total) +
                statCell(t('repTasksActive'), r.jobs.active) +
                statCell(t('repTasksDone'), r.jobs.done) +
                stat(fmtHoursUnit(r.hours), t('repHoursTotal')) +
                '</div>' +
                stat(fmtMoneyShort(r.gross), t('repPayroll')) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByWorker')) + '</h3>' +
                (r.people.length
                    ? '<div class="list">' + r.people.map((p) =>
                        '<button type="button" class="row-line row-line--btn" data-action="rep-person"' +
                        ' data-user="' + p.user_id + '"><span class="rep-name">' + escapeHtml(p.name) +
                        '</span><span class="row-line__meta">' + escapeHtml(fmtHoursUnit(p.hours)) +
                        '</span><span class="chev" aria-hidden="true">›</span></button>').join('') + '</div>'
                    : none) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByClient')) + '</h3>' +
                (r.clients.length
                    ? '<div class="list">' + r.clients.map((c) =>
                        '<button type="button" class="row-line row-line--btn" data-action="rep-client"' +
                        ' data-id="' + c.client_id + '" data-name="' + escapeHtml(c.name) + '">' +
                        '<span class="rep-name">' + escapeHtml(c.name) +
                        '</span><span class="row-line__meta">' + escapeHtml(fmtHoursUnit(c.hours)) +
                        '</span><span class="chev" aria-hidden="true">›</span></button>').join('') + '</div>'
                    : none) +
                '<h3 class="sheet__h3">' + escapeHtml(t('repByField')) + '</h3>' +
                (r.fields.length
                    ? r.fields.map((f) => repLineHtml(f.name || t('repNoField'),
                        [f.client_name, f.ids.length > 1 ? t('repSeveralFields') : '']
                            .filter(Boolean).join(' · '), f.hours)).join('')
                    : none) +
                (mine
                    ? '<p class="muted my-hours">' + escapeHtml(t('repMyHours', { n: fmtHoursNum(mine.hours) })) + '</p>'
                    : '');
        } catch (err) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Часы одного человека по дням за выбранные даты.
    async function openRepPerson(userId) {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const close = '<div class="sheet__actions"><button type="button" class="btn btn--ghost btn--block"' +
            ' data-action="close-sheet">' + escapeHtml(t('close')) + '</button></div>';
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' + close);
        try {
            const r = await api.repUser(userId, start, end);
            const days = r.days.filter((d) => num(d.hours) > 0).reverse();
            sheet.innerHTML = '<div data-testid="rep-person">' +
                '<div class="card-title sheet__title">' + escapeHtml(r.user.name) + '</div>' +
                '<p class="muted">' + escapeHtml(fmtDateRange(start, end) + ' · ' +
                    fmtHoursUnit(r.total_hours)) + '</p>' +
                (days.length
                    ? days.map((d) => repLineHtml(fmtDateHuman(d.date) + ' · ' + d.task,
                        d.location || '', d.hours, d.task)).join('')
                    : '<p class="screen-message">' + escapeHtml(t('repEmpty')) + '</p>') +
                close + '</div>';
        } catch (err) {
            sheet.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' + close;
        }
    }

    /* ---------- Кто что менял (доска #50) ---------- */
    async function renderChangesTab(body) {
        body.innerHTML = '<p class="muted">' + escapeHtml(t('changesTitle')) + '</p>' +
            '<div class="list" id="chData" data-testid="changes"></div>' +
            '<button type="button" class="btn btn--ghost btn--block" id="chMore" data-action="changes-more"' +
            ' hidden>' + escapeHtml(t('changesMore')) + '</button>';
        state.changesNext = null;
        await loadChanges();
    }

    async function loadChanges() {
        const list = $('#chData');
        const more = $('#chMore');
        if (!list || !more || more.disabled) return;
        more.disabled = true;
        try {
            const page = await api.repChanges(state.changesNext);
            if (!list.isConnected) return; // открыли другую вкладку
            const items = page.items.map((c) =>
                '<div class="card change"><div class="card-sub"><span>' +
                escapeHtml(c.when + ' · ' + c.who) + '</span></div>' +
                '<div class="change__what">' + escapeHtml(c.what) + '</div>' +
                (c.detail ? '<div class="change__detail">' + escapeHtml(c.detail) + '</div>' : '') +
                '</div>').join('');
            if (state.changesNext === null) {
                list.innerHTML = items || '<p class="screen-message">' + escapeHtml(t('changesEmpty')) + '</p>';
            } else list.insertAdjacentHTML('beforeend', items);
            state.changesNext = page.next;
            more.hidden = page.next === null;
        } catch (err) {
            if (state.changesNext === null) {
                list.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
            } else toast(err.message, 'error');
        } finally {
            more.disabled = false;
        }
    }

    /* ---------- Выплаты (вкладка, только руководитель) ---------- */
    function repPayRowHtml(r) {
        const key = 'rep.' + r.user_id;
        const open = !!state.topics[key];
        const ahead = num(r.owed_now) < 0; // выдано вперёд — словом, а не минусом
        const sum = fmtMoneyShort(Math.abs(num(r.owed_now)));
        const fact = (label, val) => '<div class="week-facts__row"><span>' + escapeHtml(label) +
            '</span><b>' + escapeHtml(val) + '</b></div>';
        return '<div class="pay-item rep-item' + (open ? ' is-open' : '') + '" data-testid="rep-pay">' +
            '<button type="button" class="row-line row-line--btn pay-person" data-action="fold" data-fold="' +
            key + '" aria-expanded="' + open + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            '<span class="pay-person__sub muted">' + escapeHtml(t('repRowSub',
                { h: fmtHoursUnit(r.hours), sum: fmtMoneyShort(r.gross) })) + '</span></span>' +
            '<span class="pay-person__net">' + escapeHtml(sum) +
            (ahead ? '<small class="pay-person__state warn-text">' + escapeHtml(t('repAhead')) + '</small>' : '') +
            '</span><span class="pay-person__go" aria-hidden="true">›</span></button>' +
            '<div class="fold__body week-facts"' + (open ? '' : ' hidden') + '>' +
            fact(t('moneyHours'), fmtHoursUnit(r.hours)) +
            fact(t('payRowEarned'), fmtMoneyShort(r.gross)) +
            fact(t('payRowAdvances'), fmtMoneyShort(r.advances_total)) +
            fact(t('repPaid'), fmtMoneyShort(r.paid)) +
            fact(ahead ? t('repAhead') : t('repToPayNow'), sum) + '</div></div>';
    }

    async function renderPayoutsTab(body) {
        // Доска #29: по умолчанию неделя; месяц и свои даты — выбором дат ниже.
        const shown = await renderPeriod(body, 'payouts',
            '<button class="btn btn--primary btn--block" data-action="pay-preview">' +
            escapeHtml(t('payPreview')) + '</button>' +
            '<div id="payData"></div>');
        if (shown) await refreshPayPreview();
    }

    async function refreshPayPreview() {
        const start = $('#repStart').value;
        const end = $('#repEnd').value;
        const box = $('#payData');
        box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const rows = await api.payPreview(start, end);
            if (!rows || !rows.length) {
                box.innerHTML = '<p class="screen-message">' + escapeHtml(t('payrollEmpty')) + '</p>';
                return;
            }
            // Доска #43: часы и суммы — за даты, «К выплате» — долг сейчас, как в «Деньгах».
            // Доска #75: у человека одна строка, остальное по нажатию.
            box.innerHTML = '<p class="pay-note muted rep-cols"><span>' + escapeHtml(t('repTapPerson')) +
                '</span><b>' + escapeHtml(t('repToPayNow')) + '</b></p><div class="list pay-list">' +
                rows.map(repPayRowHtml).join('') + '</div>';
        } catch (err) {
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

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

    /* ========================================================
     * 15. ЛЮДИ: вкладка руководителя, сегменты Люди · Заказчики · Инвентарь
     *     Доска #19: одно касание по человеку — сразу его карточка (66_user_summary.js);
     *     «Добавить …» — шторка; длинные списки — с полем «Найти…».
     * ======================================================== */
    // Поле «Найти…» появляется, когда в списке больше стольких строк.
    const SEARCH_MIN = 6;

    // tab — сегмент, на который вернуться («назад» из карточки, открытой из «Инвентаря»);
    // без него (касание вкладки внизу) — «Люди», поиск очищен.
    async function loadTeam(tab) {
        if (!tab) { state.teamQuery = ''; state.clientsQuery = ''; state.invQuery = ''; }
        showScreen('team');
        // prev сброшен, чтобы setTeamTab перечитал «Заказчиков» / «Инвентарь»
        state.teamTab = null;
        setTeamTab(tab || 'people');
        try {
            await fetchPeople();
        } catch (err) {
            setList('teamList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    async function fetchPeople() {
        const all = await api.getUsersAll();
        state.users = all.filter((u) => u.is_active);
        state.usersInactive = all.filter((u) => !u.is_active);
        renderTeam();
    }

    // Обновить список под закрытой шторкой; не вышло — остаётся прежний.
    async function reloadPeople() {
        try { await fetchPeople(); } catch (err) { toast(err.message, 'error'); }
    }

    // Работает, но в приложение ещё не заходил.
    function isWaiting(u) {
        return u.is_active && !!u.invite_state && u.invite_state !== 'joined';
    }

    function setTeamTab(tab) {
        const prev = state.teamTab;
        state.teamTab = tab;
        document.querySelectorAll('#teamSegment .segment__btn').forEach((b) => {
            b.classList.toggle('is-active', b.getAttribute('data-team-tab') === tab);
        });
        const peopleBlock = $('#teamPeopleBlock');
        const clientsBlock = $('#teamClientsBlock');
        const invBlock = $('#teamInvBlock');
        if (peopleBlock) peopleBlock.hidden = tab !== 'people';
        if (clientsBlock) clientsBlock.hidden = tab !== 'clients';
        if (invBlock) invBlock.hidden = tab !== 'inventory';
        $('#btnAddWorker').hidden = tab !== 'people';
        $('#btnAddClient').hidden = tab !== 'clients';
        $('#btnAddItem').hidden = tab !== 'inventory';
        // Подгружаем список при переходе на сегмент (prev-гард не даёт
        // loadInventory/loadClients -> setTeamTab зациклиться). Инвентарь и заказчиков
        // всегда перечитываем: их могли поменять из карточки человека или формы задания.
        if (tab === 'inventory' && prev !== 'inventory') loadInventory();
        if (tab === 'clients' && prev !== 'clients') loadClients();
    }

    // Поле поиска над списком: видно, когда строк много (или уже что-то набрано).
    function syncSearch(inputId, count, query) {
        const input = $('#' + inputId);
        if (!input) return;
        input.hidden = count <= SEARCH_MIN && !query;
        if (input.value !== (query || '')) input.value = query || '';
    }

    function personRowHtml(u) {
        return '<div class="card card--tap person-row" data-user-id="' + u.id + '" role="button" tabindex="0">' +
            '<div class="row-line">' +
            '<span class="row-line__name">' + escapeHtml(u.name) +
            (u.is_manager ? '<span class="person-row__role">' + escapeHtml(t('role.manager')) + '</span>' : '') +
            (isWaiting(u) ? '<span class="person-row__role" data-testid="person-waiting">' +
                escapeHtml(t('inviteState.' + u.invite_state)) + '</span>' : '') +
            '</span>' +
            // Руководителю без ставки «0 €/ч» не пишем (доска #75): он себе часы не считает.
            (num(u.hourly_rate)
                ? '<span class="row-line__meta">' + escapeHtml(fmtMoneyShort(u.hourly_rate) + '/' + t('hoursUnit')) + '</span>'
                : u.is_manager ? ''
                    : '<span class="row-line__meta warn-text" data-testid="person-norate-mark">' +
                      escapeHtml(t('rateNoneShort')) + '</span>') +
            '<span class="chev" aria-hidden="true">›</span>' +
            '</div></div>';
    }

    function renderTeam() {
        const users = state.users || [];
        const gone = state.usersInactive || [];
        const q = state.teamQuery || '';
        syncSearch('teamSearch', users.length, q);
        const waiting = users.filter(isWaiting).length;
        if (!waiting) state.teamWaiting = false;
        renderTeamFilter(waiting);
        const only = state.teamWaiting;
        const shown = users.filter((u) => matchesQuery(u.name, q) && (!only || isWaiting(u)));
        const goneShown = only ? [] : gone.filter((u) => matchesQuery(u.name, q));
        if (!users.length) {
            setList('teamList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('teamEmpty')) + '</div></div>');
        } else if (!shown.length) {
            setList('teamList', '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>');
        } else {
            setList('teamList', shown.map(personRowHtml).join(''));
        }
        // Кто больше не работает — свёрнуто внизу, оттуда можно вернуть в список
        const box = $('#teamInactive');
        if (box) {
            box.innerHTML = goneShown.length
                ? '<details class="team-inactive"' + (q ? ' open' : '') + '><summary>' +
                  escapeHtml(t('teamInactive', { n: goneShown.length })) + '</summary>' +
                  '<div class="list">' + goneShown.map(personRowHtml).join('') + '</div></details>'
                : '';
        }
    }

    // «Все | Ещё не зашли» — только когда есть кого ждать.
    function renderTeamFilter(waiting) {
        const box = $('#teamFilter');
        if (!box) return;
        box.hidden = !waiting;
        const chip = (value, label) => {
            const on = (value === 'waiting') === state.teamWaiting;
            return '<button type="button" class="chip' + (on ? ' chip--on' : '') +
                '" data-action="team-filter" data-value="' + value + '" aria-pressed="' + on + '">' +
                escapeHtml(label) + '</button>';
        };
        box.innerHTML = waiting
            ? chip('all', t('teamFilterAll')) + chip('waiting', t('teamFilterWaiting', { n: waiting }))
            : '';
    }

    function pickTeamFilter(value) {
        state.teamWaiting = value === 'waiting';
        renderTeam();
    }

    // Выбор языка человека в форме: RU · ES · UK, один подсвечен.
    function langPickHtml(action, current) {
        return '<div class="lang-switch lang-pick" role="group">' +
            ['ru', 'es', 'uk'].map((l) =>
                '<button type="button" class="lang-switch__btn' + (l === current ? ' is-active' : '') +
                '" data-action="' + action + '" data-plang="' + l + '" aria-pressed="' +
                (l === current ? 'true' : 'false') + '">' + l.toUpperCase() + '</button>').join('') +
            '</div>';
    }

    // Поле ставки: пусто или 0 — '' (ставки нет), число — для API, непонятное — null
    // (не сохраняем). Пустое поле не превращается в 0 € (доска #44).
    function rateFromInput(raw) {
        if (!String(raw).trim()) return '';
        const v = parseDecimalInput(raw);
        if (isNaN(v)) return null;
        return v ? v.toFixed(2) : '';
    }

    // «Добавить человека»: имя, ставка, телефон (по нему бот узнает человека), язык.
    function openTeamAdd() {
        const lang = state.lang || 'ru';
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('teamAdd')) + '</div>' +
            '<form id="teamAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerName')) + '</span>' +
            '<input type="text" id="twName" required autocomplete="off"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerRate')) + '</span>' +
            '<input type="text" id="twRate" inputmode="decimal" autocomplete="off" placeholder="12.50"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="twPhone" autocomplete="off">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('personLang')) + '</span>' +
            '<div id="twLang" data-value="' + lang + '">' + langPickHtml('tw-lang', lang) + '</div></div>' +
            '<p class="form-error" id="twError" hidden></p>' +
            '<div class="form" id="twLeft" data-testid="person-left" hidden></div>' +
            '<button type="submit" class="btn btn--primary btn--block" id="twSubmit">' +
            escapeHtml(t('save')) + '</button>' + sheetExitHtml() +
            '</form>');
        sheet.querySelector('#teamAddForm').addEventListener('submit', submitTeamAdd);
        const draft = draftOf('form:person');
        if (draft) {
            sheet.querySelector('#twName').value = draft.name;
            sheet.querySelector('#twRate').value = draft.rate;
            sheet.querySelector('#twPhone').value = draft.phone;
            pickTwLang(draft.lang);
        }
        const name = sheet.querySelector('#twName');
        if (name) name.focus();
        // другой номер — другое предложение: прежнее убираем
        sheet.querySelector('#twPhone').addEventListener('input', hideOldCard);
        sheet.querySelector('#twRate').addEventListener('input', hideOldCard);
    }

    function pickTwLang(lang) {
        const box = $('#twLang');
        if (!box) return;
        box.setAttribute('data-value', lang);
        box.innerHTML = langPickHtml('tw-lang', lang);
    }

    function hideOldCard() {
        const box = $('#twLeft');
        if (!box) return;
        box.hidden = true;
        box.innerHTML = '';
        $('#twSubmit').hidden = false;
    }

    // Доска #48: номер как у отключённого — вернуть старую карточку или добавить нового.
    function offerOldCard(person, rate) {
        const box = $('#twLeft');
        if (!box) return; // окно закрыли, пока ждали ответ
        const newRate = rate && num(rate) !== num(person.hourly_rate) ? rate : '';
        const line = (text) => '<p>' + escapeHtml(text) + '</p>';
        box.innerHTML =
            line(t('personLeftOffer', { name: person.name })) +
            (person.is_manager ? line(t('personLeftManager')) : '') +
            (newRate ? line(t('personLeftRate', { sum: fmtMoneyShort(newRate) + '/' + t('hoursUnit') })) : '') +
            '<button type="button" class="btn btn--primary btn--block" id="twRestore">' +
            escapeHtml(t('personLeftRestore')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" id="twAnyway">' +
            escapeHtml(t('personLeftNew')) + '</button>';
        box.hidden = false;
        $('#twSubmit').hidden = true;
        $('#twRestore').addEventListener('click', (ev) => restoreOldCard(ev.currentTarget, person, newRate));
        $('#twAnyway').addEventListener('click', (ev) => {
            ev.currentTarget.disabled = true;
            submitTeamAdd(null, true);
        });
        box.scrollIntoView({ block: 'nearest' });
    }

    async function restoreOldCard(btn, person, newRate) {
        if (btn.disabled) return;
        btn.disabled = true;
        const body = { is_active: true };
        if (newRate) body.hourly_rate = newRate;
        try {
            const back = await api.updateUser(person.id, body);
            closeSheet();
            toast(t('personRestored', { name: back.name }), 'success');
            const reload = loadTeam();
            // Ещё не заходил в приложение — сразу приглашение, как новому.
            if (back.phone && !back.is_manager && back.invite_state !== 'joined') {
                openInviteSheet(back.id, back.name);
            }
            await reload;
        } catch (e) {
            btn.disabled = false;
            const errEl = $('#twError');
            if (!errEl) return;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }

    // anyway — «это другой человек»: добавить, хотя номер как у отключённого.
    async function submitTeamAdd(event, anyway) {
        if (event) event.preventDefault();
        const errEl = $('#twError');
        errEl.hidden = true;
        const name = $('#twName').value.trim();
        if (!name) return;
        const phone = $('#twPhone').value.trim();
        if (phone && phone.replace(/\D/g, '').length < 9) {
            errEl.textContent = t('workerPhoneShort');
            errEl.hidden = false;
            return;
        }
        const rate = rateFromInput($('#twRate').value);
        if (rate === null) {
            errEl.textContent = t('rateBad');
            errEl.hidden = false;
            return;
        }
        const btn = $('#twSubmit');
        if (btn.disabled) return;
        hideOldCard();
        btn.disabled = true;
        // Без ставки — только если руководитель это подтвердил (доска #44).
        if (!rate && !anyway && !(await askConfirm(t('rateAddWithout')))) {
            btn.disabled = false;
            const field = $('#twRate');
            if (field) field.focus();
            return;
        }
        const draft = { name: name, rate: $('#twRate').value, phone: phone,
            lang: $('#twLang').getAttribute('data-value') };
        try {
            const person = await api.createUser({
                name: name,
                phone: phone || null,
                lang: $('#twLang').getAttribute('data-value') || 'ru',
                hourly_rate: rate || '0',
                add_anyway: !!anyway
            });
            closeSheet();
            toast(t('personAdded', { name: name }), 'success');
            const reload = loadTeam(); // и поиск очищен — новый человек виден
            // с телефоном — сразу приглашение: куда отправить (не дожидаясь списка,
            // чтобы шторка не выскочила поверх того, что открыли потом)
            if (phone) openInviteSheet(person.id, name);
            await reload;
        } catch (e) {
            draftKeep('form:person', draft);
            btn.disabled = false;
            if (e.data && e.data.code === 'phone_of_left') {
                offerOldCard(e.data.person, rate);
                return;
            }
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }

    // «Изменить» из карточки человека: имя, ставка, телефон.
    function openUserEdit(s) {
        const hadRate = num(s.rate) ? num(s.rate).toFixed(2) : '';
        const today = todayIso();
        // Ставку ввели сегодня — предлагаем её же дату: опечатку исправляют с того же дня.
        // Она на все дни — дата пустая, и подсказка это говорит (доска #44).
        const forAll = s.rate_today_from === 'all';
        const fromValue = forAll ? '' : (s.rate_today_from || today);
        const sheet = openSheet(
            '<div class="row-line">' +
            '<span class="row-line__name">' + escapeHtml(s.name) + '</span></div>' +
            '<form id="userEditForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerName')) + '</span>' +
            '<input type="text" id="ueName" value="' + escapeHtml(s.name) + '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerRate')) + '</span>' +
            '<input type="text" id="ueRate" inputmode="decimal" autocomplete="off" value="' +
            escapeHtml(num(s.rate) ? String(s.rate) : '') + '"></label>' +
            // Первая ставка действует на все дни — дату спрашиваем только при смене (доска #44)
            (hadRate
                ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('rateFrom')) + '</span>' +
                  '<input type="date" id="ueFrom" value="' + fromValue + '" max="' + today + '">' +
                  '<span class="form-hint">' + escapeHtml((forAll ? t('rateFromAll') + ' ' : '') + t('rateFromHint')) +
                  '</span></label>'
                : '') +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('workerPhone')) + '</span>' +
            '<input type="tel" id="uePhone" value="' + escapeHtml(s.phone || '') + '">' +
            '<span class="form-hint">' + escapeHtml(t('workerPhoneHint')) + '</span></label>' +
            '<p class="form-error" id="ueError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block">' + escapeHtml(t('save')) + '</button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('cancel')) + '</button>' +
            '</form>');
        const fromEl = sheet.querySelector('#ueFrom');
        let dateTouched = false;
        if (fromEl) fromEl.addEventListener('input', () => { dateTouched = true; });
        sheet.querySelector('#userEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const errEl = sheet.querySelector('#ueError');
            const btn = sheet.querySelector('#userEditForm button[type="submit"]');
            errEl.hidden = true;
            const name = sheet.querySelector('#ueName').value.trim();
            if (!name || btn.disabled) { sheet.querySelector('#ueName').focus(); return; }
            const rate = rateFromInput(sheet.querySelector('#ueRate').value);
            if (rate === null || (!rate && hadRate)) {
                errEl.textContent = rate === null ? t('rateBad') : t('rateRequired');
                errEl.hidden = false;
                return;
            }
            const body = {
                name: name,
                phone: sheet.querySelector('#uePhone').value.trim() || null
            };
            // Ставку шлём, только если её или дату поменяли: открытая давно карточка
            // не возвращает ставку, изменённую с другого телефона.
            // Пустая дата не отправляется: сервер сам решает (все дни или с сегодня).
            const from = (fromEl && fromEl.value) || '';
            btn.disabled = true;
            // Цифра та же, а дату трогали — это перенос начала ставки: спрашиваем,
            // чтобы случайное касание поля не поменяло ставку прошлых дней.
            const move = rate === hadRate && dateTouched && !!hadRate && !!from &&
                (await askConfirm(t('rateMoveConfirm', {
                    sum: fmtMoneyShort(rate) + '/' + t('hoursUnit'), date: fmtDateHuman(from)
                })));
            if (rate && (rate !== hadRate || move)) {
                body.hourly_rate = rate;
                if (from) body.rate_from = from;
            }
            try {
                await api.updateUser(s.id, body);
                toast(t('saved'), 'success');
                closeSheet();
                state.users = null; // имя и ставка поменялись — списки перечитаются
                refreshUserSummary();
            } catch (err) {
                btn.disabled = false;
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
    }
    /* ========================================================
     * 16. ЗАКАЗЧИКИ (руководитель): сегмент вкладки «Люди»;
     *     строка тапается -> шторка: имя, заметка, участки (добавить / удалить).
     *     Доска #64: «Добавить поле» — сверху, та же шторка, что в «Назначить работу»;
     *     поля свёрнуты, новые первыми, остальное открывается нажатием на поле.
     * ======================================================== */
    async function loadClients() {
        showScreen('team');
        setTeamTab('clients');
        try {
            state.clients = await api.getClients();
            renderClients();
        } catch (err) {
            setList('clientsList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    function renderClients() {
        const clients = state.clients || [];
        const q = state.clientsQuery || '';
        syncSearch('clientsSearch', clients.length, q);
        if (!clients.length) {
            setList('clientsList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('clientsEmpty')) + '</div></div>');
            return;
        }
        // Искать можно и по названию участка («kiwis» найдёт того, у кого киви)
        const shown = clients.filter((c) => matchesQuery(
            c.name + ' ' + (c.locations || []).map((l) => l.name).join(' '), q));
        if (!shown.length) {
            setList('clientsList', '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>');
            return;
        }
        setList('clientsList', shown.map((c) =>
            '<div class="card card--tap" data-client-id="' + c.id + '" role="button" tabindex="0">' +
            '<div class="row-line client-row"><span class="row-line__name">' + escapeHtml(c.name) + '</span>' +
            '<span class="chev" aria-hidden="true">›</span></div>' +
            '<div class="card-sub"><span' + ((c.locations || []).length ? '' : ' class="muted"') + '>' +
            ((c.locations || []).length
                ? c.locations.map((l) => escapeHtml(l.name)).join(', ')
                : escapeHtml(t('noLocations'))) +
            '</span></div>' +
            '</div>'
        ).join(''));
    }

    // Где поле: свой текст или «место · культура», а без точки — что откроется у работника
    function fieldWhereHtml(l) {
        const text = l.address || autoPlace(l);
        const status = hasPoint(l) ? (text ? '' : t('locHasPoint'))
            : (l.map_url ? t('locHasLink') : t('locNoPoint'));
        return (text ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                '<span>' + escapeHtml(text) + '</span></div>' : '') +
            (status ? '<div class="loc__where">' + (hasPoint(l) ? PIN_ICON : '') +
                '<span>' + escapeHtml(status) + '</span></div>' : '');
    }

    // Что спросить перед удалением поля: из какой работы оно пропадёт и кто туда сегодня едет.
    // Окно Telegram принимает не больше 256 знаков, поэтому длинные названия обрезаются.
    function fieldDeleteAsk(name, use) {
        const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
        const lines = [t('locationDeleteConfirm', { name: cut(name, 40) })];
        const titles = Array.from(new Set(use.jobs));
        if (titles.length) {
            let jobs = titles.slice(0, 2).map((x) => '«' + cut(x, 32) + '»').join(', ');
            if (titles.length > 2) jobs += ' ' + t('locationDeleteMore', { n: titles.length - 2 });
            lines.push(titles.length > 1 ? t('locationDeleteJobs', { jobs: jobs })
                : t('locationDeleteJob', { jobs: jobs }));
        }
        if (use.people_today) lines.push(t('locationDeletePeople', { n: peopleCount(use.people_today) }));
        return lines.join('\n').slice(0, 256);
    }

    // opts: openId — какое поле раскрыть; typed — набранное в карточке, пока была открыта
    // шторка нового поля; addNow — сразу открыть эту шторку (новый заказчик).
    function openClientSheet(clientId, opts) {
        const c = (state.clients || []).find((x) => x.id === clientId);
        if (!c) return;
        const o = opts || {};
        const typed = o.typed || {};
        // Две темы (доска #73): поля — то, за чем сюда ходят, — и сведения о заказчике.
        const fieldsTopic = '<div class="form">' +
            '<button type="button" class="btn btn--outline btn--block" id="ceAddLoc" data-testid="field-add">' +
            escapeHtml(t('fieldAdd')) + '</button>' +
            '<input type="search" class="search-field" id="ceSearch" autocomplete="off" hidden placeholder="' +
            escapeHtml(t('searchPh')) + '">' +
            '<div id="ceLocations"></div>' +
            '<p class="muted" id="ceNothing" hidden>' + escapeHtml(t('searchNothing')) + '</p></div>';
        const aboutTopic = '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientName')) + '</span>' +
            '<input type="text" id="ceName" value="' + escapeHtml('name' in typed ? typed.name : c.name) +
            '" required></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientNotes')) + '</span>' +
            '<textarea id="ceNotes" rows="2">' + escapeHtml('notes' in typed ? typed.notes : c.notes || '') +
            '</textarea></label>' +
            '<button type="submit" class="btn btn--outline btn--block">' + escapeHtml(t('save')) + '</button></div>';
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(c.name) + '</div>' +
            '<form id="clientEditForm" class="form">' +
            '<button type="button" class="btn btn--primary btn--block" id="ceReport" data-testid="client-report-open">' +
            escapeHtml(t('crOpen')) + '</button>' +
            topicHtml({ key: 'client.fields', icon: 'field', title: t('taskLocations'), open: true,
                sum: '<span id="ceFieldsSum"></span>', body: fieldsTopic }) +
            // набранное и не сохранённое не прячем в свёрнутой теме
            topicHtml({ key: 'client.about', icon: 'people', title: t('topicAbout'),
                open: Object.keys(typed).length > 0,
                sum: escapeHtml(c.notes || t('clientAboutSum')), clip: true, body: aboutTopic }) +
            '<p class="form-error" id="ceError" hidden></p>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(t('close')) + '</button>' +
            '</form>');
        const locBox = sheet.querySelector('#ceLocations');
        const search = sheet.querySelector('#ceSearch');
        const errEl = sheet.querySelector('#ceError');
        const fieldOf = (id) => (c.locations || []).find((l) => l.id === id);
        const hideErr = () => {
            sheet.querySelectorAll('#ceError, #ceLocError').forEach((el) => { el.hidden = true; });
        };
        // Свёрнутая тема прятала бы ошибку и неотправленное: «Сохранить» как будто молчит.
        const reveal = (el) => {
            const topic = el.closest('details');
            if (topic) topic.open = true;
        };
        // Ошибка открытого поля — у самого поля: низ длинной карточки не виден.
        const showErr = (msg) => {
            const el = locBox.querySelector('#ceLocError') || errEl;
            reveal(el);
            el.textContent = msg;
            el.hidden = false;
            el.scrollIntoView({ block: 'nearest' });
        };
        // Открыто одно поле; идущая или неотправленная запись раскрывает своё. Возвращаясь из
        // шторки нового поля, неотправленная не заслоняет то, что показать просили.
        const rec = voiceRec && fieldOf(voiceRec.locId) &&
            !(voiceRec.phase === 'held' && 'openId' in o) ? voiceRec.locId : null;
        let openId = rec || o.openId || null;
        // Открыт один редактор: название или пометка одного поля; набранное переживает
        // перерисовку списка.
        let editing = null; // {id, kind: 'name' | 'note', value, was}
        const editingIs = (id, kind) => !!editing && editing.id === id && editing.kind === kind;
        const button = (cls, attr, label) =>
            '<button type="button" class="btn ' + cls + '" ' + attr + '>' + label + '</button>';
        // Место поля (доска #55): точка на карте и пометка, которую видит работник.
        const bodyHtml = (l) => {
            const naming = editingIs(l.id, 'name');
            const noting = editingIs(l.id, 'note');
            return (naming
                ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('nfName')) + '</span>' +
                  '<input type="text" id="ceFieldName" autocomplete="off" value="' + escapeHtml(editing.value) +
                  '"></label>' +
                  button('btn--outline btn--block', 'data-loc-save', escapeHtml(t('locNameSave'))) +
                  button('btn--ghost btn--block', 'data-loc-cancel', escapeHtml(t('cancel')))
                : '') +
                (l.note && !noting ? '<div class="loc__note"><span class="form-label">' +
                    escapeHtml(t('locNoteForWorker')) + '</span>' + escapeHtml(l.note) + '</div>' : '') +
                button('btn--outline btn--block', 'data-loc-map="' + l.id + '"',
                    PIN_ICON + escapeHtml(t('locSetPlace'))) +
                voiceHtml(l) +
                (noting
                    ? '<label class="form-field"><span class="form-label">' + escapeHtml(t('locNoteLabel')) +
                      '</span><textarea id="ceNote" rows="3" maxlength="1000" placeholder="' +
                      escapeHtml(t('locNotePh')) + '">' + escapeHtml(editing.value) + '</textarea></label>' +
                      button('btn--outline btn--block', 'data-loc-save', escapeHtml(t('locNoteSave')))
                    : button('btn--outline btn--block', 'data-loc-edit="' + l.id + '"',
                        escapeHtml(l.note ? t('locNoteEdit') : t('locNoteAdd')))) +
                '<div class="loc__actions">' +
                (naming ? '' : button('btn-small', 'data-loc-rename="' + l.id + '"', escapeHtml(t('locRename')))) +
                button('btn-small', 'data-loc-del="' + l.id + '"', escapeHtml(t('locationDelete'))) +
                '</div><p class="form-error" id="ceLocError" hidden></p>';
        };
        const rowHtml = (l) => {
            const open = openId === l.id;
            return '<div class="loc' + (open ? ' loc--open' : '') + '" data-loc="' + l.id + '">' +
                '<button type="button" class="loc__head" data-loc-open="' + l.id + '" aria-expanded="' + open + '">' +
                '<span class="loc__main"><span class="row-line loc__row">' + escapeHtml(l.name) + '</span>' +
                fieldWhereHtml(l) + '</span><span class="chev" aria-hidden="true">›</span></button>' +
                (open ? bodyHtml(l) : '') + '</div>';
        };
        // Поиск только прячет строки: перерисовка сбила бы плеер и набранное в открытом поле.
        const filterLocs = () => {
            const q = search.value;
            let found = 0;
            search.hidden = (c.locations || []).length <= SEARCH_MIN && !q;
            locBox.querySelectorAll('.loc').forEach((el) => {
                const id = parseInt(el.getAttribute('data-loc'), 10);
                const l = fieldOf(id);
                const match = !!l && matchesQuery(l.name, q);
                if (match) found += 1;
                el.hidden = !match && id !== openId;
            });
            sheet.querySelector('#ceNothing').hidden = !q.trim() || found > 0;
        };
        // Новые сверху: id растёт с каждым полем.
        const renderLocs = () => {
            const locs = (c.locations || []).slice().sort((a, b) => b.id - a.id);
            locBox.innerHTML = locs.length
                ? locs.map(rowHtml).join('')
                : '<p class="screen-message">' + escapeHtml(t('noLocations')) + '</p>';
            sheet.querySelector('#ceFieldsSum').textContent =
                locs.length ? fieldsCount(locs.length) : t('noLocations');
            filterLocs();
        };
        const showOpen = () => {
            const row = locBox.querySelector('.loc--open');
            if (!row) return;
            const at = row.getBoundingClientRect();
            if (at.top < 0 || at.bottom > window.innerHeight) row.scrollIntoView({ block: 'start' });
        };
        search.addEventListener('input', filterLocs);
        search.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); search.blur(); }
        });
        locBox.addEventListener('input', (ev) => {
            if (editing && (ev.target.id === 'ceNote' || ev.target.id === 'ceFieldName')) {
                editing.value = ev.target.value;
                hideErr(); // старая ошибка к набранному не относится
            }
        });
        const reloadLocs = async () => {
            c.locations = await api.request('/clients/' + c.id + '/locations');
            renderLocs();
            renderClients(); // c — объект из state.clients, список под шторкой обновится
        };
        voiceBind({ client: c, box: locBox, reload: reloadLocs });
        renderLocs();
        showOpen();

        let saving = null; // идущее сохранение названия или пометки: второе касание ждёт его
        // true — сохранено (или сохранять нечего), false — ошибка
        const saveLoc = () => {
            if (saving) return saving;
            if (!editing) return Promise.resolve(true);
            hideErr();
            const id = editing.id;
            const naming = editing.kind === 'name';
            const value = editing.value.trim();
            // не меняли — не отправляем: чужую новую правку прежним не затираем
            if (editing.value === editing.was || (naming && value === editing.was)) {
                editing = null;
                renderLocs();
                return Promise.resolve(true);
            }
            const box = locBox.querySelector(naming ? '#ceFieldName' : '#ceNote');
            const taken = naming && (c.locations || []).some((l) => l.id !== id && sameName(l.name, value));
            if (naming && (!value || taken)) {
                showErr(value ? t('locNameTaken') : t('nfNeedName'));
                if (box) box.focus();
                return Promise.resolve(false);
            }
            const btn = locBox.querySelector('[data-loc-save]');
            // пока идёт запрос, не печатают: после ответа редактор закроется
            const cancel = locBox.querySelector('[data-loc-cancel]');
            const lock = (busy) => {
                if (btn) btn.disabled = busy;
                if (cancel) cancel.disabled = busy;
                if (box) box.readOnly = busy;
            };
            lock(true);
            const run = (async () => {
                try {
                    await api.updateLocation(c.id, id, naming ? { name: value } : { note: value || null });
                    if (editing && editing.id === id) editing = null;
                    toast(t('clientSaved'), 'success');
                    await reloadLocs();
                    return true;
                } catch (err) {
                    lock(false);
                    showErr(err.message);
                    return false;
                }
            })();
            saving = run;
            run.then(() => { if (saving === run) saving = null; });
            return run;
        };
        const startEdit = async (id, kind) => {
            // набранное в другом редакторе сначала сохраняется
            if (!(await saveLoc())) return;
            const l = fieldOf(id);
            if (!l) return;
            const was = (kind === 'name' ? l.name : l.note) || '';
            editing = { id: l.id, kind: kind, value: was, was: was };
            hideErr();
            renderLocs();
            const box = locBox.querySelector(kind === 'name' ? '#ceFieldName' : '#ceNote');
            if (box) box.focus();
        };
        // Идущую запись не прячем и не бросаем. Первая сохраняется; запись взамен прежней
        // останавливается и ждёт в открытом поле — прежнее голосовое не заменяется без
        // «Сохранить» (задели соседнюю строку), и неотправленную сама не отправляем.
        const finishRecording = () => {
            const r = voiceRec;
            if (!r || r.phase === 'held') return Promise.resolve(true);
            const l = fieldOf(r.locId);
            if (r.phase === 'recording' && l && l.voice) { voiceHold(r); return Promise.resolve(false); }
            return voiceFinish();
        };

        let switching = false;
        const toggleField = async (id) => {
            if (switching) return;
            switching = true;
            try {
                if (!(await saveLoc()) || !(await finishRecording())) return;
                openId = openId === id ? null : id;
                hideErr();
                renderLocs();
                showOpen();
            } finally {
                switching = false;
            }
        };

        // набранное в карточке и не сохранённое — вернуть, когда вернёмся сюда
        const typedCard = () => {
            const keep = {};
            const name = sheet.querySelector('#ceName').value;
            const notes = sheet.querySelector('#ceNotes').value;
            if (name !== c.name) keep.name = name;
            if (notes !== (c.notes || '')) keep.notes = notes;
            return keep;
        };

        sheet.querySelector('#ceReport').addEventListener('click', async () => {
            hideErr();
            if (!(await saveLoc()) || !(await finishRecording()) || !sheet.isConnected) return;
            const keep = typedCard();
            const was = openId;
            openClientReport(c, {
                back: () => {
                    if (state.view !== 'team' || state.teamTab !== 'clients') return;
                    openClientSheet(c.id, { typed: keep, openId: was });
                },
            });
        });

        const addField = async () => {
            hideErr();
            if (!(await saveLoc()) || !(await finishRecording()) || !sheet.isConnected) return;
            const keep = typedCard();
            const was = openId;
            openFieldNew({
                client: c,
                // шторку нового поля закрыли: назад в эту карточку
                done: (made, taken) => {
                    if (state.view !== 'team' || state.teamTab !== 'clients') return;
                    renderClients();
                    openClientSheet(c.id, { typed: keep, openId: taken || (made ? null : was) });
                },
            });
        };
        sheet.querySelector('#ceAddLoc').addEventListener('click', addField);

        let deletingId = null; // двойное касание; удаление другого поля не держит
        const removeField = async (id, btn) => {
            if (deletingId === id) return;
            deletingId = id;
            btn.disabled = true;
            hideErr();
            try {
                const use = await api.locationUse(c.id, id);
                const loc = fieldOf(id);
                // пока спрашивали сервер, открыли другое поле — вопрос уже не к месту
                if (!sheet.isConnected || openId !== id || !loc ||
                    !(await askConfirm(fieldDeleteAsk(loc.name, use)))) return;
                await api.deleteLocation(c.id, id, use.seen);
                if (voiceRec && voiceRec.locId === id) voiceCancel();
                if (editing && editing.id === id) editing = null;
                if (openId === id) openId = null;
                toast(t('locationDeleted'), 'success');
                await reloadLocs();
            } catch (err) {
                // отказ — у того поля, которое удаляли, а не под соседним
                if (openId === id) showErr(err.message);
                else toast(err.message, 'error');
            } finally {
                if (deletingId === id) deletingId = null;
                btn.disabled = false;
            }
        };

        locBox.addEventListener('click', async (ev) => {
            const num = (el, attr) => parseInt(el.getAttribute(attr), 10);
            const head = ev.target.closest('[data-loc-open]');
            if (head) { toggleField(num(head, 'data-loc-open')); return; }
            if (ev.target.closest('[data-loc-save]')) { saveLoc(); return; }
            if (ev.target.closest('[data-loc-cancel]')) {
                if (saving) return; // название уже уходит на сервер: отменять поздно
                editing = null;
                hideErr();
                renderLocs();
                return;
            }
            const place = ev.target.closest('[data-loc-map]');
            if (place) {
                if (!(await saveLoc()) || !(await voiceFinish())) return;
                const l = fieldOf(num(place, 'data-loc-map'));
                // после сохранения на карте список под шторкой перечитывается
                if (l && sheet.isConnected) {
                    openFieldMap(c, l, () => { reloadLocs().catch((err) => showErr(err.message)); });
                }
                return;
            }
            const edit = ev.target.closest('[data-loc-edit]');
            if (edit) { startEdit(num(edit, 'data-loc-edit'), 'note'); return; }
            const rename = ev.target.closest('[data-loc-rename]');
            if (rename) { startEdit(num(rename, 'data-loc-rename'), 'name'); return; }
            const del = ev.target.closest('[data-loc-del]');
            if (del) removeField(num(del, 'data-loc-del'), del);
        });
        // Enter в названии поля сохраняет название, а не всю форму
        locBox.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' && ev.target.id === 'ceFieldName') { ev.preventDefault(); saveLoc(); }
        });

        sheet.querySelector('#clientEditForm').addEventListener('submit', async (ev) => {
            ev.preventDefault();
            hideErr();
            const name = sheet.querySelector('#ceName').value.trim();
            if (!name) { sheet.querySelector('#ceName').focus(); return; }
            // набранное название поля или пометка: «Сохранить» внизу их не теряет
            // и с голосовым: идущая запись сначала сохраняется
            if (!(await saveLoc()) || !(await voiceFinish())) { reveal(locBox); return; }
            try {
                const changed = { name: name, notes: sheet.querySelector('#ceNotes').value.trim() || null };
                await api.updateClient(c.id, changed);
                toast(t('clientSaved'), 'success');
                // пока отправлялось голосовое, эту карточку могли закрыть и открыть другую
                if (!sheet.isConnected) {
                    (state.clients || []).filter((x) => x.id === c.id).forEach((x) => Object.assign(x, changed));
                    renderClients();
                    return;
                }
                closeSheet();
                loadClients();
            } catch (err) {
                errEl.textContent = err.message;
                errEl.hidden = false;
            }
        });
        if (o.addNow) addField();
    }

    // «Добавить заказчика»: имя и заметка; потом сразу новое поле (под ним — карточка заказчика).
    function openClientAdd() {
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('clientsAdd')) + '</div>' +
            '<form id="clientAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientName')) + '</span>' +
            '<input type="text" id="clName" required autocomplete="off"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('clientNotes')) + '</span>' +
            '<textarea id="clNotes" rows="2"></textarea></label>' +
            '<p class="form-error" id="clError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block" id="clSubmit">' +
            escapeHtml(t('clientAddNext')) + '</button>' + sheetExitHtml() +
            '</form>');
        sheet.querySelector('#clientAddForm').addEventListener('submit', submitClientAdd);
        const draft = draftOf('form:client');
        if (draft) {
            sheet.querySelector('#clName').value = draft.name;
            sheet.querySelector('#clNotes').value = draft.notes;
        }
        const name = sheet.querySelector('#clName');
        if (name) name.focus();
    }

    async function submitClientAdd(event) {
        event.preventDefault();
        const errEl = $('#clError');
        errEl.hidden = true;
        const name = $('#clName').value.trim();
        if (!name) return;
        const btn = $('#clSubmit');
        btn.disabled = true;
        const draft = { name: name, notes: $('#clNotes').value };
        try {
            const created = await api.createClient({
                name: name,
                notes: $('#clNotes').value.trim() || null
            });
            closeSheet();
            toast(t('clientAdded'), 'success');
            state.clientsQuery = ''; // новый заказчик не спрятан старым поиском
            await loadClients();
            openClientSheet(created.id, { addNow: true });
        } catch (e) {
            draftKeep('form:client', draft);
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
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
    /* ========================================================
     * 16b. ГОЛОС (доска #78): микрофон в нижней панели (#navMic), руководитель спрашивает или говорит, что сделать.
     *      Сервер отвечает словами и строками из данных (доска #81), вопросом «кто это?» или списком
     *      того, что изменится; пишется только после «Да, записать» — теми же запросами, что у
     *      ручного ввода. Кнопки нет, пока на сервере не настроено.
     * ======================================================== */
    const CMD_MAX_S = 30;     // то же в app/services/speech.py
    const CMD_RATE = 16000;
    const CMD_WAIT_MS = 120000; // распознать (до 50 с) и понять (до 65 с): сервер сдаётся раньше телефона
    const CMD_FEW = 7;        // столько вариантов видно сразу, без «Найти…»
    const CMD_BARS = 21;      // столбиков в волне
    // Открытое окно: {phase, box, rec, wav, plan, answers, skip, ...}. Новая фраза — новый объект,
    // поэтому ответ на прежнюю её не заменит.
    let cmd = null;
    // Незаконченная запись: ключи отправки переживают закрытое окно и приложение, иначе
    // повторённая фраза записала бы деньги второй раз.
    const CMD_KEY = 'tc_cmd';  // {ключ фразы: {uid, at, plan, made}} — у каждой фразы своя запись
    let cmdMem = null;         // localStorage недоступен — помним, пока открыто приложение
    let cmdSending = false;    // запись идёт (окно могли закрыть)

    // Открыто окно голоса. Поздний ответ на прежнее нажатие его не закрывает и не заслоняет.
    function cmdOnTop() { return !!(cmd && cmd.box && cmd.box.isConnected); }

    function cmdStored() { return cmdMem || storeLoad(CMD_KEY, {}); }
    function cmdStore(all) { cmdMem = storeSave(CMD_KEY, all) ? null : all; }
    function cmdKeep(c) {
        const all = cmdStored();
        c.at = c.at || Date.now();
        all[c.plan.key] = { uid: state.user.id, at: c.at, plan: c.plan, made: c.made };
        cmdStore(all);
    }
    function cmdForget(c) {
        const all = cmdStored();
        delete all[c.plan.key];
        cmdStore(all);
    }
    // Самая старая незаконченная запись этого руководителя.
    function cmdLeft() {
        const all = cmdStored();
        return Object.keys(all).map((k) => all[k]).filter((x) => x && x.plan && state.user && x.uid === state.user.id)
            .sort((a, b) => a.at - b.at)[0] || null;
    }
    function cmdUnsent(plan) {
        return plan.steps.some((s) => s.calls.some((x) => x.state !== 'done' && x.state !== 'failed'));
    }

    // При запуске: сказанное в прошлый раз записалось не всё.
    function cmdOffer() {
        if (cmdLeft() && !$('#sheetRoot').innerHTML) cmdOpen();
    }

    // Один раз за запуск: есть ли голос. Нет ответа — просто нет кнопки.
    async function cmdLoad() {
        if (state.commandOn !== undefined) return;
        state.commandOn = false;
        try {
            state.commandOn = (await api.request('/command', { quiet: true })).on;
        } catch (err) { state.commandOn = undefined; return; }
        renderNav();
    }

    function cmdBtn(cls, act, text, more) {
        return '<button type="button" class="btn btn--block btn--big ' + cls + '" data-cmd="' + act +
            '" data-testid="cmd-' + act + '"' + (more || '') + '>' + escapeHtml(text) + '</button>';
    }

    function cmdHeardHtml(c) {
        return '<div class="cmd-heard"><p class="muted" data-testid="cmd-heard">' +
            escapeHtml(t('cmdHeard', { text: c.plan.text })) + '</p>' +
            '<button type="button" class="btn btn-small" data-cmd="edit" data-testid="cmd-edit">' +
            escapeHtml(t('cmdEdit')) + '</button></div>';
    }

    /* --- Окно --- */
    function cmdOpen() {
        if (cmdSending) { toast(t('cmdWriting')); return; }
        if (cmd) cmdClosed(cmd); // «сказать ещё раз»: прежнюю фразу больше не ждём
        const left = cmdLeft();
        const c = cmd = left ? { phase: 'written', plan: left.plan, made: left.made, at: left.at,
            lost: cmdUnsent(left.plan), past: true }
            : { phase: 'asking', answers: {}, skip: [] };
        const sheet = openSheet('<div data-testid="cmd-sheet" data-cmd-box></div>', () => cmdClosed(c));
        const box = c.box = sheet.querySelector('[data-cmd-box]');
        const here = () => cmd && cmd.box === box;
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-cmd], [data-cmd-pick]');
            if (b && here()) cmdClick(cmd, b);
        });
        sheet.addEventListener('input', (ev) => {
            if (here() && ev.target.matches('[data-cmd-find]')) cmdFind(cmd, ev.target.value);
        });
        // «Готово» на клавиатуре телефона
        sheet.addEventListener('submit', (ev) => {
            ev.preventDefault();
            if (here()) { if (cmd.phase === 'edit') cmdText(cmd); else cmdAnswer(cmd); }
        });
        if (!left) { cmdRecord(c); return; }
        cmdRender(c);
        if (!c.lost) cmdForget(c); // отказы показаны, дописывать нечего
    }

    // Окно закрыли: микрофон отпускаем, неподтверждённое не пишем. Начатая запись доходит до конца.
    function cmdClosed(c) {
        cmdMicOff(c);
        c.closed = true;
        if (cmd === c) cmd = null;
        if (c.phase === 'written') cmdRefresh(); // под окном ещё прежние данные
    }

    function cmdLive(c) { return cmd === c && !c.closed; }

    function cmdRender(c) {
        if (!cmdLive(c)) return;
        const html = { asking: cmdListenHtml, recording: cmdListenHtml, thinking: cmdThinkHtml, ask: cmdAskHtml,
            check: cmdCheckHtml, writing: cmdCheckHtml, written: cmdCheckHtml, nothing: cmdCheckHtml,
            answer: cmdAnswerHtml, unclear: cmdFailHtml, failed: cmdFailHtml, edit: cmdEditHtml }[c.phase];
        c.box.innerHTML = html(c);
        const input = c.box.querySelector('[data-cmd-focus]');
        if (input) input.focus();
        const sheet = c.box.closest('.sheet');
        if (sheet && c.phase !== 'writing') sheet.scrollTop = 0;
    }

    function cmdListenHtml(c) {
        const on = c.phase === 'recording';
        return '<h3 class="sheet__title">' + escapeHtml(on ? t('cmdSpeak') : t('cmdMicWait')) + '</h3>' +
            '<p class="cmd-time' + (on ? ' is-on' : '') + '" data-cmd-time data-testid="cmd-time">' + voiceClock(0) + '</p>' +
            '<div class="cmd-wave" data-cmd-wave aria-hidden="true">' + '<i></i>'.repeat(CMD_BARS) + '</div>' +
            '<p class="muted">' + escapeHtml(t('cmdExamples')) + '</p><ul class="cmd-examples">' +
            [t('cmdExample1'), t('cmdExample2'), t('cmdExample3')].map((x) => '<li>' + escapeHtml(x) + '</li>').join('') +
            '</ul><div class="sheet__actions">' +
            cmdBtn('btn--primary', 'stop', t('cmdReady'), on ? '' : ' disabled') +
            cmdBtn('btn--outline', 'edit', t('cmdType')) + '</div>' + sheetExitHtml();
    }

    function cmdThinkHtml() {
        return '<h3 class="sheet__title" role="status">' + escapeHtml(t('cmdThinking')) + '</h3>' +
            '<div class="cmd-think"><span class="spinner"></span></div>' + sheetExitHtml();
    }

    function cmdFailHtml(c) {
        const unclear = c.phase === 'unclear';
        return '<h3 class="sheet__title">' + escapeHtml(unclear ? t('cmdUnclear') : t('cmdFailed')) + '</h3>' +
            (unclear ? cmdHeardHtml(c) : '<p data-testid="cmd-error">' + escapeHtml(c.error) + '</p>') +
            '<div class="sheet__actions">' +
            (c.again ? cmdBtn('btn--primary', 'retry', t('retry')) : '') +
            cmdBtn(c.again ? 'btn--outline' : 'btn--primary', 'speak', t('cmdAgain')) +
            (unclear ? '' : cmdBtn('btn--outline', 'edit', t('cmdType'))) + '</div>' + sheetExitHtml('close');
    }

    function cmdEditHtml(c) {
        return '<form class="form" data-cmd-form><h3 class="sheet__title">' + escapeHtml(t('cmdEditTitle')) + '</h3>' +
            '<textarea rows="4" maxlength="1000" data-cmd-value data-cmd-focus data-testid="cmd-text">' +
            escapeHtml(c.typed || (c.plan ? c.plan.text : '')) + '</textarea><div class="sheet__actions">' +
            cmdBtn('btn--primary', 'text', t('cmdReady')) + '</div></form>' + sheetExitHtml();
    }

    /* --- Ответ на вопрос (доска #81) --- */
    // Словами ответила модель; строки под ответом — прямо из данных приложения.
    function cmdSaidHtml(a) {
        if (!a) return '';
        const from = a.table;
        return '<p class="cmd-answer" role="status" data-testid="cmd-answer">' + escapeHtml(a.text) + '</p>' +
            (from ? '<div class="cmd-step" data-testid="cmd-from">' +
                (from.head ? '<p class="cmd-note">' + escapeHtml(from.head) + '</p>' : '') +
                from.rows.map(cmdRowHtml).join('') +
                (from.more ? '<p class="cmd-note">' + escapeHtml(from.more) + '</p>' : '') + '</div>' : '');
    }

    function cmdAnswerHtml(c) {
        const go = c.plan.open;
        return cmdHeardHtml(c) + cmdSaidHtml(c.plan.answer) + '<div class="sheet__actions">' +
            (go ? cmdBtn('btn--primary', 'go', t('cmdGo', { what: cmdGoName(go) })) : '') +
            cmdBtn(go ? 'btn--outline' : 'btn--primary', 'speak', t('cmdAskMore')) + '</div>' + sheetExitHtml('close');
    }

    function cmdGoName(o) {
        switch (o.screen) {
            case 'today': return t('todayTitle');
            case 'day': return fmtDay(o.day);
            case 'jobs': return t('navTasks');
            case 'money': return t('navMoney');
            case 'people': return t('teamTabPeople');
            case 'invite': return t('cmdGo.invite', { name: o.name });
            case 'clients': return t('clientsTitle');
            case 'client_report': return t('cmdGo.client_report', { name: o.name });
            case 'inventory': return t('teamTabInventory');
            case 'payments': return t('givenTitle') + (o.name ? ', ' + o.name : '');
            case 'reports': return t('reportsTitle');
            case 'changes': return t('tabChanges');
            default: return o.name; // человек, работа, заказчик, вещь
        }
    }

    // Экран под ответом: те же входы, что у кнопок приложения.
    async function cmdGo(o) {
        closeSheet(true);
        // Пока экран читался, ушли на другой — окно поверх него не открываем.
        const over = (view, open) => { if (state.view === view && !$('#sheetRoot').innerHTML) open(); };
        switch (o.screen) {
            case 'today': return loadManagerDash();
            case 'day':
                await loadManagerDash();
                return state.view === 'manager-dash' && state.day ? dayRun(() => openDayOn(o.day)) : null;
            case 'jobs': state.tasksSeg = 'active'; return loadTasks();
            case 'job': return openMatrix(o.id);
            case 'money':
                state.payQuery = '';
                state.payPlace = null;
                state.payMonth = null;
                state.payWeek = o.day || null;
                return loadMoney();
            case 'person': return openUserSummary(o.id, o.day);
            case 'people': return loadTeam('people');
            case 'invite':
                await loadTeam('people');
                return over('team', () => openInviteSheet(o.id, o.name));
            case 'clients': return loadTeam('clients');
            case 'client':
                await loadClients();
                return over('team', () => openClientSheet(o.id));
            case 'client_report': return openClientReport({ id: o.id, name: o.name }, { start: o.day, end: o.until });
            case 'inventory': return loadTeam('inventory');
            case 'item':
                await loadInventory();
                return over('team', () => openItemSheet(o.id));
            case 'payments': return openGivenSheet(o.id, o.name);
            case 'reports': return loadReports();
            case 'changes': return loadReports('changes');
            default: return null;
        }
    }

    /* --- Вопрос: имя или число не ясны --- */
    function cmdOptionHtml(c, q, o) {
        const on = c.picked && c.picked.indexOf(o.id) !== -1;
        const many = q.kind === 'many';
        return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" data-cmd-pick="' +
            escapeHtml(String(o.id)) + '" data-testid="cmd-option"' +
            (many ? ' role="checkbox" aria-checked="' + !!on + '"' : '') + '>' +
            (many ? '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' : '') +
            (q.of === 'job' ? jobMark(o.label) : '') +
            '<span class="day-row__who"><b>' + escapeHtml(o.label) + '</b>' +
            (o.sub ? '<span>' + escapeHtml(o.sub) + '</span>' : '') + '</span></button>';
    }

    // Похожие — сразу; остальные ниже, длинный список — с «Найти…».
    function cmdOptionsHtml(c, q, query) {
        const fits = q.options.filter((o) => matchesQuery(o.label + ' ' + o.sub, query));
        const list = (rows) => (rows.length ? '<div class="day-checks">' +
            rows.map((o) => cmdOptionHtml(c, q, o)).join('') + '</div>' : '');
        if (query || !q.likely) return list(fits) || '<p class="muted">' + escapeHtml(t('cmdNoOne')) + '</p>';
        const rest = q.options.slice(q.likely);
        return list(q.options.slice(0, q.likely)) + (rest.length
            ? '<h4 class="sheet__h3">' + escapeHtml(t('cmdOthers')) + '</h4>' + list(rest) : '');
    }

    function cmdAskHtml(c) {
        const q = c.plan.questions[0];
        const options = q.options || [];
        const pick = q.kind === 'one' || q.kind === 'many';
        let h = cmdHeardHtml(c) + '<h3 class="sheet__title" data-testid="cmd-question">' + escapeHtml(q.text) + '</h3>' +
            (q.about ? '<p><b>' + escapeHtml(q.about) + '</b></p>' : '');
        if (pick) {
            h += (options.length > CMD_FEW ? '<input type="search" class="search-field" data-cmd-find placeholder="' +
                escapeHtml(t('cmdFind')) + '" data-testid="cmd-find">' : '') +
                '<div data-cmd-options>' + cmdOptionsHtml(c, q, '') + '</div>';
        } else {
            h += '<form class="form" data-cmd-form><div class="cmd-value"><input type="' +
                (q.kind === 'phone' ? 'tel' : 'text') + '"' + (q.kind === 'number' ? ' inputmode="' +
                (q.whole ? 'numeric' : 'decimal') + '"' : '') + ' value="' + escapeHtml(q.value || '') +
                '" autocomplete="off" aria-label="' + escapeHtml(q.text) +
                '" data-cmd-value data-cmd-focus data-testid="cmd-value">' +
                (q.unit ? '<span>' + escapeHtml(q.unit) + '</span>' : '') + '</div>' +
                (options.length ? '<div class="chip-row">' + options.map((o) => '<button type="button" class="chip" data-cmd-pick="' +
                    escapeHtml(o.id) + '">' + escapeHtml(o.label) + '</button>').join('') + '</div>' : '') +
                (c.bad ? '<p class="form-error" data-testid="cmd-bad">' + escapeHtml(t('cmdBadValue')) + '</p>' : '') + '</form>';
        }
        h += '<div class="sheet__actions">' +
            (q.kind === 'one' ? '' : cmdBtn('btn--primary', 'answer', t('cmdReady'),
                q.kind === 'many' && !(c.picked || []).length ? ' disabled' : '')) +
            (c.plan.draft.commands.length - c.skip.filter(Number.isInteger).length > 1 ? cmdBtn('btn--outline', 'skip', t('cmdSkip')) : '') +
            cmdBtn('btn--outline', 'speak', t('cmdAgain')) + '</div>';
        return h + sheetExitHtml();
    }

    function cmdFind(c, query) {
        c.box.querySelector('[data-cmd-options]').innerHTML = cmdOptionsHtml(c, c.plan.questions[0], query.trim());
    }

    /* --- «Записать?»: что изменится --- */
    function cmdRowHtml(r) {
        return '<div class="cmd-row' + (r.off ? ' is-off' : '') + '"><div class="cmd-row__name">' + escapeHtml(r.name) + '</div>' +
            (r.value || r.was ? '<div class="cmd-row__value' + (r.big && !r.off ? ' is-big' : '') + '">' +
                (r.was ? '<span class="cmd-was">' + escapeHtml(t('cmdWas', { v: r.was })) + '</span> ' : '') +
                escapeHtml(r.value) + '</div>' : '') +
            (r.note ? '<div class="cmd-row__note">' + escapeHtml(r.note) + '</div>' : '') + '</div>';
    }

    // Что с шагом стало: по каждому запросу, с именами — часть людей могла не записаться.
    function cmdStateHtml(c, s) {
        if (!s.calls.length || !(c.phase === 'writing' || c.phase === 'written')) return '';
        const line = (text, warn) => '<p class="cmd-state' + (warn ? ' warn-text' : '') +
            '" data-testid="cmd-state">' + escapeHtml(text) + '</p>';
        const names = (rows) => rows.map((x) => x.who).filter(Boolean).join(', ');
        const done = s.calls.filter((x) => x.state === 'done');
        const failed = s.calls.filter((x) => x.state === 'failed');
        const rest = s.calls.filter((x) => x.state !== 'done' && x.state !== 'failed');
        const kept = [].concat(...s.calls.map((x) => x.kept || []));
        if (c.phase === 'writing' && rest.length) return line(t('cmdStepNow'));
        return (done.length && (!kept.length || done.length > 1) ? line(done.length === s.calls.length || !names(done)
            ? t('cmdStepDone') : t('cmdStepDoneWho', { names: names(done) })) : '') +
            (kept.length ? line(t('cmdKept', { names: kept.join(', ') }), true) : '') +
            failed.map((x) => line(x.who ? t('cmdStepFailedWho', { name: x.who, why: x.error })
                : t('cmdStepFailed', { why: x.error }), true)).join('') +
            rest.map((x) => line((x.who ? x.who + ': ' : '') + (x.state === 'sent' ? t('cmdStepLost') : t('cmdStepLater')), true)).join('');
    }

    // Та же работа и то же дело, что в шаге выше («всем по восемь, Тарас не вышел»): одна карточка.
    function cmdSameCard(a, b) {
        return !!a && !!a.job && !a.stop && !b.stop && a.type === b.type && a.job === b.job && a.sub === b.sub &&
            a.notes[0] === b.notes[0]; // первая пометка — день
    }

    function cmdStepHtml(c, s, i) {
        // Убрать можно, пока ничего не записано и осталось что-то ещё.
        const drop = c.phase === 'check' && c.plan.steps.length > 1
            ? '<button type="button" class="btn btn-small" data-cmd="drop" data-step="' + escapeHtml(String(s.cmd)) + '" data-testid="cmd-drop">' +
                escapeHtml(t('cmdDrop')) + '</button>' : '';
        const where = s.job ? '<p class="with-mark">' + jobMark(s.job) + '<span><b>' + escapeHtml(s.job) + '</b>' +
            (s.sub ? '<br>' + escapeHtml(s.sub) : '') + '</span></p>'
            : s.sub ? '<p><b>' + escapeHtml(s.sub) + '</b></p>' : '';
        const steps = c.plan.steps;
        const more = cmdSameCard(steps[i - 1], s);
        const next = !!steps[i + 1] && cmdSameCard(s, steps[i + 1]);
        if (more || next) {
            // «Убрать» под своими людьми, а не в заголовке: там оно значило бы всю карточку.
            // День у общей карточки один раз, внизу.
            return '<div class="cmd-step' + (more ? ' cmd-step--more' : '') + '" data-testid="cmd-step" data-type="' +
                escapeHtml(s.type) + '">' + (more ? '' : '<h4>' + escapeHtml(s.title) + '</h4>' + where) +
                s.rows.map(cmdRowHtml).join('') + '<div class="cmd-step__foot"><div>' +
                (next ? s.notes.slice(1) : s.notes).map((n) => '<p class="cmd-note">' + escapeHtml(n) + '</p>').join('') +
                '</div>' + drop + '</div>' + cmdStateHtml(c, s) + '</div>';
        }
        // Удаление видно сразу: красным, крупно, что исчезнет, и что вернуть нельзя.
        return '<div class="cmd-step' + (s.gone ? ' cmd-step--gone' : '') + '" data-testid="cmd-step" data-type="' +
            escapeHtml(s.type) + '"><div class="cmd-step__head"><h4>' + escapeHtml(s.title) + '</h4>' + drop + '</div>' + where +
            (s.gone ? '<p class="cmd-gone" data-testid="cmd-gone">' + escapeHtml(t('cmdGone')) + '</p>' : '') +
            (s.stop ? '<p class="warn-text" data-testid="cmd-wont">' + escapeHtml(t('cmdWontWrite', { why: s.stop })) + '</p>' : '') +
            s.rows.map(cmdRowHtml).join('') +
            s.notes.map((n) => '<p class="cmd-note">' + escapeHtml(n) + '</p>').join('') + cmdStateHtml(c, s) + '</div>';
    }

    function cmdCheckHtml(c) {
        const real = c.plan.steps.filter((s) => s.calls.length);
        const gone = real.filter((s) => s.gone).length;
        const only = !!gone && gone === real.length; // в этой фразе только удаление
        const title = { check: only ? t('cmdDelete') : t('cmdCheck'), nothing: t('cmdNothing'), writing: t('cmdWriting'), written: c.past ? t('cmdPast') : t('cmdPartly') }[c.phase];
        let buttons = '';
        if (c.phase === 'check') {
            buttons = cmdBtn(gone ? 'btn--danger' : 'btn--primary', 'yes',
                only ? t('cmdYesDelete') : gone ? t('cmdYesBoth') : t('cmdYes')) + cmdBtn('btn--outline', 'speak', t('cmdNo'));
        } else if (c.phase === 'nothing') {
            buttons = cmdBtn('btn--primary', 'speak', t('cmdAgain'));
        } else if (c.phase === 'written') {
            buttons = c.lost ? cmdBtn('btn--primary', 'yes', t('cmdFinish')) + cmdBtn('btn--outline', 'forget', t('cmdForget')) : '';
        }
        return (c.phase === 'check' || c.phase === 'nothing' ? cmdHeardHtml(c) + cmdSaidHtml(c.plan.answer) : '') +
            '<h3 class="sheet__title" data-testid="cmd-title">' + escapeHtml(title) + '</h3>' +
            (c.phase === 'written' && c.lost ? '<p class="muted">' + escapeHtml((c.past ? t('cmdPastAt', { when: new Date(c.at).toLocaleString(state.lang,
                { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) + ' ' : '') + t('cmdLostHint')) + '</p>' : '') +
            ((c.phase === 'check' || c.phase === 'nothing') && c.plan.warn ? '<p class="form-error" data-testid="cmd-warn">' + escapeHtml(c.plan.warn) + '</p>' : '') +
            c.plan.steps.map((s, i) => cmdStepHtml(c, s, i)).join('') +
            '<div class="sheet__actions">' + buttons + '</div>' +
            sheetExitHtml(c.phase === 'check' ? 'cancel' : 'close');
    }

    /* --- Нажатия --- */
    function cmdClick(c, b) {
        const act = b.getAttribute('data-cmd');
        if (b.hasAttribute('data-cmd-pick')) cmdPick(c, b);
        else if (act === 'stop') cmdStop(c);
        else if (act === 'speak') cmdOpen();
        else if (act === 'edit') { cmdMicOff(c); c.phase = 'edit'; cmdRender(c); }
        else if (act === 'text') cmdText(c);
        else if (act === 'retry') c.again();
        else if (act === 'answer') cmdAnswer(c);
        else if (act === 'skip') cmdRecheck(c, null, c.plan.questions[0].cmd);
        else if (act === 'drop') {
            const what = b.getAttribute('data-step'); // «0» — команда, «0.7» — одна из её работ
            cmdRecheck(c, null, /^\d+$/.test(what) ? parseInt(what, 10) : what);
        }
        else if (act === 'yes') cmdWrite(c);
        else if (act === 'go') cmdGo(c.plan.open);
        else if (act === 'forget') { cmdForget(c); closeSheet(true); }
    }

    function cmdPick(c, b) {
        const q = c.plan.questions[0];
        const o = q.options.find((x) => String(x.id) === b.getAttribute('data-cmd-pick'));
        if (c.plan.resend) { cmdMeant(c, q.of, o.id); return; }
        if (q.kind !== 'many') { cmdRecheck(c, o.id); return; }
        c.picked = c.picked || [];
        const at = c.picked.indexOf(o.id);
        if (at === -1) c.picked.push(o.id); else c.picked.splice(at, 1);
        b.outerHTML = cmdOptionHtml(c, q, o);
        c.box.querySelector('[data-cmd="answer"]').disabled = !c.picked.length;
    }

    function cmdAnswer(c) {
        const q = c.plan.questions[0];
        if (q.kind === 'many') { cmdRecheck(c, c.picked); return; }
        const value = c.box.querySelector('[data-cmd-value]').value.trim();
        if (value) cmdRecheck(c, value);
    }

    function cmdText(c) {
        const text = c.box.querySelector('[data-cmd-value]').value.trim();
        if (text) cmdParse(c, text, []);
    }

    // Вопрос был о тёзках: отвечает на него модель, поэтому фраза уходит снова, уже с тем, кого выбрали.
    function cmdMeant(c, kind, id) {
        cmdParse(c, c.plan.text, (c.meant || []).concat({ kind: kind, id: id }));
    }

    function cmdParse(c, text, meant) {
        const next = cmd = { phase: 'thinking', answers: {}, skip: [], box: c.box, plan: c.plan, typed: text, meant: meant };
        state._sheetClose = () => cmdClosed(next);
        cmdAsk(next, () => api.request('/command/parse',
            { method: 'POST', body: { text: text, meant: meant }, quiet: true, timeout: CMD_WAIT_MS }));
    }

    /* --- Запросы: понять фразу, проверить ответ --- */
    async function cmdAsk(c, send) {
        c.phase = 'thinking';
        c.again = null;
        cmdRender(c);
        try {
            const plan = await send();
            if (cmdLive(c)) cmdShow(c, plan);
        } catch (err) {
            if (!cmdLive(c)) return;
            c.phase = 'failed';
            c.error = err.message;
            // Не дошло или сервер занят — та же фраза ещё раз; плохую запись повторять нечего.
            c.again = !err.status || err.status >= 500 ? () => cmdAsk(c, send) : null;
            cmdRender(c);
        }
    }

    function cmdShow(c, plan) {
        // Объявление (доска #82): дальше окно «Написать людям», отправляет только его кнопка.
        if (plan.status === 'announce') { openAnnounce(plan.announce); return; }
        c.plan = plan;
        c.typed = '';
        c.picked = null;
        c.phase = plan.status;
        cmdRender(c);
    }

    // answer — ответ на первый вопрос; drop — номер команды, которую не записываем.
    async function cmdRecheck(c, answer, drop) {
        if (c.busy) return;
        const asked = c.plan.questions[0];
        const answers = Object.assign({}, c.answers);
        const skip = drop === undefined ? c.skip : c.skip.concat(drop);
        if (drop === undefined) answers[asked.id] = answer;
        c.busy = true;
        c.box.classList.add('is-busy');
        try {
            const plan = await api.request('/command/check', { method: 'POST', body: {
                text: c.plan.text, key: c.plan.key, draft: c.plan.draft, answers: answers, skip: skip } });
            c.answers = answers;
            c.skip = skip;
            if (!cmdLive(c)) return;
            // Тот же вопрос снова — ответ не подошёл (буквы вместо числа, короткий номер).
            plan.answer = c.plan.answer; // проверка идёт без модели: сказанное ею остаётся
            c.bad = !!(asked && plan.questions[0] && plan.questions[0].id === asked.id);
            cmdShow(c, plan);
        } catch (err) {
            if (err.status) toast(err.message, 'error');
        } finally {
            c.busy = false;
            c.box.classList.remove('is-busy');
        }
    }

    /* --- «Да, записать»: запросы по порядку --- */
    // «$c0» — номер записи, которую создал один из прошлых запросов.
    function cmdFill(value, made) {
        if (typeof value === 'string') return Object.prototype.hasOwnProperty.call(made, value) ? made[value] : value;
        if (Array.isArray(value)) return value.map((v) => cmdFill(v, made));
        if (value && typeof value === 'object') {
            return Object.keys(value).reduce((out, k) => { out[k] = cmdFill(value[k], made); return out; }, {});
        }
        return value;
    }

    function cmdMissing(call, made) {
        const text = call.path + JSON.stringify(call.body || {});
        return (text.match(/\$c\d+/g) || []).some((ref) => !(ref in made));
    }

    // Состояние запроса: sent — ушёл, а ответа нет (записалось ли, неизвестно), done, failed — отказ.
    // Повтор шлёт только sent и ещё не ушедшие, с теми же ключами.
    async function cmdWrite(c) {
        if (cmdSending) return;
        cmdSending = true;
        c.phase = 'writing';
        c.lost = false;
        c.made = c.made || {};
        for (const s of c.plan.steps) {
            for (const call of s.calls) {
                if (c.lost) break;
                if (call.state === 'done' || call.state === 'failed') continue;
                if (cmdMissing(call, c.made)) { call.state = 'failed'; call.error = t('cmdNeedsFirst'); continue; }
                const again = call.state === 'sent';
                call.state = 'sent';
                cmdKeep(c);
                cmdRender(c);
                const path = call.path.replace(/^\/api/, '').replace(/\$c\d+/g, (ref) => c.made[ref]);
                try {
                    const res = await api.request(path, { method: call.method, quiet: true,
                        body: call.body ? cmdFill(call.body, c.made) : undefined });
                    call.state = 'done';
                    if (call.save) c.made[call.save.as] = res[call.save.field];
                    // Пока смотрели, часы поменяли с другого телефона: сервер их не тронул и назвал людей.
                    if (res && res.kept) call.kept = res.kept.concat(res.over || []).map((x) => x.name);
                } catch (err) {
                    if (outboxStops(err)) { c.lost = true; continue; }
                    call.state = 'failed';
                    // Первая отправка могла дойти: «суммы изменились» тогда значит «уже выплачено».
                    call.error = again && err.status === 409 ? t('cmdMaybe', { why: err.message }) : err.message;
                }
                cmdKeep(c);
            }
        }
        cmdSending = false;
        const whole = c.plan.steps.every((s) => s.calls.every((x) => x.state === 'done' && !(x.kept || []).length));
        // Списки других экранов перечитаются. Под открытым экраном список остаётся, пока не придёт
        // свежий: связь могла пропасть, и без него экран показал бы пустоту.
        if (state.view !== 'team') state.users = state.clients = null;
        if (state.view !== 'tasks') state.tasks = null;
        // Окно закрыли, а кому-то отказано: запись остаётся, пока отказ не увидят.
        if (whole || (!c.lost && cmdLive(c))) cmdForget(c);
        if (whole) {
            const go = cmdLive(c) && cmdNext(c);
            if (cmdLive(c)) closeSheet(true);
            toast(t('cmdWritten'), 'success');
            if (go) {
                await cmdRefresh(); // под окном уже записанное
                cmdGo(go);
                return;
            }
        } else if (cmdLive(c)) {
            c.phase = 'written';
            cmdRender(c);
        } else {
            toast(t('cmdPartly'), 'error');
        }
        await cmdRefresh();
        if (!whole && !c.lost) cmdOffer();
    }

    // Просили ещё и пригласить или отправить отчёт: это делают руками, поэтому после записи
    // открываем нужное окно. Остальные экраны сами не открываются.
    function cmdNext(c) {
        const o = c.plan.open;
        if (!o || ['invite', 'client_report'].indexOf(o.screen) === -1) return null;
        const id = cmdFill(o.id, c.made);
        return typeof id === 'number' ? Object.assign({}, o, { id: id }) : null;
    }

    // Записали с любого экрана — на нём видно записанное. «Часы за работу» и «Отчёты» сами по себе
    // не перечитываются: там набранное и выбранные даты, они остаются.
    async function cmdRefresh() {
        await refreshShown();
        if ($('#sheetRoot').innerHTML) return;
        if (state.view === 'day-new') {
            state.clients = null; // пока поля читаются, «Новое поле» не нажать: ответ затёр бы его
            await loadDayNewFields();
        } else if (state.view === 'hours-entry') await heRefresh();
        else if (state.view === 'reports') await refreshReports();
    }

    /* --- Запись звука --- */
    // Волна от самого голоса: молчит волна — телефон не слышит. Без неё запись идёт как обычно.
    function cmdWave(c) {
        const Context = window.AudioContext || window.webkitAudioContext;
        const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!Context || calm) return;
        try {
            c.sound = new Context();
            const ear = c.sound.createAnalyser();
            ear.fftSize = 1024;
            c.sound.createMediaStreamSource(c.stream).connect(ear);
            if (c.sound.state === 'suspended') c.sound.resume().catch(() => {});
            const wave = new Uint8Array(ear.fftSize);
            const levels = new Array(CMD_BARS).fill(0);
            const bars = c.box.querySelectorAll('[data-cmd-wave] i');
            c.waver = setInterval(() => {
                ear.getByteTimeDomainData(wave);
                const loud = Math.sqrt(wave.reduce((sum, v) => sum + (v - 128) * (v - 128), 0) / wave.length) / 128;
                levels.shift();
                levels.push(Math.min(1, Math.sqrt(loud) * 1.8)); // корень: видно и тихий голос
                bars.forEach((bar, i) => { bar.style.transform = 'scaleY(' + Math.max(0.08, levels[i]).toFixed(2) + ')'; });
            }, 70);
        } catch (err) { /* звук записывает MediaRecorder, волна — только показать */ }
    }

    function cmdMicOff(c) {
        clearInterval(c.timer);
        clearInterval(c.waver);
        if (c.sound && c.sound.state !== 'closed') c.sound.close().catch(() => {});
        if (c.recorder && c.recorder.state !== 'inactive') c.recorder.stop();
        if (c.stream) c.stream.getTracks().forEach((track) => track.stop());
        c.stream = null;
    }

    function cmdFail(c, text) {
        cmdMicOff(c);
        if (!cmdLive(c)) return;
        c.phase = 'failed';
        c.error = text;
        cmdRender(c);
    }

    async function cmdRecord(c) {
        cmdRender(c);
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) {
            cmdFail(c, t('cmdNoRecord'));
            return;
        }
        try {
            c.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) { if (c.phase === 'asking') cmdFail(c, t('cmdNoMic')); return; }
        // Пока телефон спрашивал про микрофон, окно закрыли или стали писать текстом.
        if (!cmdLive(c) || c.phase !== 'asking') { cmdMicOff(c); return; }
        const chunks = [];
        try {
            c.recorder = new MediaRecorder(c.stream);
            c.stopped = new Promise((resolve) => { c.recorder.onstop = resolve; });
            c.recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
            c.recorder.start();
        } catch (err) { cmdFail(c, t('cmdNoRecord')); return; }
        c.chunks = chunks;
        c.phase = 'recording';
        cmdRender(c);
        cmdWave(c);
        const started = Date.now();
        c.timer = setInterval(() => {
            const seconds = (Date.now() - started) / 1000;
            const time = c.box.querySelector('[data-cmd-time]');
            if (time) time.textContent = voiceClock(seconds);
            // время вышло, или телефон сам остановил запись (например, позвонили)
            if (seconds >= CMD_MAX_S || c.recorder.state === 'inactive') cmdStop(c);
        }, 300);
    }

    async function cmdStop(c) {
        if (c.phase !== 'recording') return;
        c.phase = 'thinking';
        cmdRender(c);
        cmdMicOff(c);
        await c.stopped;
        let wav = null;
        try {
            wav = await voiceWav(new Blob(c.chunks, { type: c.recorder.mimeType }), CMD_RATE, CMD_MAX_S);
        } catch (err) { /* телефон не смог прочитать свою же запись */ }
        if (!cmdLive(c)) return;
        if (!wav || wav.seconds < 0.5) { cmdFail(c, wav ? t('voiceShort') : t('cmdNoRecord')); return; }
        cmdAsk(c, () => api.request('/command/listen',
            { method: 'POST', raw: wav.blob, quiet: true, timeout: CMD_WAIT_MS }));
    }
    /* ========================================================
     * 17. ИНВЕНТАРЬ: сегмент экрана «Люди» (руководитель). Работник видит
     *     свои вещи на своём экране (60_today.js).
     *     Доска #19 (владелец 18.12.2026): с количеством. Закупают партией
     *     (20 секаторов) и выдают сразу бригаде.
     *     «Предметы» — у каждого: всего, на складе, у кого сколько.
     *     «У кого что» — склад, потом каждый человек со своими штуками.
     *     Выдать: «Выдать» → кому (бригада одним касанием) → «Выдать по N шт.».
     *     Одна штука — без подтверждения: касание по человеку и готово.
     * ======================================================== */
    // «Секатор — 2 шт.» для строк (карточка человека, «Деньги»)
    function invLine(i) {
        return i.name + ' — ' + t('invPcs', { n: i.qty });
    }

    async function loadInventory() {
        // Рендерим внутри screenTeam: активный сегмент «Инвентарь»
        showScreen('team');
        setTeamTab('inventory');
        await refreshInventory();
    }

    // Перечитать список, не уходя с места (после выдачи прокрутка не прыгает наверх).
    async function refreshInventory() {
        try {
            state.inventory = await api.getInventory();
            if (!state.users) state.users = await api.getUsers();
            renderInventory();
        } catch (err) {
            setList('inventoryList', '<p class="screen-message">' + escapeHtml(err.message) + '</p>');
        }
    }

    // После любого движения: перерисовать то, что сейчас на экране.
    async function invChanged() {
        if (state.view === 'user-summary') {
            state.inventory = null;
            await refreshUserSummary();
        } else {
            await refreshInventory();
        }
    }

    function invItem(itemId) {
        return (state.inventory || []).find((x) => x.id === itemId) || null;
    }

    function invCountsText(i) {
        return [t('invTotal', { n: i.total }), t('invInStock', { n: i.stock })].join(' · ');
    }

    function invViewSwitch() {
        const v = state.invView || 'items';
        return '<div class="segment inv-view" data-testid="inv-view">' +
            ['items', 'people'].map((k) =>
                '<button type="button" class="segment__btn' + (v === k ? ' is-active' : '') +
                '" data-action="inv-view" data-view="' + k + '">' +
                escapeHtml(k === 'items' ? t('invViewItems') : t('invViewPeople')) + '</button>').join('') +
            '</div>';
    }

    // Предмет: имя, «Всего 20 · на складе 15», кто сколько держит; «Выдать» со склада.
    function invCardHtml(i) {
        const holders = i.holders || [];
        return '<div class="card card--tap inv-item" data-item-id="' + i.id + '" data-testid="inv-card" ' +
            'role="button" tabindex="0">' +
            '<div class="inv-item__line">' +
            '<span class="inv-item__name">' + escapeHtml(i.name) +
            (i.notes ? '<span class="inv-item__notes">' + escapeHtml(i.notes) + '</span>' : '') + '</span>' +
            '<span class="inv-item__btns">' +
            (i.stock > 0
                ? '<button class="btn btn-small" data-action="inv-give" data-id="' + i.id + '">' +
                  escapeHtml(t('invGiveShort')) + '</button>'
                : '<button class="btn btn-small" data-action="inv-restock" data-id="' + i.id + '">' +
                  escapeHtml(t('invRestock')) + '</button>') +
            '</span></div>' +
            '<div class="inv-counts" data-testid="inv-counts">' + escapeHtml(invCountsText(i)) +
            '<span class="chev" aria-hidden="true"></span></div>' +
            (holders.length
                ? '<div class="inv-holders">' + holders.map((h) =>
                    '<button type="button" class="inv-chip" data-action="inv-holding" data-id="' + i.id +
                    '" data-user="' + h.user_id + '">' + escapeHtml(h.name) + ' <b>' + h.qty + '</b></button>'
                  ).join('') + '</div>'
                : '<div class="inv-holders muted">' + escapeHtml(t('invNobodyHas')) + '</div>') +
            '</div>';
    }

    function renderInventory() {
        const items = state.inventory || [];
        const q = state.invQuery || '';
        syncSearch('invSearch', items.length, q);
        if (!items.length) {
            setList('inventoryList', '<div class="empty"><div class="empty__text">' +
                escapeHtml(t('inventoryEmpty')) + '</div></div>');
            return;
        }
        // Искать можно по предмету и по человеку («Ahmed» покажет всё, что у него)
        const shown = items.filter((i) => matchesQuery(
            i.name + ' ' + (i.holders || []).map((h) => h.name).join(' '), q));
        let body;
        if (!shown.length) {
            body = '<p class="screen-message">' + escapeHtml(t('searchNothing')) + '</p>';
        } else if ((state.invView || 'items') === 'items') {
            body = '<div class="list">' + shown.map(invCardHtml).join('') + '</div>';
        } else {
            body = invPeopleHtml(shown, q);
        }
        setList('inventoryList', invViewSwitch() + body);
    }

    // «У кого что»: сначала склад, потом каждый человек со своими штуками.
    function invPeopleHtml(items, q) {
        const stock = items.filter((i) => i.stock > 0);
        const people = {};
        items.forEach((i) => (i.holders || []).forEach((h) => {
            if (q && !matchesQuery(i.name + ' ' + h.name, q)) return;
            if (!people[h.user_id]) people[h.user_id] = { id: h.user_id, name: h.name, rows: [] };
            people[h.user_id].rows.push({ item: i, qty: h.qty });
        }));
        const groups = Object.keys(people).map((k) => people[k])
            .sort((a, b) => a.name.localeCompare(b.name));
        const row = (item, qty, userId) =>
            '<div class="card inv-item" data-testid="inv-row"><div class="inv-item__line">' +
            '<button type="button" class="inv-item__name inv-item__tap" data-action="' +
            (userId ? 'inv-holding' : 'inv-open-item') + '" data-id="' + item.id + '"' +
            (userId ? ' data-user="' + userId + '"' : '') + '>' + escapeHtml(item.name) + '</button>' +
            '<span class="inv-qty">' + escapeHtml(t('invPcs', { n: qty })) + '</span>' +
            '<span class="inv-item__btns">' +
            (userId
                ? '<button class="btn btn-small" data-action="inv-pass" data-id="' + item.id +
                  '" data-user="' + userId + '">' + escapeHtml(t('invPassShort')) + '</button>' +
                  '<button class="btn btn-small" data-action="inv-return-all" data-id="' + item.id +
                  '" data-user="' + userId + '">' + escapeHtml(t('invToStock')) + '</button>'
                : '<button class="btn btn-small" data-action="inv-give" data-id="' + item.id + '">' +
                  escapeHtml(t('invGiveShort')) + '</button>') +
            '</span></div></div>';
        const group = (title, n, rows) =>
            '<section class="inv-group" data-testid="inv-group">' +
            '<h3 class="inv-group__title">' + title + '<span class="inv-group__n">' + n + '</span></h3>' +
            '<div class="list">' + rows + '</div></section>';
        return (stock.length
            ? group('<span class="inv-group__stock">' + escapeHtml(t('invStock')) + '</span>',
                stock.reduce((s, i) => s + i.stock, 0), stock.map((i) => row(i, i.stock, null)).join(''))
            : '') +
            groups.map((g) => group(
                '<button type="button" class="inv-group__who" data-action="inv-open-person" data-user="' +
                g.id + '"><span>' + escapeHtml(g.name) + '</span></button>',
                g.rows.reduce((s, r) => s + r.qty, 0),
                g.rows.map((r) => row(r.item, r.qty, g.id)).join(''))).join('');
    }

    // Поле «сколько»: − [число] +. Число можно и вписать (30 перчаток не натыкать).
    function qtyFieldHtml(id, value, max) {
        return '<div class="day-stepper inv-stepper">' +
            '<button type="button" data-qty-step="-1" data-for="' + id + '" aria-label="−1">−</button>' +
            '<input type="number" inputmode="numeric" min="1"' + (max ? ' max="' + max + '"' : '') +
            ' id="' + id + '" value="' + value + '" data-testid="' + id + '">' +
            '<button type="button" data-qty-step="1" data-for="' + id + '" aria-label="+1">+</button></div>';
    }

    function qtyValue(input) {
        const n = parseInt(input && input.value, 10);
        return isFinite(n) && n > 0 ? n : 0;
    }

    // Кнопки − / + у поля количества (в любой шторке)
    function bindQtySteps(root, onChange) {
        root.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-qty-step]');
            if (!b) return;
            const input = root.querySelector('#' + b.getAttribute('data-for'));
            const max = parseInt(input.getAttribute('max'), 10) || Infinity;
            const next = Math.min(max, Math.max(1, qtyValue(input) + parseInt(b.getAttribute('data-qty-step'), 10)));
            input.value = String(next);
            if (onChange) onChange();
        });
        if (onChange) root.addEventListener('input', (ev) => { if (ev.target.type === 'number') onChange(); });
    }

    // Одно действие с сервером за раз: двойное касание не выдаёт дважды.
    async function invRun(fn) {
        if (state.invBusy) return;
        state.invBusy = true;
        try { await fn(); } catch (err) { toast(err.message, 'error'); } finally { state.invBusy = false; }
    }

    // ---------- Шторка предмета: всё про него ----------
    function openItemSheet(itemId) {
        const i = invItem(itemId);
        if (!i) return;
        const holders = i.holders || [];
        // Две темы (доска #73): склад и люди. Удалить предмет — под ними.
        const stock =
            (i.stock > 0
                ? '<button class="btn btn--primary btn--block btn--big" data-action="inv-give" data-id="' + i.id + '">' +
                  escapeHtml(t('invGiveFromStock')) + '</button>'
                : '') +
            '<button class="btn btn--ghost btn--block" data-action="inv-restock" data-id="' + i.id + '">' +
            escapeHtml(t('invRestock')) + '</button>' +
            (i.stock > 0
                ? '<button class="btn btn--ghost btn--block" data-action="inv-writeoff-stock" data-id="' + i.id + '">' +
                  escapeHtml(t('invWriteOffStock')) + '</button>'
                : '');
        const who = holders.length
            ? '<div class="list">' + holders.map((h) =>
                '<button class="row-line row-line--btn" data-action="inv-holding" data-id="' + i.id +
                '" data-user="' + h.user_id + '">' +
                '<span class="row-line__name">' + escapeHtml(h.name) + '</span>' +
                '<span class="row-line__meta">' + escapeHtml(t('invPcs', { n: h.qty })) + '</span></button>'
              ).join('') + '</div>' +
              '<button class="btn btn--ghost btn--block" data-action="inv-take-all" data-id="' + i.id + '">' +
              escapeHtml(t('invTakeAll')) + '</button>'
            : '<p class="screen-message">' + escapeHtml(t('invNobodyHas')) + '</p>';
        openSheet('<div data-testid="item-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(i.name) + '</div>' +
            topicHtml({ key: 'item.stock', icon: 'box', title: t('topicStock'), open: true,
                sum: '<span data-testid="item-counts">' + escapeHtml(invCountsText(i)) + '</span>', body: stock }) +
            topicHtml({ key: 'item.who', icon: 'people', title: t('topicWho'),
                sum: escapeHtml(holders.length
                    ? holders.map((h) => h.name + ' — ' + t('invPcs', { n: h.qty })).join(', ')
                    : t('invNobodyHas')),
                clip: true, body: who }) +
            '<div class="sheet__actions">' +
            '<button class="btn btn--danger btn--block" data-action="inv-delete" data-id="' + i.id + '">' +
            escapeHtml(t('invDelete')) + '</button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('close')) + '</button>' +
            '</div></div>');
    }

    // ---------- У одного человека: вернуть часть / всё, передать, списать ----------
    function openHoldingSheet(itemId, userId) {
        const i = invItem(itemId);
        const h = i && (i.holders || []).find((x) => x.user_id === userId);
        if (!h) return;
        const sheet = openSheet('<div data-testid="holding-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(i.name) + '</div>' +
            '<p class="muted inv-now">' + escapeHtml(t('invOnHands', { name: h.name, n: h.qty })) + '</p>' +
            (h.qty > 1
                ? '<div class="form-field"><span class="form-label">' + escapeHtml(t('invHowMany')) + '</span>' +
                  qtyFieldHtml('invHoldQty', h.qty, h.qty) + '</div>'
                : '') +
            '<button class="btn btn--primary btn--block btn--big" id="invHoldBack" data-testid="hold-back"></button>' +
            // передать можно и от того, кто больше не работает: так и забирают у ушедших
            '<button class="btn btn--ghost btn--block" id="invHoldPass" data-testid="hold-pass"></button>' +
            '<div class="sheet__actions">' +
            '<button class="btn btn--danger btn--block" id="invHoldBroke" data-testid="hold-broke"></button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) + '</button>' +
            '</div></div>');
        const qtyInput = sheet.querySelector('#invHoldQty');
        const n = () => (qtyInput ? Math.min(h.qty, qtyValue(qtyInput)) : 1);
        const label = () => {
            const k = n();
            sheet.querySelector('#invHoldBack').textContent = t('invReturnN', { n: k });
            sheet.querySelector('#invHoldBack').disabled = !k;
            const pass = sheet.querySelector('#invHoldPass');
            pass.textContent = t('invPassN', { n: k });
            pass.disabled = !k;
            sheet.querySelector('#invHoldBroke').textContent = t('invBrokeN', { n: k });
            sheet.querySelector('#invHoldBroke').disabled = !k;
        };
        label();
        bindQtySteps(sheet, label);
        sheet.querySelector('#invHoldBack').addEventListener('click', () => invRun(async () => {
            const k = n();
            await api.returnItem(i.id, { user_id: h.user_id, qty: k });
            closeSheet();
            toast(t('invReturnedN', { item: i.name, n: k, name: h.name }), 'success');
            await invChanged();
        }));
        sheet.querySelector('#invHoldPass').addEventListener('click', () => openGiveSheet(i.id, h.user_id, n()));
        sheet.querySelector('#invHoldBroke').addEventListener('click', () => invRun(async () => {
            const k = n();
            if (!(await askConfirm(t('invBrokeConfirm', { item: i.name, n: k, name: h.name })))) return;
            await api.writeOffItem(i.id, { qty: k, from_user_id: h.user_id });
            closeSheet();
            toast(t('invWrittenOffN', { item: i.name, n: k }), 'success');
            await invChanged();
        }));
    }

    // ---------- Выдать / передать ----------
    // Кому: люди (кроме того, от кого), быстрые кнопки «Всем на работе X» из дня (#16).
    async function openGiveSheet(itemId, fromUserId, presetQty) {
        const i = invItem(itemId);
        if (!i) return;
        const from = fromUserId ? (i.holders || []).find((h) => h.user_id === fromUserId) : null;
        const have = from ? from.qty : i.stock;
        if (!have) return;
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
        }
        const people = (state.users || []).filter((u) => u.is_active && u.id !== fromUserId);
        const title = from ? t('invPassTitle', { item: i.name }) : t('invGiveTitle', { item: i.name });
        const note = from ? t('invOnHands', { name: from.name, n: have }) : t('invInStockNow', { n: have });
        const keepLabel = state.invJustAdded === i.id ? t('invKeepStockBtn') : t('cancel');
        state.invJustAdded = null;
        // Одна штука — без галочек и подтверждения: касание по человеку, и готово.
        if (have === 1) {
            openSheet('<div data-testid="give-sheet">' +
                '<div class="card-title sheet__title">' + escapeHtml(title) + '</div>' +
                '<p class="muted inv-now">' + escapeHtml(note) + '</p>' +
                '<p class="screen-message">' + escapeHtml(from ? t('invPassTo') : t('pickHolder')) + '</p>' +
                '<div class="list">' + people.map((u) =>
                    '<button class="row-line row-line--btn" data-action="inv-give-one" data-id="' + i.id +
                    '" data-user="' + u.id + '"' + (from ? ' data-from="' + from.user_id + '"' : '') + '>' +
                    '<span class="row-line__name">' + escapeHtml(u.name) +
                    '</span></button>').join('') + '</div>' +
                '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(keepLabel) +
                '</button></div>');
            return;
        }
        state.invGive = { itemId: i.id, from: from ? from.user_id : null, have: have,
            picked: new Set(), groups: [] };
        const sheet = openSheet('<div data-testid="give-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(title) + '</div>' +
            '<p class="muted inv-now" data-testid="give-have">' + escapeHtml(note) + '</p>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invEach')) + '</span>' +
            qtyFieldHtml('invEach', Math.max(1, Math.min(presetQty || 1, have)), have) + '</div>' +
            '<span class="form-label">' + escapeHtml(t('invWho')) + '</span>' +
            '<div id="invGroups"></div>' +
            '<div class="day-checks" id="invPeople"></div>' +
            '<div class="inv-sticky"><p class="form-error" id="invGiveShort" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-action="inv-give-ok" ' +
            'data-testid="give-ok"></button>' +
            '<button type="button" class="btn btn--ghost btn--block" data-action="close-sheet">' +
            escapeHtml(keepLabel) + '</button></div></div>');
        bindQtySteps(sheet, renderGivePick);
        renderGivePick();
        // Бригады на сегодня — из дня руководителя; нет связи — просто без быстрых кнопок.
        try {
            const day = await api.day();
            const g = state.invGive;
            if (!g || g.itemId !== i.id) return;
            const active = new Set(people.map((u) => u.id));
            g.groups = ((day && day.today && day.today.jobs) || []).map((j) => ({
                label: j.title, ids: j.people.map((p) => p.user_id).filter((id) => active.has(id))
            })).filter((x) => x.ids.length);
            renderGivePick();
        } catch (err) { /* без быстрых кнопок */ }
    }

    function renderGivePick() {
        const g = state.invGive;
        const box = $('#invPeople');
        if (!g || !box) return;
        const i = invItem(g.itemId);
        const people = (state.users || []).filter((u) => u.is_active && u.id !== g.from);
        const each = qtyValue($('#invEach'));
        const has = {};
        ((i && i.holders) || []).forEach((h) => { has[h.user_id] = h.qty; });
        const tick = (on, attrs, label, sub, testid, job) =>
            '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="checkbox" aria-checked="' +
            on + '" data-testid="' + testid + '" ' + attrs + '>' +
            '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' + (job ? jobMark(job) : '') +
            '<span class="day-row__who"><b>' + escapeHtml(label) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') + '</span></button>';
        const allOf = (ids) => ids.length && ids.every((id) => g.picked.has(id));
        const quick = g.groups.map((x, k) => tick(allOf(x.ids), 'data-action="inv-pick-group" data-group="' + k + '"',
            t('invAllOnJob', { job: x.label, n: peopleCount(x.ids.length) }), '', 'give-group', x.label));
        if (g.groups.length > 1) {
            const today = Array.from(new Set([].concat.apply([], g.groups.map((x) => x.ids))));
            g.todayIds = today;
            quick.push(tick(allOf(today), 'data-action="inv-pick-group" data-group="today"',
                t('invAllToday', { n: peopleCount(today.length) }), '', 'give-group'));
        }
        // «Всем» — все работники (руководителя можно отметить отдельно)
        const workers = people.filter((u) => !u.is_manager).map((u) => u.id);
        quick.push(tick(allOf(workers), 'data-action="inv-pick-group" data-group="all"',
            t('invEveryone', { n: peopleCount(workers.length) }), '', 'give-all'));
        $('#invGroups').innerHTML = quick.join('');
        box.innerHTML = people.map((u) => tick(g.picked.has(u.id),
            'data-action="inv-pick" data-user="' + u.id + '"', u.name,
            has[u.id] ? t('invHas', { n: has[u.id] }) : '', 'give-person')).join('');
        const n = g.picked.size;
        const total = n * each;
        const btn = document.querySelector('[data-testid="give-ok"]');
        const short = $('#invGiveShort');
        const tooMany = total > g.have;
        short.hidden = !(n && each && tooMany);
        short.textContent = t('invShort', { have: g.have, need: total });
        btn.disabled = !n || !each || tooMany;
        const sum = { each: each, people: peopleCount(n), total: total };
        btn.textContent = !n ? t('invTickPeople') : (g.from ? t('invPassOk', sum) : t('invGiveOk', sum));
    }

    function invPickGroup(key) {
        const g = state.invGive;
        if (!g) return;
        const workers = (state.users || []).filter((u) => u.is_active && !u.is_manager && u.id !== g.from)
            .map((u) => u.id);
        const ids = key === 'all' ? workers : key === 'today' ? (g.todayIds || []) : (g.groups[key] || {}).ids || [];
        const on = ids.length && ids.every((id) => g.picked.has(id));
        ids.forEach((id) => { if (on) g.picked.delete(id); else g.picked.add(id); });
        renderGivePick();
    }

    function invPick(userId) {
        const g = state.invGive;
        if (!g) return;
        if (g.picked.has(userId)) g.picked.delete(userId); else g.picked.add(userId);
        renderGivePick();
    }

    function invGiveOk() {
        const g = state.invGive;
        if (!g || !g.picked.size) return;
        const each = qtyValue($('#invEach'));
        if (!each) return;
        invRun(async () => {
            const i = invItem(g.itemId);
            const ids = Array.from(g.picked);
            await api.giveItem(g.itemId, { user_ids: ids, qty: each, from_user_id: g.from });
            state.invGive = null;
            closeSheet();
            const sum = { item: i ? i.name : '', total: each * ids.length, people: peopleCount(ids.length) };
            toast(g.from ? t('invPassed', sum) : t('invGiven', sum), 'success');
            await invChanged();
        });
    }

    function invGiveOne(itemId, userId, fromUserId) {
        invRun(async () => {
            const i = invItem(itemId);
            const u = (state.users || []).find((x) => x.id === userId);
            await api.giveItem(itemId, { user_ids: [userId], qty: 1, from_user_id: fromUserId || null });
            closeSheet();
            toast(t('invMoved', { item: i ? i.name : '', name: u ? u.name : '' }), 'success');
            await invChanged();
        });
    }

    // ---------- Сколько штук: докупили / списать со склада ----------
    function openQtySheet(opts) {
        const sheet = openSheet('<div data-testid="qty-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(opts.title) + '</div>' +
            (opts.note ? '<p class="muted inv-now">' + escapeHtml(opts.note) + '</p>' : '') +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invHowMany')) + '</span>' +
            qtyFieldHtml('invQtyN', 1, opts.max || 0) + '</div>' +
            '<button class="btn btn--block btn--big ' + (opts.danger ? 'btn--danger' : 'btn--primary') +
            '" id="invQtyOk" data-testid="qty-ok"></button>' +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) +
            '</button></div>');
        const input = sheet.querySelector('#invQtyN');
        const ok = sheet.querySelector('#invQtyOk');
        const label = () => {
            const n = Math.min(qtyValue(input), opts.max || Infinity);
            ok.textContent = opts.okLabel(n);
            ok.disabled = !n;
        };
        label();
        bindQtySteps(sheet, label);
        ok.addEventListener('click', () => invRun(async () => {
            const n = Math.min(qtyValue(input), opts.max || Infinity);
            if (n) await opts.onOk(n);
        }));
        input.focus();
    }

    function openRestock(itemId) {
        const i = invItem(itemId);
        if (!i) return;
        openQtySheet({
            title: t('invRestockTitle', { item: i.name }),
            note: t('invInStockNow', { n: i.stock }),
            okLabel: (n) => t('invRestockOk', { n: n }),
            onOk: async (n) => {
                const it = await api.restockItem(i.id, { qty: n });
                closeSheet();
                toast(t('invRestocked', { item: i.name, n: it.stock }), 'success');
                await invChanged();
            }
        });
    }

    function openWriteOffStock(itemId) {
        const i = invItem(itemId);
        if (!i || !i.stock) return;
        openQtySheet({
            title: t('invWriteOffTitle', { item: i.name }),
            note: t('invWriteOffNote') + ' ' + t('invInStockNow', { n: i.stock }),
            max: i.stock,
            danger: true,
            okLabel: (n) => t('invWriteOffOk', { n: n }),
            onOk: async (n) => {
                await api.writeOffItem(i.id, { qty: n });
                closeSheet();
                toast(t('invWrittenOffN', { item: i.name, n: n }), 'success');
                await invChanged();
            }
        });
    }

    // ---------- Действия списка и шторок (data-action="inv-…", разводит 80_events.js) ----------
    function onInvAction(action, btn) {
        const id = parseInt(btn.getAttribute('data-id'), 10);
        const user = parseInt(btn.getAttribute('data-user'), 10);
        if (action === 'inv-view') {
            state.invView = btn.getAttribute('data-view');
            renderInventory();
        } else if (action === 'inv-open-item') openItemSheet(id);
        else if (action === 'inv-open-person') openUserSummary(user);
        else if (action === 'inv-give') openGiveSheet(id, null);
        else if (action === 'inv-pass') openGiveSheet(id, user);
        else if (action === 'inv-give-one') {
            invGiveOne(id, user, parseInt(btn.getAttribute('data-from'), 10) || null);
        }
        else if (action === 'inv-pick') invPick(user);
        else if (action === 'inv-pick-group') {
            const k = btn.getAttribute('data-group');
            invPickGroup(k === 'all' || k === 'today' ? k : parseInt(k, 10));
        }
        else if (action === 'inv-give-ok') invGiveOk();
        else if (action === 'inv-holding') openHoldingSheet(id, user);
        else if (action === 'inv-restock') openRestock(id);
        else if (action === 'inv-writeoff-stock') openWriteOffStock(id);
        else if (action === 'inv-return-all') {
            // «На склад» в строке человека — всё, что у него этого предмета (одно касание)
            const i = invItem(id);
            const h = i && (i.holders || []).find((x) => x.user_id === user);
            invRun(async () => {
                await api.returnItem(id, { user_id: user });
                toast(t('invReturnedN', { item: i ? i.name : '', n: h ? h.qty : '', name: h ? h.name : '' }), 'success');
                await invChanged();
            });
        }
        else if (action === 'inv-take-all') {
            const i = invItem(id);
            if (!i) return;
            invRun(async () => {
                if (!(await askConfirm(t('invTakeAllConfirm', { item: i.name, n: i.given })))) return;
                await api.returnItem(id, { all: true });
                closeSheet();
                toast(t('invTookAll', { item: i.name, n: i.total }), 'success');
                await invChanged();
            });
        }
        else if (action === 'inv-delete') {
            const i = invItem(id);
            if (!i) return;
            const reread = async () => { await invChanged(); openItemSheet(id); };
            invRun(async () => {
                if (i.given) {
                    // Сначала всё на склад: удалить вещь, которая у людей, сервер не даст.
                    const holders = i.holders || [];
                    // Окно Telegram принимает не больше 256 знаков: лишние имена — «…».
                    const ask = (n) => t('invDeleteHeld', { item: i.name, who: holders.slice(0, n)
                        .map((h) => h.name + ' — ' + t('invPcs', { n: h.qty })).join(', ') +
                        (holders.length > n ? '…' : '') });
                    let shown = Math.min(holders.length, 5);
                    while (shown > 1 && ask(shown).length > 256) shown -= 1;
                    if (!(await askConfirm(ask(shown)))) return;
                    try {
                        await api.returnItem(id, { all: true });
                    } catch (err) {
                        await reread(); // уже забрали с другого телефона
                        throw err;
                    }
                    toast(t('invTookAll', { item: i.name, n: i.total }), 'success');
                    await invChanged();
                    openItemSheet(id); // теперь вещь можно удалить
                    return;
                }
                if (!(await askConfirm(t('invDeleteConfirm', { item: i.name, n: i.total })))) return;
                try {
                    await api.deleteItem(id);
                } catch (err) {
                    // Выдали с другого телефона: в открытой шторке ещё нет «Забрать у всех».
                    await reread();
                    throw err;
                }
                closeSheet();
                toast(t('invDeleted', { item: i.name }), 'success');
                await invChanged();
            });
        }
    }

    // ---------- «Добавить предмет»: что и сколько штук. Потом сразу «Кому выдать?» ----------
    function openItemAdd() {
        const sheet = openSheet(
            '<div class="card-title sheet__title">' + escapeHtml(t('itemAdd')) + '</div>' +
            '<form id="invAddForm" class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('itemName')) + '</span>' +
            '<input type="text" id="invName" required autocomplete="off" placeholder="' +
            escapeHtml(t('itemNamePh')) + '"></label>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('invQty')) + '</span>' +
            qtyFieldHtml('invAddQty', 1, 0) + '</div>' +
            '<p class="form-hint">' + escapeHtml(t('invAddHint')) + '</p>' +
            '<p class="form-error" id="invError" hidden></p>' +
            '<button type="submit" class="btn btn--primary btn--block btn--big" id="invSubmit">' +
            escapeHtml(t('save')) + '</button>' + sheetExitHtml() +
            '</form>');
        bindQtySteps(sheet);
        sheet.querySelector('#invAddForm').addEventListener('submit', submitItemAdd);
        const draft = draftOf('form:item');
        if (draft) {
            sheet.querySelector('#invName').value = draft.name;
            sheet.querySelector('#invAddQty').value = draft.qty;
        }
        const name = sheet.querySelector('#invName');
        if (name) name.focus();
    }

    async function submitItemAdd(event) {
        event.preventDefault();
        const errEl = $('#invError');
        errEl.hidden = true;
        const name = $('#invName').value.trim();
        const qty = qtyValue($('#invAddQty'));
        if (!name || !qty) return;
        const btn = $('#invSubmit');
        if (btn.disabled) return;
        btn.disabled = true;
        try {
            const item = await api.createItem({ name: name, qty: qty });
            closeSheet();
            toast(item.merged
                ? t('invMerged', { item: item.name, n: qty, stock: item.stock })
                : t('invAddedN', { item: item.name, n: qty }), 'success');
            state.invQuery = ''; // новый предмет не спрятан старым поиском
            await refreshInventory();
            // Купили, чтобы раздать: сразу «Кому выдать?» (внизу — «Оставить на складе»)
            state.invJustAdded = item.id;
            if ((state.users || []).some((u) => u.is_active)) await openGiveSheet(item.id, null);
            state.invJustAdded = null;
        } catch (e) {
            draftKeep('form:item', { name: name, qty: qty });
            btn.disabled = false;
            errEl.textContent = e.message;
            errEl.hidden = false;
        }
    }
    /* ========================================================
     * Доска #60: неделя и деньги — понятно без объяснений.
     * Календарь месяца (строка — неделя, сбоку деньги) и блок «показанная неделя»:
     * у руководителя («Деньги»), у работника («Мои деньги») и в карточке человека.
     * Суммы и состояния приходят с сервера (calendar_of), здесь только показ.
     * ======================================================== */

    // Деньги для показа, везде одним видом (доска #75): копейки только когда они есть — «1 390 €», «12,50 €».
    // Пробел перед € неразрывный: на узком экране знак не уходит на другую строку.
    function fmtMoneyShort(v) {
        const cents = Math.round(num(v) * 100) % 100 !== 0;
        return num(v).toLocaleString(localeTag(), {
            minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0
        }) + '\u00a0€';
    }

    function dateOf(iso) { return new Date(iso + 'T00:00:00'); }

    function addDaysIso(iso, n) {
        const d = dateOf(iso);
        d.setDate(d.getDate() + n);
        return isoOf(d);
    }

    // «22 декабря», у чужого года — с годом (noYear — без него).
    function fmtDayMonth(iso, noYear) {
        if (!iso) return '';
        const opts = { day: 'numeric', month: 'long' };
        if (!noYear && iso.slice(0, 4) !== todayIso().slice(0, 4)) opts.year = 'numeric';
        return dateOf(iso).toLocaleDateString(localeTag(), opts).replace(/\s*г\.$|\s*р\.$/, '');
    }

    // «21 – 27 декабря», на стыке месяцев «28 декабря – 3 января». Год — только у недели,
    // целиком лежащей не в нынешнем году.
    function fmtWeekDays(a, b) {
        const now = todayIso().slice(0, 4);
        const noYear = a.slice(0, 4) === now || b.slice(0, 4) === now;
        const first = a.slice(0, 7) === b.slice(0, 7) ? String(dateOf(a).getDate()) : fmtDayMonth(a, noYear);
        return first + ' – ' + fmtDayMonth(b, noYear);
    }

    // Первый день недели, в которую попадает iso. startDay: 0 — понедельник … 6 — воскресенье.
    function weekStartIso(iso, startDay) {
        const monday0 = (dateOf(iso).getDay() + 6) % 7;
        return addDaysIso(iso, -((monday0 - startDay + 7) % 7));
    }

    // «Эта неделя», «Прошлая неделя», «3 недели назад».
    function weekName(start, startDay) {
        const n = Math.round((dateOf(weekStartIso(todayIso(), startDay)) - dateOf(start)) / 604800000);
        if (n <= 0) return t('weekThis');
        if (n === 1) return t('weekLast');
        const form = new Intl.PluralRules(localeTag()).select(n);
        if (form === 'one') return t('weeksAgoOne', { n: n });
        return form === 'few' ? t('weeksAgoFew', { n: n }) : t('weeksAgoMany', { n: n });
    }

    function weekTitle(start, startDay) {
        return t('weekTitle', {
            name: weekName(start, startDay), days: fmtWeekDays(start, addDaysIso(start, 6))
        });
    }

    function calendarEntry(calendar, start) {
        return (calendar || []).find((c) => c.week_start === start) || null;
    }

    // Подпись и цвет у строки календаря. mine — «Мои деньги» работника.
    function calendarMark(entry, past, mine) {
        if (entry.state === 'due') {
            return { text: mine ? t('calOwedMe') : (past ? t('calNotGiven') : t('calDue')),
                cls: past ? 'warn' : 'due' };
        }
        // Отдавать нечего — «выплачено» у всех, был аванс или нет (доска #72).
        if (entry.state === 'paid') return { text: t('calPaid'), cls: 'ok' };
        return { text: t('calSettled'), cls: 'muted' };
    }

    // Месяц, который показывать, пока его не листали: месяц выбранной недели.
    function calendarMonth(wk) {
        const end = addDaysIso(wk.week_start, 6);
        const today = todayIso();
        return (end < today ? end : today).slice(0, 7);
    }

    function monthName(month) {
        const d = dateOf(month + '-01');
        const s = d.toLocaleDateString(localeTag(), { month: 'long' });
        const year = month.slice(0, 4) === todayIso().slice(0, 4) ? '' : ' ' + month.slice(0, 4);
        return s.charAt(0).toUpperCase() + s.slice(1) + year;
    }

    function shiftMonth(month, n) {
        const d = dateOf(month + '-01');
        d.setMonth(d.getMonth() + n);
        return isoOf(d).slice(0, 7);
    }

    // kind: 'pay' — «Деньги» руководителя, 'my' — работника, 'card' — карточка человека.
    // wk — {week_start, start_day, first_week, calendar}; month — 'YYYY-MM' или null.
    function calendarHtml(kind, wk, month) {
        const shown = month || calendarMonth(wk);
        const today = todayIso();
        const startDay = wk.start_day;
        const firstWeek = wk.first_week < wk.week_start ? wk.first_week : wk.week_start;
        const nav = (to, label) => '<button type="button" class="cal__nav" data-action="cal-month"' +
            ' data-cal="' + kind + '" data-month="' + to + '" data-testid="cal-' +
            (to < shown ? 'prev' : 'next') + '">' + escapeHtml(label) + '</button>';
        const prev = shiftMonth(shown, -1);
        const next = shiftMonth(shown, 1);
        let html = '<div class="cal__head">' +
            '<span>' + (shown > firstWeek.slice(0, 7)
                ? nav(prev, '‹ ' + monthName(prev).toLowerCase()) : '') + '</span>' +
            '<span class="cal__title" data-testid="cal-title">' + escapeHtml(monthName(shown)) + '</span>' +
            '<span class="cal__right">' + (next <= today.slice(0, 7)
                ? nav(next, monthName(next).toLowerCase() + ' ›') : '') + '</span></div>';

        html += '<div class="cal__row cal__days" aria-hidden="true">';
        for (let i = 0; i < 7; i++) {
            // 1 января 2024 — понедельник
            const day = new Date(2024, 0, 1 + ((startDay + i) % 7));
            html += '<span>' + escapeHtml(day.toLocaleDateString(localeTag(), { weekday: 'short' })) + '</span>';
        }
        html += '</div>';

        const lastDay = addDaysIso(shiftMonth(shown, 1) + '-01', -1);
        for (let start = weekStartIso(shown + '-01', startDay); start <= lastDay; start = addDaysIso(start, 7)) {
            let days = '';
            for (let i = 0; i < 7; i++) {
                const day = addDaysIso(start, i);
                days += '<span class="cal__day' + (day.slice(0, 7) === shown ? '' : ' cal__day--off') +
                    (day === today ? ' cal__day--today' : '') + '">' + dateOf(day).getDate() + '</span>';
            }
            // Будущие недели и недели до первой записи не нажимаются.
            if (start > today || start < firstWeek) {
                html += '<div class="cal__row cal__row--none">' + days + '<span></span></div>';
                continue;
            }
            const entry = calendarEntry(wk.calendar, start);
            const mark = entry && calendarMark(entry, addDaysIso(start, 6) < today, kind === 'my');
            html += '<button type="button" class="cal__row' +
                (start === wk.week_start ? ' cal__row--on' : '') + '" data-action="cal-week" data-cal="' +
                kind + '" data-week="' + start + '" data-testid="cal-week"' +
                (start === wk.week_start ? ' aria-current="true"' : '') +
                ' aria-label="' + escapeHtml(fmtWeekDays(start, addDaysIso(start, 6)) +
                    (entry ? ': ' + fmtMoneyShort(entry.sum) + ' ' + mark.text : '')) + '">' + days +
                (entry
                    ? '<span class="cal__money cal__money--' + mark.cls + '"><b>' +
                      escapeHtml(fmtMoneyShort(entry.sum)) + '</b><small>' + escapeHtml(mark.text) +
                      '</small></span>'
                    : '<span></span>') + '</button>';
        }
        return '<div class="cal" data-testid="calendar" data-cal="' + kind + '">' + html + '</div>';
    }

    // Подпись крупной суммы показанной недели.
    function weekSumLabel(state, mine) {
        if (state === 'due') return mine ? t('sumOwedMe') : t('sumDue');
        return state === 'paid' ? t('sumPaid') : t('sumSettled');
    }

    // Где помнить, раскрыты ли дни: place — 'my', 'pay' (окно человека) или 'card'. Пустая
    // строка — дней нет, и на сумму не нажимают.
    function daysKey(place, wk, person, userId) {
        return (person.days || []).length ? place + '.days.' + userId + '.' + wk.week_start : '';
    }

    // «Эта неделя: 21 – 27 декабря» и самая крупная сумма — только за эту неделю. С ключом
    // days сумма — кнопка: под ней раскрывается, из каких дней она сложилась (доска #77).
    function weekHeadHtml(wk, entry, mine, days) {
        const sum = (tag) => '<' + tag + ' class="week-head__label">' +
            escapeHtml(weekSumLabel(entry.state, mine)) + '</' + tag + '>' +
            '<' + tag + ' class="week-head__big">' + escapeHtml(fmtMoneyShort(entry.sum)) + '</' + tag + '>';
        let html = '<h3 class="week-head__title" data-testid="pay-period">' +
            escapeHtml(weekTitle(wk.week_start, wk.start_day)) + '</h3>' +
            (entry ? '' : '<p class="week-head__label" data-testid="week-nothing">' +
                // Часы без ставки: денег нет, но сказать «ничего нет» нельзя.
                escapeHtml(num(wk.hours) || wk.zero_rate ? t('weekPaidNoRate') : t('weekNothing')) + '</p>');
        if (!days) return html + (entry ? sum('div') : '');
        const open = !!state.topics[days];
        return html + '<button type="button" class="week-sum" data-action="week-days" data-days="' +
            escapeHtml(days) + '" aria-expanded="' + open + '" data-testid="week-sum">' +
            (entry ? sum('span') : '') +
            '<span class="week-sum__more"><span class="week-sum__word">' +
            escapeHtml(open ? t('daysHide') : t('daysShow')) +
            '</span><span class="chev" aria-hidden="true"></span></span></button>';
    }

    // Раскрыть или свернуть дни, не перерисовывая экран.
    function toggleWeekDays(btn) {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        state.topics[btn.getAttribute('data-days')] = open;
        btn.setAttribute('aria-expanded', open);
        btn.querySelector('.week-sum__word').textContent = open ? t('daysHide') : t('daysShow');
        btn.closest('.week-head').nextElementSibling.hidden = !open;
    }

    // Статус недели одного человека словами.
    function weekStatusHtml(wk) {
        let text = '';
        let cls = 'muted';
        if (wk.state === 'due') { text = t('stNotPaid'); cls = 'warn'; }
        else if (wk.state === 'paid') {
            text = wk.paid_on ? t('weekStatusPaid', { d: fmtDayMonth(wk.paid_on) }) : t('stPaidNoDate');
            cls = 'ok';
        } else if (wk.state === 'settled') text = t('stSettled');
        return text ? '<p class="week-head__status week-head__status--' + cls + '" data-testid="pay-last">' +
            escapeHtml(text) + '</p>' + advanceLinesHtml(wk, 'p', 'week-head__note muted') : '';
    }

    // Аванс у выплаченной недели — подробность под «выплачено» (доска #72): сколько из
    // заработка им закрыто и, если аванс больше заработанного, на сколько.
    function advanceLinesHtml(wk, tag, cls) {
        if (wk.state !== 'paid') return '';
        const lines = [];
        if (num(wk.by_advance) > 0) lines.push(t('weekByAdvance', { sum: fmtMoneyShort(wk.by_advance) }));
        if (num(wk.over) > 0) {
            lines.push(t('weekAdvanceOver', {
                sum: fmtMoneyShort(wk.advances), over: fmtMoneyShort(wk.over)
            }));
        }
        return lines.map((line) => '<' + tag + ' class="' + cls + '" data-testid="pay-advance-line">' +
            escapeHtml(line) + '</' + tag + '>').join('');
    }

    // «Пн 21».
    function fmtWeekdayNum(iso) {
        const d = dateOf(iso);
        const name = d.toLocaleDateString(localeTag(), { weekday: 'short' });
        return name.charAt(0).toUpperCase() + name.slice(1) + ' ' + d.getDate();
    }

    // Мелко под днём: какие работы, если их несколько, и по какой ставке, если за неделю
    // ставки разные или часы без ставки.
    function dayNote(day, ratesDiffer) {
        const rate = (p) => num(p.rate)
            ? t('dayRate', { rate: fmtMoneyShort(p.rate) }) : t('dayRateNone');
        const parts = day.parts || [];
        if (!parts.length) return '';
        const sameRate = parts.every((p) => num(p.rate) === num(parts[0].rate));
        const texts = parts.length < 2 ? [] : parts.map((p) => {
            const twin = parts.filter((x) => x.title === p.title).length > 1;
            return p.title + (twin && p.place ? ' (' + p.place + ')' : '') + ' ' + fmtHoursUnit(p.hours) +
                (sameRate ? '' : ' ' + rate(p));
        });
        if (sameRate && (ratesDiffer || !num(parts[0].rate))) texts.push(rate(parts[0]));
        return texts.join(' · ');
    }

    // Из чего сложилась крупная сумма (доска #77): дни, «Заработано», а пока неделя не
    // выплачена — аванс, что уже отдали и остаток. Последняя строка равна крупной сумме.
    // Деньги дней считает сервер; здесь только копейки строк «аванс» и «отдали». Закрыто,
    // пока не нажали на сумму (days — тот же ключ, что у кнопки).
    function weekFactsHtml(wk, mine, days) {
        if (!days) return '';
        const row = (k, cls, cells) => '<div class="week-facts__row' + cls + '" data-testid="pay-' + k + '">' +
            cells + '</div>';
        const cell = (tag, text) => '<' + tag + '>' + escapeHtml(text) + '</' + tag + '>';
        const rates = new Set();
        wk.days.forEach((d) => (d.parts || []).forEach((p) => rates.add(num(p.rate))));
        let html = wk.days.map((d) => {
            const note = dayNote(d, rates.size > 1);
            return row('day', '', cell('span', fmtWeekdayNum(d.date)) + cell('span', fmtHoursUnit(d.hours)) +
                cell('b', fmtMoneyShort(d.sum)) + (note ? cell('small', note) : ''));
        }).join('');
        html += row('earned', ' week-facts__row--total', cell('span', t('moneyEarned')) +
            cell('span', fmtHoursUnit(wk.hours)) + cell('b', fmtMoneyShort(wk.gross)));

        // Выплачено — список кончается на «Заработано»: чем заплачено, сказано выше (#72).
        const cents = (v) => Math.round(num(v) * 100);
        const settled = wk.state === 'settled' && num(wk.net) > 0;
        const line = (k, label, sum) => row(k, ' week-facts__row--sum', cell('span', label) + cell('b', sum));
        if (wk.state === 'due' || settled) {
            // Долг: из этих дней вычтено только то, что аванс из них взял. Посчитано без
            // отметки: крупная сумма — заработок без всего аванса недели.
            const advance = settled ? wk.advances : wk.advance_netted;
            const given = settled ? 0 : cents(wk.gross) - cents(advance) - cents(wk.amount);
            let rest = '';
            if (num(advance)) rest += line('advances', t('factAdvance'), '− ' + fmtMoneyShort(advance));
            if (given > 0) {
                rest += line('given', mine ? t('factGivenMine') : t('factGiven'),
                    '− ' + fmtMoneyShort(given / 100));
            } else if (given < 0) {
                rest += line('before', t('daysOwedBefore'), '+ ' + fmtMoneyShort(-given / 100));
            }
            if (rest) {
                const label = settled ? t('sumSettled') : mine ? t('daysLeftMine') : t('daysLeft');
                html += rest + row('left', ' week-facts__row--sum week-facts__row--left',
                    cell('span', label) + cell('b', fmtMoneyShort(wk.amount)));
            }
        } else if (!num(wk.gross) && num(wk.advances)) {
            // Часы без ставки и аванс: крупная сумма — сам аванс.
            html += line('advances', t('factAdvance'), fmtMoneyShort(wk.advances));
        }
        return '<div class="week-facts" data-testid="week-facts"' + (state.topics[days] ? '' : ' hidden') +
            '>' + html + '</div>';
    }

    // Ни за одну неделю ничего не должны — сказано прямо (доска #72). Рядом — то, что в
    // это не вошло.
    function allPaidHtml(testid, wk) {
        return '<p class="all-paid" data-testid="' + testid + '">' + escapeHtml(t('allPaid')) + '</p>' +
            (wk.unrecorded ? '<p class="all-paid__note warn-text" data-testid="all-paid-note">' +
                escapeHtml(t('allPaidNoHours')) + '</p>' : '');
    }

    // Нажали на строку календаря или листнули месяц.
    // «За другие недели ещё не отдано» — не из-за копеек округления (сервер тоже считает
    // неделю с такими копейками выплаченной).
    function otherDue(owed, weekPay) {
        const sum = num(owed) - num(weekPay);
        return sum > 0.025 ? sum : 0;
    }

    function onCalendar(action, btn) {
        const kind = btn.getAttribute('data-cal');
        const wk = kind === 'pay' ? state.payWeekData
            : kind === 'my' ? (state.money && state.money.week) : (state.summary && state.summary.week);
        if (!wk) return;
        const month = btn.getAttribute('data-month');
        if (action === 'cal-month') {
            if (kind === 'pay') state.payMonth = month;
            else if (kind === 'my') state.myMonth = month;
            else state.cardMonth = month;
            // Меняется только сетка: выбранная неделя и суммы под ней остаются.
            btn.closest('.cal').outerHTML = calendarHtml(kind, wk, month);
            return;
        }
        const week = btn.getAttribute('data-week');
        // null — текущая: после полуночи воскресенья она сменится сама.
        const value = week === weekStartIso(todayIso(), wk.start_day) ? null : week;
        // Месяц остаётся тот, в котором нажали.
        const shown = (kind === 'pay' ? state.payMonth : kind === 'my' ? state.myMonth : state.cardMonth) ||
            calendarMonth(wk);
        if (kind === 'pay') {
            state.payWeek = value;
            state.payMonth = shown;
            refreshMoneyTable(true);
        } else if (kind === 'my') {
            state.myWeek = value;
            state.myMonth = shown;
            loadMyMoney();
        } else {
            state.cardWeek = value;
            state.cardMonth = shown;
            // Пока неделя не пришла, «Выплачено» у прежней не нажимается (доска #66).
            $('#userSummaryBody').setAttribute('aria-busy', 'true');
            refreshUserSummary();
        }
    }
    /* ========================================================
     * 19a. ЭКРАН РАБОТНИКА (только работник; у руководителя — дашборд, 64_dash.js)
     *      Доска #27: четыре вкладки внизу, той же панелью, что у руководителя —
     *      «Сегодня», «Часы», «Деньги», «Инвентарь».
     *      Часы пишет руководитель; работник ничего не вводит.
     * ======================================================== */
    const HOURS_FIRST = 5;  // строк часов сразу
    const HOURS_MORE = 10;  // сколько добавляет «Показать раньше»

    async function loadToday() {
        showScreen('loading');
        try {
            state.meToday = await api.meToday();
            state.meTodayAt = todayIso();
        } catch (err) {
            if (state.view !== 'loading') return;
            // Без связи — то, что уже загружено сегодня; вчерашнее под «Сегодня» не остаётся.
            if (state.meToday && !isOld(state.meTodayAt)) renderToday();
            else renderError(err.message);
            return;
        }
        // Пока грузилось, человек открыл другую вкладку — не перебрасываем его обратно.
        if (state.view !== 'loading') return;
        state.meHist = null;
        state.money = null;
        state.myWeek = null;
        state.myMonth = null;
        state.meHistError = '';
        state.moneyError = '';
        state.histShown = HOURS_FIRST;
        renderToday();
        loadWorkerData();
    }

    // Часы и деньги догружаются сами и не задерживают экран. Уже показанное
    // при обновлении не пропадает, пока не пришло новое.
    function loadWorkerData() {
        // seq: ответ от прошлого захода не должен затереть свежий.
        const seq = ++state.workerSeq;
        api.meHistory().then((rows) => {
            if (seq !== state.workerSeq) return;
            state.meHist = rows;
            state.meHistError = '';
            renderMyHours();
        }).catch((err) => {
            if (seq !== state.workerSeq || state.meHist) return;
            state.meHistError = err.message;
            renderMyHours();
        });
        loadMyMoney();
    }

    // Деньги за показанную неделю; листание недель грузит только их, часы не трогает.
    function loadMyMoney() {
        const seq = ++state.moneySeq;
        api.meMoney(state.myWeek).then((m) => {
            if (seq !== state.moneySeq) return;
            state.money = m;
            state.moneyError = '';
            renderMyMoney();
        }).catch((err) => {
            if (seq !== state.moneySeq) return;
            if (state.money) {
                // Не загрузилась другая неделя — остаёмся на показанной.
                const wk = state.money.week;
                state.myWeek = wk && !wk.is_current ? wk.week_start : null;
                toast(err.message, 'error');
                return;
            }
            state.moneyError = err.message;
            renderMyMoney();
        });
    }

    // Вкладка работника: «Сегодня» перечитывается целиком, остальные открываются
    // сразу с тем, что уже есть, и тихо обновляются.
    function openWorkerTab(name) {
        if (name === 'today') return loadToday();
        state.myMonth = null; // календарь открывается на месяце выбранной недели
        renderMyHours();
        renderMyMoney();
        showScreen(name);
        loadWorkerData();
        return null;
    }

    // Приложение открыли снова (Telegram держит его свёрнутым): без нажатий подтянуть
    // свежее — часы, которые руководитель записал, пока оно было закрыто (доска #30).
    async function refreshWorkerOnShow() {
        if (document.visibilityState !== 'visible' || isManager()) return;
        if (['today', 'my-hours', 'my-money', 'my-items'].indexOf(state.view) === -1) return;
        const show = (html) => {
            renderScreenDates();
            $('#todayBody').innerHTML = html;
        };
        try {
            const fresh = await api.meToday();
            if (['today', 'my-hours', 'my-money', 'my-items'].indexOf(state.view) === -1) return;
            state.meToday = fresh;
            state.meTodayAt = todayIso();
            show(todayJobsHtml());
        } catch (err) {
            // Тихо остаётся то, что было, — кроме вчерашнего под «Сегодня» (доска #46).
            if (isOld(state.meTodayAt)) show(wkNote(t('offlineOld')));
            return;
        }
        loadWorkerData();
    }

    function renderToday() {
        $('#todayBody').innerHTML = todayJobsHtml();
        renderMyHours();
        renderMyMoney();
        showScreen('today');
    }

    function wkCard(html) { return '<div class="card wk-card">' + html + '</div>'; }
    // Работа — того же цвета и с тем же рисунком, что у руководителя (доска #74).
    function wkJobCard(title, html) {
        return '<div class="card wk-card ' + jobCls(title) + '">' + jobArtHtml(title) +
            '<div class="wk-job">' + escapeHtml(title) + '</div>' + html + '</div>';
    }
    function wkNote(text) { return wkCard('<div class="wk-note">' + escapeHtml(text) + '</div>'); }
    const WK_SKELETON = '<div class="skeleton skeleton--card"></div>';

    // Куда ехать, решает сервер (точка, ссылка или адрес); открываем только http/https.
    function mapHref(loc) {
        const url = String(loc.map_url || '').trim();
        return /^https?:\/\//i.test(url) ? url : '';
    }

    function todayJobsHtml() {
        const tasks = (state.meToday && state.meToday.tasks) || [];
        if (!tasks.length) {
            // «Ещё никого не расставили» и «расставили без вас» — разные вещи (доска #63).
            const planned = state.meToday && state.meToday.day_planned;
            return wkCard('<div class="wk-job" data-testid="no-work">' +
                escapeHtml(planned ? t('todayNoTasks') : t('todayNotPlaced')) + '</div>');
        }
        const fact = (label, valueHtml) =>
            '<div class="wk-fact"><span class="wk-label">' + escapeHtml(label) + '</span>' +
            valueHtml + '</div>';
        return tasks.map((tk) => {
            const fields = (tk.locations || []).map((loc) => {
                const href = mapHref(loc);
                return fact(t('todayField'),
                    '<span class="wk-strong">' + escapeHtml(loc.name) + '</span>') +
                    (href
                        ? '<a class="wk-map" data-action="open-map" target="_blank" rel="noopener" href="' +
                          escapeHtml(href) + '">' + PIN_ICON + escapeHtml(t('todayMap')) + '</a>'
                        : '') +
                    // «Как проехать»: голосовое, текст или оба — что есть (доска #55).
                    (loc.voice || loc.note ? fact(t('todayHowTo'),
                        (loc.voice ? voicePlayHtml(loc.id, loc.voice, t('voiceListen')) : '') +
                        (loc.note ? '<div class="wk-howto">' + escapeHtml(loc.note) + '</div>' : '') +
                        // Пометку перевели (доска #82): как написал руководитель — по нажатию.
                        (loc.note_original ? '<button type="button" class="btn btn-small" data-action="note-original" ' +
                            'aria-expanded="false" data-testid="note-original">' + escapeHtml(t('showOriginal')) +
                            '</button><div class="wk-howto" data-testid="note-original-text" hidden>' +
                            escapeHtml(loc.note_original) + '</div>' : '')) : '');
            }).join('');
            return wkJobCard(tk.title,
                // Часы, которые руководитель записал за сегодня (доска #30).
                (num(tk.my_hours_today) > 0
                    ? '<div class="wk-fact" data-testid="today-hours"><span class="wk-label">' +
                      escapeHtml(t('todayHoursLabel')) + '</span><span class="wk-strong">' +
                      escapeHtml(fmtHoursUnit(tk.my_hours_today)) + '</span></div>'
                    : '') +
                fields);
        }).join('');
    }

    function toggleOriginal(btn) {
        const text = btn.nextElementSibling;
        text.hidden = !text.hidden;
        btn.textContent = text.hidden ? t('showOriginal') : t('hideOriginal');
        btn.setAttribute('aria-expanded', String(!text.hidden));
    }

    // «сб, 19 декабря»
    function fmtDayLong(iso) {
        return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(),
            { weekday: 'short', day: 'numeric', month: 'long' });
    }

    // «1 декабря»
    function hoursRowHtml(r) {
        // «Было» сервер отдаёт только если часы сейчас другие (руководитель исправил).
        const changed = r.hours_was === null || r.hours_was === undefined ? ''
            : '<div class="wk-changed" data-testid="hours-changed">' +
              escapeHtml(t('hoursChanged', {
                  was: fmtHoursUnit(r.hours_was), now: fmtHoursUnit(r.hours)
              })) + '</div>';
        return '<div class="wk-row" data-testid="history-row">' +
            (r.task_title ? jobMark(r.task_title) : '') + '<div class="wk-row__main">' +
            '<div class="wk-day">' + escapeHtml(fmtDayLong(r.date)) + '</div>' +
            '<div class="wk-place">' + escapeHtml(r.location || r.task_title || '') + '</div>' +
            changed + '</div>' +
            '<div class="wk-num">' + escapeHtml(fmtHoursUnit(r.hours)) + '</div></div>';
    }

    function renderMyHours() {
        const box = $('#myHours');
        if (!box) return;
        const rows = state.meHist;
        if (state.meHistError) box.innerHTML = wkNote(state.meHistError);
        else if (!rows) box.innerHTML = WK_SKELETON;
        else if (!rows.length) box.innerHTML = wkNote(t('myHoursEmpty'));
        else {
            box.innerHTML = wkCard(rows.slice(0, state.histShown).map(hoursRowHtml).join('') +
                (rows.length > state.histShown
                    ? '<button type="button" class="btn btn--outline btn--block wk-older" data-action="more-hours">' +
                      escapeHtml(t('showOlder')) + '</button>'
                    : ''));
        }
    }

    function showMoreHours() {
        state.histShown += HOURS_MORE;
        renderMyHours();
    }

    // Деньги и вещи на руках приходят одним ответом (/me/money).
    function renderMyMoney() {
        const slot = $('#todayPayCard');
        const items = $('#myItems');
        if (!slot || !items) return;
        const m = state.money;
        if (state.moneyError || !m) {
            const html = state.moneyError ? wkNote(state.moneyError) : WK_SKELETON;
            slot.innerHTML = html;
            items.innerHTML = html;
            return;
        }
        // Доска #60: календарь, под ним показанная неделя и весь долг отдельной рамкой.
        const wk = m.week;
        const entry = wk.state === 'none' ? null : { state: wk.state, sum: wk.amount };
        const owed = Math.max(num(wk.owed_now), 0);
        // Доска #75: рамку с долгом не показываем, когда в ней та же сумма, что крупно сверху.
        const repeats = !!entry && entry.state === 'due' && num(entry.sum).toFixed(2) === owed.toFixed(2);
        const days = daysKey('my', wk, wk, 'me');
        slot.innerHTML = calendarHtml('my', wk, state.myMonth) +
            '<div class="week-head" data-testid="pay-topay">' + weekHeadHtml(wk, entry, true, days) +
            weekStatusHtml(wk) + '</div>' + weekFactsHtml(wk, true, days) +
            (wk.all_paid ? allPaidHtml('pay-owed', wk)
                : repeats ? '' : '<div class="week-total' + (owed > 0 ? ' week-total--due' : '') +
                  '" data-testid="pay-owed"><span>' + escapeHtml(t('owedMeNow')) + '</span><b>' +
                  escapeHtml(fmtMoneyShort(owed)) + '</b></div>') +
            (num(wk.ahead) > 0
                ? '<p class="wk-note" data-testid="pay-ahead">' +
                  escapeHtml(t('weekAhead', { sum: fmtMoneyShort(wk.ahead) })) + '</p>'
                : '') +
            // Доска #43: что отдали — выплаты и авансы, отменённые зачёркнуты.
            ((m.payments || []).length
                ? '<div class="card wk-card" data-testid="my-payments">' +
                  '<div class="card-title">' + escapeHtml(t('givenTitleMine')) + '</div>' +
                  m.payments.map((p) => givenRowHtml(p, {})).join('') + '</div>'
                : '');
        const inventory = m.inventory || [];
        items.innerHTML = inventory.length
            ? wkCard(inventory.map((i) =>
                '<div class="wk-row" data-testid="my-item"><span>' + escapeHtml(i.name) + '</span>' +
                '<span class="wk-num wk-num--sm">' + escapeHtml(t('invPcs', { n: i.qty })) +
                '</span></div>').join(''))
            : wkNote(t('moneyNoInventory'));
    }

    /* ========================================================
     * «Что отдали» (доска #43): выплаты и авансы, отмена ошибочных.
     * У руководителя — шторка из «Денег» и блок в карточке человека (с кнопкой
     * «Отменить»), у работника — список на «Моих деньгах».
     * ======================================================== */
    const GIVEN_STEP = 30;
    const GIVEN_ON_CARD = 5;

    function givenWhat(p) {
        return p.kind === 'advance' ? t('givenAdvance')
            : p.week ? t('givenPayoutWeek', { r: fmtWeekDays(p.week, addDaysIso(p.week, 6)) })
                : t('givenPayout');
    }

    // opts.who — показать имя (общий список), opts.open — строка открывает выплату (доска #75:
    // «Отменить» только внутри, чтобы не задеть случайно). Отменённая запись остаётся в списке
    // зачёркнутой и не нажимается.
    function givenRowHtml(p, opts) {
        const off = !!p.cancelled_at;
        const when = fmtDayMonth(p.date);
        if (opts.open && !off) {
            const what = p.week ? t('givenForWeek', { r: fmtWeekDays(p.week, addDaysIso(p.week, 6)) })
                : givenWhat(p);
            return '<div class="pay-item" data-testid="given-row">' +
                '<button type="button" class="row-line row-line--btn pay-person" data-action="given-entry"' +
                ' data-kind="' + escapeHtml(p.kind) + '" data-id="' + escapeHtml(p.id) + '">' +
                '<span class="pay-person__main"><span class="row-line__name">' +
                escapeHtml(opts.who ? p.name : when) + '</span><span class="pay-person__sub muted">' +
                escapeHtml(opts.who ? when + ' · ' + what : what) + '</span></span>' +
                '<span class="pay-person__net">' + escapeHtml(fmtMoneyShort(p.amount)) + '</span>' +
                '<span class="pay-person__go" aria-hidden="true">›</span></button></div>';
        }
        let note = '';
        if (off) {
            const d = fmtDayMonth(p.cancelled_at.slice(0, 10));
            note = '<div class="given__note">' + escapeHtml(p.cancelled_by
                ? t('givenCancelledBy', { d: d, name: p.cancelled_by })
                : t('givenCancelled', { d: d })) + '</div>';
        }
        return '<div class="given' + (off ? ' given--off' : '') + '" data-testid="given-row">' +
            '<div class="given__line"><span class="given__main">' +
            (opts.who ? '<span class="given__name">' + escapeHtml(p.name) + '</span>' : '') +
            '<span class="given__what">' + escapeHtml(when + ' · ' + givenWhat(p)) + '</span></span>' +
            '<span class="given__sum">' + escapeHtml(fmtMoneyShort(p.amount)) + '</span></div>' +
            note + '</div>';
    }

    // Открытая выплата или аванс: сколько, за что, когда — и «Отменить». Из списка «Выплаты»
    // закрытие возвращает в список, из карточки человека — в карточку.
    function openGivenEntry(kind, id) {
        const p = (state.givenById || {})[kind + ':' + id];
        if (!p || p.cancelled_at) return;
        const list = document.querySelector('#sheetRoot .sheet #givenList');
        const top = list ? list.closest('.sheet').scrollTop : 0;
        const view = state.view;
        // Переход на другой экран тоже закрывает окно: список возвращаем, только если остались здесь.
        const back = () => setTimeout(() => {
            if (state.view === view && !$('#sheetRoot').innerHTML) showGivenSheet(top);
        }, 0);
        const advance = p.kind === 'advance';
        const what = givenWhat(p);
        openSheet('<div data-testid="given-entry"><h3 class="sheet__title">' + escapeHtml(p.name) + '</h3>' +
            '<div class="week-head"><div class="week-head__big">' + escapeHtml(fmtMoneyShort(p.amount)) +
            '</div></div><p class="given__facts muted">' +
            escapeHtml(what.charAt(0).toUpperCase() + what.slice(1) + '.') + '<br>' +
            escapeHtml(advance ? t('givenAdvanceOn', { d: fmtDayMonth(p.date) })
                : t('givenPaidOn', { d: fmtDayMonth(p.date) })) + '</p>' +
            '<button type="button" class="btn btn--danger btn--block btn--big" data-action="given-cancel"' +
            ' data-kind="' + escapeHtml(p.kind) + '" data-id="' + escapeHtml(p.id) + '">' +
            escapeHtml(advance ? t('givenCancelAdvanceBtn') : t('givenCancelPayoutBtn')) + '</button>' +
            sheetExitHtml('close') + '</div>', list ? back : null);
    }

    // Список в box с сервера: userId — одного человека (null — всех), more — что под списком.
    async function loadGiven(box, userId, limit, who, moreHtml) {
        const token = {};
        box.givenToken = token;
        try {
            const h = await api.payHistory(userId, limit);
            if (box.givenToken !== token || !box.isConnected) return;
            state.givenById = state.givenById || {};
            h.items.forEach((p) => { state.givenById[p.kind + ':' + p.id] = p; });
            box.innerHTML = h.items.length
                ? '<div class="list pay-list">' +
                  h.items.map((p) => givenRowHtml(p, { who: who, open: true })).join('') + '</div>' +
                  (h.more ? moreHtml : '')
                : '<p class="screen-message">' + escapeHtml(t('givenEmpty')) + '</p>';
        } catch (err) {
            if (box.givenToken !== token) return;
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    // Шторка: всех (из «Денег») или одного человека (из его карточки).
    function openGivenSheet(userId, name) {
        state.givenSheet = { userId: userId, name: name, limit: GIVEN_STEP };
        showGivenSheet(0);
    }

    // top — где список стоял до того, как открыли выплату.
    async function showGivenSheet(top) {
        const ctx = state.givenSheet;
        if (!ctx) return;
        const sheet = openSheet('<h3 class="sheet__title">' +
            escapeHtml(t('givenTitle') + (ctx.name ? ' · ' + ctx.name : '')) + '</h3>' +
            '<div id="givenList" data-testid="given-list"><div class="skeleton skeleton--card"></div></div>' +
            sheetExitHtml('close'));
        await refreshGivenSheet();
        if (sheet.isConnected) sheet.scrollTop = top;
    }

    function refreshGivenSheet() {
        const box = $('#givenList');
        const ctx = state.givenSheet;
        if (!box || !ctx) return null;
        return loadGiven(box, ctx.userId, ctx.limit, !ctx.userId,
            '<button type="button" class="btn btn--ghost btn--block" data-action="given-more">' +
            escapeHtml(t('givenMore')) + '</button>');
    }

    function showMoreGiven() {
        if (!state.givenSheet) return;
        state.givenSheet.limit += GIVEN_STEP;
        refreshGivenSheet();
    }

    // Последние записи в карточке человека; остальные — в шторке.
    function loadPersonGiven(userId) {
        const box = $('#personGiven');
        if (!box) return null;
        return loadGiven(box, userId, GIVEN_ON_CARD, false,
            '<button type="button" class="btn btn--ghost btn--block" data-action="person-given-all">' +
            escapeHtml(t('givenAll')) + ' ›</button>');
    }

    // «Отменить»: спрашиваем с именем и суммой, долг возвращается сразу.
    async function cancelGiven(kind, id, btn) {
        const p = (state.givenById || {})[kind + ':' + id];
        if (!p || state.givenBusy) return;
        state.givenBusy = true;
        const exit = btn.parentElement.querySelector('.sheet__exit');
        btn.disabled = true;
        if (exit) exit.disabled = true;
        try {
            const vars = { sum: fmtMoneyShort(p.amount), name: p.name, d: fmtDayMonth(p.date) };
            const ok = await askConfirm(kind === 'advance'
                ? t('givenCancelAdvanceConfirm', vars) : t('givenCancelPayoutConfirm', vars));
            if (!ok) return;
            try {
                if (kind === 'advance') await api.cancelAdvance(id);
                else await api.cancelPayout(id);
                toast(t('givenCancelDone'), 'success');
            } catch (err) {
                toast(err.message, 'error');
            }
            // Окно выплаты закрывается (из списка — обратно в него), суммы перечитываются.
            // Закрыли, пока шла отмена, — список уже открыт и прочитан до неё: читаем снова.
            if (btn.isConnected) closeSheet();
            else refreshGivenSheet();
            if (state.view === 'money') savePayPlace();
            await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        } finally {
            state.givenBusy = false;
            btn.disabled = false;
            if (exit) exit.disabled = false;
        }
    }
    /* ========================================================
     * 19c. Вкладка «Деньги» руководителя (рисует 63_money_manager.js).
     *      У работника деньги — прямо на его экране (60_today.js).
     * ======================================================== */
    async function loadMoney() {
        showScreen('loading');
        try {
            state.money = await api.meMoney();
            renderMoney();
        } catch (err) { renderError(err.message); }
    }

    function renderMoney() {
        const m = state.money;
        const body = $('#moneyBody');
        if (!m) { showScreen('money'); return; }
        // v5 §3.2: у руководителя «Деньги» — сводка по всем сотрудникам
        renderMoneyManager(body);
    }

    /* --- Доска #29: «Деньги» руководителя — по неделям --- */
    // Вверху календарь (59a_week_calendar.js), под ним показанная неделя: сколько отдать за неё
    // и люди. Нажатие на человека — его неделя и кнопки выплат (доска #32, #60).

    async function renderMoneyManager(body) {
        body.innerHTML = '<div id="payTable"></div>';
        showScreen('money');
        if (!state.users) {
            api.getUsers().then((u) => { state.users = u; }).catch(() => {});
        }
        await refreshMoneyTable();
    }

    // Три кнопки одним рядом над списком людей (доска #75): под тридцатью строками их не видно.
    // «Отчёты» раньше жили в ☰; теперь — отсюда, вкладка «Деньги» остаётся подсвеченной.
    function moneyActionsHtml() {
        const button = (action, label) => '<button type="button" class="btn btn--ghost" data-action="' +
            action + '">' + escapeHtml(label) + '</button>';
        return '<div class="money-actions">' + button('pay-advance-open', t('moneyGiveAdvance')) +
            button('given-open', t('givenTitle')) + button('open-reports', t('moneyOpenReports')) + '</div>';
    }

    // Строка человека: имя и сумма именно за эту неделю; подробности и выплата — по нажатию.
    // inRest — в «Остальных»: там же видно, что за другие недели человеку ещё не отдано.
    function payRowHtml(r, inRest) {
        const w = state.payWeekData;
        const past = w.week_end < todayIso();
        const mark = r.state === 'due' && !past ? null
            : r.state !== 'none' ? calendarMark({ state: r.state }, past, false) : null;
        const other = inRest ? otherDue(r.owed_now, r.week_pay) : 0;
        // Доска #44: часы по 0 € и люди без ставки видны в списке (нажать — неделя человека).
        const warn = num(r.zero_hours)
            ? t('zeroHours', { h: fmtHoursNum(r.zero_hours) })
            : (!num(r.rate) && !r.is_manager ? t('rateNoneShort') : '');
        return '<div class="pay-item" data-name="' + escapeHtml(r.name) + '">' +
            '<button type="button" class="row-line row-line--btn pay-person" data-testid="pay-row"' +
            ' data-action="pay-week-person" data-user="' + escapeHtml(r.user_id) + '">' +
            '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(r.name) + '</span>' +
            (other > 0 ? '<span class="pay-person__sub warn-text" data-testid="pay-other">' +
                escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</span>' : '') +
            advanceLinesHtml(r, 'span', 'pay-person__sub muted') +
            (warn ? '<span class="pay-person__sub warn-text" data-testid="pay-norate">' +
                escapeHtml(warn) + '</span>' : '') + '</span>' +
            '<span class="pay-person__net">' +
            (r.state === 'none' ? '' : escapeHtml(fmtMoneyShort(r.amount))) +
            (mark ? '<small class="pay-person__state cal__money--' + mark.cls + '">' +
                escapeHtml(mark.text) + '</small>' : '') +
            '</span><span class="pay-person__go" aria-hidden="true">›</span></button></div>';
    }

    // Кнопки выплат (доска #66), одни в окне человека и в его карточке. week — «Выплачено»
    // у показанной недели, rest — остальные неотданные недели, у каждой своя, и «Выплатить всё».
    // p — строка «Денег» или неделя из карточки: {due, week_pay, owed_now}.
    function payButtons(userId, p, weekStart, startDay) {
        const user = ' data-user="' + escapeHtml(userId) + '"';
        const one = (start, cls) => '<button type="button" class="btn ' + cls + '" data-action="pay-one"' +
            user + ' data-week="' + escapeHtml(start) + '">' + escapeHtml(t('payMarkPaid')) + '</button>';
        const due = p.due || [];
        const others = due.filter((d) => d.week_start !== weekStart);
        const other = otherDue(p.owed_now, p.week_pay);
        let rest = other > 0 ? '<p class="week-other pay-due-head warn-text" data-testid="pay-other">' +
            escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</p>' : '';
        if (others.length) {
            rest += '<div class="pay-due">' + others.map((d) =>
                '<div class="pay-due__row" data-testid="pay-due-week">' +
                '<span class="pay-person__main"><span>' + escapeHtml(weekTitle(d.week_start, startDay)) +
                '</span><b>' + escapeHtml(fmtMoneyShort(d.pay)) + '</b></span>' +
                one(d.week_start, 'btn--outline btn-small') + '</div>').join('') + '</div>';
        }
        // «Всё» — кроме случая, когда это то же самое, что кнопка единственной недели.
        if (num(p.owed_now) > 0 && !(due.length === 1 && num(due[0].pay) === num(p.owed_now))) {
            rest += '<button type="button" class="btn btn--outline btn--block" data-action="pay-everything"' +
                user + '>' + escapeHtml(t('payEverything', { sum: fmtMoneyShort(p.owed_now) })) + '</button>';
        }
        return {
            week: num(p.week_pay) > 0 ? one(weekStart, 'btn--primary btn--block btn--big') : '',
            rest: rest
        };
    }

    // Неделя одного человека: что заработал, что взял, что отдать — и кнопки выплат.
    function openWeekPerson(userId) {
        const w = state.payWeekData;
        const r = (state.payRows || []).find((x) => x.user_id === userId);
        if (!w || !r) return;
        const user = ' data-user="' + escapeHtml(r.user_id) + '"';
        const pay = payButtons(r.user_id, r, w.week_start, w.start_day);
        const entry = r.state === 'none' ? null : { state: r.state, sum: r.amount };
        const days = daysKey('pay', w, r, r.user_id);
        let html = '<div class="week-head" data-testid="week-person">' +
            '<h3 class="sheet__title">' + escapeHtml(r.name) + '</h3>' +
            weekHeadHtml(w, entry, false, days) +
            weekStatusHtml(r) + '</div>' + weekFactsHtml(r, false, days);
        if (num(r.ahead) > 0) {
            html += '<p class="pay-note muted" data-testid="pay-ahead">' +
                escapeHtml(t('weekAhead', { sum: fmtMoneyShort(r.ahead) })) + '</p>';
        }
        html += pay.week + pay.rest;
        if (r.all_paid) html += allPaidHtml('pay-all-paid', r);
        html += '<button type="button" class="btn btn--ghost btn--block" data-action="pay-person"' + user + '>' +
            escapeHtml(t('openCard')) + '</button>' + sheetExitHtml('close');
        openSheet(html);
    }

    // Уходя из «Денег» (карточка человека) или перерисовывая их, запоминаем место.
    function savePayPlace() {
        const rest = $('#payTable .pay-rest');
        state.payPlace = { y: window.scrollY, rest: !!(rest && rest.open) };
    }

    function restorePayPlace() {
        const place = state.payPlace;
        if (!place || state.view !== 'money') return;
        state.payPlace = null;
        const rest = $('#payTable .pay-rest');
        if (rest && place.rest) rest.open = true;
        window.scrollTo(0, place.y);
    }

    // «Найти…»: прячет чужие строки, не перерисовывая список (курсор остаётся в поле).
    function filterPayRows() {
        const box = $('#payTable');
        if (!box) return;
        const q = String(state.payQuery || '').trim();
        let found = 0;
        box.querySelectorAll('.pay-item').forEach((el) => {
            const ok = matchesQuery(el.getAttribute('data-name'), q);
            el.hidden = !ok;
            if (ok) found++;
        });
        // совпадение может быть среди «остальных» — раскрываем их
        const rest = box.querySelector('.pay-rest');
        if (rest && q) rest.open = true;
        const none = box.querySelector('[data-testid="pay-none"]');
        if (none) none.hidden = !q || found > 0;
        // Ищут одного — кнопки «всем» не видно (доска #62). Место остаётся: поле поиска
        // не прыгает, пока в него печатают.
        const all = box.querySelector('.pay-all');
        if (all) all.classList.toggle('pay-all--off', !!q);
    }

    // Отдали деньги: amounts — сколько каждому, expected — «должны сейчас», что было на экране.
    // week — первый день недели, за которую платят; null — весь долг.
    // sheet — вопрос «Сколько отдали» про одного человека: если его не закрыли, пока шёл
    // запрос, вместо него снова окно человека, пока ему есть что отдать (доска #66).
    async function sendPay(rows, amounts, week, sheet, top) {
        const expected = {};
        rows.forEach((r) => { expected[r.user_id] = r.owed_now; });
        const body = { amounts: amounts, expected: expected };
        if (week) body.week = week;
        const scroll = window.scrollY;
        const view = state.view;
        try {
            await api.pay(body);
            if (!sheet) closeSheet();
            toast(t('payMarked'), 'success');
        } catch (err) {
            // Сумма изменилась или уже выплатили с другого телефона — показать свежее.
            if (!sheet) closeSheet();
            toast(err.message, 'error');
        }
        // Заплатили из карточки человека — перечитывается она, иначе «Деньги».
        await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        // Список недель длинный: остаёмся там же, где нажали.
        if (state.view === view) window.scrollTo(0, scroll);
        if (!sheet || !sheet.isConnected) return;
        const row = state.view === 'money' && (state.payRows || []).find((r) => r.user_id === rows[0].user_id);
        if (row && (row.due.length || otherDue(row.owed_now, 0))) {
            openWeekPerson(row.user_id);
            document.querySelector('#sheetRoot .sheet').scrollTop = top;
        } else closeSheet();
    }

    // Кому платят: открытая карточка человека или строка «Денег».
    function payTarget(userId) {
        if (state.view === 'user-summary') {
            const s = state.summary;
            return s && s.id === userId
                ? Object.assign({ user_id: s.id, name: s.name }, s.week) : null;
        }
        const row = (state.payRows || []).find((r) => r.user_id === userId);
        return row ? Object.assign({ start_day: state.payWeekData.start_day }, row) : null;
    }

    // Кому есть что отдать за показанную неделю.
    function payableRows() {
        return (state.payRows || []).filter((r) => num(r.week_pay) > 0);
    }

    // «Выплатить» одному: одна неделя (week) или весь долг; сумму можно уменьшить.
    function openPayOne(userId, week) {
        const row = payTarget(userId);
        if (!row) return;
        const due = (row.due || []).filter((d) => !week || d.week_start === week);
        const limit = week ? (due[0] || {}).pay : row.owed_now;
        if (!(num(limit) > 0)) return;
        const line = (label, sum) =>
            '<div class="pay-row"><span class="pay-row__label">' + escapeHtml(label) +
            '</span><span class="pay-row__sum">' + escapeHtml(fmtMoneyShort(sum)) + '</span></div>';
        // Где прокрутили окно человека: после отметки вернёмся к тому же месту списка.
        const win = document.querySelector('#sheetRoot .sheet');
        const top = win ? win.scrollTop : 0;
        // Весь долг может быть на копейку больше суммы недель (округление) — покажем отдельно.
        const rest = week ? 0 : Math.round(num(limit) * 100 - num(sumOf(due, 'pay')) * 100) / 100;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(row.name) + '</h3>' +
            due.map((d) => line(weekTitle(d.week_start, row.start_day), d.pay)).join('') +
            (rest > 0 ? line(t('payRounding'), rest) : '') +
            (!week && due.length + (rest > 0 ? 1 : 0) > 1 ? line(t('weekPayTotal'), limit) : '') +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('payGiven')) + '</span>' +
            '<input type="text" id="payAmount" inputmode="decimal" autocomplete="off" value="' +
            escapeHtml(limit) + '"></label>' +
            '<p class="pay-note muted">' +
            escapeHtml(week ? t('payRestWeekNote') : t('payRestNote')) + '</p>' +
            '<p class="form-error" id="payError" hidden></p>' +
            '<button type="button" class="btn btn--primary btn--block btn--big" data-testid="pay-give">' +
            escapeHtml(t('payGive', { sum: fmtMoneyShort(limit) })) + '</button>' + sheetExitHtml() +
            '</div>');
        const input = sheet.querySelector('#payAmount');
        const btn = sheet.querySelector('[data-testid="pay-give"]');
        const errBox = sheet.querySelector('#payError');
        input.addEventListener('input', () => {
            errBox.hidden = true;
            const v = parseDecimalInput(input.value);
            btn.textContent = t('payGive', { sum: fmtMoneyShort(v > 0 ? v : 0) });
        });
        btn.addEventListener('click', async () => {
            const v = parseDecimalInput(input.value);
            if (!(v > 0) || v > num(limit)) {
                errBox.textContent = t('payAmountError', { sum: fmtMoneyShort(limit) });
                errBox.hidden = false;
                return;
            }
            if (state.payMarking) return;
            state.payMarking = true;
            btn.disabled = true;
            sheet.querySelector('.sheet__exit').disabled = true;
            try {
                const amounts = {};
                amounts[row.user_id] = v.toFixed(2);
                await sendPay([row], amounts, week, sheet, top);
            } finally {
                state.payMarking = false;
            }
        });
    }

    // «Всем выплачено»: каждому — только показанная неделя, долг других недель остаётся.
    async function payAll(btn) {
        const rows = payableRows();
        if (!rows.length || state.payMarking || String(state.payQuery || '').trim()) return;
        const shown = state.payWeekData;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payWeekAllConfirm', {
                r: weekTitle(shown.week_start, shown.start_day), n: rows.length,
                sum: fmtMoneyShort(sumOf(rows, 'week_pay'))
            }));
            if (!ok) return;
            const amounts = {};
            rows.forEach((r) => { amounts[r.user_id] = r.week_pay; });
            await sendPay(rows, amounts, shown.week_start);
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function sumOf(rows, key) {
        return rows.reduce((sum, r) => sum + Math.round(num(r[key]) * 100), 0) / 100;
    }

    // Вверху «Денег» (доска #62): кнопка «всем выплачено» или, когда за неделю отдавать
    // уже нечего, отметка. Отметки нет, если никто не заработал, неделя только
    // «рассчитана» или есть расчёт с этой недели и позже, деньги по которому не отданы.
    function payAllHtml(w) {
        const rows = payableRows();
        if (rows.length) {
            return '<div class="pay-all"><button type="button" class="btn btn--primary btn--block btn--big" ' +
                'data-action="pay-all">' + escapeHtml(t('payWeekAll')) + '</button></div>';
        }
        const notGiven = (w.rows || []).some((r) => r.status === 'settled') ||
            (w.unpaid || []).some((u) => u.date >= w.week_start);
        if (!(num(w.totals.gross) > 0) || notGiven) return '';
        const notes = [];
        if (w.hours_missing) notes.push(t('weekPaidNoHours'));
        if (w.zero_rate) notes.push(t('weekPaidNoRate'));
        return '<div class="pay-done" data-testid="pay-all-done"><p class="pay-done__title">' +
            escapeHtml(w.is_current ? t('weekAllPaidThis')
                : t('weekAllPaid', { r: fmtWeekDays(w.week_start, w.week_end) })) + '</p>' +
            notes.map((n) => '<p class="warn-text">' + escapeHtml(n) + '</p>').join('') + '</div>';
    }

    function unpaidHtml(unpaid) {
        if (!unpaid.length) return '';
        return '<div class="card pay-unpaid" data-testid="pay-unpaid">' +
            '<div class="card-title">' + escapeHtml(t('payUnpaidTitle')) + '</div>' +
            unpaid.map((u, i) =>
                '<div class="pay-unpaid__row" data-testid="pay-unpaid-row">' +
                '<span class="pay-person__main"><span class="row-line__name">' + escapeHtml(u.name) + '</span>' +
                '<span class="pay-person__sub muted">' +
                escapeHtml(fmtDayMonth(u.date) + ' · ' + fmtMoneyShort(u.net)) + '</span></span>' +
                '<button type="button" class="btn btn--outline btn-small" data-action="pay-mark" data-row="' + i + '">' +
                escapeHtml(t('payMarkPaid')) + '</button></div>').join('') +
            '</div>';
    }

    // «Выплачено»: работник увидит это на своём экране.
    async function markPaid(index, btn) {
        const row = state.payWeekData && (state.payWeekData.unpaid || [])[index];
        if (!row || state.payMarking) return;
        state.payMarking = true;
        btn.disabled = true;
        try {
            const ok = await askConfirm(t('payMarkConfirm', {
                name: row.name, sum: fmtMoneyShort(row.net), d: fmtDayMonth(row.date)
            }));
            if (!ok) return;
            try {
                for (const id of row.ids) {
                    await api.setPayoutStatus(id, { status: 'paid', actor_id: state.user.id });
                }
                toast(t('payMarked'), 'success');
            } catch (err) {
                toast(err.message, 'error');
            }
            await refreshMoneyTable();
        } finally {
            state.payMarking = false;
            btn.disabled = false;
        }
    }

    function weekdayName(i) {
        // 1 января 2024 — понедельник
        const s = new Date(2024, 0, 1 + i).toLocaleDateString(localeTag(), { weekday: 'long' });
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    function weekStartHtml(current) {
        const opts = [0, 1, 2, 3, 4, 5, 6].map((i) =>
            '<option value="' + i + '"' + (i === current ? ' selected' : '') + '>' +
            escapeHtml(weekdayName(i)) + '</option>').join('');
        return '<label class="form-field week-start"><span class="form-label">' +
            escapeHtml(t('weekStartLabel')) + '</span>' +
            '<select id="weekStart" data-testid="week-start">' + opts + '</select></label>';
    }

    async function saveWeekStart(value) {
        try {
            await api.setWeekStart({ week_start: value });
            state.payWeek = null;
            state.payMonth = null;
            toast(t('weekStartSaved'), 'success');
        } catch (err) {
            toast(err.message, 'error');
        }
        await refreshMoneyTable();
    }

    // keep — нажали на неделю в календаре: прежний экран остаётся, пока не пришла новая,
    // иначе список мигает и прыгает. Кнопки выплат на это время не нажимаются.
    async function refreshMoneyTable(keep) {
        const box = $('#payTable');
        if (!box) return;
        const token = {};
        state.payToken = token;
        state.payRows = null;
        state.payWeekData = null;
        if (keep && box.querySelector('.cal')) box.setAttribute('aria-busy', 'true');
        else box.innerHTML = '<div class="skeleton skeleton--card"></div>';
        try {
            const w = await api.payWeeks(state.payWeek);
            if (state.payToken !== token) return;
            state.payWeekData = w;
            // Листали «слишком далеко» или неделя сдвинулась — запоминаем то, что показал сервер.
            state.payWeek = w.is_current ? null : w.week_start;
            const rows = w.rows || [];
            state.payRows = rows;
            const entry = calendarEntry(w.calendar, w.week_start);
            const other = sumOf((w.calendar || []).filter(
                (c) => c.state === 'due' && c.week_start !== w.week_start), 'sum');
            const active = rows.filter((r) => r.state !== 'none' || num(r.hours) || num(r.zero_hours));
            const rest = rows.filter((r) => active.indexOf(r) === -1);
            // Крупное число выплаченной недели — вместе с авансом: сколько его там, строкой ниже.
            // У кого за неделю нет часов, всё крупное число — сам аванс.
            const byAdvance = entry && entry.state === 'paid' ? sumOf(rows.filter((r) => r.state === 'paid')
                .map((r) => ({ v: num(r.gross) ? r.by_advance : r.amount })), 'v') : 0;
            let html = calendarHtml('pay', w, state.payMonth) +
                '<div class="week-head" data-testid="pay-total">' + weekHeadHtml(w, entry, false) +
                (byAdvance > 0 ? '<p class="week-head__note muted" data-testid="pay-advance-line">' +
                    escapeHtml(t('weekByAdvance', { sum: fmtMoneyShort(byAdvance) })) + '</p>' : '') +
                '</div>' + payAllHtml(w) +
                (other > 0 ? '<p class="week-other warn-text" data-testid="pay-debt-total">' +
                    escapeHtml(t('otherWeeksDue', { sum: fmtMoneyShort(other) })) + '</p>' : '');
            // Старые расчёты без отметки «выплачено» (до доски #27) — отметить, кому отдали.
            if (w.is_current) html += unpaidHtml(w.unpaid || []);
            html += moneyActionsHtml() + '<input type="search" class="search-field" id="paySearch" data-testid="pay-search"' +
                ' autocomplete="off" hidden placeholder="' + escapeHtml(t('searchPh')) + '">' +
                '<p class="screen-message" data-testid="pay-none" hidden>' +
                escapeHtml(t('searchNothing')) + '</p>';
            if (active.length) {
                html += '<div class="list pay-list" data-testid="pay-list">' +
                    active.map((r) => payRowHtml(r, false)).join('') + '</div>';
            }
            if (rest.length) {
                html += '<details class="pay-rest"><summary>' +
                    escapeHtml(t('moneyRest', { n: rest.length })) + '</summary>' +
                    '<div class="list pay-list">' + rest.map((r) => payRowHtml(r, true)).join('') +
                    '</div></details>';
            }
            html += weekStartHtml(w.start_day);
            box.removeAttribute('aria-busy');
            box.innerHTML = html;
            syncSearch('paySearch', rows.length, state.payQuery);
            box.querySelector('#paySearch').addEventListener('input', (ev) => {
                state.payQuery = ev.target.value;
                filterPayRows();
            });
            filterPayRows();
            restorePayPlace();
            box.querySelector('#weekStart').addEventListener('change', (ev) => {
                saveWeekStart(parseInt(ev.target.value, 10));
            });
        } catch (err) {
            if (state.payToken !== token) return;
            box.removeAttribute('aria-busy');
            // Неделя не загрузилась, а аванс, выплаты и отчёты открыть всё равно можно.
            box.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>' + moneyActionsHtml();
        }
    }

    async function openPayPerson(userId) {
        const fromRows = (state.payRows || []).find((r) => r.user_id === userId) || {};
        const u = (state.users || []).find((x) => x.id === userId) || {};
        const card = state.summary && state.summary.id === userId ? state.summary : {};
        const name = fromRows.name || card.name || u.name || '#' + userId;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(name) + '</h3>' +
            '<p class="muted" data-testid="person-rate"></p>' +
            '<div class="pay-row" data-testid="person-owed"><span class="pay-row__label">' +
            escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">…</span></div>' +
            '<div class="form">' +
            '<input type="hidden" id="advUser" value="' + escapeHtml(userId) + '">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advAmountLabel')) + '</span>' +
            '<input type="text" id="advAmount" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '" max="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' +
            escapeHtml(t('moneyGiveAdvance')) + '</button>' + sheetExitHtml() +
            '</div>');
        const amount = sheet.querySelector('#advAmount');
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        amount.addEventListener('input', () => {
            const v = parseDecimalInput(amount.value);
            btn.textContent = v > 0 ? t('advGiveSum', { sum: fmtMoneyShort(v) }) : t('moneyGiveAdvance');
        });
        try {
            // Должны сейчас — всегда по счёту, в каком бы периоде ни был экран.
            const s = await api.userSummary(userId);
            if (!document.body.contains(sheet)) return;
            const owedRow = sheet.querySelector('[data-testid="person-owed"]');
            sheet.querySelector('[data-testid="person-rate"]').textContent = [
                s.rate_missing ? (s.is_manager ? '' : t('rateNoneShort'))
                    : fmtMoneyShort(s.rate) + '/' + t('hoursUnit'),
                (s.inventory || []).length
                    ? t('moneyInventory') + ': ' + s.inventory.map(invLine).join(', ') : ''
            ].filter(Boolean).join(' · ');
            // Выдано вперёд — это не долг с минусом (доска #72), но видно до нового аванса.
            if (num(s.week.ahead) > 0) {
                owedRow.insertAdjacentHTML('afterend', '<p class="pay-note muted" data-testid="person-ahead">' +
                    escapeHtml(t('weekAhead', { sum: fmtMoneyShort(s.week.ahead) })) + '</p>');
            }
            if (s.week.all_paid) owedRow.outerHTML = allPaidHtml('person-owed', s.week);
            else {
                owedRow.querySelector('.pay-row__sum').textContent =
                    fmtMoneyShort(Math.max(num(s.to_pay_period), 0));
            }
        } catch (err) {
            sheet.querySelector('[data-testid="person-owed"] .pay-row__sum').textContent = '—';
        }
    }

    async function openAdvanceSheet() {
        if (!state.users) {
            try { state.users = await api.getUsers(); } catch (err) { toast(err.message, 'error'); return; }
            if (cmdOnTop()) return;
        }
        const users = (state.users || []).filter((u) => u.is_active);
        // Кому — без выбора по умолчанию: раньше молча стоял первый по алфавиту.
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(t('moneyGiveAdvance')) + '</h3>' +
            '<div class="form">' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advWho')) + '</span>' +
            '<select id="advUser">' +
            '<option value="" disabled selected>' + escapeHtml(t('advWhoPick')) + '</option>' +
            users.map((u) => '<option value="' + escapeHtml(u.id) + '">' + escapeHtml(u.name) + '</option>').join('') +
            '</select></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advAmountLabel')) + '</span>' +
            '<input type="text" id="advAmount" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>' +
            '<label class="form-field"><span class="form-label">' + escapeHtml(t('advDateLabel')) + '</span>' +
            '<input type="date" id="advDate" value="' + todayIso() + '" max="' + todayIso() + '"></label>' +
            '<p class="form-error" id="advError" hidden></p>' +
            '<button class="btn btn--primary btn--block" data-action="pay-advance">' + escapeHtml(t('save')) + '</button>' +
            sheetExitHtml() +
            '</div>');
        return sheet;
    }

    // Ключ отправки аванса. Пока ответа нет (пропала связь), повтор с теми же человеком,
    // суммой и датой идёт с тем же ключом, и сервер не запишет аванс второй раз.
    // После ответа ключ забывается: следующий такой же аванс — новый.
    const ADV_PENDING_KEY = 'tc_adv_pending';

    function advPendingLoad() {
        if (!state.advPending) {
            try { state.advPending = JSON.parse(localStorage.getItem(ADV_PENDING_KEY) || '{}') || {}; }
            catch (e) { state.advPending = {}; }
        }
        return state.advPending;
    }

    function advPendingSave() {
        try { localStorage.setItem(ADV_PENDING_KEY, JSON.stringify(state.advPending)); }
        catch (e) { /* нет storage — ключ живёт, пока открыто приложение */ }
    }

    function advRequestId(sig) {
        const pending = advPendingLoad();
        if (!pending[sig]) {
            pending[sig] = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
            advPendingSave();
        }
        return pending[sig];
    }

    function advForget(sig) {
        delete advPendingLoad()[sig];
        advPendingSave();
    }

    async function createAdvance() {
        const sheet = document.querySelector('#sheetRoot .sheet');
        if (!sheet) return;
        const errBox = sheet.querySelector('#advError');
        const showErr = (msg) => { errBox.textContent = msg; errBox.hidden = false; };
        const userId = parseInt(sheet.querySelector('#advUser').value, 10);
        const amount = parseDecimalInput(sheet.querySelector('#advAmount').value);
        const date = sheet.querySelector('#advDate').value || todayIso();
        if (!userId) { showErr(t('advWhoError')); return; }
        if (!(amount > 0)) { showErr(t('advAmountError')); return; }
        const btn = sheet.querySelector('[data-action="pay-advance"]');
        btn.disabled = true;
        const sig = [userId, amount.toFixed(2), date].join('|');
        const send = () => api.createAdvance({
            user_id: userId, amount: amount.toFixed(2),
            date: date, created_by: state.user.id, request_id: advRequestId(sig)
        });
        // Ключ, заведённый этой же формой, — повторное нажатие после ошибки. Ключ из
        // прошлой формы может значить и повтор, и ещё один такой же аванс.
        const fresh = !advPendingLoad()[sig];
        const key = advRequestId(sig);
        if (fresh) sheet.dataset.advOwn = key;
        try {
            let saved = await send();
            advForget(sig);
            if (saved.repeated && sheet.dataset.advOwn !== key) {
                const who = sheet.querySelector('#advUser');
                const name = who.options ? who.options[who.selectedIndex].text
                    : sheet.querySelector('.sheet__title').textContent;
                if (await askConfirm(t('advAgainConfirm', { name: name, sum: fmtMoneyShort(amount) }))) {
                    // Ключ второго аванса — тоже этой формы: его повтор не спрашивает снова.
                    sheet.dataset.advOwn = advRequestId(sig);
                    saved = await send();
                    advForget(sig);
                }
            }
            closeSheet();
            toast(saved.repeated ? t('advRepeated') : t('advSaved'), 'success');
            // аванс могли дать из карточки человека — обновляем то, что на экране
            await (state.view === 'user-summary' ? refreshUserSummary() : refreshMoneyTable());
        } catch (err) {
            // Сервер отказал по самим данным — аванс не записан, ключ не нужен. Без ответа,
            // при сбое или истёкшем входе прошлая отправка могла дойти: ключ остаётся.
            if ([400, 404, 409, 422].indexOf(err.status) !== -1) advForget(sig);
            btn.disabled = false;
            showErr(err.message);
        }
    }
    /* ========================================================
     * 19d. «СЕГОДНЯ» РУКОВОДИТЕЛЯ (доска #16): день целиком.
     * Первой весь день — «Назначить работу» (55_new_task.js, доска #67); вчерашнюю работу
     * продолжают «Сегодня туда же».
     * Полей за день бывает несколько (доска #57). Вечером — «Записать часы»: на одном
     * поле всем по N ч одной кнопкой, на нескольких — окошком (64a_day_window.js);
     * у кого иначе — нажать на человека. Ниже — забытые часы (доска #61), за ними «Вчера»:
     * все работы этого дня, по карточке на каждую (доска #71); не работали вчера — последний
     * рабочий день.
     * API: /api/day (app/routers/day.py).
     * ======================================================== */
    function sortTasksByTitle(tasks) {
        return (tasks || []).slice().sort((x, y) =>
            String(x.title).localeCompare(String(y.title), 'ru'));
    }

    // Форма слова при числе по правилам языка: one, few или many.
    function pluralForm(n) {
        try { return new Intl.PluralRules(localeTag()).select(n); } catch (e) { return 'many'; }
    }

    // «2 дня», «5 дней».
    function daysCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('daysOne', { n: n });
        if (form === 'few') return t('daysFew', { n: n });
        return t('daysMany', { n: n });
    }

    // «1 человек», «3 человека», «5 человек» — по правилам языка.
    function peopleCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('peopleOne', { n: n });
        if (form === 'few') return t('peopleFew', { n: n });
        return t('peopleMany', { n: n });
    }

    // «1 поле», «3 поля», «5 полей».
    function fieldsCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('fieldsOne', { n: n });
        if (form === 'few') return t('fieldsFew', { n: n });
        return t('fieldsMany', { n: n });
    }

    // «1 работа», «2 работы», «5 работ».
    function jobsCount(n) {
        const form = pluralForm(n);
        if (form === 'one') return t('jobsOne', { n: n });
        if (form === 'few') return t('jobsFew', { n: n });
        return t('jobsMany', { n: n });
    }

    // Число часов для кнопок: «7,5».
    function fmtNum(v) {
        return num(v).toLocaleString(localeTag(), { maximumFractionDigits: 2 });
    }

    function fmtDay(iso, weekday) {
        if (!iso) return '';
        try {
            return new Date(iso + 'T00:00:00').toLocaleDateString(localeTag(), {
                weekday: weekday, day: 'numeric', month: 'long'
            });
        } catch (e) { return iso; }
    }

    function dayWhere(job) {
        return [(job.location_names || []).join(', '), job.client_name]
            .filter(Boolean).join(' · ');
    }

    // Чем работа отличается от других в этот день: поле, а без него — название.
    function dayPlace(job) {
        return (job.location_names || []).join(', ') || job.title;
    }

    // «Сбор · Поле за рекой»; без поля — только название.
    function dayTitle(job) {
        return dayPlace(job) === job.title ? job.title : job.title + ' · ' + dayPlace(job);
    }

    // Обычное число часов на работе — то, что у большинства; остальные — исключения
    // (жёлтым). Нет явного большинства (все разные, поровну) — исключений нет.
    function dayUsual(job) {
        const cnt = {};
        (job.people || []).forEach((p) => {
            if (num(p.hours) > 0) cnt[num(p.hours)] = (cnt[num(p.hours)] || 0) + 1;
        });
        const keys = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
        if (!keys.length) return null;
        if (keys.length === 1) return num(keys[0]);
        if (cnt[keys[0]] < 2 || cnt[keys[0]] === cnt[keys[1]]) return null;
        return num(keys[0]);
    }

    function dayPill(hours, usual) {
        if (!(num(hours) > 0)) {
            return '<span class="pill pill--empty">' + escapeHtml(t('dayNoHours')) + '</span>';
        }
        const cls = usual === null || num(hours) === usual ? 'pill--ok' : 'pill--diff';
        return '<span class="pill ' + cls + '">' + escapeHtml(fmtHoursUnit(hours)) + '</span>';
    }

    // Доска #44: у этого человека ещё нет ставки — его часы запишутся по 0 €.
    // Отключённого в crew нет — смотрим и в людях на работах (доска #45).
    function dayNoRate(userId) {
        const d = state.day;
        if (!d) return false;
        const jobs = [d.today, d.yesterday, d.last_day, state.dayPast].flatMap((day) => (day && day.jobs) || []);
        return (d.crew || []).concat(...jobs.map((j) => j.people))
            .some((p) => p.user_id === userId && p.no_rate);
    }

    // Строка человека: нажатие — шторка его часов за этот день на этой работе.
    function dayRow(which, job, p, usual, sub) {
        return '<button type="button" class="day-row" data-testid="day-row" data-action="day-person" ' +
            'data-day="' + which + '" data-task="' + job.task_id + '" data-user="' + p.user_id + '">' +
            '<span class="day-row__who"><b>' + escapeHtml(p.name) + '</b>' +
            (sub ? '<span>' + escapeHtml(sub) + '</span>' : '') +
            (dayNoRate(p.user_id) ? '<span class="warn-text">' + escapeHtml(t('rateNoneShort')) + '</span>' : '') +
            (p.pending ? '<span class="warn-text" data-testid="day-pending">' + escapeHtml(t('notSentMark')) + '</span>' : '') +
            '</span>' + dayPill(p.hours, usual) + '</button>';
    }

    // Работники (без руководителей) — их «все»; руководитель в списке, если он сегодня на работе.
    function dayWorkers(d) { return (d.crew || []).filter((c) => !c.is_manager); }

    // user_id -> его работы за день
    function dayJobsOf(day) {
        const m = {};
        (day.jobs || []).forEach((j) => (j.people || []).forEach((p) => {
            (m[p.user_id] = m[p.user_id] || []).push(j);
        }));
        return m;
    }

    // Под именем: сколько всего за день, если часы у человека на нескольких полях.
    function dayTotalSub(jobs, userId) {
        const rows = (jobs || []).flatMap((j) => j.people)
            .filter((p) => p.user_id === userId && num(p.hours) > 0);
        return rows.length < 2 ? ''
            : t('dayTotal', { h: fmtHoursUnit(rows.reduce((sum, p) => sum + num(p.hours), 0)) });
    }

    async function dayRefresh() {
        const open = state.dayPast; // открыт прошлый день — перечитываем и его
        const [day, past] = await Promise.all([api.day(), open ? api.day(open.date) : null]);
        if (past && state.dayPast === open) state.dayPast = past.today;
        state.day = day;
        state.dayAt = todayIso();
        return day;
    }

    async function loadManagerDash() {
        state.dayPast = null;
        cmdLoad();
        showScreen('loading');
        try {
            await dayRefresh();
            renderManagerDash();
        } catch (err) {
            // Без связи показываем то, что уже загружено сегодня: часы записать можно.
            if (state.day && !isOld(state.dayAt)) renderManagerDash();
            else renderError(err.message);
        }
    }

    // Загружено вчера и не обновилось — не под «Сегодня» (доска #46).
    function dayOldHtml() {
        return '<p class="screen-message" data-testid="day-old-data">' + escapeHtml(t('offlineOld')) + '</p>';
    }

    function renderManagerDash() {
        const d = state.day;
        const body = $('#managerDashBody');
        if (!d) { showScreen('manager-dash'); return; }
        if (isOld(state.dayAt)) {
            body.innerHTML = dayOldHtml();
            if (state.view !== 'manager-dash') showScreen('manager-dash');
            return;
        }
        state.dayPast = null;
        const td = dayOf('today');
        // «Назначить работу» — первой на экране и весь день одинаковая (доска #67). Не залита,
        // чтобы не спутать с «Записать часы».
        let h = '<button type="button" class="btn btn--outline btn--block btn--big day-top" data-action="day-assign" ' +
            'data-testid="day-assign">' + PLUS_ICON + escapeHtml(t('dayAssign')) + '</button>' +
            // Доска #82: объявление людям, каждому на языке его экрана.
            '<button type="button" class="btn btn--outline btn--block btn--big day-say" data-action="announce" ' +
            'data-testid="announce-open">' + MEGA_ICON + escapeHtml(t('annTitle')) + '</button>' + hintsHtml();
        let hoursBtn = '';
        if (!td.jobs.length) {
            h += '<div class="card day-empty" data-testid="day-empty">' +
                '<div class="day-empty__title">' + escapeHtml(t('dayEmptyTitle')) + '</div></div>';
        } else {
            const workers = dayWorkers(d);
            const jobsOf = dayJobsOf(td);
            const managersAtWork = (d.crew || []).filter((c) => c.is_manager && jobsOf[c.user_id]).length;
            const allHours = td.with_hours >= td.people_count;
            h += '<div class="day-sum" data-testid="day-summary">' +
                '<div><b data-testid="day-at-work">' +
                escapeHtml(t('dashOfTotal', { b: td.people_count, a: workers.length + managersAtWork })) +
                '</b><span>' + escapeHtml(t('dayAtWork')) + '</span></div>' +
                '<div><b data-testid="day-hours-total">' +
                escapeHtml(td.with_hours ? fmtHoursUnit(td.hours_total) : '—') + '</b><span>' +
                // Все «не работали» и это ещё не отправлено: записывать нечего.
                escapeHtml(!td.people_count ? t('dayNoHours') : allHours ? t('dayHoursWritten')
                    : t('dayHoursWrittenOf', { b: td.with_hours, a: td.people_count })) +
                '</span></div></div>';
            h += td.jobs.map((j) => dayTodayJobHtml(td, j, jobsOf)).join('');
            h += dayOffHtml(workers.filter((w) => !jobsOf[w.user_id]));
            hoursBtn = '<button type="button" class="btn btn--block btn--big ' + (allHours ? 'btn--ghost' : 'btn--primary') +
                '" data-action="day-hours" data-testid="day-hours">' + CLOCK_ICON +
                escapeHtml(allHours ? t('dayChangeHours') : t('dayWriteHours')) + '</button>';
            // Все часы записаны — кнопка больше не ждёт внизу экрана.
            if (allHours) { h += hoursBtn; hoursBtn = ''; }
        }
        // Порядок всегда один: сегодня, забытые часы, вчера, вопросы о пустых работах.
        // Забытые часы — выше «Вчера»: по ним ещё не заплачено, а вчерашних работ бывает много.
        h += dayLateHtml();
        h += dayPastHtml(d);
        h += askCardsHtml(d);
        // Последней: прилипает над вкладками и видна, пока листают (доска #74).
        if (hoursBtn) h += '<div class="day-sticky">' + hoursBtn + '</div>';
        body.innerHTML = h;
        if (state.view !== 'manager-dash') showScreen('manager-dash');
        toastMove(); // экран был уже открыт, а кнопка внизу появилась только что
    }

    const FOLD_PEOPLE = 10; // единственная работа дня, где людей не больше, раскрыта сразу
    const OFF_SHOWN = 4;    // столько «не на работе» видно без нажатия

    function dayFoldOpen(day) {
        return day.jobs.length === 1 && day.jobs[0].people.length <= FOLD_PEOPLE;
    }

    // Работа одной строкой (доска #74): что, где, сколько людей и часов. Людей бывает 30,
    // а работ за день 8 — имена открываются нажатием.
    // Предупреждения о людях — и у свёрнутой: иначе о них не узнать.
    function dayJobFold(day, which, job, o) {
        const usual = dayUsual(job);
        const noRate = job.people.filter((p) => dayNoRate(p.user_id)).map((p) => p.name);
        const warn = [job.people.some((p) => p.pending) ? t('notSentMark') : '',
            noRate.length ? t('rateNoneShort') + ': ' + (noRate.length > 3 ? peopleCount(noRate.length)
                : noRate.join(', ')) : ''].filter(Boolean);
        return foldHtml({
            key: 'day.' + day.date + '.' + job.task_id, open: dayFoldOpen(day), attrs: o.attrs, under: o.under,
            job: job.title,
            head: '<span class="fold__title">' + escapeHtml(job.title) + '</span>' +
                (dayWhere(job) ? '<span class="fold__where">' + escapeHtml(dayWhere(job)) + '</span>' : '') +
                '<span class="fold__sum" data-testid="day-job-sum">' + escapeHtml(o.sum) + '</span>' +
                warn.map((w) => '<span class="fold__warn" data-testid="day-job-warn">' + escapeHtml(w) + '</span>').join(''),
            body: '<div class="day-rows">' + job.people.map((p) =>
                dayRow(which, job, p, usual, o.sub ? o.sub(p) : '')).join('') + '</div>' + (o.after || '')
        });
    }

    function dayTodayJobHtml(day, job, jobsOf) {
        // «Не работал(а)», пока не отправлено, ещё в списке, но часов от него не ждут.
        const here = job.people.filter((p) => !p.off);
        const n = here.length;
        const written = here.filter((p) => num(p.hours) > 0).length;
        const hours = here.reduce((sum, p) => sum + num(p.hours), 0);
        // Завершённую работу сервер людьми не меняет.
        const open = !!dayFindJob(job.task_id);
        return dayJobFold(day, 'today', job, {
            attrs: 'data-testid="day-job" data-job="' + job.task_id + '"',
            sum: [peopleCount(n), !written ? t('dayNoHours')
                : written < n ? t('dayHoursWrittenOf', { b: written, a: n }) : fmtHoursUnit(hours)].join(' · '),
            sub: (p) => dayTotalSub(jobsOf[p.user_id], p.user_id),
            under: open ? '' : dayClosedHtml(job),
            after: open ? '<button type="button" class="day-link" data-action="day-people" data-task="' +
                job.task_id + '" data-testid="day-people">' + escapeHtml(t('dayEditPeople')) + '</button>' : ''
        });
    }

    // «Не на работе»: нажать на имя — поставить на работу. Много людей — одной строкой.
    function dayOffHtml(off) {
        if (!off.length) return '';
        const chips = '<div class="day-off__list">' + off.map((w) =>
            '<button type="button" class="chip" data-action="day-add-one" data-user="' + w.user_id + '">' +
            escapeHtml(w.name) + ' ＋</button>').join('') + '</div>';
        if (off.length <= OFF_SHOWN) {
            return '<div class="card day-off" data-testid="day-off"><b>' + escapeHtml(t('dayOff')) + '</b>' + chips + '</div>';
        }
        return foldHtml({
            key: 'day.off', attrs: 'data-testid="day-off"', body: chips,
            head: '<span class="fold__title">' + escapeHtml(t('dayOff')) + ' ' + escapeHtml(peopleCount(off.length)) +
                '</span><span class="fold__sum fold__clip">' + escapeHtml(off.map((w) => w.name).join(', ')) + '</span>'
        });
    }

    // Почему у работы нет кнопки «туда же» или «Изменить людей».
    function dayClosedHtml(job) {
        return '<p class="day-state" data-testid="day-state">' +
            escapeHtml(job.done ? t('dayJobDone') : t('dayJobNotToday')) + '</p>';
    }

    // «Вчера» (доска #71): было вчера — значит показано. Вчера не работали — последний
    // рабочий день. which — как открыть его человеку: 'yesterday' или дата.
    function dayPastWhich(d) {
        return d.last_day ? d.last_day.date : 'yesterday';
    }

    // Сколько разных людей на этих работах, без тех, про кого уже сказано «не был(а)».
    function dayHere(jobs) {
        return new Set(jobs.flatMap((j) => j.people.filter((p) => !p.off).map((p) => p.user_id))).size;
    }

    function dayPastHtml(d) {
        const which = dayPastWhich(d);
        const day = dayOf(which);
        const older = which !== 'yesterday';
        // Работ несколько — их число в шапке: о второй видно, не долистывая до неё.
        const sum = [fmtDay(day.date, 'short'),
            day.jobs.length > 1 ? jobsCount(day.jobs.length) : '',
            day.jobs.length ? peopleCount(dayHere(day.jobs)) : '',
            day.jobs.length ? fmtHoursUnit(day.hours_total) : ''].filter(Boolean).join(' · ');
        let h = '<section class="part"><div class="day-yhead"><h3>' + escapeHtml(older ? t('dayLastTitle') : t('dayYesterday')) +
            '</h3><span data-testid="day-y-sum">' + escapeHtml(sum) + '</span></div>';
        if (older || !day.jobs.length) {
            h += '<p class="muted day-note" data-testid="day-y-nobody">' +
                escapeHtml(t('dayYesterdayNobody')) + '</p>';
        }
        if (!day.jobs.length) return h + '</section>';
        return h + '<div data-testid="day-yesterday">' +
            day.jobs.map((j) => dayPastJobHtml(d, day, which, j)).join('') + '</div>' +
            (dayFoldOpen(day) ? '<p class="muted day-note">' + escapeHtml(t('dayTapPerson')) + '</p>' : '') + '</section>';
    }

    // Работа прошлого дня: что, где, сколько людей и часов — и кнопка «туда же» (доска #57)
    // либо почему её нет. Кнопка видна и у свёрнутой.
    function dayPastJobHtml(d, day, which, job) {
        const hours = job.people.reduce((sum, p) => sum + (p.off ? 0 : num(p.hours)), 0);
        // Где ещё никого сегодня и работа идёт — решил сервер (again).
        const again = d.again.jobs.some((j) => j.task_id === job.task_id);
        const onToday = d.today.jobs.some((j) => j.task_id === job.task_id);
        return dayJobFold(day, which, job, {
            attrs: 'data-testid="day-past-job" data-job="' + job.task_id + '"',
            sum: [peopleCount(dayHere([job])), hours ? fmtHoursUnit(hours) : t('dayNoHours')].join(' · '),
            under: again
                ? '<button type="button" class="btn btn--outline btn--block" data-action="day-copy" data-task="' +
                  job.task_id + '" data-testid="day-copy">' + escapeHtml(t('dayTodaySame')) + '</button>'
                : onToday && !job.done
                    ? '<p class="day-state" data-testid="day-state">' + escapeHtml(t('dayJobToday')) + '</p>'
                    : dayClosedHtml(job)
        });
    }

    /* --- Забытые часы (доска #61): прошлые дни, где часы записаны не всем --- */
    const LATE_SHOWN = 3; // столько дней видно сразу: старое не закрывает собой сегодняшнее

    // Дни без часов вместе с тем, что записано в телефоне и ещё не отправлено.
    function dayLate() {
        const y = state.day.yesterday;
        return state.day.late.map((day) => {
            const jobs = dayShown(day.date === y.date ? y : day).jobs;
            const empty = (taskId, userId) => jobs.some((j) => j.task_id === taskId && j.people.some((p) =>
                p.user_id === userId && !p.off && !num(p.hours)));
            return { date: day.date, jobs: day.jobs.map((j) => Object.assign({}, j, {
                people: j.people.filter((p) => empty(j.task_id, p.user_id)) })).filter((j) => j.people.length) };
        }).filter((day) => day.jobs.length);
    }

    function dayLateHtml() {
        const days = dayLate();
        if (!days.length) return '';
        const shown = state.dayLateAll ? days : days.slice(0, LATE_SHOWN);
        const yesterday = state.day.yesterday.date;
        return '<section class="part day-late" data-testid="day-late"><h3 class="warn-text">' +
            escapeHtml(t('dayLateTitle')) + '</h3>' + shown.map((day) =>
            '<div class="day-late__day" data-testid="day-late-day" data-date="' + day.date + '"><b>' +
            escapeHtml(day.date === yesterday ? t('dayYesterday') + ', ' + fmtDay(day.date)
                : fmtDay(day.date, 'short')) + '</b>' +
            day.jobs.map((j) => '<p class="with-mark">' + jobMark(j.title) + '<span>' + escapeHtml(t('dayLateJob',
                { job: dayTitle(j), n: peopleCount(j.people.length) })) + '</span></p>').join('') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-late" ' +
            'data-date="' + day.date + '" data-testid="day-late-go">' + escapeHtml(t('enterHours')) +
            '</button></div>').join('') +
            (days.length > shown.length
                ? '<button type="button" class="day-link" data-action="day-late-all" ' +
                  'data-testid="day-late-all">' +
                  escapeHtml(t('dayLateMore', { n: daysCount(days.length - shown.length) })) + '</button>'
                : '') + '</section>';
    }

    // Остальные дни — на том же месте экрана.
    function dayLateMore() {
        const y = window.scrollY;
        state.dayLateAll = true;
        renderManagerDash();
        window.scrollTo(0, y);
    }

    // Записать часы за день: сегодняшний и вчерашний уже загружены, более ранний читаем.
    async function openDayOn(date) {
        const view = state.view;
        const which = ['today', 'yesterday'].find((w) => state.day[w].date === date) || date;
        if (which === date) {
            const past = (await api.day(date)).today;
            if (state.view !== view) return; // пока ждали, ушли на другой экран
            state.dayPast = past;
        }
        openDayHours(which);
    }

    /* --- Одно действие за раз: двойное нажатие не шлёт запрос дважды --- */
    let dayBusy = false;
    async function dayRun(fn) {
        if (dayBusy) return;
        dayBusy = true;
        document.body.classList.add('day-busy');
        try { await fn(); } catch (err) { toast(err.message || t('error'), 'error'); }
        finally {
            dayBusy = false;
            document.body.classList.remove('day-busy');
        }
    }

    function dayRerender() {
        if (state.view === 'day-hours') renderDayHours();
        else if (state.view === 'manager-dash') renderManagerDash();
    }

    // «Сегодня туда же»: все, кто был на этой работе в прошлый раз.
    function dayCopy(taskId) {
        return dayRun(async () => {
            const job = dayFindJob(taskId);
            const res = await api.dayCopy({ work_date: state.day.date, task_id: taskId });
            state.tasks = null;
            await dayRefresh();
            dayRerender();
            toast([res.placed ? t('dayAssigned', { n: peopleCount(res.placed), job: dayPlace(job) }) : '',
                res.skipped.length ? t('dayCopySkipped', { names: res.skipped.join(', ') }) : ''
            ].filter(Boolean).join('. '), res.skipped.length ? 'error' : 'success');
        });
    }

    // Работа, на которую сегодня можно ставить людей.
    function dayFindJob(taskId) {
        return (state.day.open_jobs || []).find((j) => j.task_id === taskId);
    }

    /* --- «Кто едет?» у работы, которая уже есть --- */
    // Отмечены те, кто сегодня уже на этой работе; если никого — кто был здесь в прошлый раз.
    function openDayPeople(taskId) {
        const d = state.day;
        if (!d) return;
        const peopleOf = (day) => (day.jobs.find((j) => j.task_id === taskId) || { people: [] }).people;
        // Отключённых в галочках нет: в счёт «Назначить: N» они не входят.
        const inCrew = (id) => (d.crew || []).some((c) => c.user_id === id);
        const here = peopleOf(d.today).filter((p) => p.placed).map((p) => p.user_id).filter(inCrew);
        const was = peopleOf(d.again).map((p) => p.user_id).filter(inCrew);
        state.dayPick = { taskId: taskId, here: here.length, picked: new Set(here.length ? here : was) };
        renderDayPeople();
        showScreen('day-people');
    }

    // Кто сегодня поставлен на работу открытого экрана «Кто едет?».
    function dayPickPlaced() {
        const job = state.day.today.jobs.find((j) => j.task_id === state.dayPick.taskId);
        return ((job && job.people) || []).filter((p) => p.placed).map((p) => p.user_id);
    }

    // День перечитан под открытыми галочками: кого тем временем поставили или сняли (голосом, с другого
    // телефона), меняем и здесь — «Назначить» шлёт весь список и вернул бы как было. Остальное не трогаем.
    function dayPickSync(was) {
        const pick = state.dayPick;
        const now = dayPickPlaced();
        now.filter((id) => was.indexOf(id) === -1).forEach((id) => pick.picked.add(id));
        was.filter((id) => now.indexOf(id) === -1).forEach((id) => pick.picked.delete(id));
        pick.here = now.length;
    }

    // С экрана задания: день мог поменять другой руководитель, поэтому сначала перечитать.
    function openTaskPeople(taskId) {
        return dayRun(async () => {
            await dayRefresh();
            if (state.view === 'matrix') openDayPeople(taskId);
        });
    }

    // Галочки «кто едет»: все сразу и по одному. taskId — работа, о которой речь.
    function dayChecksHtml(taskId) {
        const d = state.day;
        const picked = state.dayPick.picked;
        const workers = dayWorkers(d);
        const managers = (d.crew || []).filter((c) => c.is_manager);
        const jobsOf = dayJobsOf(d.today);
        const all = workers.length > 0 && workers.every((w) => picked.has(w.user_id));
        const row = (c) => {
            const on = picked.has(c.user_id);
            const other = (jobsOf[c.user_id] || []).filter((j) => j.task_id !== taskId).map(dayPlace);
            const sub = other.length ? '<span>' + escapeHtml(t('dayAlso', { job: other.join(', ') })) + '</span>'
                : (c.is_manager ? '<span>' + escapeHtml(t('dayManagerTag')) + '</span>' : '');
            return '<button type="button" class="day-check' + (on ? ' is-on' : '') + '" role="checkbox" aria-checked="' +
                on + '" data-testid="day-check" data-action="day-tick" data-user="' + c.user_id + '">' +
                '<span class="day-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
                '<span class="day-row__who"><b>' + escapeHtml(c.name) + '</b>' + sub + '</span></button>';
        };
        // Когда работник один, «Все 1 человек» — та же галочка, что и его строка (доска #75).
        const everyone = workers.length > 1
            ? '<button type="button" class="day-check day-check--all' + (all ? ' is-on' : '') + '" role="checkbox" ' +
              'aria-checked="' + all + '" data-testid="day-all" data-action="day-all">' +
              '<span class="day-box" aria-hidden="true">' + (all ? '✓' : '') + '</span>' +
              '<b>' + escapeHtml(t('dayAll', { n: peopleCount(workers.length) })) + '</b></button>'
            : '';
        return everyone + '<div class="day-checks">' + workers.map(row).join('') + managers.map(row).join('') + '</div>';
    }

    function renderDayPeople() {
        const pick = state.dayPick;
        const job = dayFindJob(pick.taskId);
        const n = pick.picked.size;
        const label = n ? t('dayAssignN', { n: peopleCount(n) }) : pick.here ? t('dayUnplaceAll') : t('dayTickPeople');
        $('#dayPeopleBody').innerHTML =
            (job ? jobHeadHtml(job.title, dayWhere(job)
                ? '<div class="card-sub"><span>' + escapeHtml(dayWhere(job)) + '</span></div>' : '') : '') +
            dayChecksHtml(pick.taskId) +
            '<div class="day-sticky"><button type="button" class="btn btn--primary btn--block btn--big" ' +
            'data-action="day-assign-ok" data-testid="day-assign-ok"' + (n || pick.here ? '' : ' disabled') + '>' +
            escapeHtml(label) + '</button></div>';
    }

    function renderDayTicks() {
        if (state.view === 'day-new') renderDayNewWho(); else renderDayPeople();
    }

    function dayToggleAll() {
        const picked = state.dayPick.picked;
        const workers = dayWorkers(state.day);
        const all = workers.every((w) => picked.has(w.user_id));
        workers.forEach((w) => { if (all) picked.delete(w.user_id); else picked.add(w.user_id); });
        renderDayTicks();
    }

    function dayTick(userId) {
        const picked = state.dayPick.picked;
        if (picked.has(userId)) picked.delete(userId); else picked.add(userId);
        renderDayTicks();
    }

    function dayAssignOk() {
        const pick = state.dayPick;
        return dayRun(async () => {
            const job = dayFindJob(pick.taskId) || { title: '' };
            const ids = Array.from(pick.picked);
            await api.dayAssign({ work_date: state.day.date, task_id: pick.taskId, user_ids: ids, mode: 'set' });
            state.tasks = null;
            await dayRefresh();
            if (state.view === 'day-people') renderManagerDash();
            toast(ids.length ? t('dayAssigned', { n: peopleCount(ids.length), job: dayPlace(job) })
                : t('dayUnplaced', { job: dayPlace(job) }), 'success');
        });
    }

    // «Не на работе: имя ＋» — на какую работу сегодня: из сегодняшних или на другую.
    function openDayAddOne(userId) {
        const d = state.day;
        const who = (d.crew || []).find((c) => c.user_id === userId);
        if (!who) return;
        const card = (j) => '<button type="button" class="card card--tap day-pick ' + jobCls(j.title) +
            '" data-dj="' + j.task_id + '">' + jobArtHtml(j.title) + GO_ICON +
            '<span class="card-title">' + escapeHtml(j.title) + '</span>' +
            (dayWhere(j) ? '<span class="card-sub">' + escapeHtml(dayWhere(j)) + '</span>' : '') + '</button>';
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(who.name) + '</h3>' +
            '<p class="muted">' + escapeHtml(t('dayPickJobFor')) + '</p>' +
            d.today.jobs.filter((j) => dayFindJob(j.task_id)).map(card).join('') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-dj="">' +
            escapeHtml(t('dayOtherJob')) + '</button>' + sheetExitHtml());
        sheet.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-dj]');
            if (!b) return;
            const job = dayFindJob(parseInt(b.getAttribute('data-dj'), 10));
            if (!job) { openDayNew(userId); return; }
            dayRun(async () => {
                await api.dayAssign({ work_date: state.day.date, task_id: job.task_id, user_ids: [userId], mode: 'add' });
                closeSheet();
                state.tasks = null;
                await dayRefresh();
                dayRerender();
                toast(t('dayAssigned', { n: who.name, job: dayPlace(job) }), 'success');
            });
        });
    }

    /* --- Вечер: часы --- */
    // which: today — вечер; yesterday или дата — забытый прошлый день (доска #45, #61).
    function openDayHours(which) {
        if (!state.day) return;
        // Полей несколько — все сразу, в одном окошке (ответ владельца, доска #57). За прошлый
        // день — сначала люди: кого не было, отмечают по одному; окошко — кнопкой под ними.
        if (which === 'today' && dayOf(which).jobs.length > 1) { openDaySplit(which); return; }
        state.dayWhich = which;
        state.dayCommon = {};
        renderDayHours();
        showScreen('day-hours');
    }

    function dayCommonOf(job) {
        const c = state.dayCommon[job.task_id];
        if (c !== undefined) return c;
        const usual = dayUsual(job);
        return usual === null ? 8 : usual;
    }

    function dayHoursDay() {
        return dayOf(state.dayWhich);
    }

    function dayHoursTitle(which) {
        if (which === 'today') return t('dayHoursTitle');
        return which === 'yesterday' ? t('dayHoursTitleY') : t('dayHoursTitlePast');
    }

    function renderDayHours() {
        if (isOld(state.dayAt)) { $('#dayHoursBody').innerHTML = dayOldHtml(); return; }
        const day = dayHoursDay();
        const jobs = day.jobs || [];
        // Пока экран открыт, появилось второе поле: общие часы пишутся окошком с «Сегодня».
        const past = state.dayWhich !== 'today';
        const many = jobs.length > 1;
        if (many && !past) {
            if (state.view === 'day-hours') renderManagerDash();
            return;
        }
        $('#dayHoursTitle').textContent = dayHoursTitle(state.dayWhich);
        $('#dayHoursBody').innerHTML =
            '<p class="muted day-step">' + escapeHtml(fmtDay(day.date, 'long')) + '</p>' +
            (jobs.length ? jobs.map((j) => {
                const c = dayCommonOf(j);
                const done = j.people.every((p) => num(p.hours) > 0);
                return '<div class="day-job" data-testid="day-hours-job" data-job="' + j.task_id + '">' +
                    jobHeadHtml(j.title, '<div class="card-sub"><span>' + escapeHtml([(j.location_names || []).join(', '),
                        peopleCount(j.people.length)].filter(Boolean).join(' · ')) + '</span></div>') +
                    (many ? '' : '<div class="day-stepper"><span>' + escapeHtml(t('dayAllBy')) + '</span>' +
                    '<button type="button" data-action="day-minus" data-task="' + j.task_id + '" aria-label="−1/2">−</button>' +
                    '<output data-testid="day-common">' + escapeHtml(fmtHoursUnit(c)) + '</output>' +
                    '<button type="button" data-action="day-plus" data-task="' + j.task_id + '" aria-label="+1/2">+</button></div>' +
                    '<button type="button" class="btn btn--block btn--big ' + (done ? 'btn--ghost' : 'btn--primary') +
                    '" data-action="day-all-hours" data-task="' + j.task_id + '" data-testid="day-all-hours">' +
                    escapeHtml(t('dayWriteAll', { h: fmtHoursUnit(c) })) + '</button>') +
                    '<div class="day-rows">' + j.people.map((p) =>
                        dayRow(state.dayWhich, j, p, many ? dayUsual(j) : c)).join('') + '</div></div>';
            }).join('') : '<p class="muted">' + escapeHtml(past ? t('dayPastNobody') : t('dayEmptyTitle')) + '</p>') +
            '<p class="muted day-note">' + escapeHtml(past ? t('dayPastNote') : t('dayHoursNote')) + '</p>' +
            (many ? '<button type="button" class="btn btn--primary btn--block btn--big" data-action="day-split" ' +
                'data-testid="day-split-open">' + escapeHtml(t('enterHours')) + '</button>' : '') +
            '<button type="button" class="btn btn--outline btn--block btn--big" data-action="day-hours-done" ' +
            'data-testid="day-hours-done">' + escapeHtml(t('dayDone')) + '</button>';
    }

    function dayStep(taskId, delta) {
        const job = dayHoursDay().jobs.find((j) => j.task_id === taskId);
        if (!job) return;
        const c = dayCommonOf(job) + delta;
        state.dayCommon[taskId] = Math.min(24, Math.max(0.5, c));
        renderDayHours();
    }

    function dayAllHours(taskId) {
        const day = dayHoursDay();
        const job = day.jobs.find((j) => j.task_id === taskId);
        if (!job) return null;
        const c = dayCommonOf(job);
        const from = state.view;
        return dayRun(async () => {
            // Что на экране: кому пишем и что у них стояло (сервер сверит, когда дойдёт).
            const seen = {};
            const seenOther = {};
            const entries = dayEntriesOf(day);
            job.people.filter((p) => !p.off).forEach((p) => {
                seen[p.user_id] = dayWas(p);
                seenOther[p.user_id] = String(otherHours(day.date, taskId, p.user_id, entries));
            });
            const out = await outboxSubmit([{
                kind: 'job',
                body: { work_date: day.date, task_id: taskId, hours: c.toFixed(2), seen: seen,
                    seen_other: seenOther },
                label: { job: dayTitle(job), h: c }
            }]);
            if (out.refused.length) throw new Error(out.refused[0].error);
            state.dayCommon[taskId] = c;
            if (out.queued) {
                renderDayHours();
                toast(outboxSavedText(), 'error');
                return;
            }
            await dayReload(out);
            renderDayHours();
            // Отдельно записанные часы (сам работник, исключения) кнопка не меняет — говорим у кого.
            const res = out.sent[0].res;
            if (res.created || res.changed) askNote(taskId, day.date, res.created > 0);
            askAfterSave(from, () => dayHoursDay().jobs);
            const noRate = job.people.filter((p) => dayNoRate(p.user_id)).map((p) => p.name);
            const msg = [res.people ? t('dayWrittenAll', { n: peopleCount(res.people), h: fmtHoursUnit(c) }) : '',
                jobNotes(res),
                noRate.length ? t('dayNoRate', { names: noRate.join(', ') }) : ''
            ].filter(Boolean).join('. ');
            toast(msg, (res.over || []).length ? 'error' : 'success');
        });
    }

    // Что стояло у человека на экране: часы строкой или null.
    function dayWas(p) {
        return p.hours === null || p.hours === undefined ? null : String(p.hours);
    }

    // Часы одного человека за день: одно нажатие на число — записано.
    function openDayPerson(which, taskId, userId) {
        const day = dayOf(which);
        const job = (day.jobs || []).find((j) => j.task_id === taskId);
        const p = job && job.people.find((x) => x.user_id === userId);
        if (!p) return;
        const cur = num(p.hours);
        // На нескольких полях на каждом выходит меньше: числа от 1 ч.
        const several = (dayJobsOf(day)[userId] || []).length > 1;
        const chips = several ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [4, 5, 6, 7, 7.5, 8, 8.5, 9, 10, 11];
        const when = { d: fmtDateHuman(day.date), job: dayTitle(job) };
        const sub = which === 'today' ? t('dayPersonToday', when)
            : which === 'yesterday' ? t('dayPersonYesterday', when) : when.d + ' · ' + when.job;
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(p.name) + '</h3>' +
            '<p class="muted with-mark">' + jobMark(job.title) + '<span>' + escapeHtml(sub) + '</span></p>' +
            (dayNoRate(userId) ? '<p class="warn-text" data-testid="day-norate">' + escapeHtml(t('rateNone')) + '</p>' : '') +
            '<div class="day-chips" data-testid="day-chips">' + chips.map((v) =>
                '<button type="button" class="chip' + (cur === v ? ' chip--on' : '') + '" data-dh="' + v + '">' +
                escapeHtml(fmtNum(v)) + '</button>').join('') + '</div>' +
            '<div class="form-field"><span class="form-label">' + escapeHtml(t('dayOtherHours')) + '</span>' +
            '<div class="day-other"><input type="text" id="dhOther" inputmode="decimal" placeholder="' +
            escapeHtml(t('dayOtherPh')) + '">' +
            '<button type="button" class="btn btn--primary" id="dhOtherSave">' + escapeHtml(t('dayWrite')) +
            '</button></div></div>' +
            '<p class="form-error" id="dhError" hidden></p>' +
            '<button type="button" class="btn btn--ghost btn--block btn--big" id="dhNotWorked" data-testid="day-not-worked">' +
            escapeHtml(several ? t('dayNotHere')
                : which === 'today' ? t('dayNotWorkedToday') : t('dayNotWorked')) + '</button>' +
            '<p class="muted day-note">' + escapeHtml(t('dayHistoryNote')) + '</p>' + sheetExitHtml());
        const errEl = sheet.querySelector('#dhError');
        const from = state.view;
        const save = (hours) => dayRun(async () => {
            const now = dayOf(which);
            const shown = now.jobs.length ? now : day;
            const out = await outboxSubmit([{
                kind: 'person',
                body: { work_date: day.date, task_id: taskId, user_id: userId,
                    hours: hours.toFixed(2), seen: dayWas(p),
                    seen_other: String(otherHours(day.date, taskId, userId, dayEntriesOf(shown))) },
                label: { job: dayTitle(job), who: p.name, h: hours }
            }]);
            if (out.refused.length) throw new Error(out.refused[0].error);
            closeSheet();
            if (out.queued) {
                dayRerender();
                toast(outboxSavedText(), 'error');
                return;
            }
            await dayReload(out);
            dayRerender();
            toast(hours > 0 ? t('dayHoursSaved', { name: p.name, h: fmtHoursUnit(hours) })
                : several ? t('dayNotHereDone', { name: p.name, job: dayPlace(job) })
                    : t('dayNotWorkedDone', { name: p.name }), 'success');
            const result = out.sent[0].res.result;
            if (hours > 0 && result !== 'same') askNote(taskId, day.date, result === 'created');
            // На «Часах» ждём все работы дня, на «Сегодня» — эту работу.
            askAfterSave(from, () => (from === 'day-hours' ? dayHoursDay().jobs
                : dayOf(which).jobs.filter((j) => j.task_id === taskId)));
        });
        sheet.querySelector('.day-chips').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-dh]');
            if (b) save(num(b.getAttribute('data-dh')));
        });
        sheet.querySelector('#dhOtherSave').addEventListener('click', () => {
            const v = parseDecimalInput(sheet.querySelector('#dhOther').value);
            if (!hoursInRange(v)) {
                errEl.textContent = t('hoursBad');
                errEl.hidden = false;
                return;
            }
            save(v);
        });
        sheet.querySelector('#dhNotWorked').addEventListener('click', () => save(0));
    }
    /* ========================================================
     * 19d-2. Окошко «Часы по полям» (доска #57): за день было несколько полей — у каждого
     *        своё число часов, сохраняется всё сразу. Люди с одинаковым днём (те же поля и
     *        те же часы) — одной группой: видно, чьи это часы, и сумма за день верна
     *        каждому. Записанное отдельно окошко показывает, но не меняет. 0 ч,
     *        поставленный кнопкой, — на этом поле не были; «—» — часов ещё нет, не пишем.
     * ======================================================== */
    const DAY_NORM = 8; // сколько часов делим между полями, где ещё пусто

    function daySplitGroups(day) {
        const people = new Map();
        day.jobs.forEach((j) => j.people.filter((p) => !p.off).forEach((p) => {
            if (!people.has(p.user_id)) people.set(p.user_id, { name: p.name, rows: [] });
            people.get(p.user_id).rows.push({ job: j, p: p });
        }));
        const groups = new Map();
        people.forEach((who, userId) => {
            const key = who.rows.map((r) => [r.job.task_id, num(r.p.hours), !!r.p.own].join(':')).join('|');
            if (!groups.has(key)) {
                groups.set(key, { ids: [], names: [], fields: who.rows.map((r) => ({
                    job: r.job, was: num(r.p.hours), seen: dayWas(r.p), fixed: !!r.p.own, h: num(r.p.hours) })) });
            }
            groups.get(key).ids.push(userId);
            groups.get(key).names.push(who.name);
        });
        groups.forEach((g) => {
            const empty = g.fields.filter((f) => !f.h);
            // по полчаса, лишнее — первым полям: 8 на три — 3, 2,5 и 2,5
            const halves = Math.round(Math.max(0, DAY_NORM - daySplitSum(g)) * 2);
            empty.forEach((f, i) => {
                f.h = (Math.floor(halves / empty.length) + (i < halves % empty.length ? 1 : 0)) / 2;
            });
        });
        return Array.from(groups.values());
    }

    // Доска #44: у кого в группе ещё нет ставки.
    function splitNoRate(g) { return g.names.filter((x, i) => dayNoRate(g.ids[i])); }

    function daySplitSum(g) { return g.fields.reduce((sum, f) => sum + f.h, 0); }

    // «Записать часы» на карточке работы (доска #75): то же окошко, что с «Сегодня», если на эту
    // работу сегодня кто-то назначен; иначе прежний экран «Часы за работу».
    function openJobHours(taskId) {
        return dayRun(async () => {
            const from = state.view;
            // Кнопка есть и внутри окна работы: окно, из которого нажали, не считается «ушли дальше».
            const sheet = $('#sheetRoot .sheet');
            try {
                await dayRefresh();
            } catch (err) {
                // Без связи — по тому, что загружено сегодня.
                if (!state.day || isOld(state.dayAt)) { openHoursEntry(taskId); return; }
            }
            if (state.view !== from || $('#sheetRoot .sheet') !== sheet) return; // пока грузилось, ушли дальше
            const here = dayOf('today').jobs.some((j) => j.task_id === taskId && j.people.some((p) => !p.off));
            if (here) openDaySplit('today', taskId);
            else openHoursEntry(taskId);
        });
    }

    // taskId — только те, кто на этой работе, но со всеми их полями: иначе «Всего за день» неверно.
    function openDaySplit(which, taskId) {
        const day = dayOf(which);
        const groups = daySplitGroups(day)
            .filter((g) => !taskId || g.fields.some((f) => f.job.task_id === taskId));
        const field = (g, gi, f, fi) => {
            const step = (delta, sign, off) => '<button type="button" data-split="' + gi + '" data-field="' + fi +
                '" data-delta="' + delta + '" aria-label="' + sign + '1/2 ' + escapeHtml(dayPlace(f.job)) + '"' +
                (off ? ' disabled' : '') + '>' + sign + '</button>';
            // Записанные часы здесь не обнуляют: «не был(а)» — нажать на человека. Пустое можно.
            const least = f.was ? 0.5 : 0;
            // Предложенный 0 (день уже полон на других полях) никто не выбирал.
            const blank = !f.h && !f.set;
            return '<div class="split__field" data-testid="split-field" data-job="' + f.job.task_id + '">' +
                '<div class="split__name with-mark">' + jobMark(f.job.title) + '<div><b>' + escapeHtml(dayPlace(f.job)) + '</b>' +
                (dayPlace(f.job) !== f.job.title ? '<span>' + escapeHtml(f.job.title) + '</span>' : '') + '</div></div>' +
                (f.fixed
                    ? '<div class="split__fixed"><b>' + escapeHtml(fmtHoursUnit(f.h)) + '</b><span>' +
                      escapeHtml(t('splitOwn')) + '</span></div>'
                    : '<div class="day-stepper">' + step(-0.5, '−', !blank && f.h - 0.5 < least) +
                      '<output>' + escapeHtml(blank ? '—' : fmtHoursUnit(f.h)) + '</output>' +
                      step(0.5, '+', daySplitSum(g) > 23.5) + '</div>') + '</div>';
        };
        const html = () => groups.map((g, gi) =>
            '<div class="split" data-testid="split-group"><p class="split__who">' + escapeHtml(g.names.join(', ')) + '</p>' +
            (splitNoRate(g).length ? '<p class="warn-text">' +
                escapeHtml(t('dayNoRate', { names: splitNoRate(g).join(', ') })) + '</p>' : '') +
            g.fields.map((f, fi) => field(g, gi, f, fi)).join('') +
            '<p class="split__sum" data-testid="split-sum">' +
            escapeHtml(t('splitSum', { h: fmtHoursUnit(daySplitSum(g)) })) + '</p></div>').join('');
        const sheet = openSheet(
            '<h3 class="sheet__title">' + escapeHtml(dayHoursTitle(which)) + '</h3>' +
            '<p class="muted">' + escapeHtml(fmtDay(day.date, 'long')) + '</p>' +
            '<div id="splitBody" data-testid="day-split">' + html() + '</div>' +
            '<p class="muted day-note">' + escapeHtml(taskId ? t('splitNoteJob') : t('splitNote')) + '</p>' +
            (taskId ? '<button type="button" class="btn btn--outline btn--block" id="splitByPeople" ' +
                'data-testid="split-by-people">' + escapeHtml(t('splitByPeople')) + '</button>' : '') +
            '<div class="inv-sticky"><button type="button" class="btn btn--primary btn--block btn--big" ' +
            'id="splitSave" data-testid="split-save">' + escapeHtml(t('splitSave')) + '</button>' +
            sheetExitHtml() + '</div>');
        const body = sheet.querySelector('#splitBody');
        body.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-split]');
            if (!b) return;
            const f = groups[b.getAttribute('data-split')].fields[b.getAttribute('data-field')];
            f.h = Math.max(0, f.h + parseFloat(b.getAttribute('data-delta')));
            f.set = true;
            body.innerHTML = html();
        });
        sheet.querySelector('#splitSave').addEventListener('click', () => daySplitSave(sheet, which, day, groups));
        const other = sheet.querySelector('#splitByPeople');
        if (other) other.addEventListener('click', () => openHoursEntry(taskId));
    }

    function daySplitSave(sheet, which, day, groups) {
        const from = state.view;
        const changed = groups.flatMap((g) => g.fields.map((f) => ({ g: g, f: f })))
            .filter((x) => !x.f.fixed && (x.f.h ? x.f.h !== x.f.was : x.f.set))
            // сначала убавить: иначе день на мгновение вышел бы больше 24 ч
            .sort((a, b) => (a.f.h - a.f.was) - (b.f.h - b.f.was));
        return dayRun(async () => {
            if (!changed.length) { closeSheet(); return; }
            sheet.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            // Часы на других полях — какими они станут к этой отправке: предыдущие уже дойдут.
            let jobs = day.jobs;
            const ops = changed.flatMap(({ g, f }) => {
                // 0 ч: снять с этого поля, как «На этом поле не был(а)» у одного человека.
                if (!f.h) {
                    return g.ids.map((id, i) => {
                        const off = { kind: 'person',
                            body: { work_date: day.date, task_id: f.job.task_id, user_id: id, hours: '0.00', seen: f.seen },
                            label: { job: dayTitle(f.job), who: g.names[i], h: 0 } };
                        jobs = applyToJobs(jobs, off);
                        return off;
                    });
                }
                const seen = {};
                const seenOther = {};
                g.ids.forEach((id) => {
                    seen[id] = f.seen;
                    seenOther[id] = String(jobs.reduce((sum, j) => (j.task_id === f.job.task_id ? sum
                        : j.people.reduce((s, p) => (p.user_id === id ? s + num(p.hours) : s), sum)), 0));
                });
                const op = {
                    kind: 'job',
                    body: { work_date: day.date, task_id: f.job.task_id, hours: f.h.toFixed(2),
                        seen: seen, seen_other: seenOther, whole_day: true },
                    label: { job: dayTitle(f.job),
                        who: g.names.join(', '), h: f.h }
                };
                jobs = applyToJobs(jobs, op);
                return op;
            });
            const out = await outboxSubmit(ops);
            // Пока ждали, могли закрыть окошко и открыть другую шторку — её не трогаем.
            if (sheet.isConnected) closeSheet();
            out.sent.forEach((s) => {
                const res = s.res || {};
                if (res.created || res.changed) askNote(s.item.body.task_id, day.date, res.created > 0);
            });
            // Часть полей могла не записаться, а часть — ждать связи: говорим обо всём.
            const notes = out.refused.map((it) => ({ text: it.error, job: it.label.job }))
                .concat(out.sent.map((s) => ({ text: jobNotes(s.res), job: s.item.label.job })))
                .filter((x) => x.text).map((x) => x.job + ': ' + x.text);
            if (out.sent.length || out.refused.length) await dayReload(out);
            dayRerender();
            // Записали из «Работ» — часы на карточке тоже свежие.
            if (state.view === 'tasks' && out.sent.length) {
                try {
                    state.tasks = await api.getTasks();
                    renderTasks();
                } catch (err) { state.tasks = null; }
            }
            if (out.queued) {
                toast([outboxSavedText()].concat(notes).join(' '), 'error');
                return;
            }
            const ids = Array.from(new Set(changed.flatMap((x) => x.g.ids)));
            const free = Array.from(new Set(changed.flatMap((x) => splitNoRate(x.g))));
            toast([notes.length ? '' : t('splitSaved', { n: peopleCount(ids.length) }), notes.join('. '),
                free.length ? t('dayNoRate', { names: free.join(', ') }) : ''
            ].filter(Boolean).join('. '), notes.length ? 'error' : 'success');
            // Спрашиваем «закончили?» по тем работам, что были в окошке.
            const shown = new Set(groups.flatMap((g) => g.fields.map((f) => f.job.task_id)));
            askAfterSave(from, () => dayOf(which).jobs.filter((j) => shown.has(j.task_id)));
        });
    }

    /* ========================================================
     * 19e. ЭКРАН ЗАДАНИЯ «Часы по дням» (руководитель)
     * ======================================================== */
    const MATRIX_DAYS = 31; // сколько дней сразу; раньше — кнопкой (доска #50)

    // Как далеко от последнего дня стояла таблица: вернуться туда после правки ячейки.
    function saveMatrixPlace() {
        const wrap = document.querySelector('#matrixBody .matrix-wrap');
        if (wrap && state.matrixView) state.matrixView.fromEnd = wrap.scrollWidth - wrap.scrollLeft;
    }

    function showEarlierDays() {
        if (!state.matrixView || !state.matrixData) return;
        saveMatrixPlace();
        state.matrixView.days += MATRIX_DAYS;
        renderMatrix(state.matrixData.m, state.matrixData.task);
    }

    // Экран открывается у любого задания: без людей и ещё не начатое тоже можно
    // изменить и завершить (доска #45).
    async function openMatrix(taskId) {
        state.matrixTaskId = taskId;
        if (!state.matrixView || state.matrixView.id !== taskId) {
            state.matrixView = { id: taskId, days: MATRIX_DAYS, fromEnd: 0 };
        }
        const body = $('#matrixBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        $('#matrixTitle').textContent = '';
        showScreen('matrix');
        try {
            const [m, task] = await Promise.all([
                api.taskMatrix(taskId), api.request('/tasks/' + entry_id(taskId))
            ]);
            if (state.matrixTaskId !== taskId) return; // уже открыли другое задание
            state.detailTask = task;
            state.matrixData = { m: m, task: task };
            renderMatrix(m, task);
        } catch (err) {
            body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    function renderMatrix(m, task) {
        const body = $('#matrixBody');
        const view = state.matrixView;
        const dates = m.dates.slice(-view.days); // последние дни: их и смотрят
        const until = m.hours_until;
        const where = [(m.location_names || []).join(', '), m.client_name]
            .filter(Boolean).join(' · ');
        let table;
        if (m.rows.length && dates.length) {
            const head = '<tr><th></th>' + dates.map((d) =>
                '<th>' + escapeHtml(fmtDateHuman(d)) + '</th>').join('') + '</tr>';
            const rows = m.rows.map((r) =>
                '<tr><th>' + escapeHtml(r.name) + '</th>' +
                dates.map((d) => {
                    const v = r.cells[d];
                    const empty = v === null || v === undefined;
                    // Записанное поправить можно всегда, новое — пока принимаются часы.
                    const tap = !empty || (r.assigned && until && d <= until &&
                        (r.active || (r.left_on && d <= r.left_on)))
                        ? ' matrix-cell--tap" data-mx-user="' + r.user_id + '" data-mx-date="' + d
                        : '';
                    return empty
                        ? '<td class="matrix-cell matrix-cell--empty' + tap + '">·</td>'
                        : '<td class="matrix-cell' + tap + '">' + escapeHtml(fmtHoursNum(v)) + '</td>';
                }).join('') + '</tr>').join('');
            table = (dates.length < m.dates.length
                ? '<button type="button" class="btn btn--ghost btn-small" data-action="mx-earlier">' +
                  escapeHtml(t('matrixEarlier')) + '</button>' : '') +
                '<div class="matrix-wrap"><table class="matrix">' +
                '<thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>';
        } else {
            table = '<div class="empty"><div class="empty__text">' +
                escapeHtml(m.rows.length ? t('matrixNoDays') : t('matrixNoPeople')) + '</div></div>';
        }
        const done = task.status === 'done';
        const button = (cls, action, label, extra) => '<button class="btn btn--block ' + cls +
            '" data-action="' + action + '" data-id="' + task.id + '"' + (extra || '') + '>' +
            escapeHtml(t(label)) + '</button>';
        const canEnter = until && (task.assignments || []).length;
        // Название работы — в заголовке, с её цветом и рисунком; ниже не повторяется (доска #75).
        $('#matrixTitle').innerHTML = jobMark(m.title) + '<span>' + escapeHtml(m.title) + '</span>';
        body.innerHTML =
            (where ? '<div class="card-sub"><span>' + escapeHtml(where) + '</span></div>' : '') +
            (done ? '<p class="muted" data-testid="mx-done-note">' + escapeHtml(until
                ? t('taskDoneUntil', { d: fmtDateHuman(until) }) : t('taskDoneClosed')) + '</p>' : '') +
            table +
            '<div class="sheet__actions">' +
            (canEnter ? button('btn--primary he-save', 'mx-enter-hours', 'enterHours',
                done ? ' data-date="' + until + '"' : '') : '') +
            // Второй день на том же поле и добавить человека — отсюда же (доска #57).
            (!done && !(task.date_start > todayIso()) && !(task.date_end && task.date_end < todayIso())
                ? '<button class="btn btn--block btn--ghost" data-action="mx-people" data-id="' + task.id + '">' +
                  escapeHtml(t('taskPeopleToday')) + '</button>' : '') +
            (done ? button('btn--ghost', 'reopen-task', 'reopenTask') : '') +
            button('btn--ghost', 'edit-task', 'editTask') +
            (task.status === 'active' ? button('btn--ghost', 'mx-finish', 'finishTask') : '') +
            deleteTaskButtonHtml(task) +
            '</div>';
        const wrap = body.querySelector('.matrix-wrap');
        if (wrap) wrap.scrollLeft = wrap.scrollWidth - view.fromEnd;
    }

    // Завершение задания с экрана задания: подтверждение Telegram -> «Задания»
    function finishTaskFromScreen(taskId) {
        const msg = t('finishConfirm');
        const run = async (ok) => {
            if (!ok) return;
            try {
                await api.updateTask(taskId, { status: 'done' });
                toast(t('taskFinished'), 'success');
                state.tasks = null;
                await loadTasks();
            } catch (err) {
                toast(err.message, 'error');
            }
        };
        if (tg && typeof tg.showConfirm === 'function') tg.showConfirm(msg, run);
        else run(window.confirm(msg));
    }

    /* ========================================================
     * 19f. v4: КАРТОЧКА ЧЕЛОВЕКА (руководитель)
     *      Доска #19: открывается одним касанием из «Людей»; здесь же —
     *      изменить имя/ставку/телефон, язык, выдать или забрать инвентарь,
     *      «Больше не работает» / «Вернуть в список».
     * ======================================================== */
    // week — неделя, которую показать (из «Денег»); без неё — текущая.
    // money — пришли за деньгами: тема «Деньги» сразу раскрыта.
    async function openUserSummary(userId, week, money) {
        state.summaryUserId = userId;
        state.cardWeek = week || null;
        state.cardMonth = null;
        const body = $('#userSummaryBody');
        body.innerHTML = '<div class="skeleton skeleton--card"></div>';
        $('#summaryTitle').textContent = ''; // имя прошлого человека под новым не остаётся
        showScreen('user-summary');
        if (money) state.topics['card.money'] = true;
        await refreshUserSummary();
    }

    // Перечитать и перерисовать открытую карточку, не уходя с экрана.
    async function refreshUserSummary() {
        const userId = state.summaryUserId;
        const body = $('#userSummaryBody');
        const token = {};
        state.cardToken = token;
        try {
            const s = await api.userSummary(userId, state.cardWeek);
            if (state.summaryUserId !== userId || state.cardToken !== token) return; // уже другое
            body.removeAttribute('aria-busy');
            state.summary = s;
            renderUserSummary(s);
        } catch (err) {
            if (state.summaryUserId !== userId || state.cardToken !== token) return;
            body.removeAttribute('aria-busy');
            // Не открылась другая неделя — карточка остаётся на прежней.
            if (state.summary && state.summary.id === userId && body.querySelector('.cal')) {
                const wk = state.summary.week;
                state.cardWeek = wk.week_start === weekStartIso(todayIso(), wk.start_day)
                    ? null : wk.week_start;
                toast(err.message, 'error');
                return;
            }
            body.innerHTML = '<p class="screen-message">' + escapeHtml(err.message) + '</p>';
        }
    }

    function renderUserSummary(s) {
        const body = $('#userSummaryBody');
        const isSelf = state.user && state.user.id === s.id;
        const bot = (CONFIG.botUsername || 'agrofirmbot').replace('@', '');
        $('#summaryTitle').textContent = s.name; // имя — в заголовке, ниже не повторяется (доска #75)
        body.innerHTML =
            '<p class="muted person-role">' + escapeHtml(roleLabel(s)) + '</p>' +
            (s.is_active ? '' : '<p class="person-gone" data-testid="person-gone">' +
                escapeHtml(t('personGoneNote')) + '</p>') +
            rateNoticeHtml(s) +
            // Темы (доска #73): сначала то, что нужно каждый день
            topicHtml({ key: 'card.money', icon: 'money', title: t('navMoney'), sum: moneySumHtml(s),
                body: summaryMoneyHtml(s) +
                    // Аванс и «что отдали» (доска #43)
                    (s.is_active
                        ? '<button type="button" class="btn btn--outline btn--block" data-action="person-advance">' +
                          escapeHtml(t('moneyGiveAdvance')) + '</button>'
                        : '') +
                    '<h3 class="sheet__h3">' + escapeHtml(t('givenTitle')) + '</h3>' +
                    '<div id="personGiven" data-testid="person-given"><div class="skeleton skeleton--card"></div></div>' }) +
            topicHtml({ key: 'card.stuff', icon: 'box', title: t('teamTabInventory'),
                sum: stuffSumHtml(s), clip: true, body: stuffHtml(s) }) +
            topicHtml({ key: 'card.hours', icon: 'hours', title: t('navHours'),
                sum: escapeHtml(hoursSumText(s.last_entries || [])), body: lastEntriesHtml(s) }) +
            topicHtml({ key: 'card.data', icon: 'people', title: t('topicData'),
                sum: escapeHtml([s.rate_missing ? t('moneyRate') + ': ' + t('rateNotSet')
                    : fmtMoneyShort(s.rate) + '/' + t('hoursUnit'), s.phone].filter(Boolean).join(' · ')),
                body: personDataHtml(s, isSelf, bot) }) +
            // Опасное — отдельно, в самом конце. Уволить нельзя себя (сервер тоже не даст)
            (s.is_active
                ? (isSelf ? '' : '<button type="button" class="btn btn--danger btn--block person-end" ' +
                    'data-action="person-deactivate">' + escapeHtml(t('personDeactivate')) + '</button>')
                : '<button type="button" class="btn btn--outline btn--block person-end" ' +
                  'data-action="person-restore">' + escapeHtml(t('personRestore')) + '</button>');
        loadPersonGiven(s.id);
    }

    function moneySumHtml(s) {
        const wk = s.week;
        if (wk.all_paid) {
            return escapeHtml(t('allPaid')) + (wk.unrecorded
                ? '<span class="warn-text topic__warn">' + escapeHtml(t('allPaidNoHours')) + '</span>' : '');
        }
        return escapeHtml(t('personOwedNow')) + ': <b>' +
            escapeHtml(fmtMoneyShort(Math.max(num(s.to_pay_period), 0))) + '</b>';
    }

    function stuffSumHtml(s) {
        const items = s.inventory || [];
        if (!items.length) return escapeHtml(t('moneyNoInventory'));
        const total = items.reduce((n, i) => n + i.qty, 0);
        return escapeHtml(t('invPcs', { n: total }) + ': ' + items.map((i) => i.name).join(', '));
    }

    // Что на руках, забрать на склад, выдать ещё
    function stuffHtml(s) {
        return '<div data-testid="person-inventory">' +
            ((s.inventory || []).length
                ? s.inventory.map((i) =>
                    '<div class="row-line"><button type="button" class="row-line__name inv-item__tap" ' +
                    'data-action="person-item-open" data-id="' + i.id + '">' + escapeHtml(i.name) + '</button>' +
                    '<span class="inv-qty">' + escapeHtml(t('invPcs', { n: i.qty })) + '</span>' +
                    '<button type="button" class="btn btn-small" data-action="person-item-return" data-id="' +
                    i.id + '">' + escapeHtml(t('invToStock')) + '</button></div>').join('')
                : '<p class="screen-message">' + escapeHtml(t('moneyNoInventory')) + '</p>') +
            '</div>' +
            (s.is_active
                ? '<button type="button" class="btn btn--ghost btn--block" data-action="person-give">' +
                  escapeHtml(t('invGive')) + '</button>'
                : '');
    }

    const SUMMARY_ENTRIES = 5; // столько последних записей присылает сервер

    // Часы за два последних дня с записями: «Сегодня 4 ч · вчера 8 ч».
    function hoursSumText(entries) {
        if (!entries.length) return t('sumNoEntries');
        const days = [];
        entries.forEach((e) => {
            const last = days[days.length - 1];
            if (last && last.date === e.date) last.hours += num(e.hours);
            else days.push({ date: e.date, hours: num(e.hours) });
        });
        // записи кончились на пятой: последний день мог войти не весь — его сумму не называем
        if (entries.length >= SUMMARY_ENTRIES) days.pop();
        if (!days.length) return t('lastEntryOn', { d: fmtDateHuman(entries[0].date) });
        const today = todayIso();
        return days.slice(0, 2).map((d, i) => {
            const when = d.date === today ? t('today')
                : d.date === addDaysIso(today, -1) ? t('dayYesterday') : fmtDateHuman(d.date);
            return (i ? when.toLowerCase() : when) + ' ' + fmtHoursUnit(d.hours);
        }).join(' · ');
    }

    function lastEntriesHtml(s) {
        return '<h3 class="sheet__h3">' + escapeHtml(t('sumLastEntries')) + '</h3>' +
            ((s.last_entries || []).length
                ? s.last_entries.map((e) =>
                    '<div class="row-line">' + jobMark(e.task_title) + '<span>' + escapeHtml(e.task_title || '—') +
                    (e.location ? ' · ' + escapeHtml(e.location) : '') + '</span>' +
                    '<span class="row-line__meta">' + escapeHtml(fmtDateHuman(e.date)) + ' · ' +
                    escapeHtml(fmtHoursNum(e.hours)) + ' ' + escapeHtml(t('hoursUnit')) + '</span></div>').join('')
                : '<p class="screen-message">' + escapeHtml(t('sumNoEntries')) + '</p>');
    }

    // Данные человека: всё, что можно поменять, — тут же
    function personDataHtml(s, isSelf, bot) {
        const row = (label, value, attr) => '<div class="row-line"><span>' + escapeHtml(label) + '</span>' +
            '<span class="row-line__meta"' + (attr || '') + '>' + escapeHtml(value) + '</span></div>';
        return '<div data-testid="person-data">' +
            row(t('moneyRate'), s.rate_missing ? t('rateNotSet') : fmtMoneyShort(s.rate) + '/' + t('hoursUnit')) +
            row(t('workerPhone'), s.phone || t('personNoPhone')) +
            row(t('profile.status'), s.is_active ? t('profile.active') : t('profile.inactive')) +
            row('Telegram', telegramStateText(s), ' data-testid="person-tg-state"') +
            telegramActionsHtml(s, isSelf, bot) +
            '<button type="button" class="btn btn--ghost btn--block" data-action="person-edit">' +
            escapeHtml(t('personEdit')) + '</button>' +
            '</div>' +
            '<div class="form-field lang-field"><span class="form-label">' + escapeHtml(t('personLang')) + '</span>' +
            langPickHtml('person-lang', s.lang) + '</div>';
    }

    // Деньги человека: тот же календарь, неделя и кнопки выплат, что в «Деньгах» (#60, #66).
    function summaryMoneyHtml(s) {
        const wk = s.week;
        const entry = wk.state === 'none' ? null : { state: wk.state, sum: wk.amount };
        const pay = payButtons(s.id, wk, wk.week_start, wk.start_day);
        const days = daysKey('card', wk, wk, s.id);
        return calendarHtml('card', wk, state.cardMonth) +
            '<div class="week-head" data-testid="summary-week">' + weekHeadHtml(wk, entry, false, days) +
            weekStatusHtml(wk) + '</div>' + weekFactsHtml(wk, false, days) + pay.week +
            (wk.all_paid ? allPaidHtml('summary-owed', wk)
                : '<div class="pay-row" data-testid="summary-owed"><span class="pay-row__label">' +
                  escapeHtml(t('personOwedNow')) + '</span><span class="pay-row__sum">' +
                  escapeHtml(fmtMoneyShort(Math.max(num(s.to_pay_period), 0))) + '</span></div>') +
            pay.rest +
            (num(wk.ahead) > 0
                ? '<p class="pay-note muted">' +
                  escapeHtml(t('weekAhead', { sum: fmtMoneyShort(wk.ahead) })) + '</p>'
                : '');
    }

    // Доска #44: нет ставки — сказать и дать указать; часы по 0 € — сколько, на какую
    // сумму и «Пересчитать». Пересчёт — только этой кнопкой.
    function rateNoticeHtml(s) {
        const zero = num(s.zero_hours);
        const button = (action, cls, label) => '<button type="button" class="btn ' + cls +
            ' btn--block" data-action="' + action + '">' + escapeHtml(label) + '</button>';
        if (s.rate_missing) {
            if (s.is_manager && !zero) return ''; // руководитель без своих часов — не напоминаем
            return '<div class="card rate-notice" data-testid="rate-notice">' +
                '<p class="warn-text">' + escapeHtml(t('rateNone')) + '</p>' +
                (zero ? '<p>' + escapeHtml(t('zeroHours', { h: fmtHoursNum(s.zero_hours) })) + '</p>' : '') +
                button('person-edit', 'btn--outline', t('rateSet')) + '</div>';
        }
        if (!zero || s.zero_amount === null) return '';
        return '<div class="card rate-notice" data-testid="rate-notice">' +
            '<p>' + escapeHtml(t('zeroHoursSum', {
                h: fmtHoursNum(s.zero_hours), sum: fmtMoneyShort(s.zero_amount)
            })) + '</p>' + button('person-recalc', 'btn--outline', t('zeroRecalc')) + '</div>';
    }

    function telegramStateText(s) {
        if (s.has_telegram) return t('personTgYes');
        if (s.is_active && (s.invite_state === 'invited' || s.invite_state === 'expired')) {
            return t('inviteState.' + s.invite_state);
        }
        return t('personTgNo');
    }

    // Как войти тому, кто ещё не вошёл (работнику — приглашение), и «Отключить Telegram».
    function telegramActionsHtml(s, isSelf, bot) {
        if (s.has_telegram) {
            return isSelf ? '' : '<button type="button" class="btn btn--ghost btn--block" ' +
                'data-action="person-tg-off">' + escapeHtml(t('personTgOff')) + '</button>';
        }
        if (!s.is_active) return '';
        const hint = (text) => '<p class="form-hint" data-testid="person-tg-hint">' + escapeHtml(text) + '</p>';
        if (!s.phone) return hint(t('personTgNoPhone'));
        if (s.is_manager) return hint(t('personTgHint', { bot: bot }));
        return hint(t('personInviteHint')) +
            '<button type="button" class="btn btn--outline btn--block" data-action="person-invite">' +
            escapeHtml(t('inviteSend')) + '</button>';
    }

    // Действия карточки (data-action="person-…"), разводит 80_events.js
    async function onPersonAction(action, btn) {
        const s = state.summary;
        if (!s || s.id !== state.summaryUserId) return;
        if (action === 'person-edit') { openUserEdit(s); return; }
        if (action === 'person-advance') { openPayPerson(s.id); return; }
        if (action === 'person-given-all') { openGivenSheet(s.id, s.name); return; }
        if (action === 'person-give') { openGiveToPerson(s); return; }
        if (action === 'person-invite') { openInviteSheet(s.id, s.name); return; }
        if (action === 'person-item-open') {
            // часть вернуть, передать, списать — шторка «у одного человека» из инвентаря
            const itemId = parseInt(btn.getAttribute('data-id'), 10);
            try { state.inventory = await api.getInventory(); } catch (err) { toast(err.message, 'error'); return; }
            if (!cmdOnTop()) openHoldingSheet(itemId, s.id);
            return;
        }
        // остальное идёт на сервер: двойное касание не шлёт второй запрос и второй вопрос
        if (state.personBusy) return;
        state.personBusy = true;
        try {
            if (action === 'person-lang') {
                const lang = btn.getAttribute('data-plang');
                if (lang === s.lang) return;
                if (state.user && state.user.id === s.id) {
                    // своя карточка: это и язык приложения — меняем его сразу и на экране
                    s.lang = lang;
                    await changeLang(lang);
                    return;
                }
                await api.updateUser(s.id, { lang: lang });
                s.lang = lang;
                renderUserSummary(s);
                toast(t('saved'), 'success');
            } else if (action === 'person-item-return') {
                const id = parseInt(btn.getAttribute('data-id'), 10);
                const item = (s.inventory || []).find((i) => i.id === id);
                await api.returnItem(id, { user_id: s.id });
                state.inventory = null;
                toast(t('invReturnedN', { item: item ? item.name : '', n: item ? item.qty : '', name: s.name }),
                    'success');
                await refreshUserSummary();
            } else if (action === 'person-recalc') {
                const sum = fmtMoneyShort(s.zero_amount);
                const ask = t('zeroConfirm', { name: s.name, h: fmtHoursUnit(s.zero_hours), sum: sum });
                if (!(await askConfirm(ask))) return;
                try {
                    await api.recalcZeroRate(s.id, { hours: String(s.zero_hours), amount: String(s.zero_amount) });
                    toast(t('zeroDone', { sum: sum }), 'success');
                } catch (err) {
                    toast(err.message, 'error');
                }
                await refreshUserSummary(); // и после отказа: цифры могли измениться
            } else if (action === 'person-tg-off') {
                if (!(await askConfirm(t('personTgOffConfirm', { name: s.name })))) return;
                await api.disconnectTelegram(s.id);
                state.users = null;
                toast(t('personTgOffDone'), 'success');
                await refreshUserSummary();
            } else if (action === 'person-deactivate') {
                const items = (s.inventory || []).map(invLine).join(', ');
                const msg = t('personDeactivateConfirm', { name: s.name }) +
                    (items ? ' ' + t('personDeactivateItems', { items: items }) : '');
                if (!(await askConfirm(msg))) return;
                await api.deactivateUser(s.id);
                state.users = null;
                toast(t('personDeactivated', { name: s.name }), 'success');
                await refreshUserSummary();
            } else if (action === 'person-restore') {
                await api.updateUser(s.id, { is_active: true });
                state.users = null;
                toast(t('personRestored', { name: s.name }), 'success');
                await refreshUserSummary();
            }
        } catch (err) {
            toast(err.message, 'error');
        } finally {
            state.personBusy = false;
        }
    }

    // «Выдать предмет» из карточки: касание по предмету со склада — одна штука этому человеку.
    async function openGiveToPerson(s) {
        const sheet = openSheet('<p class="screen-message">' + escapeHtml(t('loading')) + '</p>' + sheetExitHtml());
        let items;
        try {
            items = await api.getInventory();
        } catch (err) {
            sheet.innerHTML = '<div class="sheet__handle"></div><p class="screen-message">' +
                escapeHtml(err.message) + '</p>' + sheetExitHtml('close');
            return;
        }
        state.inventory = items;
        const onStock = items.filter((i) => i.stock > 0);
        sheet.innerHTML = '<div class="sheet__handle"></div><div data-testid="give-sheet">' +
            '<div class="card-title sheet__title">' + escapeHtml(t('invGiveTo', { name: s.name })) + '</div>' +
            (onStock.length
                ? '<p class="screen-message">' + escapeHtml(t('invPickItem')) + '</p>' +
                  '<div class="list">' + onStock.map((i) =>
                    '<button class="row-line row-line--btn" data-action="person-give-item" data-item="' + i.id +
                    '" data-user="' + s.id + '"><span class="row-line__name">' + escapeHtml(i.name) + '</span>' +
                    '<span class="row-line__meta">' + escapeHtml(t('invInStock', { n: i.stock })) +
                    '</span></button>').join('') +
                  '</div>'
                : '<p class="screen-message">' + escapeHtml(t('invNothingToGive')) + '</p>') +
            '<button class="btn btn--ghost btn--block" data-action="close-sheet">' + escapeHtml(t('cancel')) +
            '</button></div>';
    }

    function giveItemFromCard(itemId, userId) {
        invRun(async () => {
            const item = (state.inventory || []).find((i) => i.id === itemId);
            const s = state.summary;
            await api.giveItem(itemId, { user_ids: [userId], qty: 1 });
            closeSheet();
            state.inventory = null;
            toast(t('invMoved', { item: item ? item.name : '', name: s ? s.name : '' }), 'success');
            await refreshUserSummary();
        });
    }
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
            btn('invite-telegram', 'btn--ghost btn--block btn--big', t('inviteTelegram')) +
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

    /* ========================================================
     * 19h. Вход по приглашению (доска #24): ссылка открыла приложение,
     *      человек жмёт «Поделиться» — и всё. Номер Telegram отправляет
     *      боту, сверяет его сервер; приложение только ждёт ответа.
     * ======================================================== */
    const JOIN_POLLS = 15; // раз в секунду после «Поделиться»

    // false — приглашения нет, показать обычный экран «вы не в системе».
    async function openJoin() {
        let data;
        try {
            data = await api.inviteOpen();
        } catch (err) {
            renderError(err.message); // «Повторить», а не «вы не в системе»
            return true;
        }
        if (data.state === 'joined') { await enterApp(); return true; }
        if (data.state !== 'waiting' && data.state !== 'dead') return false;
        state.join = { botLink: data.bot_link, busy: false, waiting: false };
        if (data.lang) {
            state.lang = normalizeLang(data.lang);
            applyI18n();
        }
        showScreen('invite');
        if (data.state === 'dead') {
            renderJoin(t('joinDead'));
        } else {
            renderJoin(t('joinAsk'), true);
            askPhone(); // окно «Поделиться» сразу; кнопка — если его закрыли
        }
        return true;
    }

    function renderJoin(message, share, bot) {
        $('#joinText').textContent = message;
        $('#btnJoinShare').hidden = !share;
        $('#btnJoinBot').hidden = !bot;
    }

    function askPhone() {
        // старый Telegram не умеет спросить номер из приложения — тогда через бота
        if (!(tg && tg.requestContact && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9'))) {
            renderJoin(t('joinOld'), false, true);
            return;
        }
        try {
            tg.requestContact((shared) => {
                if (shared) waitForJoin();
                else renderJoin(t('joinAsk'), true);
            });
        } catch (err) {
            waitForJoin(); // окно уже открыто — ждём, что из него придёт
        }
    }

    // Кнопка «Поделиться»: сервер забывает прошлый «не тот номер», потом окно.
    async function retryJoin() {
        const join = state.join;
        if (!join || join.busy || join.waiting) return;
        join.busy = true;
        try {
            const data = await api.inviteOpen();
            if (data.state === 'joined') await enterApp();
            else if (data.state === 'waiting') askPhone();
            else renderJoin(t('joinDead'));
        } catch (err) {
            renderJoin(t('joinFailed'), true, true);
        } finally {
            join.busy = false;
        }
    }

    async function waitForJoin() {
        const join = state.join;
        if (!join || join.waiting) return;
        join.waiting = true;
        renderJoin(t('joinWait'));
        try {
            for (let i = 0; i < JOIN_POLLS; i++) {
                let now = 'waiting';
                try { now = (await api.inviteState()).state; } catch (err) { /* спросим ещё */ }
                if (now === 'joined') { await enterApp(); return; }
                if (now === 'wrong_phone') { renderJoin(t('joinWrongPhone'), true); return; }
                if (now === 'dead') { renderJoin(t('joinDead')); return; }
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            renderJoin(t('joinFailed'), true, true);
        } finally {
            join.waiting = false;
        }
    }

    function openJoinBot() {
        const url = (state.join && state.join.botLink) ||
            'https://t.me/' + CONFIG.botUsername.replace('@', '');
        if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
        else window.open(url, '_blank');
    }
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
    function renderError(message, code, forceLogin) {
        if (!forceLogin && code !== 'not_registered' && code !== 'deactivated') {
            document.querySelectorAll('.screen').forEach((sc) => { sc.hidden = true; });
            const errScreen = $('#screenError');
            errScreen.hidden = false;
            $('#errorMessage').textContent = message || t('network.error');
            $('#btnRetry').hidden = !!state.sessionExpired;
            // Приложение уже открыто — нижнее меню остаётся: вкладки можно открыть
            // снова, когда вернётся связь (доска #46).
            const nav = $('#bottomNav');
            if (nav) nav.hidden = !state.user;
            navReset();
            return;
        }
        $('#screenLoading').hidden = true;
        const login = $('#screenLogin');
        login.hidden = false;
        login.querySelector('[data-i18n="loginSubtitle"]').textContent = message;
        // Кнопка «Открыть бота» — только для незарегистрированных (заявка через бота)
        const btn = $('#btnOpenBot');
        if (btn) btn.hidden = code !== 'not_registered';
        const steps = $('#loginSteps');
        if (steps) steps.hidden = code !== 'not_registered';
        navReset();
    }

    /* ========================================================
     * 21. Startup
     * ======================================================== */
    async function init() {
        state.lang = normalizeLang(
            (tg && tg.initDataUnsafe && tg.initDataUnsafe.user &&
                tg.initDataUnsafe.user.language_code) || CONFIG.defaultLang);
        applyI18n();
        applyTheme();
        if (tg && typeof tg.onEvent === 'function') tg.onEvent('themeChanged', applyTheme);
        bindEvents();
        showScreen('loading');

        if (!tg || !tg.initData) {
            renderError(t('openViaBot'), null, true);
            return;
        }

        await enterApp();
    }

    // Кто я → свой экран. Зовётся при запуске и после входа по приглашению.
    async function enterApp() {
        try {
            state.user = await api.getMe();
        } catch (err) {
            // 401 с кодом: понятное сообщение вместо «Проверка данных...»
            if (err.code === 'not_registered') {
                if (await openJoin()) return;
                renderError(t('webapp_not_registered'), 'not_registered');
            } else if (err.code === 'deactivated') {
                renderError(t('webapp_deactivated'), 'deactivated');
            } else if (err.status === 401) {
                // Технический текст проверки initData пользователю ничего не говорит.
                renderError(t('authFailed'));
            } else {
                renderError(err.message || t('network.error'));
            }
            return;
        }
        try {
            if (state.user.lang) {
                state.lang = normalizeLang(state.user.lang);
                applyI18n();
            }
            renderNav();
            watchApp();
            await (isManager() ? loadManagerDash() : loadToday());
            if (isManager()) {
                await openRateLink();
                // доска #46: часы, не отправленные в прошлый раз
                if (await outboxSync()) await refreshShown();
                cmdOffer(); // доска #78: то же для записи голосом
            }
        } catch (err) {
            renderError(err.message || t('network.error'));
        }
    }

    // Кнопка бота «Указать ставку» открывает приложение с ?rate=<id> (доска #44).
    async function openRateLink() {
        const id = parseInt(new URLSearchParams(window.location.search).get('rate'), 10);
        if (!id) return;
        await openUserSummary(id);
        const s = state.summary;
        if (s && s.id === id && s.rate_missing) openUserEdit(s);
    }

    document.addEventListener('DOMContentLoaded', init);
})();
