import {v2} from '../../api'
import type {Reminder} from './Briefing'
import type {Appointment} from './Agenda'
import {sourceLink, type Commitments} from './commitments'

type Plan = {
    today:string; reminders:Reminder[]; appointments:Appointment[]; pending:Commitments['items']
    more_tasks:boolean; more_events:boolean; more_promises:boolean
}

export function asksForPlan(text:string) {
    return /^(?:что (?:мне )?(?:сегодня (?:нужно |надо |стоит )?сделать|(?:нужно |надо |стоит )?сделать сегодня)(?: кому я что обещал[а]? и о чем нельзя забыть)?|что у меня (?:сегодня|на сегодня)|(?:покажи )?(?:мой )?план на сегодня|какие (?:у меня )?планы на сегодня)$/.test(text)
}

export async function todayPlan(token:string,signal:AbortSignal) {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const data = await v2<Plan | {processing_required:true}>(token,`/briefing/today?${new URLSearchParams({tz})}`,{signal})
    if ('processing_required' in data) return {message:'Проверьте разрешения на обработку в настройках'}
    const links:{href:string;label:string}[] = []
    const due = (date:string) => date === data.today ? 'Сегодня' :
        `Просрочено с ${new Date(`${date}T12:00`).toLocaleDateString('ru-RU')}`
    for (const task of data.reminders) {
        const promise = data.pending.find(p => p.task_id === task.id)
        const label = [task.deadline ? due(task.deadline) : 'Высокий приоритет',
            promise && 'Обещание',
            promise?.recipient && `Кому: ${promise.recipient}`,task.description].filter(Boolean).join(' · ')
        links.push({href:`/app/conversations/${task.recording_id}?tab=transcript&t=${task.start}`,label})
    }
    for (const p of data.pending) {
        if (data.reminders.some(task => task.id === p.task_id)) continue
        const label = [p.deadline ? due(p.deadline) : 'Без срока',p.status === 'suggested' ? 'Проверить обещание' : 'Обещание',
            p.recipient && `Кому: ${p.recipient}`,p.text].filter(Boolean).join(' · ')
        links.push({href:sourceLink(p),label})
    }
    for (const event of data.appointments) {
        const time = new Date(event.starts).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})
        links.push({href:`/app/day?calendar=1&event=${event.id}`,label:`${time} · ${event.title}`})
    }
    if (!links.length) return {message:'На сегодня не нашёл срочных задач, обещаний для проверки и предстоящих встреч'}
    if (data.more_tasks) links.push({href:'/app/tasks',label:'Все задачи'})
    if (data.more_promises) links.push({href:'/app/tasks?view=promises',label:'Все обещания'})
    if (data.more_events) links.push({href:'/app/day?calendar=1',label:'Открыть календарь'})
    return {message:'План на сегодня',links}
}
