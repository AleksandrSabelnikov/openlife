import {expect,test} from 'vitest'
import {readCalendar} from './calendar'

test('calendar imports only timed appointments, resolves time zones and drops attendee details',()=>{
    const raw=['BEGIN:VCALENDAR','VERSION:2.0',
        'BEGIN:VEVENT','DTSTART;TZID=Europe/Moscow:20260410T123000','SUMMARY:Встреча','ATTENDEE:mailto:example@example.org','END:VEVENT',
        'BEGIN:VEVENT','DTSTART:20260410T090000Z','SUMMARY:Переговоры','END:VEVENT',
        'BEGIN:VEVENT','DTSTART:20260410T090000Z','SUMMARY:Отмена','STATUS:CANCELLED','END:VEVENT',
        'BEGIN:VEVENT','DTSTART;VALUE=DATE:20260410','SUMMARY:Выходной','END:VEVENT',
        'BEGIN:VEVENT','DTSTART:20260410T090000Z','SUMMARY:Серия','RRULE:FREQ=DAILY','END:VEVENT',
        'END:VCALENDAR'].join('\r\n')
    expect(readCalendar(raw,Date.parse('2026-03-01T00:00:00Z'))).toEqual({skipped:3,events:[
        {title:'Переговоры',starts:'2026-04-10T09:00:00.000Z'},
        {title:'Встреча',starts:'2026-04-10T09:30:00.000Z'},
    ]})
})
