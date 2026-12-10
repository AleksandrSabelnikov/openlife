// Skia availability guard.
//
// @shopify/react-native-skia throws at module-evaluation time when the
// native RNSkia module is missing (see skia/NativeSetup.js).
//
// Pattern: modules that use Skia directly must be imported LAZILY through
// require() behind hasSkia() (see LaunchScene / DotField dispatchers).
// Type-only imports (`import type`) are erased at compile time and are
// always safe.

import type * as SkiaNS from '@shopify/react-native-skia'
import Constants from 'expo-constants'
import { Platform } from 'react-native'
import { BOOT_FLAGS } from '../../config/bootFlags'
import { bootLog } from '../../services/bootLog'

/**
 * Expo Go host sets appOwnership='expo'; standalone/dev builds → null.
 * (expo-constants 58, Constants.types.d.ts.)
 *
 * Use SVG in Expo Go even when the host includes RNSkia. A successful
 * import is not proof of runtime stability; keep the Skia path opt-in for
 * launch until it is verified on a device.
 */
const IS_EXPO_GO = Constants.appOwnership === 'expo'

let ns: typeof SkiaNS | null = null
let tried = false

/** Lazily loads the Skia module; null when the native module is absent. */
export function getSkia(): typeof SkiaNS | null {
  if (!tried) {
    tried = true
    if (IS_EXPO_GO) {
      ns = null
      bootLog('SKIA_INIT_READY', 'disabled in Expo Go — SVG fallback')
    } else if (BOOT_FLAGS.skia) {
      try {
        bootLog('SKIA_INIT_START')
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        ns = require('@shopify/react-native-skia') as typeof SkiaNS
        bootLog('SKIA_INIT_READY', 'ok')
      } catch {
        ns = null
        bootLog('SKIA_INIT_READY', 'absent — SVG fallback')
      }
    } else {
      bootLog('SKIA_INIT_READY', 'disabled by boot flag no-skia')
    }
  }
  return ns
}

/**
 * True when the native Skia renderer is available (Development Build only).
 * Expo Go and the no-skia boot flag short-circuit before the require, so
 * the Skia module is never even evaluated in diagnostic runs.
 */
export function hasSkia(): boolean {
  if (Platform.OS === 'web' && !('CanvasKit' in globalThis)) return false
  if (IS_EXPO_GO) return false
  if (!BOOT_FLAGS.skia) return false
  return getSkia() !== null
}
