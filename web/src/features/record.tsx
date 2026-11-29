import { useEffect, useRef, useState } from 'react'
import { fmtClock, fmtBytes } from '../api'
import { recorder, type RecSnapshot } from '../recorder'
import { navigate } from '../router'
import { Icon } from '../icons'

function useRecorder(): RecSnapshot {
  const [snap, setSnap] = useState(recorder.snapshot)
  useEffect(() => recorder.subscribe(setSnap), [])
  return snap
}

export function RecorderPage({ token, onOpenRecorded }: { token: string; onOpenRecorded: (id: string) => void }) {
  const snap = useRecorder()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [device, setDevice] = useState('')
  const [markLabel, setMarkLabel] = useState('')
  const [meter, setMeter] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  void token

  useEffect(() => {
    void recorder.devices().then(setDevices)
    recorder.restorePending()
    const onRecorded = (e: Event) => {
      const id = (e as CustomEvent).detail?.id as string | null
      if (id) onOpenRecorded(id)
    }
    window.addEventListener('openlife:recorded', onRecorded)
    return () => window.removeEventListener('openlife:recorded', onRecorded)
  }, [onOpenRecorded])

  // Live meter while recording.
  useEffect(() => {
    if (snap.state !== 'recording') { setMeter(0); return }
    recorder.level(setMeter)
  }, [snap.state])

  // Draw the level as a small bar row on the canvas.
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return
    const { width, height } = el
    ctx.clearRect(0, 0, width, height)
    const bars = 48
    for (let i = 0; i < bars; i++) {
      const v = snap.state === 'idle' ? 0.04 : Math.max(0.04, meter * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.7))))
      const h = v * height * 0.9
      ctx.fillStyle = snap.state === 'paused' ? 'var(--faint)' : 'var(--accent)'
      const x = (i / bars) * width
      ctx.fillRect(x + 1, (height - h) / 2, width / bars - 2, h)
    }
  }, [meter, snap.state])

  const busy = snap.state === 'recording' || snap.state === 'paused'

  return (
    <>
      <div className="page-intro"><span className="kicker">ЗАПИСЬ</span>
        <h1>Записать разговор<span className="dot">.</span></h1>
        <p className="muted">Микрофон браузера. Пауза не теряет звук, а важные моменты можно отметить на лету.</p></div>

      <div className="recorder-card">
        {snap.state === 'idle' && (
          <>
            <div className="recorder-state">
              <div>
                <p className="muted" style={{ textAlign: 'center' }}>{devices.length ? 'Готово к записи' : 'Запросим доступ к микрофону'}</p>
              </div>
            </div>
            <canvas ref={canvas} className="rec-wave" width={640} height={72} />
            <div className="device-row">
              <Icon name="mic" size={18} />
              <select aria-label="Микрофон" value={device} onChange={e => setDevice(e.target.value)} style={{ maxWidth: '20rem' }}>
                <option value="">Микрофон по умолчанию</option>
                {devices.filter(d => d.kind === 'audioinput').map(d => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || `Устройство ${d.deviceId.slice(0, 6)}`}</option>
                ))}
              </select>
              <button className="solid" onClick={() => void recorder.start(device || undefined)}>
                <Icon name="mic" size={18} /> Начать запись
              </button>
            </div>
          </>
        )}

        {(snap.state === 'recording' || snap.state === 'paused') && (
          <>
            <div className="recorder-state">
              <span className={'rec-dot' + (snap.state === 'paused' ? ' paused' : '')} aria-hidden="true" />
              <span className="rec-timer" role="status">{fmtClock(snap.seconds)}</span>
            </div>
            <canvas ref={canvas} className="rec-wave" width={640} height={72} />
            <div className="rec-controls">
              <button className="rec-btn primary" onClick={() => recorder.stop()} aria-label="Остановить и загрузить">
                <Icon name="stop" size={22} />
              </button>
              {snap.state === 'recording'
                ? <button className="rec-btn" onClick={() => recorder.pause()} aria-label="Пауза"><Icon name="pause" size={20} /></button>
                : <button className="rec-btn" onClick={() => recorder.resume()} aria-label="Продолжить"><Icon name="play" size={20} /></button>}
              <button className="ghost" onClick={() => { recorder.addMark(markLabel.trim()); setMarkLabel('') }} disabled={snap.state === 'paused'}>
                <Icon name="flag" size={16} /> Отметить момент
              </button>
            </div>
            <div className="device-row">
              <label style={{ flex: 1, display: 'grid', gap: '.3rem' }} className="muted">
                Подпись к отметке (необязательно)
                <input value={markLabel} onChange={e => setMarkLabel(e.target.value)} maxLength={120} placeholder="например: договорились о сроках" />
              </label>
            </div>
            {snap.marks.length > 0 && (
              <div className="marks-list" aria-label="Отметки">
                {snap.marks.map((m, i) => (
                  <p key={i} className="mark-row"><time>{fmtClock(m.at)}</time>{m.label || 'Важный момент'}</p>
                ))}
              </div>
            )}
            <p className="muted" style={{ fontSize: '.8rem' }}>
              После остановки запись сразу уходит в обработку. Сети нет? Она сохранится в браузере и загрузится позже.
            </p>
          </>
        )}

        {snap.state === 'uploading' && (
          <div className="recorder-state" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '1rem' }}>
            <p role="status" style={{ textAlign: 'center' }}>{snap.progress !== null && snap.progress !== undefined ? `Передача · ${snap.progress}%` : 'Собираем файл…'}</p>
            {snap.progress !== null && snap.progress !== undefined && <progress value={snap.progress} max={100} />}
            {snap.uncertain && <p className="muted" style={{ textAlign: 'center' }}>Связь прервалась. Файл сохранён локально.</p>}
          </div>
        )}

        {snap.error && <p role="alert" className="error" style={{ textAlign: 'center' }}>{snap.error}</p>}

        {snap.pendingSize > 0 && !busy && snap.state !== 'uploading' && (
          <div className="recorder-state" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '.6rem' }}>
            <p className="muted" style={{ textAlign: 'center' }}>
              В локальном хранилище запись {fmtBytes(snap.pendingSize)}, ждущая загрузки
              {snap.uncertain ? ' (связь была прервана)' : ''}.
            </p>
            <div className="rec-controls">
              <button className="solid" onClick={() => void recorder.retryPending()}>Загрузить сохранённое</button>
              <button onClick={() => void recorder.discardPending()}>Удалить</button>
            </div>
          </div>
        )}
      </div>

      <div className="line-actions" style={{ justifyContent: 'center', marginTop: '1rem' }}>
        <button className="ghost" onClick={() => navigate('/app/conversations')}>К моим разговорам</button>
      </div>
    </>
  )
}
