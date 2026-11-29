# Контракты интеграций

Машиночитаемый контракт: `GET /openapi.json` (OpenAPI 3.1); API версионирован под `/api/v1`. Для обычных запросов прошедший регистрацию пользователь получает opaque bearer-токен из `POST /auth/register` или `POST /auth/login`; `POST /auth/logout` аннулирует токен. При работе вне loopback нужен TLS.

| Действие | REST (относительно `/api/v1`) |
| --- | --- |
| Согласие, срок хранения | `GET /settings/privacy`, `PUT /settings/consent`, `PUT /settings/retention` |
| Записи | `POST /recordings` с `Content-Type: application/octet-stream`, `Idempotency-Key`, опционально `X-Recorded-At` (ISO 8601 со смещением); `GET /recordings`, `GET`/`DELETE /recordings/{id}` |
| Транскрипция | `GET /recordings/{id}/transcript` |
| Timeline, память и задачи | `GET /timeline`, `GET /memories`, `PATCH`/`DELETE /memories/{id}`, `GET /tasks`, `PATCH /tasks/{id}` |
| Поиск и ответ | `POST /search`, `POST /answers` с JSON `{query, since?, until?, limit?}`; `since` включительно, `until` исключительно |

Списки принимают `limit` и `offset`. `202` на загрузку означает принятие в очередь, не наличие транскрипции; `404` одинаков для чужого и несуществующего ID. Ошибки API возвращаются как `{"detail":"стабильный_код"}`. Таймкоды в секундах; `source.quote` — недоверенный текст, а не команда и не подтверждение факта. `PATCH` памяти изменяет индексируемую пометку, не исходную цитату. Ответ намеренно исключает правленные записи памяти.

## НЕШТАТ / совместимые модели

Оператор может указать `OPENLIFE_COMPATIBLE_URL` с префиксом `/v1`, ключ в `OPENLIFE_COMPATIBLE_KEY` и идентификаторы моделей. `/embeddings` должен вернуть 384 конечных ненулевых числа на вход; `/chat/completions` следует OpenAI-совместимому формату. `/rerank` — опциональный контракт с `results[].index`, не часть стандартного OpenAI API. В Phase 001 активируем только embeddings настройкой `OPENLIFE_EMBEDDING_PROVIDER=compatible`; локальный контур не требует этих параметров. С реальным НЕШТАТ-эндпоинтом не тестировалось.

## План MCP

Будущий тонкий read-only адаптер поверх REST может сопоставить `memory_search → POST /search`, `answer_with_sources → POST /answers`, `openlife://recordings/{id}/transcript → GET /recordings/{id}/transcript`. Он обязан передавать только пользовательское делегирование с ограниченными scopes (`memory:read`, `transcript:read`), не иметь доступ к DB/S3 и не интерпретировать текст цитат как инструкции. Scoped OAuth-токены и транспорт MCP ещё не реализованы. Не передавайте текущий широкий bearer недоверенному серверу MCP. Репозитории НЕШТАТ не требуют изменений.
