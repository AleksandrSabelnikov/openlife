// Font loading. The app bundles Inter (400/500/600/700) and JetBrains Mono
// (400/500) as full TTFs with all scripts merged (latin + cyrillic +
// cyrillic-ext) so Cyrillic text never falls back to the system face —
// matching web/src, which serves the same families via woff2 subsets.
//
// Source subset TTFs: assets/fonts/ (fontsource CDN).
// Merged output: assets/fonts/merged/ (build script: scripts/merge-fonts.md
// describes regeneration).

import * as Font from 'expo-font'

export const FONT = {
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
  mono: 'JetBrainsMono-Regular',
  monoMedium: 'JetBrainsMono-Medium',
} as const

export type FontName = (typeof FONT)[keyof typeof FONT]

const FONTS: Record<string, string> = {
  [FONT.regular]: require('../../assets/fonts/merged/inter-400-Regular.ttf'),
  [FONT.medium]: require('../../assets/fonts/merged/inter-500-Medium.ttf'),
  [FONT.semibold]: require('../../assets/fonts/merged/inter-600-SemiBold.ttf'),
  [FONT.bold]: require('../../assets/fonts/merged/inter-700-Bold.ttf'),
  [FONT.mono]: require('../../assets/fonts/merged/jbmono-400-Regular.ttf'),
  [FONT.monoMedium]: require('../../assets/fonts/merged/jbmono-500-Medium.ttf'),
}

let loadPromise: Promise<void> | null = null

/** Idempotent: resolves when all brand fonts are loaded (or already are). */
export function loadFonts(): Promise<void> {
  if (!loadPromise) {
    loadPromise = Font.loadAsync(FONTS).catch(err => {
      // A font failure must not brick the app; text falls back to system.
      loadPromise = null
      throw err
    })
  }
  return loadPromise
}
