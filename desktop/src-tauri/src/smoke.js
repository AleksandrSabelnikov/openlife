// Only injected into an ephemeral profile with a fresh registration screen.
if (location.pathname === '/register' && document.querySelector('[name=username]') && !window.probing) {
    window.probing = true
    fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({username:'demo',password:crypto.randomUUID()})
    }).then(response => response.json()).then(({access_token}) => {
        if (!access_token) return
        localStorage.setItem('openlife.session',JSON.stringify({token:access_token}))
        location.replace('/app/record')
    })
} else if (location.pathname === '/app/record') {
    const mini = document.querySelector('.ol-mini')
    const openMini = document.querySelector('button[aria-label="Mini OpenLife"]')
    if (!mini && !window.probing && openMini) {
        document.title = 'OpenLife probe: opening'
        window.probing = 'opening'
        openMini.click()
    } else if (mini && window.probing === 'opening') {
        document.title = 'OpenLife probe: closing'
        window.probing = 'closing'
        mini.querySelector('.mini-expand').click()
    } else if (!mini && window.probing === 'closing') {
        document.title = 'OpenLife probe: menu'
        window.probing = 'menu'
        ;(async () => {
            const enabled = await window.__TAURI_INTERNALS__.invoke('background',{action:'status'})
            if (typeof enabled !== 'boolean') throw Error('Autostart status unavailable')
            for (const action of ['recording','paused','review','idle']) {
                await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action,seconds:3661})
                if (action === 'recording') {
                    await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action:'hide'})
                }
                if (action === 'paused') {
                    await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action:'main'})
                }
            }
            window.probing = 'locking'
            document.title = 'OpenLife probe: locking'
            document.querySelector('button[aria-label="Заблокировать OpenLife"]').click()
        })()
    } else if (window.probing === 'locking' && document.querySelector('.desktop-lock input[type=password]')) {
        document.title = 'OpenLife probe: locked'
        window.probing = 'locked'
        window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
    } else if (window.probing === 'locked' && !mini && !document.querySelector('.app-shell') &&
        document.querySelector('[data-desktop-mode="mini"] .desktop-lock input[type=password]')) {
        document.title = 'OpenLife IPC OK'
    } else if (!window.probing) {
        document.title = window.__TAURI_INTERNALS__ ? 'OpenLife probe: loading' : 'OpenLife probe: no bridge'
    }
}
