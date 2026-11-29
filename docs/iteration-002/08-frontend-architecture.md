# Iteration 002 — Архитектура фронтенда

Статус: черновик для приёмки (FRONTEND_ARCHITECTURE_READY). База — существующий minimal-фронтенд (7 файлов, 920 строк; baseline 01).

## 1. Стек (закрепляется)

| Слой | Выбор | Примечание |
| --- | --- | --- |
| Ядро | React 19 + TypeScript 5.9 + Vite 7 | статус-кво |
| Стили | Tailwind 4 | графит/оранжевый токены в `styles.css` |
| Сервер-state | **TanStack Query** (добавляется) | кэш GET-контрактов, retries, invalidation; сейчас — plain fetch + ручной polling |
| Роутинг | **react-router** (добавляется, 12 экранов) | сейчас — состояние-переключатель в `app.tsx` |
| Анимации | Motion — **только при доказанной потребности** (не обещание MVP) | требование: «только если оправдано» |
| AI-чат | текущий custom (7-файловый) — **статус-кво**; assistant-ui — timeboxed-прототип (AD, 13) | вердикт assistant-ui — 14 (ADAPT условно) |
| Tесты | Playwright e2e (3 теста сейчас) + unit для чистых функций | e2e — главный контур |

Принцип: **минимализм** — один экран = один компонент-страница + секции; без дизайн-системы-библиотек, без маскота/3D/анимаций.

## 2. Экраны (спецификация 02)

```
/ (Сегодня)                     — timeline дня: разговоры, задачи, хайлайты, daily summary
/conversations                  — список карточек разговоров (статус обработки)
/conversations/:id              — карточка разговора: таймлайн реплик (таймкоды,
                                   участники с подсветкой), решения/итоги, задачи,
                                   хайлайты, экспорт (MD/JSON/DOCX), удаление
/live                           — live-запись: индикатор микрофона, таймер, уровень,
                                   partial (серый) / final (чёрный) стрим, pause/stop
/memory                          — память: поиск, карточки (источник, evidence,
                                   правки + история), удаление
/memory/:id                      — деталь памяти: цитата-источник, ревизии, ссылки
/tasks                           — задачи: suggested/accepted/done/dismissed
/chat                            — AI-чат: вопрос → claims + source-chips;
                                   состояния grounded/insufficient/unavailable
/agent-runs                      — runs-наблюдение: activity-события по записям
                                   (стадии, retry, cancel) — честные стадии,
                                   frontend не выдумывает (09)
/integrations                    — webhooks, MCP-токены, статусы (Telegram/Calendar — позже)
/settings                        — профиль, устройство микрофона, согласие,
                                   retention, ASR GPU, лимиты, экспорт-указатель
/privacy                         — приватность: согласия, журнал удаления,
                                   «кто участвовал»-подсказки
```

Существующие 5 секций (Главная/Диалоги/Память/Задачи/Настройки) сохраняются как навигация; новые экраны добавляются в sidebar (5 → 8 групп, иконки — существующие `icons.tsx` + минимальный набор).

## 3. Компонентная структура

```
web/src/
  main.tsx / app.tsx             — shell: sidebar (236 px, ≤820 px → top-row),
                                    AuthCard-gate до входа (статус-кво)
  router.tsx                     — react-router (новый)
  api.ts                         — fetch-клинт: v1/v2, SSE-ридер, bearer,
                                    Prefer/Idempotency (расширяется)
  query/                         — TanStack Query-кит (новый): useRecordings,
                                    useConversation, useMemories, useTasks,
                                    useChat, useLiveSession (WS-хук с WAL)
  live/                          — live-модуль (новый): ws-клиент, WAL (IndexedDB),
                                    sequence-логика, AudioWorklet-захват,
                                    partial/final-рендер, reconnect (контракт 07)
  chat/                          — chat-модуль: адаптер (custom сейчас;
                                    ассистент-ui-обёртка — если прототип пройден)
  screens/                       — по одному файлу на экран (список выше)
  components/                    — переиспользуемые: SourceChip, TimelineRow,
                                    TaskRow, MemoryCard, StateBadge, EmptyState
  icons.tsx / styles.css         — статус-кво
  e2e/                           — Playwright (расширяется: live-сценарии,
                                    12 сценариев спецификации)
```

**Правила:**
- Сервер-стейт — только через TanStack Query (кроме live-WS — отдельный hook).
- UI показывает только задекларированные стадии (whitelist 09); unknown stage → нейтральное «обновление…».
- Все тексты — русский (статус-кво); имена полей API — английские.
- Мобильная вёрстка: статус-кво (≤820 px top-row); live-экран — основной сценарий на десктопе (браузер с микрофоном).

## 4. Live-клиент (детали для 07)

- **AudioWorklet-процессор** (отдельный файл, регистрируется модулем): float32 48 кГц → 16 кГц → кадры 20 мс → queue → main-thread → WS-батчи (100 мс).
- **WAL (IndexedDB):** записи `{session_id, sequence, bytes, acked}`; отправка → await ack → delete; resend по `sequence.gap`; лимит 256 МБ (FIFO с предупреждением).
- **Reconnect:** backoff 1/2/4/8/16/30 с (cap), max 10; после `session.resume` — сверка по `last_ack_sequence`.
- **Состояния UI:** `idle → requesting-permission → recording → paused → processing → ready | failed | cancelled` (едино с 09; frontend **не выдумывает** промежуточные стадии).
- **Приватность:** разрешение микрофона — явное (сценарий 2); индикатор записи — постоянный; после stop — карточка разговора.

## 5. AI-чат: вердикт assistant-ui

- **Статус-кво (custom):** 7-файловый модуль, SSE-ридер, claims+source-рендер — работает (e2e).
- **assistant-ui (14, ADAPT условно):** timeboxed-прототип (1 задача в 13): `ChatModelAdapter` → `/api/v2/chat`; рендер claims через `data`-parts; замер бандла (size-limit: delta ≤ +60 КБ gzip, иначе REJECT); тема — графит/оранжевый токены.
- **Критерии выбора:** бандл-дельта, изоляция v0.x-churn (обёртка), DX кастомных частей, a11y. Фолбэк — custom (решение обратимо: адаптер-интерфейс одинаковый).

## 6. Тесты

- e2e Playwright: существующие 3 + новые: live-запись (mock-audio), reconnect, chat-claims, 12 экранов (smoke-навигация).
- Unit (Vitest, добавляется): sequence/WAL-логика, partial/final-сводка, formatters.
- Lighthouse-бюджет: LCP ≤ 2.5 с локально (не блокирующее, наблюдение).

## Статус

FRONTEND_ARCHITECTURE_READY: 12 экранов, структура, правила, live-клиент и вердикт assistant-ui зафиксированы.
