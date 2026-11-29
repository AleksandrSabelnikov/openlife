# Iteration 003 — Архитектура

Дата: 2026-11-29. Статус: реализовано в этой итерации (детали файлов — в git-дереве).

## Обзор

OpenLife остаётся self-hosted-стек: FastAPI + PostgreSQL/pgvector + Redis + MinIO, worker на Dramatiq, React (Vite, без роутер-библиотек и UI-фреймворков) за nginx. Итерация 003 добавляет продуктовый слой поверх ядра: публичный сайт, identity, личное приложение, админ-консоль. Ядро записи/распознавания/памяти (итерации 001–002) не переписано: расширены модели, API и пайплайн.

## Модель данных (миграция 0007)

| Таблица | Назначение |
| --- | --- |
| `users` +`name`, `created_at`, `is_admin`, `onboarding`, `email_verified` | Профиль; первый пользователь контура — оператор (backfill по старейшему consent при миграции) |
| `logins` +`created_at`, `user_agent` | Перечень активных сессий в настройках |
| `recordings` +`duration_seconds`, `title`, `media_format` | Измеренная длительность (ffprobe), обнаруженный формат, пользовательское название |
| `tasks` +`origin`, `deadline`, `assignee`, `priority`; `segment_id` nullable | Своя (`manual`) и агентная (`agent`) задачи без сегмента-источника |
| `password_resets` | Одноразовые токен-хэши, 1 час |
| `chat_turns` | История диалогов (вопрос, режим, выдержки, usage) |
| `notifications` | Серверные уведомления пользователя |
| `webhooks` | Подписки на события (HMAC-секрет на подписку) |
| `conversation_marks` | «Важные моменты»: [start, end] + подпись, unique (recording, user, start) |
| `bookmarks` | Закладки на разговоры |

## API

### v1, аккаунт (`api_account.py`)

- `POST /auth/forgot` → 202. С SMTP — письмо; без SMTP (self-hosted) — `reset_token` в ответе (механизм задокументирован в README).
- `POST /auth/reset` → смена пароля по одноразовому токену.
- `POST /auth/change-password`, `GET /auth/sessions`, `POST /auth/logout-all`, `DELETE /auth/account` (полная purges-каскading), `POST /auth/verify` (email).
- `GET/PUT /settings/profile`, `PUT /settings/onboarding` (шаг 0–4).
- `POST /auth/register`: первый пользователь — `is_admin=true`; без SMTP `email_verified=true`, с SMTP — одноразовая ссылка подтверждения (24 ч).

### v1, продукт (расширения `api.py`)

- `POST /tasks` (своя задача, статус `suggested`), `PATCH /tasks/{id}` — статусы `suggested|accepted|in_progress|done|dismissed|cancelled`, поля deadline/assignee/priority.

### v2, продуктовый слой (`api_product.py`)

- `GET /day?date&tz` — статистика дня + разговоры (таймзона клиента).
- `GET /conversations` (фильтры since/until), `PATCH /conversations/{id}` (название), `GET /bookmarks`.
- `GET/POST /conversations/{id}/marks`, `POST/DELETE /conversations/{id}/bookmark`.
- `GET /conversations/{id}/export.md`, `/export.json` — карточка разговора (разговор + протокол + отметки + задачи).
- `POST /search/global` — полнотекст (tsvector simple) + гибридный поиск по памяти; группы: разговоры/расшифровки/задачи/моменты/память.
- `GET /chat/history` — сохранённые ходы диалога.
- `GET /notifications`, `POST /notifications/read`.
- `POST/GET/DELETE /webhooks` — события `conversation.ready|conversation.failed|tasks.proposed`, HMAC-SHA256 в `X-OpenLife-Signature`, доставка из worker (best-effort, pinned-DNS по политике LLM-эндпоинтов).
- `POST /agents/run` — SSE `agent.*` (см. ниже).
- `GET /activity/{id}/events` — SSE по durable-логам обработки (reconnect по последнему sequence).
- `GET /admin/overview|users|jobs|models|usage|health` — только `is_admin`.

### Медиа (`media.py`)

- `GET /media/{id}/audio` — Range-стриминг оригинала (206, `Content-Range`); авторизация — заголовком, не в URL.
- `GET /media/{id}/peaks` — 512-банные пики (peaks.json в S3), клиент рисует waveform на canvas.
- `GET /media/{id}/source`, `/transcript.txt` — как раньше.

## Пайплайн обработки

`normalize()` теперь возвращает `(duration_seconds, format_name)` (ffprobe + wave-подсчёт); после записи в S3 исходника пишется `peaks.json` (512 max-амплитуд, numpy, best-effort — плеер деградирует до плоской волны). Worker после `ready` создаёт `notifications` (conversation.ready / tasks.proposed / conversation.failed) и шлёт webhooks. Удаление аккаунта и retention-удаление добавляют peaks.json в очередь `ObjectDeletion`.

## Чат и память

- `SearchQuery.recording_id` (опц.) ограничивает retrieval одним разговором → режим «один разговор» в UI.
- Каждый ход сохраняется в `chat_turns` (`save_turn`), включая usage-токены.
- Chat остаётся SSE-контрактом: `avatar` → `stage`* → `answer`; ответ не утекает до валидации цитат.

## Агент (MVP, `agent.py`)

- LLM-цикл (максимум 5 шагов) над фиксированными owner-scoped тулзами: `search_conversations`, `search_memory`, `get_conversation`, `get_tasks`, `get_daily_summary`, `propose_task`.
- Единственный мутабельный тул — `propose_task`: создаёт задачу со статусом `suggested` (approval-гейт: пользователь подтверждает в UI).
- Протокол ответа модели — строгий JSON (`tool`/`args` или `done`); результаты тулзов обрезаются до 2000 символов.
- SSE `agent`-события: `agent.tool.started|completed`, `agent.completed`, `agent.failed` (envelope §27: event_id/run_id/sequence).
- Hermes-адаптер — отдельная следующая итерация (REFERENCE из исследования).

## Фронтенд

### Структура (`web/src`)

| Файл | Назначение |
| --- | --- |
| `router.ts` | Минимальный history-роутер (pushState/replaceState + popstate + `match()`) |
| `session.ts` | Токен в localStorage (переживает refresh), тема (dark/light/system, default dark) |
| `recorder.ts` | Module-store записи: MediaRecorder вне React, чанки в IndexedDB (офлайн-восстановление), idempotency-key на запись, `X-Recorded-At` |
| `api.ts`, `activity.ts` | Клиенты v1/v2, SSE-парсер, идемпотентный upload (XHR + прогресс + reconcile по ключу) |
| `brand.tsx`, `icons.tsx`, `styles.css` | OP-лигатура (stroke-свг), токены темы, иконки |
| `features/*` | site (landing/legal), auth (login/register/forgot/reset/onboarding), today, conversations (list), detail (карточка: плеер + waveform + синхронная расшифровка + задачи/моменты + переименование спикеров + экспорт), upload (перенесён), record, memory, tasks, ai (чат + агент), settings, admin |
| `search.tsx` | Ctrl+K: глобальный поиск по группам |

### Ключевые решения UI

- **Топбар**: строго центрированный логотип (grid `1fr auto 1fr`), ниже — центрированная навигационная строка; справа — pill записи (global), колокольчик с unread, меню аккаунта.
- **Тема**: Dark Soft Tech primary (токены §9, `data-theme` на `<html>`), light + system; bootstrap в `public/theme.js` до первого paint (CSP `script-src 'self'`).
- **Плеер**: blob c Bearer-заголовком (аудио-элемент не умеет заголовки), seek по клику на waveform, скорость 1/1.5/2×, отметки-моменты кликабельны; синхронизация: бинарный поиск сегмента по `currentTime`, подсветка + autoscroll.
- **Onboarding**: 4 шага (имя → возможности → согласия (обработка + опц. GPU) → готово), шаг сохраняется сервером (`users.onboarding`); новый пользователь перенаправляется из /app до завершения.
- **Запись**: пауза/продолжение без потери звука, отметки моментов с подписью, live-метр (AnalyserNode), после остановки — автозагрузка; при потере сети чанки в IndexedDB и повтор с тем же idempotency-key.

## Безопасность

- CSP ужесточён: `script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:`; inline-скриптов нет.
- Webhook-доставка: pinned DNS (разрешён tailnet по политике LLM-эндпоинтов), без userinfo/fragment, без редиректов, timeout 6 c.
- SSE-локации nginx: `proxy_buffering off` для `/api/v2/chat`, `/api/v2/agents/run`, `/api/v2/activity/*/events`.
- Админка — только `is_admin`; профиль оператора выделен в меню.

## Ограничения этапа (задокументированы)

- Duration/peaks для записей, загруженных до 0007: NULL до переработки (новый пайплайн заполняет только новые).
- Email-верификация без SMTP считается подтверждённой (self-hosted); письмо — best-effort.
- Agent не имеет долговечного run-стора (события живут только в рамках соединения) — по образцу hermes durable runs следующая итерация.
- Live-транскрипция (draft/commit по Omi) и word-level схема (Hyprnote) — спроектированы, не реализованы.
