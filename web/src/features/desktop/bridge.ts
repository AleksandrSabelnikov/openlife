import {useEffect, useState} from 'react'
import {recorder, type RecSnapshot} from '../../recorder'
import {toast} from '../../toast-store'

type Action = 'mini'|'main'|'hide'|RecSnapshot['state']
declare global {
    interface Window {
        __OPENLIFE_DESKTOP__?: boolean
        __TAURI_INTERNALS__?: {
            invoke(command:'desktop_mode', payload:{action:Action;seconds?:number}):Promise<void>
            invoke(command:'system_audio', payload:{action:string;id:string}):Promise<ArrayBuffer>
            invoke(command:'background', payload:{action:'status'|'enable'|'disable'|'activity'|'notify'}):Promise<boolean>
        }
    }
}

export const desktop = Boolean(window.__OPENLIFE_DESKTOP__ && window.__TAURI_INTERNALS__)

export async function desktopMode(action:Action, seconds?:number) {
    if (!desktop) return false
    try {
        await window.__TAURI_INTERNALS__!.invoke('desktop_mode',{action,seconds})
        return true
    } catch {
        toast('Не удалось переключить окно OpenLife')
        return false
    }
}

export function openMini() {
    window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
}

export function useMini(token:string,blocked=false) {
    const [mini,setMini] = useState(false)
    useEffect(()=>{
        if (!desktop) return
        let last = ''
        return recorder.subscribe(({state,seconds})=>{
            const tick = `${state}:${seconds}`
            if (tick !== last) void desktopMode(state,seconds)
            last = tick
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
            if (blocked && (action==='toggle'||action==='mark')) return
            const {state} = recorder.snapshot
            if (action === 'toggle') {
                if (state === 'recording') recorder.pause()
                else if (state === 'paused') recorder.resume()
                return
            }
            if (action === 'mark') {
                if (state === 'recording') recorder.addMark()
                return
            }
            if (action === 'stop') {
                if (state !== 'recording' && state !== 'paused') return
                recorder.stop()
            }
            if (action === 'finish') toast('Сначала завершите запись и сохраните её или удалите черновик')
            const canShrink = token && !document.querySelector('dialog[open]')
            void resize(Boolean(canShrink && action !== 'main'))
        }
        if (!token && mini) void resize(false)
        window.addEventListener('openlife:desktop',change)
        return ()=>{active=false;window.removeEventListener('openlife:desktop',change)}
    },[token,mini,blocked])
    return {mini,expand:async()=>{
        if (!await desktopMode('main')) return false
        setMini(false)
        return true
    }}
}
