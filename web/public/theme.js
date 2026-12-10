// Apply the stored theme before first paint to avoid a flash.
try {
  var t = localStorage.getItem('openlife.theme') || 'light'
  document.documentElement.dataset.theme = t === 'system'
    ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : t
} catch (e) {
  document.documentElement.dataset.theme = 'dark'
}
