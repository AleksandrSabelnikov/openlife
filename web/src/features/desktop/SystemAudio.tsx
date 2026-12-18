import {Volume2} from 'lucide-react'
import {recorder} from '../../recorder'
import {desktop} from './bridge'
import './system-audio.css'

export function SystemAudio({enabled, disabled}:{enabled:boolean; disabled:boolean}) {
    if (!desktop) return null
    return <button type="button" className="system-audio" role="switch" aria-checked={enabled}
        disabled={disabled} onClick={()=>recorder.selectSystemAudio(!enabled)}
        title="Добавить к микрофону весь звук с устройства вывода, включая уведомления">
        <Volume2 size={16} aria-hidden="true"/>Системный звук
        <span aria-hidden="true"/>
    </button>
}
