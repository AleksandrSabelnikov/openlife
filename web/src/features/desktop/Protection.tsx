import {ShieldCheck} from 'lucide-react'
import {useEffect,useState,type FormEvent} from 'react'
import {json,v2} from '../../api'
import {recorder} from '../../recorder'
import './backup.css'

const endpoint='/desktop/protection'
type State='off'|'enabled'|'unavailable'|'pending'
const label:Record<State,string>={
    off:'Шифрование выключено',
    enabled:'Шифрование аудио включено',
    unavailable:'Системное хранилище ключей недоступно · Проверьте доступ и повторите попытку',
    pending:'Перенос прерван · Продолжите, чтобы открыть записи',
}
export function Protection({token}:{token:string}){
    const [state,setState]=useState<State>()
    const [busy,setBusy]=useState(false)
    const [note,setNote]=useState('')
    const [idle,setIdle]=useState(recorder.snapshot.state==='idle')
    useEffect(()=>recorder.subscribe(s=>setIdle(s.state==='idle')),[])
    async function refresh(){
        try{setState((await v2<{state:State}>(token,endpoint)).state)}
        catch{setState('unavailable')}
    }
    useEffect(()=>{void refresh()},[token])
    async function submit(e:FormEvent<HTMLFormElement>){
        e.preventDefault()
        const form=e.currentTarget
        const data=new FormData(form)
        const password=data.get('password')
        if(password!==data.get('repeat')){setNote('Пароли не совпадают');return}
        setBusy(true)
        setNote('')
        form.reset()
        try{
            const result=await recorder.protectDrafts(token,()=>v2(token,endpoint,
                password?json('POST',{password}):{method:'POST'}))
            setNote(result.filename?`Копия до переноса: Загрузки → OpenLife → ${result.filename}`:'Черновики проверены')
        }catch(error){
            const code=error instanceof Error?error.message:''
            setNote(code==='audio_key_unavailable'?'Нет доступа к системному хранилищу ключей':
                code==='backup_space'?'Недостаточно места для копии или переноса':
                code==='backup_wait'?'Дождитесь обработки записей':
                'Не удалось завершить защиту записей или черновиков · Повторите проверку')
        }finally{await refresh();setBusy(false)}
    }
    return <section className="setting desktop-backup">
        <h3><ShieldCheck size={18}/>Защита записей</h3>
        <p>{state?label[state]:'Проверяем доступ…'}</p>
        <p className="muted">Шифруются оригиналы аудио, звуковая волна и черновики диктофона. Стенограммы и экспортированные файлы остаются вне этой защиты</p>
        {state==='off' && <p>Перед переносом существующих записей создадим копию в «Загрузки → OpenLife». Задайте отдельный пароль для неё и сохраните его отдельно. Ключ аудио останется в системном хранилище</p>}
        {!idle && <p>Сначала завершите и сохраните текущую запись</p>}
        {state==='unavailable'?<button onClick={()=>void refresh()}>Проверить доступ</button>:
            state && <form className="settings-form" onSubmit={submit}>
                {state==='off' && <>
                    <label>Пароль для резервной копии<input name="password" type="password" placeholder="Не менее 12 символов" autoComplete="off" minLength={12} maxLength={256} required/></label>
                    <label>Повторите пароль<input name="repeat" type="password" autoComplete="off" required/></label>
                </>}
                <button className={state==='enabled'?'':'solid'} disabled={busy||!idle}>
                    {busy?'Проверяем файлы…':state==='off'?'Включить шифрование':state==='pending'?'Продолжить перенос':'Проверить черновики'}
                </button>
            </form>}
        {note&&<p role="status">{note}</p>}
    </section>
}
