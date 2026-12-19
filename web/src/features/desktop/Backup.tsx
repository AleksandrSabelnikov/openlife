import {useEffect,useState,type FormEvent} from 'react'
import {Archive} from 'lucide-react'
import {fmtBytes,json,v2} from '../../api'
import {Selection} from '../../motion/Selection'
import {recorder} from '../../recorder'
import './backup.css'

const endpoint='/desktop/backup'
type Summary={counts:Record<string,number>;bytes:number;waiting:number}
const messages:Record<string,string>={
    audio_key_unavailable:'Нет доступа к системному хранилищу ключей · Проверьте раздел «Безопасность»',
    backup_invalid:'Неверный пароль или файл повреждён',
    backup_version:'Эта версия копии не поддерживается',
    backup_space:'Недостаточно места на диске',
    backup_storage:'Не удалось прочитать или сохранить файл',
    backup_busy:'Дождитесь завершения предыдущей операции',
    backup_wait:'Дождитесь обработки записей и обновите состав копии',
    backup_large:'Копия превышает ограничение в 63 ГиБ',
    backup_consent:'Сначала разрешите обработку данных в разделе «Записи и память»',
    backup_not_empty:'Для восстановления нужен новый профиль с одним пустым аккаунтом',
}

export function Backup({token}:{token:string}){
    const [info,setInfo]=useState<Summary>()
    const [restore,setRestore]=useState(false)
    const [busy,setBusy]=useState(false)
    const [note,setNote]=useState('')
    const [revision,reload]=useState(0)
    const [idle,setIdle]=useState(recorder.snapshot.state==='idle')
    useEffect(()=>recorder.subscribe(s=>setIdle(s.state==='idle')),[])
    useEffect(()=>{
        const c=new AbortController()
        void v2<Summary>(token,endpoint,{signal:c.signal}).then(setInfo).catch(()=>{
            if(!c.signal.aborted)setNote('Не удалось проверить состав копии')
        })
        return ()=>c.abort()
    },[token,revision])
    async function submit(e:FormEvent<HTMLFormElement>){
        e.preventDefault()
        if(busy||!idle)return
        const form=e.currentTarget
        const data=new FormData(form)
        const password=data.get('password')
        if(!restore && password!==data.get('repeat')){setNote('Пароли не совпадают');return}
        const file=data.get('archive')
        if(restore && (!(file instanceof File)||!file.size)){setNote('Выберите файл копии');return}
        setBusy(true)
        setNote('')
        form.reset()
        try{
            if(restore && file instanceof File){
                const body=new Blob([JSON.stringify({password})+'\n',file],{type:'application/octet-stream'})
                const result=await v2<Pick<Summary,'counts'>>(token,endpoint+'/restore',{method:'POST',body})
                setNote(`Данные восстановлены · Записей: ${result.counts.recordings}`)
                setRestore(false)
                reload(n=>n+1)
            }else{
                const result=await v2<{filename:string;bytes:number}>(token,endpoint,json('POST',{password}))
                setNote(`Копия проверена · ${fmtBytes(result.bytes)} · Загрузки → OpenLife → ${result.filename}`)
            }
        }catch(error){
            setNote(messages[error instanceof Error?error.message:'']??'Не удалось завершить операцию · Проверьте файл и повторите попытку')
        }finally{setBusy(false)}
    }
    const counts=info?.counts
    return <section className="setting desktop-backup">
        <h3><Archive size={17}/>Резервная копия</h3>
        <p className="muted">Перенесите данные этого аккаунта на другой компьютер в одном зашифрованном файле</p>
        <div className="backup-mode">
            {[false,true].map(value=><button key={String(value)} disabled={busy} aria-pressed={restore===value}
                onClick={()=>{setRestore(value);setNote('')}}>
                <Selection group="backup-mode" active={restore===value}>{value?'Восстановить':'Создать копию'}</Selection>
            </button>)}
        </div>
        {!restore && counts && info && <>
            <p>Записи: {counts.recordings} · Стенограммы: {counts.transcripts} · Отметки: {counts.conversation_marks} · Задачи: {counts.tasks}</p>
            <p className="muted">Включены протоколы, подтверждения памяти, заметки и история чата · Около {fmtBytes(info.bytes)}</p>
            <p className="muted">Ключи сервисов, сеансы, голосовой профиль и модели останутся на этом устройстве</p>
            <p className="muted">Активная запись и черновики не попадут в копию. Сначала завершите и сохраните их в разделе «Запись»</p>
        </>}
        {restore?<p>На новом компьютере зарегистрируйте один пустой аккаунт и разрешите обработку данных в «Записи и память». Облачные подключения не переносятся</p>:
            <p>Файл сохранится в «Загрузки → OpenLife». Храните пароль отдельно от копии — восстановить его нельзя</p>}
        {(!counts||!!info?.waiting) && <button disabled={busy} onClick={()=>reload(n=>n+1)}>Обновить состав копии</button>}
        {!!info?.waiting && <small>{messages.backup_wait}</small>}
        <form className="settings-form" key={String(restore)} onSubmit={submit}>
            {restore && <label>Файл OpenLife<input name="archive" type="file" accept=".openlife" required disabled={busy}/></label>}
            <label>Пароль копии<input name="password" type="password" minLength={12} maxLength={256} placeholder="Не менее 12 символов" autoComplete="off" disabled={busy} required/></label>
            {!restore && <label>Повторите пароль<input name="repeat" type="password" autoComplete="off" disabled={busy} required/></label>}
            <button className="solid" disabled={busy||!idle||!counts||!!info?.waiting}>
                {busy?'Проверяем данные…':restore?'Восстановить из файла':'Зашифровать и сохранить'}
            </button>
        </form>
        {note&&<p role="status">{note}</p>}
    </section>
}
