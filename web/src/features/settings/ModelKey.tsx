import {useEffect,useRef,useState} from 'react'
import {Check, KeyRound} from 'lucide-react'
import {json,v2} from '../../api'
import {SectionSkeleton} from '../../motion/Skeleton'
import {FreeUsage} from './Usage'
import {LocalWhisper} from './LocalWhisper'
import {BuiltinAI} from './BuiltinAI'

const providers={
    builtin:['На этом компьютере','',''],
    groq:['Groq','https://console.groq.com/keys','gsk_…'],
    openai:['OpenAI','https://platform.openai.com/api-keys','sk-…'],
    gemini:['Gemini','https://aistudio.google.com/apikey','AIza…'],
    openrouter:['OpenRouter','https://openrouter.ai/keys','sk-or-…'],
    ollama:['Ollama','',''],
}
type Provider=keyof typeof providers
type Connection={provider:Provider;models:string[];analysis:string}
type Status={desktop?:boolean;builtin?:boolean;enabled:boolean;connected:boolean;models:string[];speech:string|null;provider?:Provider;ollama?:boolean;connections?:Connection[];speech_models?:string[]}
type Usage={model:string|null;requests:number;input:number;output:number}

function Costs({token}:{token:string}){
    const [rows,setRows]=useState<Usage[]>()
    const [failed,fail]=useState(false)
    useEffect(()=>{
        const c=new AbortController()
        void v2<Usage[]>(token,'/model-key/usage',{signal:c.signal}).then(setRows).catch(()=>{if(!c.signal.aborted)fail(true)})
        return ()=>c.abort()
    },[token])
    return <section className="setting model-key"><h3>Расходы чата · 30 дней</h3>
        {failed && <small>Не удалось загрузить статистику</small>}
        {rows && !rows.length && <small>Пока нет сохранённых ответов AI</small>}
        {rows?.map(row=><Estimate key={row.model} row={row}/>)}
        {!!rows?.length && <small>Оценка по токенам сохранённых ответов, которые сообщил провайдер · Без расшифровки и протоколов</small>}
    </section>
}

function Estimate({row}:{row:Usage}){
    const [input,setInput]=useState(''),[output,setOutput]=useState('')
    const cost=(row.input*Number(input)+row.output*Number(output))/1e6
    return <details><summary>{row.model || 'По умолчанию'} · Запросов: {row.requests}</summary>
        <p>Токены · Вход: {row.input.toLocaleString('ru-RU')} · Выход: {row.output.toLocaleString('ru-RU')}</p>
        <div className="model-prices">
            <label>Вход · $ за 1 млн<input type="number" min="0" step="any" value={input} onChange={e=>setInput(e.target.value)}/></label>
            <label>Выход · $ за 1 млн<input type="number" min="0" step="any" value={output} onChange={e=>setOutput(e.target.value)}/></label>
        </div>
        {input && output && Number(input)>=0 && Number(output)>=0 && <output>Примерно ${cost.toFixed(5)}</output>}
    </details>
}
const messages:Record<string,string>={
    invalid_model_key:'Groq не принял ключ — проверьте его и попробуйте снова',
    model_check_failed:'Не удалось связаться с Groq — повторите проверку позже',
    models_unavailable:'У ключа нет доступа к нужным моделям чата или расшифровки',
    model_vault_unavailable:'Сервер не может сохранить ключ — обратитесь к администратору',
    model_unavailable:'Модель недоступна · Обновите список подключений',
    ollama_unavailable:'Администратору нужно настроить адрес Ollama',
    local_ollama_offline:'Запустите Ollama на этом компьютере и повторите подключение',
    local_ollama_empty:'Нет локальных моделей для чата · Скачайте модель в Ollama и повторите подключение',
}

export function ModelKey({token}:{token:string}){
    const [speechRevision,refreshSpeech]=useState(0)
    const [status,setStatus]=useState<Status>()
    const [editing,edit]=useState(false)
    const [provider,choose]=useState<Provider>('groq')
    const [chat,setChat]=useState('')
    const [analysis,setAnalysis]=useState('')
    const [speech,setSpeech]=useState('')
    const [name,link,placeholder]=providers[provider]
    const local=provider==='ollama'||provider==='builtin'
    const connection=status?.connections?.find(c=>c.provider===provider)
    const connected=connection || (!status?.connections && status?.connected && provider==='groq')
    function select(id:Provider){
        choose(id);setChat('');setAnalysis('');setSpeech('');edit(false);setError('');setNotice('')
        if(field.current)field.current.value=''
    }
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const [notice,setNotice]=useState('')
    const [revision,reload]=useState(0)
    const field=useRef<HTMLInputElement>(null)
    useEffect(()=>{
        const c=new AbortController()
        void v2<Status>(token,'/model-key',{signal:c.signal}).then(s=>{
            if(!c.signal.aborted){setStatus(s);choose(s.provider || (s.builtin?'builtin':s.desktop && s.ollama ? 'ollama' : 'groq'))}
        }).catch(()=>{
            if(!c.signal.aborted)setError('Не удалось загрузить подключение')
        })
        return ()=>c.abort()
    },[token,revision])
    async function change(remove=false,apply=false,refresh=false){
        if(busy)return
        if(remove && !confirm(`Отключить ${name} и сбросить разрешения на передачу аудио и текста?`))return
        const key=field.current?.value.trim()
        if(!remove && !apply && !refresh && !local && !key)return
        setBusy(true);setError('');setNotice('')
        try{
            const result=await v2<Status>(token,'/model-key'+(refresh?`/refresh?provider=${provider}`:remove && provider!=='groq'?`?provider=${provider}`:''),
                refresh?{method:'POST'}:remove?{method:'DELETE'}:apply?json('PATCH',{provider,chat:chat||connection?.models[0],
                    analysis:analysis||connection?.analysis,speech:speech||status?.speech}):json('PUT',{provider,key:local?'':key}))
            setStatus(result);select(result.provider||provider)
            setNotice(remove?'Подключение удалено · Разрешения отключены':'Настройки сохранены · Проверьте разрешения ниже')
        }catch(e){
            setError((messages[e instanceof Error?e.message:''] || 'Не удалось изменить подключение').replace('Groq',name))
        }finally{
            if(field.current)field.current.value=''
            setBusy(false)
        }
    }
    return <div className="settings-group">
        {status?.desktop && !busy && <LocalWhisper token={token} groq={Boolean(status.speech)}
            changed={()=>refreshSpeech(n=>n+1)}/>}
        <section className="setting model-key">
            <h3><KeyRound size={18}/> Подключение</h3>
            {!status && !error && <SectionSkeleton layout="summary" count={1}/>}
            {status && <>
                <label>Провайдер<select value={provider} disabled={busy} onChange={e=>select(e.target.value as Provider)}>
                    {Object.entries(providers).filter(([id])=>id!=='builtin'||status.builtin).map(([id,[label]])=><option key={id} value={id}>{label}
                        {status.provider===id?' · Активен':status.connections?.some(c=>c.provider===id)?' · Подключён':''}</option>)}
                </select></label>
                {provider==='builtin'?<BuiltinAI token={token} active={status.provider==='builtin'} busy={busy}
                    connect={()=>void change()} disconnect={()=>void change(true)}/>:<>
                {local && status.desktop && status.ollama && <>
                    <p>Чат и протоколы на этом компьютере · Без API-ключа</p>
                    {!connected && <small>Запустите <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Ollama</a> и скачайте в ней локальную модель для чата</small>}
                    <small>OpenLife проверяет локальные модели по адресу 127.0.0.1:11434 · Для автоматических протоколов включите разрешение ниже</small>
                </>}
                {connected && <div>
                    <strong><Check size={16}/> {local?'Сервер подключён':'Ключ сохранён'}</strong>
                    {!connection && <p className="muted">Чат · {status.models.join(', ')}<br/>Расшифровка · {status.speech}</p>}
                </div>}
                {connection && !editing && <>
                    <label>Чат<select disabled={busy} value={chat||connection.models[0]} onChange={e=>setChat(e.target.value)}>
                        {connection.models.map(m=><option key={m}>{m}</option>)}</select></label>
                    <label>Анализ и протоколы<select disabled={busy} value={analysis||connection.analysis} onChange={e=>setAnalysis(e.target.value)}>
                        {connection.models.map(m=><option key={m}>{m}</option>)}</select></label>
                    {!!status.speech_models?.length && <label>Расшифровка · Groq<select disabled={busy} value={speech||status.speech||''} onChange={e=>setSpeech(e.target.value)}>
                        {status.speech_models.map(m=><option key={m}>{m}</option>)}</select></label>}
                    <small>Чат открывается в режиме «Без AI» · После смены модели подтвердите соответствующее разрешение</small>
                    <button className="solid" disabled={busy || (status.provider===provider && !chat && !analysis && !speech)}
                        onClick={()=>void change(false,true)}>{status.provider===provider?'Сохранить выбор':`Использовать ${name}`}</button>
                </>}
                {connected && !editing && <div className="model-actions">
                    <button disabled={busy} onClick={()=>void change(false,false,true)}>Обновить список моделей</button>
                    {!local && <button disabled={busy} onClick={()=>{edit(true);setNotice('')}}>Заменить ключ</button>}
                    <button disabled={busy} onClick={()=>void change(true)}>{local?'Отключить Ollama':'Удалить ключ'}</button>
                </div>}
                {local ? status.ollama ? !connected && <button className="solid" disabled={busy} onClick={()=>void change()}>{busy?'Проверяем…':'Подключить Ollama'}</button>
                    : <p>Укажите OPENLIFE_OLLAMA_URL на сервере OpenLife, чтобы подключить локальные модели</p>
                    : !status.enabled ? <p>Хранилище ключей недоступно · Обратитесь к администратору OpenLife</p> :
                    (!connected || editing) ? <>
                        <p>{provider==='groq'?'Один ключ для чата, протоколов и расшифровки':'Ключ для чата и анализа · Для расшифровки используется отдельное подключение'} · Расходы учитываются в вашем аккаунте {name}</p>
                        <a href={link} target="_blank" rel="noopener noreferrer">Создать ключ в {name}</a>
                        <form autoComplete="off" onSubmit={e=>{e.preventDefault();void change()}}>
                            <label>API-ключ
                                <input ref={field} type="password" placeholder={placeholder} required maxLength={404}
                                    disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none"/>
                            </label>
                            <small>OpenLife запросит список моделей у {name} и сохранит ключ зашифрованным на этом сервере</small>
                            <small>После подключения разрешения на передачу аудио и текста нужно подтвердить заново</small>
                            <div>
                                <button className="solid" disabled={busy}>{busy?'Проверяем…':'Проверить и подключить'}</button>
                                {editing && <button type="button" disabled={busy} onClick={()=>{edit(false);setError('')}}>Отмена</button>}
                            </div>
                        </form>
                    </>:null}
                </>}
            </>}
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
            {!status && error && <button onClick={()=>{setError('');reload(n=>n+1)}}>Повторить</button>}
        </section>
        {status && !busy && <FreeUsage key={speechRevision} token={token} modelsOnly/>}
        {status && <Costs token={token}/>}
    </div>
}
