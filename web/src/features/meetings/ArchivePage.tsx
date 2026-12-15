import {useState} from 'react'
import {Icon} from '../../icons'
import {DateBox} from '../../date-box'
import {ConversationList} from './ConversationList'

export function ConversationsPage({token, favorites = false}: { token: string; favorites?: boolean }) {
    const [name, setName] = useState('')
    const [date, setDate] = useState('')

    return (
        <div className="conversation-ui">
            <div className="page-intro">
                <span className="kicker">АРХИВ</span>
                <h1>{favorites ? 'Избранное' : 'Разговоры'}</h1>
                <p className="muted">{favorites ? 'Разговоры, которые вы сохранили в избранное' : 'Все ваши записи с протоколами, расшифровками и задачами'}</p>
                <div className="conv-tools archive-filters">
                    <label>Название<input type="search" maxLength={120} value={name} placeholder="Найти разговор"
                        onChange={e => setName(e.target.value)}/></label>
                    <div className="archive-date"><span>Дата формирования</span><DateBox label="Дата формирования" dateOnly value={date} onChange={setDate}/></div>
                    {(name || date) && <button onClick={() => {setName(''); setDate('')}}>Сбросить фильтры</button>}
                </div>
            </div>
            <ConversationList token={token} title={name.trim()} date={date} favorites={favorites} empty={
                    <div className="empty">
                        <Icon name="chat" size={28}/>
                        <h3>{name || date ? 'Разговоры не найдены' : favorites ? 'В избранном пока пусто' : 'Разговоров пока нет'}</h3>
                        <p>{name || date ? 'Измените название или дату формирования' : favorites ? 'Откройте разговор и нажмите «В избранное» — он появится здесь' : 'Прикрепите первую запись на главной — здесь появятся текст и протокол встречи'}</p>
                    </div>
            }/>
        </div>
    )
}
