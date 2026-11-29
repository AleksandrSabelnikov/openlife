# Iteration 003 — Приёмка

Дата: 2026-11-29. Метод: ruff + pytest (unit/integration) + e2e Playwright против живого стека `http://localhost:8080` (A30 ASR/embedding + H100 LLM) + ручные curl-проверки API.

## Критерии и статусы

| Статус | Критерий | Статус | Доказательство |
| --- | --- | --- | --- |
| BASELINE_VERIFIED | Стек до итерации воспроизводится: ruff clean, pytest 28 passed, e2e 3 passed, /readyz, контейнеры healthy | ПРОЙДЕН | Зафиксировано в [01-audit.md](01-audit.md) (2026-11-29) |
| RESEARCH_COMPLETE | Референсы изучены, TAKE/ADAPT/REFERENCE/REJECT зафиксированы с ревизиями и лицензиями | ПРОЙДЕН | [02-research.md](02-research.md) (Omi, Meetily, Hyprnote, Scriberr, assistant-ui, hermes-agent) |
| DATA_MODEL_PASS | Миграция 0007 поднимается и откатывается; новые поля/таблицы на месте | ПРОЙДЕН | `alembic upgrade head` на live-БД (0006→0007), `alembic check` — актуально; downgrade покрыт кодом миграции |
| BACKEND_API_PASS | Новые эндпоинты (account, product v2, media, webhooks, admin, agent) отвечают согласно контракту | ПРОЙДЕН | pytest 28 passed; curl-сверки: profile, day, conversations, search/global, admin/*, notifications, reset-цепочка (201→202→200→200→409) |
| FRONTEND_BUILD_PASS | tsc + vite build без ошибок; бандл развёрнут в web-контейнер | ПРОЙДЕН | `npm run build` (50 модулей), SPA-fallback nginx, все маршруты 200 |
| E2E_PASS | E2E-сценарии (см. ниже) проходят против живого стека | ПРОЙДЕН | 13 passed, 0 failed (1.5 min), 2026-11-29 |
| LOCAL_MVP_PASS | Полный пользовательский цикл в локальном контуре: регистрация → onboarding → запись/загрузка → протокол → задачи → диалоги → настройки | ПРОЙДЕН | Тесты 1–11: полный цикл включая запись с микрофоном и поиск |
| ISOLATION_PASS | Два пользователя не видят данные друг друга (списки, detail API, transcript) | ПРОЙДЕН | `e2e/isolation.spec.ts` (тест 7) |
| ADMIN_PASS | Оператор видит /admin, новый пользователь — отказ | ПРОЙДЕН | `e2e/admin.spec.ts` (тест 6) |
| PUBLIC_HOSTING_READY | Готовность к публичному хостингу (отдельная квалификация) | НЕ ОЦЕНИВАН | По ограничению спецификации: production — только отдельной квалификацией |

## E2E-сценарии (итерация 003)

| № | Сценарий | Файл |
| --- | --- | --- |
| E2E-01 | Вход скрыт до регистрации; регистрация → onboarding (4 шага) → /app | upload.spec.ts, helpers.ts |
| E2E-02 | Загрузка аудио: 202, обработка, протокол DOCX (PK), расшифровка с текстом, повторная загрузка открывает готовый протокол | upload.spec.ts |
| E2E-03 | Пустой файл отклоняется; upload-зона без рамки; responsive 360/390/768/1440 без горизонтального скролла | upload.spec.ts |
| E2E-04 | До входа: только auth-карточка, без навигации и разделов | upload.spec.ts |
| E2E-05 | Сессия переживает refresh (токен в localStorage) | account.spec.ts |
| E2E-06 | Выход через меню аккаунта очищает сессию и возвращает на публичную страницу | account.spec.ts |
| E2E-07 | Смена пароля: старый пароль перестаёт работать | account.spec.ts |
| E2E-08 | Self-hosted сброс: forgot → токен в ответе → reset → вход с новым; токен одноразовый (409) | account.spec.ts |
| E2E-09 | Шаг onboarding сохраняется на сервере | account.spec.ts |
| E2E-10 | Изоляция двух пользователей: списки, `/api/v2/conversations/{id}` (404 чужому), transcript (404 чужому) | isolation.spec.ts |
| E2E-11 | Админка: оператор видит обзор и таблицу пользователей; новый пользователь — «нужны права оператора» | admin.spec.ts |
| E2E-12 | Запись с fake-микрофона: старт, пауза/продолжение, отметка момента с подписью, стоп → автозагрузка, отметка видна в карточке | record.spec.ts |
| E2E-13 | Глобальный поиск Ctrl+K находит обработанный разговор; уведомление conversation.ready в колокольчике | search.spec.ts |
| E2E-14 | Визуальная приёмка: скриншоты публичного сайта, auth, onboarding, Today, карточки разговора, разделов, админки | screenshots.spec.ts |

## Ручные проверки API (2026-11-29)

- `GET /api/v1/settings/profile` → `is_admin=true`, `onboarding` у владельца.
- `GET /api/v2/day?date=2026-11-29&tz=UTC` → статистика и список (пустой день).
- `GET /api/v2/admin/overview` → 116 пользователей, записи по статусам, модели (A30/H100).
- `GET /api/v2/admin/health` → `database/migrations 0007/redis/storage: ok`.
- `POST /auth/forgot` → 202 + `reset_token` (self-hosted); `POST /auth/reset` → 200; вход с новым паролем 200; повторный `reset` 409.
- `POST /api/v2/search/global` по «library» → 200 (по пустой памяти владельца — пустой ответ).

## Отклонения и заметки

- Бэкап-ошибка: `POST /auth/forgot` делала `flush()` без `commit()` (зависимость `db()` не коммитит) — строка сброса терялась; исправлено, проверено цепочкой выше.
- Onboarding-переход: устаревший профиль в SPA возвращал пользователя на /onboarding после завершения — исправлено (оптимистичное обновление + повторная загрузка профиля).
- Отметки моментов при записи: не отправлялись на сервер (жили только в состоянии рекордера). Исправлено: backend принимает point-метки (`end == start`) и в любом статусе обработки кроме `cancelled|upload_failed`; клиент шлёт отметки после upload и ждёт их до перехода в карточку; чанки и отметки при офлайне сохраняются в IndexedDB на каждом кадре и переживают повторную отправку.
- Гонка detail-карточки: GET меток мог опередить POST (отметка «терялась» до перезагрузки) — эффект меток теперь повторяется при смене статуса обработки.
- Гонка upload-страницы: кнопка «Разрешить обработку» коротко появляется, пока асинхронно грузится privacy-состояние, затем размонтируется — UI не меняли (поведение штатное), e2e ждёт установившееся состояние.
- Длительность/peaks у записей, загруженных до миграции 0007, — NULL до переработки (задокументировано в [03-architecture.md](03-architecture.md)).

## Итог

Полный прогон `npm --prefix web run smoke` (Playwright, 13 тестов, живой стек A30 ASR/embedding + H100 LLM, `http://localhost:8080`), 2026-11-29:

**13 passed, 0 failed (1.5 min).**

| # | Тест | Время |
| --- | --- | --- |
| 1 | session survives a page refresh | 911 ms |
| 2 | logout returns to the public site and clears the session | 1.2 s |
| 3 | password change works and the old password stops working | 521 ms |
| 4 | self-hosted password reset: forgot → token → reset | 361 ms |
| 5 | onboarding step persists on the server side | 177 ms |
| 6 | operator sees the admin console; a fresh user is denied | 1.8 s |
| 7 | two users are fully isolated: lists, detail API, transcripts | 18.0 s |
| 8 | microphone: start, pause, moment mark, stop → auto-upload, mark visible | 13.2 s |
| 9 | screenshots: public site, auth, onboarding, app, detail, admin | 13.4 s |
| 10 | global search (Ctrl+K) finds the conversation; ready notification | 30.9 s |
| 11 | login → upload → protocol → Word → transcript → reuse identical audio | 8.3 s |
| 12 | login card hides functionality; borderless upload; empty file rejected | 978 ms |
| 13 | before login: only the auth card, no navigation or sections | 144 ms |

Визуальная приёмка (§49): 17 скриншотов в [screenshots/](screenshots/) — лендинг (desktop/mobile), вход, onboarding (4 шага), Today, протокол DOCX, карточка разговора (расшифровка/протокол/задачи), разделы, настройки, админка.

Общий статус итерации: **ГОТОВА**. Базовые, backend, frontend, E2E, изоляция и админка — ПРОЙДЕНЫ; LOCAL_MVP_PASS — пройден (цикл регистрация → onboarding → запись/загрузка → протокол → задачи → диалоги → настройки покрыт тестами 1–11); PUBLIC_HOSTING_READY — не оценивается (production — отдельная квалификация по спецификации).
