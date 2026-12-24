"""
Защитные заголовки (доска #48, аудит #41, находка 19).

Их ставит приложение, а не веб-сервер перед ним: настройки сервера не меняются.
X-Frame-Options не ставим: Telegram Web открывает Mini App в рамке, и полный запрет
встраивания его сломает. Кому можно встраивать, говорит frame-ancestors.
"""

CSP = (
    "default-src 'self'; "
    # свои файлы и SDK Telegram; встроенных скриптов на страницах нет
    "script-src 'self' https://telegram.org; "
    "style-src 'self' 'unsafe-inline'; "  # цвет кружка с инициалами и стили SDK
    # QR приглашения и снимки с воздуха для выбора места поля (доска #55)
    "img-src 'self' data: https://www.ign.es; "
    "media-src 'self' blob:; "  # голосовое «как проехать»: загружается с initData и играет из памяти
    "connect-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"
)

HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000",
}

# Страницы документации API (только вне прода) тянут скрипты с CDN.
_DOCS = ("/docs", "/redoc")


async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.update(HEADERS)
    if not request.url.path.startswith(_DOCS):
        response.headers["Content-Security-Policy"] = CSP
    return response
