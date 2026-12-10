// Canvas 2D does not resolve CSS custom properties in fillStyle/strokeStyle,
// so theme tokens are read from the computed root and passed in as literals.
// This keeps the waveforms in step with the monochrome palette and the active theme.
export function cssVar(name: string): string {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || 'transparent'
}
