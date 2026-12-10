// Файловая загрузка аудио (web features/upload.tsx, выбор файла через
// expo-document-picker — мобильный эквивалент drag&drop/input[type=file]).
//
// Контракт загрузки идентичен рекордеру: POST /api/v1/recordings с
// Idempotency-Key + X-Recorded-At + Prefer: return-existing. Перед отправкой
// копируем выбранный файл из кеша в постоянное хранилище и ставим в очередь.

import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { v1 } from './api/client'
import { randomId } from '../utils/id'
import { toast } from '../components/ui/controls'
import { retryPending, savePendingTake } from './recorder'
import type { Privacy, RecordingLimits } from './api/types'

export interface FileUploadResult {
  id: string
  reused: boolean
}

/**
 * Pick one audio file and upload it. Returns the recording id, or null when
 * the user cancels, the pick is invalid, or the upload is kept for later.
 */
export async function pickAndUploadAudio(): Promise<FileUploadResult | null> {
  let res
  try {
    res = await getDocumentAsync({ type: 'audio/*', multiple: false, copyToCacheDirectory: true })
  } catch {
    return null
  }
  if (res.canceled || !res.assets || res.assets.length === 0) return null
  if (res.assets.length > 1) {
    toast('Выберите один аудиофайл.', 'error')
    return null
  }
  const a = res.assets[0]

  // Client-side size gate (web: tooLarge before sending).
  let limits: RecordingLimits | null = null
  try {
    limits = await v1<RecordingLimits>('/recordings/limits', { timeoutMs: 10000 })
  } catch {
    limits = null
  }
  if (limits && a.size != null && a.size > limits.max_upload_bytes) {
    toast('Файл превышает допустимый размер.', 'error')
    return null
  }

  // Consent gate (web: Загрузить disabled until privacy accepted).
  let privacy: Privacy | null = null
  try {
    privacy = await v1<Privacy>('/settings/privacy', { timeoutMs: 10000 })
  } catch {
    privacy = null
  }
  if (privacy && !privacy.accepted) {
    toast('Разрешите обработку аудио перед отправкой.', 'error')
    return null
  }

  const key = randomId(24)
  const recordedAt = new Date(a.lastModified ?? Date.now()).toISOString()
  const extension = a.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] ?? ''
  const copy = new File(Paths.document, `import-${key}${extension}`)
  try {
    await new File(a.uri).copy(copy)
    if (!savePendingTake(copy.uri, copy.info().size ?? a.size ?? 0, key, recordedAt)) {
      copy.delete()
      toast('Не удалось добавить файл в очередь. Проверьте сохранённую запись и повторите.', 'error')
      return null
    }
  } catch {
    try { if (copy.exists) copy.delete() } catch { /* best effort */ }
    toast('Не удалось сохранить выбранный файл для загрузки.', 'error')
    return null
  }
  return retryPending(false)
}
