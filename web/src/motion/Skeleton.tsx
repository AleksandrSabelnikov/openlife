import {initialMeetingTab, type MeetingTab} from '../features/meetings/MeetingTabs'
import '../features/meetings/day.css'
import '../features/meetings/tasks.css'
import '../features/meetings/home.css'
import './skeleton.css'

type Layout = MeetingTab | 'conversations' | 'day' | 'digest' | 'settings' | 'memory' | 'profile' | 'device' | 'summary'

// Only watch a loading boundary once its delayed fade has started. Reveal its
// replacement siblings, leaving persistent controls and previous pages alone.
function revealAfterLoad(event: React.AnimationEvent<HTMLElement>) {
    if (event.animationName !== 'sk-enter' || event.currentTarget !== event.target) return
    const placeholder = event.currentTarget
    const parent = placeholder.parentElement
    if (!parent) return
    const observer = new MutationObserver(records => {
        if (placeholder.parentElement === parent) return
        observer.disconnect()
        if (!parent.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (!(node instanceof HTMLElement)) continue
                // Suspense and the API can load in sequence. Continue the
                // visible placeholder instead of restarting its entrance.
                if (node.matches('.sk-load')) node.classList.add('sk-continued')
                else {
                    node.querySelectorAll('.sk-load').forEach(el => el.classList.add('sk-continued'))
                    node.animate([{opacity: .25}, {opacity: 1}], {duration: 220, easing: 'ease-out'})
                }
            }
        }
    })
    observer.observe(parent, {childList:true})
}

function Bar({w='100%', h=12, round=6}: {w?:string|number; h?:string|number; round?:number}) {
    return <span className="sk-bar" style={{width:w,height:h,borderRadius:round}}/>
}

function Lines({widths}: {widths:string[]}) {
    return <div className="sk-lines">{widths.map((w,i) => <Bar key={i} w={w}/>)}</div>
}

function Intro({compact=false}: {compact?:boolean}) {
    return <div className="page-intro sk-intro">
        {!compact && <span className="kicker"><Bar w={92} h={10}/></span>}
        <Bar w={compact ? 'min(22rem, 75%)' : 'min(16rem, 65%)'} h="clamp(26px,3vw,38px)"/>
        <Bar w="min(27rem, 90%)" h={14}/>
    </div>
}

function Row({layout, index}: {layout:Layout; index:number}) {
    const title = ['54%', '38%', '64%', '45%'][index%4]
    switch (layout) {
        case 'conversations':
            return <div className="conv-card">
                <span className="conv-symbol"><Bar w={42} h={42} round={14}/></span>
                <div className="conv-main"><Bar w={title} h={16}/>
                    <span className="conv-meta"><Bar w="34%" h={10}/><Bar w="18%" h={10}/><Bar w="10%" h={10}/></span>
                </div>
                <div className="conv-side"><Bar w={56} h={13}/>
                    <span className="conv-quick">{[0,1,2].map(n => <Bar key={n} w={32} h={32} round={20}/>)}</span>
                    <Bar w={20} h={22}/>
                </div>
            </div>
        case 'tasks':
            return <article className="board-item">
                <div className="sk-lines"><Bar w="26%"/><Bar w={title} h={18}/>
                    <div className="board-meta"><Bar w="19%"/><Bar w="19%"/><Bar w="23%"/></div>
                </div>
                <Bar w={145} h={44} round={12}/>
            </article>
        case 'day':
            return <article>
                <time><Bar w={44}/></time>
                <div className="day-entry">
                    <Bar w={title} h={21}/><div className="sk-meta"><Bar w="24%"/></div>
                    {Array.from({length:index ? 1 : 2},(_,i) => <div className="day-point sk-lines" key={i}>
                        <Bar w="23%"/><Bar w={i ? '46%' : '65%'} h={16}/><Bar h="var(--sk-quote, 46px)" round={12}/>
                    </div>)}
                    <Bar w={105}/>
                </div>
            </article>
        case 'digest':
            return <section className="sk-lines"><Bar w={title} h={19}/>
                <Lines widths={['75%', '32%']}/>
                {!index && <Lines widths={['62%', '28%']}/>}</section>
        case 'minutes':
            return <div className="sk-block"><Bar w={title} h={18}/>
                <Lines widths={['96%','89%',index ? '48%' : '71%']}/></div>
        case 'transcript':
            return <div className="sk-turn"><Bar w={42}/><Bar w={74}/><Lines widths={['94%',title]}/></div>
        case 'speakers':
        case 'device':
            return <div className="sk-row sk-block"><Bar w={40} h={40} round={24}/>
                <Lines widths={[title,'35%']}/><Bar w="25%" h={38}/></div>
        case 'history':
            return <div className="sk-row sk-meta"><Bar w="22%"/><Bar w={title}/></div>
        case 'profile':
        case 'settings':
        case 'memory':
            return <div className={layout === 'memory' ? 'mem-row sk-block' : 'setting sk-block'}>
                <Bar w="32%" h={17}/>
                {layout === 'profile' ? <Bar h={44}/> : <Lines widths={['88%',title]}/>}
                <div className="sk-row"><Bar w={128} h={42} round={22}/>
                    {layout !== 'profile' && <Bar w={90} h={36} round={20}/>}</div>
            </div>
        case 'summary':
            return <Lines widths={[title,'80%']}/>
    }
}

function Rows({layout,count=3}: {layout:Layout; count?:number}) {
    const rows = Array.from({length:count},(_,index) => <Row key={index} index={index} layout={layout}/>)
    if (layout === 'day' || layout === 'digest') return <>
        <div className="day-summary"><Bar w={98}/><Bar w={105}/><Bar w={160}/><Bar w={95}/></div>
        {layout === 'digest' ? <div className="day-digest"><Bar w={175} h={44} round={24}/>{rows}</div>
            : <><div className="day-filters"><Bar w={62} h={36} round={20}/><Bar w={80}/><Bar w={84}/></div>{rows}</>}
    </>
    if (layout === 'minutes') return <div className="protocol-workspace"><div className="protocol-sheet">{rows}</div></div>
    return <>{rows}</>
}

export function SectionSkeleton({layout='summary',count}: {layout?:Layout; count?:number}) {
    return <div role="status" aria-label="Загрузка раздела" className="sk-load" onAnimationStart={revealAfterLoad}>
        <div aria-hidden="true"><Rows layout={layout} count={count}/></div>
    </div>
}

function Page({path}: {path:string}) {
    switch (path) {
        case '/app':
        case '/':
            return <><Intro compact/>
                <div className="home-capture sk-block"><Bar w="39%" h={28}/><Bar w="54%"/>
                    <div className="home-actions"><Bar w={185} h={46} round={26}/><Bar w={220} h={46} round={26}/></div>
                </div>
                <BriefingSkeleton/>
                <div className="recent-heading"><Bar w="41%" h={20}/><Bar w="16%"/></div>
                <Rows layout="conversations" count={4}/></>
        case '/app/timeline':
            return <div className="life-feed"><Intro/><div className="life-controls"><Bar w="38%" h={42}/><Bar w="30%" h={42}/></div><Rows layout="day" count={5}/></div>
        case '/app/conversations':
        case '/app/favorites':
            return <div className="conversation-ui"><Intro/>
                <div className="conv-tools archive-filters sk-filter"><Bar w="65%" h={44}/><Bar w="30%" h={44}/></div>
                <Rows layout="conversations" count={6}/></div>
        case '/app/day':
            return <div className="day-feed">
                <div className="day-heading"><div className="page-intro sk-intro"><span className="kicker"><Bar w={74}/></span><Bar w={205} h={36}/></div><Bar w={214} h={44}/></div>
                <div className="day-switch sk-tabs"><Bar w={53}/><Bar w={84}/><Bar w={68}/><Bar w={58}/><Bar w={72}/></div>
                {!new URLSearchParams(location.search).has('view') && <div className="agenda"><Bar w={160} h={20}/></div>}
                <Rows layout={new URLSearchParams(location.search).get('view') === 'digest' ? 'digest' : 'day'}/>
            </div>
        case '/app/projects':
        case '/app/people':
            if (new URLSearchParams(location.search).has('key')) {
                return <div className="connections">
                    <Intro compact/>
                    <div className="agenda"><Bar w={165} h={18}/></div>
                    <div className="prep"><Lines widths={['45%','32%','56%']}/></div>
                    <div className="sk-block">
                        <Bar w={200} h={22}/>
                        <Lines widths={['58%','37%']}/>
                        <Lines widths={['71%','41%']}/>
                    </div>
                </div>
            }
            return <div className="connections"><Intro compact/><Bar h={44} round={22}/>
                {[1,2,3].map(i=><div className="connection-row" key={i}><Bar w={40} h={40} round={20}/><Lines widths={['45%','62%']}/></div>)}</div>
        case '/app/tasks':
            return <div className="task-board"><Intro/><div className="board-tools">
                <Bar w="min(100%, 24rem)" h={44} round={24}/><Bar w="min(100%, 20rem)" h={44}/>
            </div><Rows layout="tasks" count={4}/></div>
        case '/app/settings':
            return <div className="settings-page"><Intro/><div className="settings-stack" data-detail={new URLSearchParams(location.search).has('section')}>
                <div className="settings-nav">{Array.from({length:6},(_,i) => <Bar key={i} h={44}/>)}</div>
                <div className="settings-body"><Rows layout="profile" count={1}/></div>
            </div></div>
        case '/app/settings/memory':
            return <><Intro/><Rows layout="memory"/></>
        case '/app/ask':
            return <div className="sk-ask"><div className="sk-center">
                <Bar w={36} h={36} round={20}/><Bar w="60%" h={32}/><Bar w="70%"/>
                <div className="sk-row"><Bar w={160} h={42} round={22}/><Bar w={160} h={42} round={22}/></div>
            </div><Bar h={104} round={24}/></div>
        case '/app/upload':
        case '/app/record':
            return <div className={path === '/app/upload' ? 'meeting-wizard' : 'record-room'}>
                <div className="page-intro sk-intro"><span className="kicker"><Bar w={92}/></span><Bar w="64%" h={35}/></div>
                <div className="sk-center sk-capture"><Bar w={64} h={64} round={32}/><Bar w="48%" h={18}/><Bar w="67%"/></div>
            </div>
        default:
            if (path.startsWith('/app/conversations/')) {
                const tab = initialMeetingTab()
                return <div className="conversation-ui"><div className="conv-detail-head">
                    <div className="sk-block"><Bar w="54%" h={32}/><Bar w="36%"/></div>
                    <div className="meeting-toolbar"><Bar w={128} h={44} round={25}/><Bar w={96} h={44} round={25}/></div>
                </div><div className="sk-row sk-tabs">{Array.from({length:5},(_,i) => <Bar key={i} w="16%" h={18}/>)}</div>
                    <Bar w="48%"/>{tab === 'transcript' && <div className="sk-block"><Bar h={115} round={16}/></div>}
                    <Rows layout={tab}/>
                </div>
            }
            return <><Intro/><Rows layout="settings"/></>
    }
}

export function PageSkeleton({path}: {path:string}) {
    return <div role="status" aria-label="Загрузка раздела" className="sk-load" onAnimationStart={revealAfterLoad}>
        <div aria-hidden="true"><Page path={path}/></div>
    </div>
}

export function BriefingSkeleton() {
    return <div className="home-plan sk-load" role="status" aria-label="Загрузка приоритетов" onAnimationStart={revealAfterLoad}>
        <div className="recent-heading"><Bar w="32%" h={20}/><Bar w="16%"/></div>
        <div className="home-reminder"><Bar w="5rem"/><Lines widths={['72%','43%']}/></div>
    </div>
}

export function StatsSkeleton() {
    return <span className="sk-load sk-stats" aria-label="Загрузка статистики" role="status"><Bar w="min(90%,24rem)" h={14}/></span>
}
