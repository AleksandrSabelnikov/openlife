import ICAL from 'ical.js'

// Convert a wall time in a named IANA zone without relying on embedded VTIMEZONE rules.
function zoned(value:string,zone:string) {
    const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'medium',hourCycle:'h23'})
    const target=Date.parse(value+'Z')
    let ms=target
    for(let i=0;i<3;i++){
        const wall=fmt.format(ms).replace(' ','T')
        if(wall===value) return new Date(ms)
        ms+=target-Date.parse(wall+'Z')
    }
    throw new Error('Invalid local time')
}

export function readCalendar(source:string,now=Date.now()){
    const root=new ICAL.Component(ICAL.parse(source))
    const events:{title:string;starts:string}[]=[]
    let skipped=0
    for(const entry of root.getAllSubcomponents('vevent')){
        try {
            const event=new ICAL.Event(entry,{exceptions:[]})
            const title=event.summary?.trim().slice(0,200)
            const zone=entry.getFirstProperty('dtstart')?.getFirstParameter('tzid')
            if(!title || event.startDate.isDate || event.isRecurring() || event.isRecurrenceException() ||
                entry.getFirstPropertyValue('status')==='CANCELLED'){skipped++;continue}
            const date=typeof zone==='string'?zoned(event.startDate.toString().replace(/Z$/,''),zone):event.startDate.toJSDate()
            if(date.getTime()<=now || date.getTime()>now+366*86400000){skipped++;continue}
            events.push({title,starts:date.toISOString()})
        } catch {skipped++}
    }
    events.sort((a,b)=>a.starts.localeCompare(b.starts))
    return {events:events.slice(0,100),skipped:skipped+Math.max(0,events.length-100)}
}
