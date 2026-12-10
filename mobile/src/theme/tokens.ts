// OpenLife Mobile design tokens.
//
// Source of visual identity: web/src/styles.css (:root dark + light palettes,
// "Soft Monochrome"). Values are ported 1:1 so the two products look like the
// same product. Web tokens that are CSS-only (shadows, z-index, scrollbars)
// are adapted to their mobile equivalents and noted inline.

export interface Palette {
  bg: string
  bg2: string
  surface: string
  surfacePrimary: string
  surface2: string
  surfaceHover: string
  /** Inverted neutral — primary actions / key metrics (monochrome accent). */
  surfaceInverted: string
  surfaceInvertedHover: string
  invertedInk: string
  /** Elevated inputs, chips. */
  fill: string
  fillHover: string
  border: string
  borderSubtle: string
  ink: string
  muted: string
  faint: string
  accent: string
  accentHover: string
  accentStrong: string
  accentSoft: string
  accentContrast: string
  success: string
  warning: string
  danger: string
  info: string
  /** Scrim behind sheets/modals. */
  scrim: string
  /** Soft shadow approximation (web --shadow-2, adapted). */
  shadow: string
}

// web/src/styles.css lines 83-141 (dark is the default theme).
export const DARK: Palette = {
  bg: '#111111',
  bg2: '#171717',
  surface: '#1d1d1f',
  surfacePrimary: '#242426',
  surface2: '#29292b',
  surfaceHover: '#303033',
  surfaceInverted: '#f5f5f5',
  surfaceInvertedHover: '#e8e8e8',
  invertedInk: '#151515',
  fill: '#242426',
  fillHover: '#303033',
  border: '#353537',
  borderSubtle: 'rgba(255,255,255,0.08)',
  ink: '#f5f5f5',
  muted: '#a4a4aa',
  faint: '#85858a',
  accent: '#f5f5f5',
  accentHover: '#e8e8e8',
  accentStrong: '#d4d4d8',
  accentSoft: 'rgba(255,255,255,0.09)',
  accentContrast: '#151515',
  success: '#c9c9d0',
  warning: '#a4a4aa',
  danger: '#9a9aa3',
  info: '#b8b8bf',
  scrim: 'rgba(0,0,0,0.55)',
  shadow: 'rgba(0,0,0,0.30)',
}

// web/src/styles.css lines 142-175.
export const LIGHT: Palette = {
  bg: '#e5e5e7',
  bg2: '#eeeeef',
  surface: '#f8f8f8',
  surfacePrimary: '#ffffff',
  surface2: '#f0f0f2',
  surfaceHover: '#e9e9eb',
  surfaceInverted: '#242424',
  surfaceInvertedHover: '#303030',
  invertedInk: '#ffffff',
  fill: '#f0f0f2',
  fillHover: '#e9e9eb',
  border: '#d2d2d5',
  borderSubtle: 'rgba(0,0,0,0.06)',
  ink: '#101010',
  muted: '#626268',
  faint: '#606066',
  accent: '#242424',
  accentHover: '#151515',
  accentStrong: '#3a3a3f',
  accentSoft: 'rgba(16,16,16,0.06)',
  accentContrast: '#ffffff',
  success: '#52525a',
  warning: '#6b6b74',
  danger: '#61616a',
  info: '#5c5c64',
  scrim: 'rgba(23,23,26,0.40)',
  shadow: 'rgba(23,23,26,0.10)',
}

// Boot scene palette (web/index.html): dark #111111/#f5f5f5, light #e5e5e7/#101010.
export const BOOT = {
  dark: { bg: '#111111', ink: '#f5f5f5' },
  light: { bg: '#e5e5e7', ink: '#101010' },
}

// Typography scale. Base 16/1.55 like web body; weights from the bundled
// Inter (400/500/600/700) and JetBrains Mono (400/500).
export type FontWeight = 'normal' | 'medium' | 'semibold' | 'bold'
interface TypeSpec {
  fontSize: number
  lineHeight: number
  weight: FontWeight
  /** 0 = regular Inter, 1 = JetBrains Mono. */
  mono?: boolean
}
// Точный список вариантов (без string-index): TextVariant = keyof typeof TYPE,
// а значит неизвестный variant — compile-time ошибка, а не undefined в рантайме.
export type TypeName =
  | 'display' | 'title' | 'h2' | 'heading'
  | 'body' | 'sub' | 'subStrong' | 'caption'
  | 'meta' | 'metaMono' | 'monoTimer' | 'monoSmall'

export const TYPE: Record<TypeName, TypeSpec> = {
  display: { fontSize: 28, lineHeight: 34, weight: 'semibold' },
  title: { fontSize: 22, lineHeight: 28, weight: 'semibold' },
  h2: { fontSize: 21, lineHeight: 27, weight: 'semibold' },
  heading: { fontSize: 17, lineHeight: 22, weight: 'semibold' },
  body: { fontSize: 16, lineHeight: 24, weight: 'normal' },
  sub: { fontSize: 15, lineHeight: 22, weight: 'normal' },
  subStrong: { fontSize: 15, lineHeight: 22, weight: 'medium' },
  caption: { fontSize: 13, lineHeight: 18, weight: 'normal' },
  meta: { fontSize: 12, lineHeight: 16, weight: 'normal' },
  metaMono: { fontSize: 12, lineHeight: 16, weight: 'normal', mono: true },
  monoTimer: { fontSize: 28, lineHeight: 34, weight: 'medium', mono: true },
  monoSmall: { fontSize: 13, lineHeight: 18, weight: 'normal', mono: true },
}

// Spacing scale (4pt grid).
export const SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
} as const

// Radii — web --radius-* (xs 8, sm 12, md 14, card 20, lg 24) + pill.
export const RADIUS = {
  xs: 8,
  sm: 12,
  md: 16,
  card: 20,
  lg: 24,
  xl: 28,
  pill: 999,
} as const

// Speeds — web --speed-* (80/120/180/240/280/400).
export const SPEED = {
  instant: 80,
  fast: 120,
  normal: 180,
  medium: 240,
  slow: 320,
  page: 260,
  modal: 220,
  sheet: 280,
  scene: 320,
} as const

// Easings: Reanimated bezier equivalents of the web curves.
export const EASE = {
  standard: [0.2, 0, 0, 1] as const, // default web interaction curve
  bootDraw: [0.65, 0, 0.35, 1] as const, // keyframes ol-draw
  bootReveal: [0.45, 0, 0.2, 1] as const, // keyframes ol-reveal
  out: [0.16, 1, 0.3, 1] as const, // gentle exits
} as const

// Icon sizes: web uses 13-20px icons; mobile keeps the 20 default with a
// 16 compact and 24 prominent step. All icons come from lucide-react-native.
export const ICON = { sm: 16, md: 20, lg: 24 } as const

// Minimum touch target (PHASE 3 accessibility: 44x44pt).
export const TOUCH = 44

// Safe content padding (web content is 24-32px; mobile 20 with safe area).
export const CONTENT_PAD = 20

// Dynamic Type: scale factor from RN's preferredFontScale, clamped so the
// layout survives large accessibility sizes (PHASE 3: Dynamic Type).
export function typeScale(fs: number): number {
  return fs // base; multiplied by useTypography() scale factor in components
}
