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
    if (!mini && window.probing !== 'closing' && document.querySelector('button[aria-label="Mini OpenLife"]')) {
        document.title = 'OpenLife probe: opening'
        window.probing = 'opening'
        window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
    } else if (mini && window.probing === 'opening') {
        document.title = 'OpenLife probe: closing'
        window.probing = 'closing'
        mini.querySelector('.mini-expand').click()
    } else if (!mini && window.probing === 'closing') {
        document.title = 'OpenLife IPC OK'
    } else if (!window.probing) {
        document.title = window.__TAURI_INTERNALS__ ? 'OpenLife probe: loading' : 'OpenLife probe: no bridge'
    }
}
