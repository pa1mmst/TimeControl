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
        topics: {},         // какие темы раскрыты («card.money»: true), см. topicHtml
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
        dayPastOpen: new Set(), // «дата:работа» — вчерашние карточки, где показаны все люди (доска #71)
        meTodayAt: null,    //   и «Сегодня» работника
        sessionExpired: false,
        watching: false,    // подписки на возврат в приложение уже стоят
        navStack: []        // стек экранов для Telegram BackButton
    };

