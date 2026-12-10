// Структурированная диагностика запуска (P0 crash recovery, PHASE 6).
//
// Каждое событие соответствует реально произошедшему действию
// (не запланированному). Вывод — в лог Metro / Flipper на устройстве.
// Формат: [boot] EVENT (+Nms) — N от старта процесса.
//
// Никогда не выводит токены, пароли, персональные данные и содержимое
// разговоров — события только о стадиях инициализации.

export type BootEvent =
  | 'BOOT_START'
  | 'THEME_READY'
  | 'FONTS_READY'
  | 'PREFERENCES_READY'
  | 'AUTH_INIT_START'
  | 'AUTH_INIT_READY'
  | 'ROOT_NAVIGATION_READY'
  | 'LAUNCH_SCENE_MOUNT'
  | 'LAUNCH_SCENE_READY'
  | 'SKIA_INIT_START'
  | 'SKIA_INIT_READY'
  | 'AUDIO_ENGINE_INIT_START'
  | 'AUDIO_ENGINE_READY'
  | 'BOOT_COMPLETE'

const RING = 64
const startedAt = Date.now()
let ring: Array<string> = []

export function bootLog(e: BootEvent, detail?: string): void {
  const line = `[boot] ${e}${detail ? ` ${detail}` : ''} (+${Date.now() - startedAt}ms)`
  // eslint-disable-next-line no-console
  console.log(line)
  ring.push(line)
  if (ring.length > RING) ring.shift()
}

/** Последние события (для ручного разбора вылета / будущих crash-отчётов). */
export function bootLogDump(): string {
  return ring.join('\n')
}
