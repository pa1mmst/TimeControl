# Доска #31: «ИИ-приметы» в дизайне и что сделано в TimeControl

Скриншоты (390 px, тестовые данные, без Telegram): `before/` и `after/`.
Руководитель: `m1-dash` (Сегодня), `m2-tasks`, `m3-money`, `m4-team`, `m5-task-sheet`.
Работник: `w1-today`, `w2-hours`, `w3-money`, `w4-items`.

## Источники
1. Supercharge Design, «60+ Signs of AI Slop in UI Design» — https://supercharge.design/blog/60-signs-of-ai-slop-in-ui-design
2. The Fountain Institute, «7 Signs a UI Has Been Vibe Coded» — https://www.thefountaininstitute.com/blog/signs-vibe-coded-ui
3. Superdesign, «Why AI Design Looks Generic» — https://superdesign.dev/blog/why-ai-design-looks-generic
4. Cerebras, «Generating Beautiful UIs» — https://cerebras.ai/blog/generating-beautiful-uis
5. noqta.tn, «Escaping AI Slop: Fix the 4 Overused AI UI Patterns» — https://noqta.tn/en/blog/ai-design-slop-overused-ui-patterns-fix-2026
6. Towards AI, «10 Signs of AI-Generated Design» — https://pub.towardsai.net/10-signs-of-ai-generated-design-and-how-to-make-yours-not-look-like-it-482ff7da81fc
7. UX Collective, «Purple» — https://uxdesign.cc/purple-6a6d1786f6c1

## Чек-лист примет по экранам
| Примета | Было | Стало |
|---|---|---|
| Фиолетовые/индиго градиенты, градиентный текст, свечение | нет | нет |
| Стекло (glassmorphism) | размытие подложки шторки | убрано, обычное затемнение |
| Эмодзи вместо значков | 📍 у работника («Открыть карту») и в списке мест; 📱 в подсказке входа | линейный SVG-значок; в подсказке только слово |
| Пилюли и бейджи везде | статус капсом в пилюле, часы в зелёных пилюлях, счётчик группы в кружке | цветной текст |
| Капс с разрежением | статус задания | обычный регистр |
| Цветная полоса слева у карточки | подсказка первого запуска | убрана |
| Мягкие тени у всех карточек | тень 0 1px 2px у карточек, плиток, итогов | убрана (тень осталась только у всплывающего сообщения) |
| Карточка в карточке | белая плашка статуса в «Мои деньги» | линия-разделитель |
| Слишком большие радиусы / всё «таблетками» | 10/12/14/16/20/24 и 999px | 8/12/16 |
| Три одинаковые плитки в ряд, выдуманная статистика | нет (плитки «2 из 3», «10 ч» — настоящие данные) | без изменений |
| Hero-заголовок с подзаголовком, «дружелюбная вода», «!», «✨» | нет | без изменений |
| Inter + палитра Tailwind | системный шрифт; зелёный акцент | без изменений |

## Оставлено намеренно
- `.chip` (выбор людей/часов), `.segment` (Активные/Завершённые), переключатель языка: это кнопки выбора,
  форма «кнопка» нужна, чтобы их было видно и удобно нажимать пальцем; радиусы приведены к общим.
- Крупная зелёная сумма «К выплате» у работника: это главный ответ экрана, а не декоративная статистика.
- Тень у всплывающего сообщения (toast): оно лежит поверх экрана.
- «📱» в сообщениях бота и на кнопке бота (`app/i18n/*.json`): это настоящая кнопка Telegram, текст в чате
  совпадает с ней; мини-приложения это не касается.
