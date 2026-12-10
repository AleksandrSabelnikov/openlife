// Human-readable (Russian, matching the web wording) messages for backend
// error codes. The backend returns {"detail": "<snake_code>"}; the web maps
// the same codes to Russian strings (web/src/features/upload.tsx et al.).
// Unknown codes fall back to a generic message with the code shown.

import type { ApiError } from './client'

const MESSAGES: Record<string, string> = {
  // auth / account
  invalid_credentials: 'Проверьте почту и пароль.',
  registration_conflict: 'Этот адрес уже зарегистрирован.',
  registration_disabled: 'Регистрация закрыта.',
  reset_link_invalid: 'Ссылка сброса неверна или устарела.',
  verify_link_invalid: 'Ссылка подтверждения неверна или устарела.',

  // consent / privacy
  processing_consent_required: 'Разрешите обработку аудио перед отправкой.',
  consent_version_mismatch: 'Политика изменилась — подтвердите согласие ещё раз.',

  // recordings / uploads
  audio_too_large: 'Файл превышает допустимый размер.',
  audio_too_long: 'Запись длиннее допустимого. Разделите её на части.',
  invalid_audio: 'Не удалось прочитать аудио. Проверьте формат файла.',
  empty_audio: 'Файл не содержит аудио.',
  expected_binary_audio_body: 'Некорректный формат загрузки аудио.',
  idempotency_key_conflict: 'Запись уже отправлена с этим ключом.',
  upload_cancelled: 'Загрузка отменена.',
  upload_interrupted: 'Загрузка прервана. Попробуйте ещё раз.',
  storage_unavailable: 'Хранилище временно недоступно.',
  peaks_unavailable: 'Волновая форма пока недоступна.',
  source_unavailable: 'Исходный файл временно недоступен.',
  artifact_unavailable: 'Файл ещё не готов.',

  // processing
  processing_unavailable: 'Обработка временно недоступна.',
  embedding_unavailable: 'Поиск по памяти временно недоступен.',
  stale_run: 'Обработка уже обновлена — перечитайте состояние.',
  recording_not_cancellable: 'Эту запись нельзя остановить на этом этапе.',
  recording_not_retryable: 'Эту запись нельзя повторить.',
  retry_command_conflict: 'Повтор уже запрошен.',

  // chat / llm
  llm_disabled: 'LLM-режим выключен на сервере.',
  provider_unavailable: 'Сервис генерации временно недоступен.',
  invalid_llm_json: 'Ответ модели не прошёл проверку. Попробуйте ещё раз.',

  // conversations / product
  not_found: 'Элемент не найден.',
  recording_not_ready: 'Разговор ещё обрабатывается.',
  mark_conflict: 'Метка уже есть в этом месте.',
  invalid_time_range: 'Некорректный период.',
  invalid_timezone: 'Некорректная часовая зона.',
  range_not_satisfiable: 'Не удалось получить фрагмент аудио.',

  // network
  network_error: 'Нет соединения с сервером.',
  stream_idle_timeout: 'Поток ответов замер. Проверьте соединение.',
  timeout: 'Сервер не ответил вовремя.',
}

/** Maps an ApiError (or HTTP status) to a user-facing Russian message. */
export function describeError(err: unknown): string {
  if (err instanceof Error && 'code' in err) {
    const e = err as ApiError
    const m = MESSAGES[e.code]
    if (m) return m
    if (e.code.startsWith('http_')) {
      if (e.status === 401) return 'Сессия истекла — войдите снова.'
      if (e.status === 429) return 'Слишком много запросов. Подождите минуту.'
      if (e.status >= 500) return 'Сервер временно недоступен. Попробуйте позже.'
    }
    return `Ошибка: ${e.code}`
  }
  return 'Что-то пошло не так. Попробуйте ещё раз.'
}

/**
 * The web's error-code vocabulary is a superset of what the backend can
 * return today; codes are stable snake_case per openlife/schemas + handlers.
 */
export function isAuthError(err: unknown): boolean {
  return err instanceof Error && 'code' in err && (err as ApiError).code === 'invalid_credentials'
}
