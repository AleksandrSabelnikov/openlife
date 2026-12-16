import {useEffect,useRef,useState} from 'react'
import {Check, KeyRound} from 'lucide-react'
import {json,v2} from '../../api'
import {SectionSkeleton} from '../../motion/Skeleton'
import {FreeUsage} from './Usage'

type Status={enabled:boolean;connected:boolean;models:string[];speech:string}
const messages:Record<string,string>={
    invalid_model_key:'Groq не принял ключ — проверьте его и попробуйте снова',
    model_check_failed:'Не удалось связаться с Groq — повторите проверку позже',
    models_unavailable:'У ключа нет доступа к нужным моделям чата или расшифровки',
    model_vault_unavailable:'Сервер не может сохранить ключ — обратитесь к администратору',
}

export function ModelKey({token}:{token:string}){
    const [status,setStatus]=useState<Status>()
    const [editing,edit]=useState(false)
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const [notice,setNotice]=useState('')
    const [revision,reload]=useState(0)
    const field=useRef<HTMLInputElement>(null)
    useEffect(()=>{
        const c=new AbortController()
        void v2<Status>(token,'/model-key',{signal:c.signal}).then(setStatus).catch(()=>{
            if(!c.signal.aborted)setError('Не удалось загрузить подключение')
        })
        return ()=>c.abort()
    },[token,revision])
    async function change(remove=false){
        if(busy)return
        if(remove && !confirm('Удалить личный ключ из OpenLife и отключить разрешения на передачу аудио и текста?'))return
        const key=field.current?.value.trim()
        if(!remove && !key)return
        setBusy(true);setError('');setNotice('')
        try{
            const result=await v2<Status>(token,'/model-key',remove?{method:'DELETE'}:json('PUT',{key}))
            setStatus(result);edit(false)
            setNotice(remove?'Ключ удалён из OpenLife · Разрешения отключены':'Ключ проверен · Выберите разрешения ниже')
        }catch(e){
            setError(messages[e instanceof Error?e.message:''] || 'Не удалось изменить подключение')
        }finally{
            if(field.current)field.current.value=''
            setBusy(false)
        }
    }
    return <div className="settings-group">
        <section className="setting model-key">
            <h3><KeyRound size={18}/> Личный ключ Groq</h3>
            {!status && !error && <SectionSkeleton layout="summary" count={1}/>}
            {status && <>
                {status.connected && <div>
                    <strong><Check size={16}/> Ключ сохранён</strong>
                    <p className="muted">Чат · {status.models.join(', ')}<br/>Расшифровка · {status.speech}</p>
                </div>}
                {!status.enabled ? <p>Хранилище ключей недоступно · Обратитесь к администратору OpenLife</p> :
                    (!status.connected || editing) ? <>
                        <p>Один ключ для чата, протоколов и расшифровки · Расходы учитываются в вашем аккаунте Groq</p>
                        <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Создать ключ в Groq</a>
                        <form autoComplete="off" onSubmit={e=>{e.preventDefault();void change()}}>
                            <label>API-ключ
                                <input ref={field} type="password" placeholder="gsk_…" required maxLength={204}
                                    disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none"/>
                            </label>
                            <small>OpenLife проверит список моделей на api.groq.com и сохранит ключ зашифрованным на этом сервере</small>
                            <small>После подключения разрешения на передачу аудио и текста нужно подтвердить заново</small>
                            <div>
                                <button className="solid" disabled={busy}>{busy?'Проверяем…':'Проверить и подключить'}</button>
                                {editing && <button type="button" disabled={busy} onClick={()=>{edit(false);setError('')}}>Отмена</button>}
                            </div>
                        </form>
                    </>:<button disabled={busy} onClick={()=>{edit(true);setNotice('')}}>Заменить ключ</button>}
                {status.connected && !editing && <button disabled={busy} onClick={()=>void change(true)}>Удалить ключ</button>}
            </>}
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
            {!status && error && <button onClick={()=>{setError('');reload(n=>n+1)}}>Повторить</button>}
        </section>
        {status && !busy && <FreeUsage token={token} modelsOnly/>}
    </div>
}
