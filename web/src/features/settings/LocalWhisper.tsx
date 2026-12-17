import {useEffect, useState} from 'react'
import {AudioLines, Check, Download} from 'lucide-react'
import {v2} from '../../api'
import './whisper.css'

const descriptions = {
    tiny: 'Минимальная нагрузка · встроена',
    base: 'Для повседневных разговоров',
    small: 'Для встреч и сложной речи',
    medium: 'Для мощных компьютеров · медленнее на CPU',
}
type Size = keyof typeof descriptions
type Catalog = {
    active: Size | null
    override: boolean
    models: {name:Size; installed:boolean; size:number}[]
    job: {name:Size; state:'downloading'|'extracting'|'done'|'failed'; received:number; error?:string; cancel?:boolean} | null
}
const path = '/desktop/whisper'
const sizeLabel=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toLocaleString('ru',{maximumFractionDigits:2})} ГБ`:`${Math.ceil(bytes/1e6)} МБ`

export function LocalWhisper({token, groq, changed}:{token:string; groq:boolean; changed:()=>void}) {
    const [data,setData] = useState<Catalog>()
    const [error,setError] = useState('')
    const [pending,setPending] = useState(false)
    const [revision,reload] = useState(0)
    useEffect(()=>{
        const c = new AbortController()
        let timer:number | undefined
        async function refresh() {
            try {
                const next = await v2<Catalog>(token,path,{signal:c.signal})
                if(c.signal.aborted) return
                setData(next)
                if(next.job?.state==='downloading' || next.job?.state==='extracting')
                    timer = window.setTimeout(refresh,1000)
            } catch {
                if(!c.signal.aborted) setError('Не удалось проверить установленные модели')
            } finally {
                if(!c.signal.aborted) setPending(false)
            }
        }
        void refresh()
        return ()=>{c.abort();window.clearTimeout(timer)}
    },[token,revision])

    async function update(name:Size|'default',installed:boolean) {
        setPending(true)
        setError('')
        try {
            await v2(token,`${path}/${name}`,{method:installed?'PUT':'POST'})
            if(installed) changed()
        } catch(e) {
            setError(e instanceof Error && e.message==='busy'
                ? 'Уже идёт установка другой модели' : 'Не удалось изменить модель')
        } finally {
            reload(n=>n+1)
        }
    }

    const job = data?.job
    const running = job?.state==='downloading' || job?.state==='extracting'
    async function cancel() {
        setPending(true)
        try {await v2(token,`${path}/download`,{method:'DELETE'})}
        catch {setError('Не удалось отменить загрузку')}
        finally {reload(n=>n+1)}
    }
    return <section className="setting model-key whisper-settings">
        <h3><AudioLines size={18}/>Локальная расшифровка</h3>
        <small>Записи остаются на компьютере при работе с Whisper. Интернет нужен только для скачивания модели с GitHub</small>
        {data?.models.map(({name,installed,size})=>{
            const active = name===data.active
            const current = job?.name===name && running
            const label = `Whisper ${name[0].toUpperCase()+name.slice(1)}`
            return <div key={name} className="whisper-row">
                <div>
                    <strong>{label}{!installed && <small>{sizeLabel(size)}</small>}</strong>
                    <small>{descriptions[name]}</small>
                    {current && <progress aria-label={label} max={size} value={job.received}/>}
                </div>
                {active ? <span><Check size={16}/>Выбрана</span> : current ?
                    <button disabled={pending || job.cancel} aria-label={`Отменить загрузку ${label}`} onClick={()=>void cancel()}>
                        {job.cancel?'Отмена…':'Отменить'}
                    </button> :
                    <button disabled={pending || (!installed && running)} aria-label={`${installed?'Выбрать':'Скачать'} ${label}`}
                            onClick={()=>void update(name,installed)}>
                        {installed?'Выбрать':<><Download size={15}/>Скачать</>}
                    </button>}
            </div>
        })}
        {running && <small role="status">{job.state==='extracting'?'Устанавливаем модель':`Загружено ${sizeLabel(job.received)}`}</small>}
        {data && !data.active && <small>Сейчас используется облачное распознавание</small>}
        {groq && data?.override && <button disabled={pending} onClick={()=>void update('default',true)}>Перейти на Groq</button>}
        {job?.state==='failed' && <small role="alert">{job.error==='disk_full'?'Недостаточно места на диске':
            job.error==='checksum'?'Файл не прошёл проверку целостности':'Загрузка прервалась'} — повторите скачивание</small>}
        {error && <div role="alert">{error} <button onClick={()=>{setError('');reload(n=>n+1)}}>Обновить</button></div>}
        <small>После выбора новой модели разрешите распознавание в разделе «Разрешения» или в диктофоне</small>
    </section>
}
