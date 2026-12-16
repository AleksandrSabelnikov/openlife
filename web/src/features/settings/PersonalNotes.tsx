import {useEffect, useState} from 'react'
import {Archive, ArchiveRestore, Pencil, Plus, Trash2} from 'lucide-react'
import {json, v2} from '../../api'
import {SectionSkeleton} from '../../motion/components'
import {usePath} from '../../router'

const kinds = {goal:'Цель', habit:'Привычка', preference:'Предпочтение'}
const examples = {
    goal:'Запустить пилот проекта осенью',
    habit:'По пятницам подводить итоги недели',
    preference:'Получать повестку за день до встречи',
}
type Kind = keyof typeof kinds
type Note = {id?:string; kind:Kind; text:string; topic:string; archived:boolean}
type Profile = {enabled:boolean; items:Note[]}
const blank:Note = {kind:'goal', text:'', topic:'', archived:false}

export function PersonalNotes({token}:{token:string}) {
    const [data,setData] = useState<Profile>()
    const [draft,setDraft] = useState<Note>()
    const [archive,setArchive] = useState(false)
    const [busy,setBusy] = useState(false)
    const [error,setError] = useState('')
    const [revision,retry] = useState(0)
    const goal = new URLSearchParams(usePath().split('?')[1]).get('goal')
    useEffect(()=>{
        if(goal && data?.items?.some(n=>n.id===goal && n.kind==='goal' && !n.archived)){
            setArchive(false)
            const frame=requestAnimationFrame(()=>document.getElementById(`goal-${goal}`)?.scrollIntoView({block:'center'}))
            return ()=>cancelAnimationFrame(frame)
        }
    },[goal,data])
    useEffect(()=>{
        const c = new AbortController()
        void v2<Profile>(token,'/personal',{signal:c.signal}).then(value=>{
            if(!c.signal.aborted)setData(value)
        }).catch(()=>{if(!c.signal.aborted)setError('Не удалось загрузить личные заметки')})
        return ()=>c.abort()
    },[token,revision])

    async function save(note:Note, remove=false) {
        if(busy || (remove && !confirm('Удалить эту заметку из памяти?')))return
        setBusy(true)
        setError('')
        const {id,...body} = note
        try {
            setData(await v2<Profile>(token,id?`/personal/${id}`:'/personal',
                remove?{method:'DELETE'}:json(id?'PUT':'POST',body)))
            setDraft(undefined)
            if(!remove && !note.archived)setArchive(false)
        } catch(e) {
            setError(e instanceof Error && e.message==='personal_notes_full'
                ? 'Уже сохранено 200 заметок · Удалите ненужные, чтобы добавить новую'
                : 'Не удалось сохранить изменения · Проверьте соединение и разрешение на обработку')
        } finally {setBusy(false)}
    }

    const rows = data?.items?.filter(n=>n.archived===archive) ?? []
    return <section className="personal-notes" aria-label="Обо мне">
        <header><h2>{archive && !draft?'Архив заметок':'Обо мне'}</h2>
            {data?.enabled && !draft && <>
                {(archive || data.items.some(n=>n.archived)) &&
                    <button disabled={busy} onClick={()=>setArchive(!archive)}>{archive?'Актуальные':'Архив'}</button>}
                <button className="solid" disabled={busy} onClick={()=>setDraft(blank)}><Plus size={16}/>Добавить</button>
            </>}
        </header>
        {!data && !error && <SectionSkeleton layout="summary" count={1}/>}
        {data && !data.enabled && <p>Чтобы сохранять заметки, <a href="/app/settings?section=voice">разрешите обработку данных</a></p>}
        {draft && <form onSubmit={e=>{e.preventDefault();void save(draft)}}>
            <label>Категория<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as Kind})}>
                {Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select></label>
            <label>Заметка<textarea autoFocus required maxLength={500} rows={2} placeholder={examples[draft.kind]}
                value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
            <label>Тема встречи · необязательно<input maxLength={100} placeholder="Например, OpenLife"
                value={draft.topic} onChange={e=>setDraft({...draft,topic:e.target.value})}/></label>
            <small>Заметка появится перед встречей, если тема есть в её названии, имени участника или названии связанного проекта</small>
            <div className="line-actions">
                <button className="solid" disabled={busy || !draft.text.trim()}>Сохранить</button>
                <button type="button" disabled={busy} onClick={()=>{setDraft(undefined);setError('')}}>Отмена</button>
            </div>
        </form>}
        {error && <p role="alert">{error} {!data && <button onClick={()=>{setError('');retry(n=>n+1)}}>Повторить</button>}</p>}
        {data?.enabled && !draft && <div className="personal-list" key={archive?'archive':'active'}>
            <p className="muted">{archive?'Эти заметки не участвуют в подготовке к встречам':
                'Добавьте цели, привычки и предпочтения · Три последние активные цели видны на главной'}</p>
            {rows.map(n=><article key={n.id} id={n.kind==='goal'?`goal-${n.id}`:undefined}
                className={n.id===goal && n.kind==='goal'?'personal-focus':undefined}>
                <div><small>{kinds[n.kind]}{n.topic && ` · ${n.topic}`}</small><p>{n.text}</p></div>
                <div>
                    <button disabled={busy} aria-label={`Изменить: ${n.text}`} onClick={()=>setDraft(n)}><Pencil size={15}/></button>
                    <button disabled={busy} aria-label={`${archive?'Восстановить':'В архив'}: ${n.text}`}
                        onClick={()=>void save({...n,archived:!archive})}>{archive?<ArchiveRestore size={16}/>:<Archive size={16}/>}</button>
                    <button disabled={busy} aria-label={`Удалить: ${n.text}`} onClick={()=>void save(n,true)}><Trash2 size={15}/></button>
                </div>
            </article>)}
            {!rows.length && archive && <p>Архив пуст</p>}
        </div>}
    </section>
}
