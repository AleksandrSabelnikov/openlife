# Итерация 004 — приёмка

## E2E
- `OPENLIFE_E2E_URL=http://localhost:8080 npm --prefix web run smoke` — **13/13 passed (1.5 min)**
  (account ×5, admin, isolation, record, screenshots, search, upload ×3).
- Стек: `docker compose -p openlife -f compose.yaml -f compose.intelligence.yaml -f compose.whisper-gpu.yaml up -d`
  (8 контейнеров, все healthy).

## Скриншоты
- Новый дизайн: `docs/iteration-004-ui/screenshots/` (17 файлов) — сгенерированы
  `web/e2e/screenshots.spec.ts` (путь перенаправлен на итерацию 004).
- Базовые скриншоты iteration-003 («до») восстановлены из git в `docs/iteration-003/screenshots/`.

## Изменения
- Шрифты self-hosted: Onest (variable 300–800) + JetBrains Mono (400–700), сабсеты
  unicode-range, preload в `index.html`. Файлы `web/public/fonts/*.woff2` (8 шт., ~136 КиБ).
  Примечание: сами woff2-файлы попали в историю коммитом `0b60412` (пост-003 фиксы,
  параллельная ветка работы владельца); в коммите итерации 004 — токены/типографика/функции.
- Палитра «Dark Soft Tech»: холодные нейтралы, акцент `#ff6600 → #ff7043` (смягчён),
  светлая тема перенастроена. Семантика токенов не менялась.
- Типографика: `text-wrap: balance`, трекинг под Onest, моно для таймкодов/таймера/`.num`/kbd.
- Микровзаимодействия: active-scale кнопок, hover-подъём карточек, hover-обводка строк,
  мягкое focus-кольцо полей, тонкий скроллбар, smooth scroll, `prefers-reduced-motion`.
- Функции (согласованы с владельцем):
  - `fmtRelDate` (`web/src/api.ts`) — «сегодня, 19:30» / «вчера, 14:05» / компактная дата;
    применён в метастроке карточки (общая для «Сегодня» и архива).
  - Быстрые действия на карточке разговора (hover/touch): Прослушать / Протокол / Задачи
    → deep-link `/app/conversations/:id?tab=…`; `ConversationDetail` читает стартовую
    вкладку из query. Карточка: `<button>` → `<div>` + ссылка-заголовок (e2e от роли не
    зависел).

## Остатки
- Визуальная проверка hover-состояния быстрых действий и mono-таймкодов в живом UI
  перенесена на итерацию 005 (прогон прерван расширенной задачей по визуалю);
  e2e-поведение покрыто 13/13.

## Итог
Визуальная итерация без функциональных регрессий; бэкенд не тронут.
