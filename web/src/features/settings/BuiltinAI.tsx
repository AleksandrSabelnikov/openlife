import {useEffect,useState} from 'react'
import {Check,Download} from 'lucide-react'
import {v2} from '../../api'

type State = {installed:boolean;size:number;partial:number;job?:{
    state:'downloading'|'extracting'|'done'|'failed';received:number;cancel?:boolean;error?:string
}}
const path='/desktop/ai'
const errors:Record<string,string>={
    disk_full:'Недостаточно места · Освободите 3 ГБ и повторите загрузку',
    checksum:'Файл не прошёл проверку · Скачайте его ещё раз',
    busy:'Уже идёт установка другой модели',
}

export function BuiltinAI({token,active,busy,connect,disconnect}:{
    token:string;active:boolean;busy:boolean;connect:()=>void;disconnect:()=>void
}){
    const [data,setData]=useState<State>()
    const [error,setError]=useState('')
    const [pending,setPending]=useState(false)
    const [revision,reload]=useState(0)
    useEffect(()=>{
        const c=new AbortController()
        let timer:number|undefined
        async function refresh(){
            try{
                const next=await v2<State>(token,path,{signal:c.signal})
                if(c.signal.aborted)return
                setData(next)
                if(next.job?.state==='downloading'||next.job?.state==='extracting')
                    timer=window.setTimeout(refresh,1000)
            }catch{
                if(!c.signal.aborted)setError('Не удалось проверить установку')
            }finally{if(!c.signal.aborted)setPending(false)}
        }
        void refresh()
        return ()=>{c.abort();window.clearTimeout(timer)}
    },[token,revision])
    async function download(cancel=false){
        setPending(true);setError('')
        try{await v2(token,cancel?`${path}/download`:path,{method:cancel?'DELETE':'POST'})}
        catch(e){setError(errors[e instanceof Error?e.message:'']||'Не удалось изменить загрузку')}
        finally{reload(n=>n+1)}
    }
    async function remove(){
        if(!confirm('Удалить файлы Qwen и llama.cpp с этого компьютера?'))return
        setPending(true);setError('')
        try{await v2(token,path,{method:'DELETE'})}
        catch{setError('Не удалось удалить файлы · Завершите обработку и повторите')}
        finally{reload(n=>n+1)}
    }
    const job=data?.job
    const running=job?.state==='downloading'||job?.state==='extracting'
    const percent=data&&job?Math.min(100,Math.floor(job.received*100/data.size)):0
    return <div className="whisper-settings builtin-ai">
        <div className="whisper-row">
            <div>
                <strong>Qwen3 4B Instruct</strong>
                <small>{running?job.state==='extracting'?'Установка…':`Загрузка · ${percent} %`:
                    data?.installed?'На этом компьютере':`${data?(data.size/1e9).toLocaleString('ru',{maximumFractionDigits:2})+' ГБ · ':''}Для чата и протоколов`}</small>
                {running&&<progress aria-label="Загрузка Qwen" max={100} value={percent}/>}
            </div>
            {data && (running?<button disabled={pending||job.cancel} onClick={()=>void download(true)}>
                {job.cancel?'Отмена…':'Отменить'}</button>:
                !data.installed?<button disabled={pending||busy} onClick={()=>void download()}>
                    <Download size={15}/>{data.partial?'Продолжить':job?.state==='failed'?'Повторить':'Скачать'}</button>:
                active?<span><Check size={16}/>Выбрана</span>:
                <button className="solid" disabled={busy||pending} onClick={connect}>Использовать</button>)}
        </div>
        <small>{data?.installed?'Модель запускается по запросу и работает без интернета · Автоматические протоколы включаются отдельно в разрешениях':
            'OpenLife скачает модель из каталога Ollama и движок llama.cpp с GitHub · Ключ и отдельные приложения не нужны'}</small>
        {active&&<button disabled={busy} onClick={disconnect}>Отключить модель</button>}
        {!active&&!running&&(data?.installed||!!data?.partial)&&<button disabled={pending||busy} onClick={()=>void remove()}>
            {data.installed?'Удалить с компьютера':'Удалить загруженные файлы'}
        </button>}
        {(error||job?.state==='failed')&&<p role="alert">{error||errors[job?.error||'']||'Загрузка прервалась · Проверьте соединение и повторите'}</p>}
        {error&&!data&&<button onClick={()=>{setError('');reload(n=>n+1)}}>Повторить</button>}
    </div>
}
