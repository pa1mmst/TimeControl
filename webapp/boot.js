// Базовая инициализация Telegram Mini App — до загрузки приложения (app.js).
(function () {
    'use strict';
    if (window.Telegram && Telegram.WebApp) {
        Telegram.WebApp.ready();
        Telegram.WebApp.expand();

        // Передаём тему Telegram (светлая/тёмная) в CSS
        document.documentElement.setAttribute('data-theme', Telegram.WebApp.colorScheme || 'light');
    }
})();
