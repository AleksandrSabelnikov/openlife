import {useEffect, useState} from 'react'
import {recorder} from '../../recorder'
import {toast} from '../../toast-store'

type Action = 'mini'|'main'|'hide'|'busy'|'idle'
declare global {
    interface Window {
        __OPENLIFE_DESKTOP__?: boolean
        __TAURI_INTERNALS__?: {invoke:(command:string, payload:{action:Action})=>Promise<void>}
    }
}

export const desktop = Boolean(window.__OPENLIFE_DESKTOP__ && window.__TAURI_INTERNALS__)

export async function desktopMode(action:Action) {
    if (!desktop) return false
    try {
        await window.__TAURI_INTERNALS__!.invoke('desktop_mode',{action})
        return true
    } catch {
        toast('Не удалось переключить окно OpenLife')
        return false
    }
}

export function openMini() {
    window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
}

export function useMini(token:string) {
    const [mini,setMini] = useState(false)
    useEffect(()=>{
        if (!desktop) return
        let last = ''
        return recorder.subscribe(({state})=>{
            const action = state === 'idle' ? 'idle' : 'busy'
            if (action !== last) void desktopMode(action)
            last = action
        })
    },[])
    useEffect(()=>{
        if (!desktop) return
        let active = true
        async function resize(next:boolean) {
            if (await desktopMode(next?'mini':'main') && active) setMini(next)
        }
        function change(event:Event) {
            const action = (event as CustomEvent).detail
            if (action === 'finish') toast('Сначала завершите запись и сохраните её или удалите черновик')
            const canShrink = token && !document.querySelector('dialog[open]')
            void resize(Boolean(canShrink && action !== 'main'))
        }
        if (!token && mini) void resize(false)
        window.addEventListener('openlife:desktop',change)
        return ()=>{active=false;window.removeEventListener('openlife:desktop',change)}
    },[token,mini])
    return {mini,expand:async()=>{
        if (!await desktopMode('main')) return false
        setMini(false)
        return true
    }}
}
