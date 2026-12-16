import {fmtClock, v2} from '../../api'
import {TASK_STATUS} from './taskStatus'

type Commitment = {
    task_id:string|null; version:number|null
    segment_id:string; recording_id:string; title:string; observed_at:string
    text:string; start:number; status:string; deadline:string|null; recipient?:string|null
}
export type Commitments = {items:Commitment[]; truncated:boolean}

export function sourceLink(item:Commitment) {
    return `/app/conversations/${item.recording_id}?tab=transcript&t=${item.start}`
}

export function details(item:Commitment) {
    const recorded = new Date(item.observed_at).toLocaleDateString('ru-RU',{day:'numeric', month:'short'})
    const due = item.deadline && new Date(`${item.deadline}T12:00`).toLocaleDateString('ru-RU')
    const status = item.status === 'suggested' ? 'На рассмотрении' : TASK_STATUS[item.status]
    return [item.recipient && `Кому: ${item.recipient}`,status, due && `срок ${due}`, item.title, recorded, fmtClock(item.start)].filter(Boolean).join(' · ')
}

export const promiseFilters = {all:'Все',overdue:'Просрочено',today:'Сегодня',undated:'Без срока'}
export type Due = keyof typeof promiseFilters

export function promiseParams(due:Due) {
    return new URLSearchParams({due,tz:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'})
}

export async function promisesOverview(token:string, text:string, bounds:{since?:string; until?:string}, signal:AbortSignal) {
    const match = /^(?:(?:что|кому|что и кому|кому и что) я (?:обещала?|пообещала?)(?: сделать)?|мои (?:невыполненные |открытые )?обещания|какие (?:у меня )?(?:невыполненные |открытые )?обещания)(?: (сегодня|вчера|на этой неделе|за эту неделю|на прошлой неделе|в этом месяце|за этот месяц))?$/.exec(text)
    const due:Due = /^(?:(?:какие|мои) )?(?:обещания просрочены|просроченные обещания)$/.test(text) ? 'overdue'
        : /^(?:(?:какие|мои) )?обещания без срока$/.test(text) ? 'undated'
        : /^(?:(?:какие|мои) )?обещания на сегодня$/.test(text) ? 'today' : 'all'
    if (!match && due==='all') return
    const params = promiseParams(due)
    let {since, until} = bounds
    const when = match?.[1]
    if (when) {
        const start = new Date()
        start.setHours(0,0,0,0)
        const stop = new Date(start)
        stop.setDate(stop.getDate()+1)
        if (when === 'вчера') {
            stop.setDate(stop.getDate()-1)
            start.setDate(start.getDate()-1)
        } else if (when.includes('недел')) {
            start.setDate(start.getDate() - (start.getDay()+6)%7)
            if (when === 'на прошлой неделе') {
                stop.setTime(start.getTime())
                start.setDate(start.getDate()-7)
            }
        } else if (when.includes('месяц')) start.setDate(1)
        if (!since || start.toISOString() > since) since = start.toISOString()
        if (!until || stop.toISOString() < until) until = stop.toISOString()
        if (since >= until) return {message:'Эти даты вне выбранного периода — расширьте период поиска'}
    }
    if (since) params.set('since',since)
    if (until) params.set('until',until)
    const result = await v2<Commitments>(token,`/memory/commitments?${params}`,{signal})
    if (!result.items.length) return {
        message:due==='all'?'В подтверждённых репликах за этот период не нашёл открытых обещаний':
            `Обещания · ${promiseFilters[due]} — совпадений за этот период нет`,
        links:[{href:'/app/conversations',label:'Открыть разговоры'}],
    }
    const links = result.items.map(item => ({
        href:sourceLink(item), label:`${item.text} — ${text.includes('кому') && !item.recipient?'Получатель не указан · ':''}${details(item)}`,
    }))
    links.push({href:`/app/tasks?view=promises&due=${due}`,label:'Открыть обещания'})
    return {message:result.truncated ? 'Показываю первые 20 открытых обещаний' :
        `Открытые обещания из подтверждённых реплик: ${result.items.length}`,links}
}
