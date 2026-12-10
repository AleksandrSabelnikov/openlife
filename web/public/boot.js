/* Boot scene lifecycle for the one-line "openlife" loader in index.html.
   Lives in a separate file on purpose: the app's CSP is script-src 'self'
   (no inline scripts). The scene itself must paint before the app bundle
   loads, so it is inlined in index.html; only its control logic is here.

   Rules:
   - fade when the app is actually ready (openlife:ready from React) —
     never hold the scene to finish the animation;
   - the scene is decorative: pointer-events none, aria-hidden;
   - on a failed init show a clear message + retry, and expose it to
     assistive tech (the error state is information, not decoration);
   - on a long (but working) load the written name simply stays still. */
(function () {
  'use strict'
  var boot = document.getElementById('ol-boot')
  if (!boot) return
  var ready = false, failed = false

  function done () {
    if (failed || boot.classList.contains('done')) return
    boot.classList.add('done')
    window.setTimeout(function () { boot.remove() }, 400)
  }
  function fail () {
    if (failed || ready) return
    failed = true
    boot.classList.add('error')
    // The scene was decorative (aria-hidden); the error state is
    // information, so expose it to assistive tech.
    boot.removeAttribute('aria-hidden')
    var err = boot.querySelector('.ol-boot-error')
    if (err) err.setAttribute('role', 'alert')
  }

  window.addEventListener('openlife:ready', function () {
    ready = true
    done()
  })

  // Capture phase: catches uncaught exceptions and script load failures.
  window.addEventListener('error', function (e) {
    if (e.target === window) fail()
    else if (e.target && e.target.tagName === 'SCRIPT') fail()
  }, true)
  window.addEventListener('unhandledrejection', fail)

  // The entry CSS is preloaded (non-blocking) by the build so the boot scene
  // paints first. The preload's own "load" event cannot drive activation: on a
  // warm cache or a local server the fetch finishes before this script runs,
  // the event is lost, and a rel="preload" link never exposes .sheet. Swap it
  // for a real stylesheet link instead — the browser reuses the preloaded
  // bytes (no second download) and applies the sheet once it is parsed.
  var css = document.querySelector('link[rel="preload"][as="style"]')
  if (css) {
    var sheet = document.createElement('link')
    sheet.rel = 'stylesheet'
    sheet.href = css.href
    sheet.addEventListener('error', fail)
    css.replaceWith(sheet)
  }

  // Last-resort guard for a silently hanging bundle load; a real failure
  // fires the events above much sooner. 60s keeps a slow (but working)
  // connection out of the error state.
  window.setTimeout(fail, 60000)

  var retry = boot.querySelector('.ol-boot-retry')
  if (retry) retry.addEventListener('click', function () { location.reload() })
})()
