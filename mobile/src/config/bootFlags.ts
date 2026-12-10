// Диагностическая конфигурация запуска (P0 crash recovery, PHASE 2).
//
// EXPO_PUBLIC_BOOT_FLAGS — через запятую, что ОТСЕКАЕТ от запуска:
//   no-launch — LaunchScene не монтируется (модуль сцен не выполняется)
//   no-audio  — аудио-движок не создаётся (expo-audio не инициализируется при старте)
//   no-skia   — принудительный SVG-fallback (нативный Skia не грузится вообще)
//
// Пример: EXPO_PUBLIC_BOOT_FLAGS=no-audio
// Без переменной / пустая — всё включено (штатный режим).
// После изменения — полный рестарт Metro (EXPO_PUBLIC_* вшиваются в бандл).
//
// Отключение исключает ВЫПОЛНЕНИЕ модуля (не монтирует компонент / не
// выполняет require), а не только скрывает его визуально.

const off = new Set(
  (process.env.EXPO_PUBLIC_BOOT_FLAGS ?? '')
    .toLowerCase()
    .split(',')
    .map((s: string) => s.trim())
    .filter(Boolean),
)

export const BOOT_FLAGS = {
  launchScene: !off.has('no-launch'),
  audioEngine: !off.has('no-audio'),
  skia: !off.has('no-skia'),
} as const
