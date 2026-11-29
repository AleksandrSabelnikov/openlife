import { useCallback, useEffect, useRef, useState } from 'react'
import { fmtBytes, json, request, uploadRecording, v2, type Privacy, type Recording, type RecordingLimits } from '../api'
import { describe, makeId, useActivity, type Activity } from '../activity'
import { navigate } from '../router'
import { Icon } from '../icons'
import { Minutes } from '../minutes'

type Gpu = { available: boolean; enabled: boolean; scope: string | null; host: string | null; model: string | null }
type Pick = { file: File; key: string }
type Uploaded = Recording & { reused?: boolean }

const errors: Record<string, string> = {
  invalid_credentials: 'Проверьте почту и пароль.',
  registration_conflict: 'Этот адрес уже зарегистрирован.',
  registration_disabled: 'Регистрация закрыта.',
  audio_too_large: 'Файл превышает допустимый размер.',
  processing_consent_required: 'Разрешите обработку аудио перед отправкой.',
  audio_too_long: 'Запись длиннее допустимого. Разделите её на части.',
  invalid_audio: 'Не удалось прочитать аудио. Проверьте формат файла.',
}

export function UploadPage({ token, onLogout }: { token: string; onLogout: () => void }) {
  void onLogout
  const [pick, setPick] = useState<Pick>()
  const [privacy, setPrivacy] = useState<Privacy>()
  const [limits, setLimits] = useState<RecordingLimits>()
  const [id, select] = useState<string>()
  const [progress, setProgress] = useState<number>()
  const [drag, setDrag] = useState(false)
  const [err, fail] = useState('')
  const [notice, inform] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [revision, refresh] = useState(0)
  const [reuse, setReuse] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  const inflight = useRef<AbortController | null>(null)
  const activity = useActivity(id, token, Boolean(token && id))
  const a = activity.snapshot

  const selectFile = (file?: File) => {
    if (!file || inflight.current) return
    setPick({ file, key: makeId() }); select(undefined); fail(''); inform(''); setUncertain(false)
  }

  useEffect(() => {
    if (!token) return
    const c = new AbortController()
    void request<Privacy>('/settings/privacy', token, { signal: c.signal })
      .then(p => { if (!c.signal.aborted) setPrivacy(p) })
      .catch(() => {})
    void request<RecordingLimits>('/recordings/limits', token, { signal: c.signal })
      .then(l => { if (!c.signal.aborted) setLimits(l) })
      .catch(() => {})
    return () => c.abort()
  }, [token, revision, a?.record.status])

  useEffect(() => () => inflight.current?.abort(), [])

  const received = useCallback((record: Uploaded, shared = false) => {
    select(record.id); setPick(undefined); setUncertain(false)
    inform(shared ? 'Этот файл уже обработан. Открыт сохранённый протокол.' : '')
  }, [])

  // Reconcile after a lost response: the server-side idempotency key makes a
  // re-send safe; we only ask the activity endpoint what actually happened.
  useEffect(() => {
    if (!uncertain || !pick || !token) return
    const c = new AbortController()
    async function reconcile() {
      if (!pick || c.signal.aborted) return
      try {
        const s = await v2<Activity>(token, '/activity/receipt', { method: 'POST', headers: { 'Idempotency-Key': pick.key }, signal: c.signal })
        if (!c.signal.aborted && !['uploading', 'upload_failed'].includes(s.record.status)) received(s.record)
      } catch { /* retry reuses the original key */ }
    }
    void reconcile()
    window.addEventListener('online', reconcile)
    const timer = window.setInterval(reconcile, 6000)
    return () => { c.abort(); window.clearInterval(timer); window.removeEventListener('online', reconcile) }
  }, [token, pick, uncertain, received])

  const tooLarge = Boolean(pick && limits && pick.file.size > limits.max_upload_bytes)

  async function send() {
    if (!pick || inflight.current || !pick.file.size || tooLarge) return
    if (!token || !privacy?.accepted) return
    const c = new AbortController(); inflight.current = c; fail(''); inform(''); setProgress(0); setUncertain(false)
    try {
      const r = await uploadRecording(token, pick.file, pick.key, c.signal, setProgress, reuse)
      received(r, r.reused)
    } catch (e) {
      if (c.signal.aborted || (e instanceof Error && (e.message === 'network' || /^HTTP 5/.test(e.message)))) setUncertain(true)
      else fail(errors[e instanceof Error ? e.message : ''] ?? 'Файл не принят. Проверьте формат и попробуйте ещё раз.')
    } finally { inflight.current = null; setProgress(undefined) }
  }

  const ready = a?.record.status === 'ready'
  const transferring = progress !== undefined

  return (
    <>
      <div className="page-intro"><span className="kicker">ЗАГРУЗКА</span>
        <h1>Загрузите запись<span className="dot">.</span></h1>
        <p className="muted">Из аудио — в расшифровку, протокол, решения и поручения.</p></div>
      <section aria-label="Загрузка аудио" className={'file-area' + (drag ? ' drag-over' : '')}
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false) }}
        onDrop={e => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length === 1) selectFile(e.dataTransfer.files[0]); else fail('Выберите один аудиофайл.') }}>
        <input hidden ref={input} type="file" aria-label="Аудиофайл" accept="audio/*,.webm,.m4a,.flac"
          onChange={e => { selectFile(e.target.files?.[0]); e.target.value = '' }} />
        {!pick ? (
          <>
            <div className="upload-glyph" aria-hidden="true"><Icon name="upload" size={30} /></div>
            <button className="solid file-button" onClick={() => input.current?.click()}>Выбрать аудиофайл</button>
            <p className="muted">{drag ? 'Отпустите файл здесь' : 'или перетащите его сюда'}</p>
          </>
        ) : (
          <>
            <span className="kicker">ВЫБРАННЫЙ ФАЙЛ</span>
            <strong className="filename">{pick.file.name}</strong>
            <small className="muted">{fmtBytes(pick.file.size)}</small>
            {!transferring && <ProcessingPrefs token={token} privacy={privacy} accepted={setPrivacy} />}
            {!transferring && <div className="line-actions">
              <button className="solid" onClick={() => void send()} disabled={tooLarge || !pick.file.size || !privacy?.accepted}>
                {uncertain ? 'Повторить передачу' : 'Загрузить'}
              </button>
              <button onClick={() => input.current?.click()}>Заменить</button></div>}
            {!transferring && <details className="reuse-pref"><summary>Повторная загрузка</summary>
              <label><input type="checkbox" checked={reuse} onChange={e => setReuse(e.target.checked)} /> Использовать мой готовый протокол для идентичного файла</label></details>}
            {transferring && <div className="transfer"><progress value={progress} max={100} />
              <p role="status">{progress === 100 ? 'Файл передан. Ждём подтверждения.' : `Передача · ${progress}%`}</p>
              <button onClick={() => inflight.current?.abort()}>Прервать передачу</button></div>}
          </>
        )}
      </section>
      <p className="formats">WAV, MP3, M4A, FLAC, OGG, WebM{limits ? ` · до ${fmtBytes(limits.max_upload_bytes)} и ${Math.floor(limits.max_audio_seconds / 60)} мин` : ''}</p>
      {(err || tooLarge || (pick && !pick.file.size)) && <p className="error" role="alert">
        {tooLarge ? 'Файл превышает допустимый размер.' : pick && !pick.file.size ? 'Файл пустой.' : err}
        {err && <button onClick={() => { fail(''); refresh(n => n + 1) }}>Обновить</button>}
      </p>}
      {uncertain && <p role="status" className="muted">Подтверждения нет. Сверяем приём файла; повторная передача использует тот же ключ.</p>}
      {notice && <p role="status" className="muted">{notice}</p>}
      {id && <JobPanel token={token} id={id} activity={activity} ready={ready}
        onOpen={() => navigate(`/app/conversations/${id}`)} onCollapse={() => select(undefined)} />}
    </>
  )
}

function ProcessingPrefs({ token, privacy, accepted }: { token: string; privacy?: Privacy; accepted: (v: Privacy) => void }) {
  const [gpu, setGpu] = useState<Gpu>()
  const [err, setErr] = useState(''), [busy, lock] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    void v2<Gpu>(token, '/asr/config', { signal: c.signal }).then(g => { if (!c.signal.aborted) setGpu(g) }).catch(() => {})
    return () => c.abort()
  }, [token])
  async function consent() {
    if (!privacy || busy) return
    lock(true); setErr('')
    try { accepted(await request<Privacy>('/settings/consent', token, json('PUT', { accepted: true, policy_version: privacy.policy_version }))) }
    catch { setErr('Согласие не сохранено. Попробуйте ещё раз.') } finally { lock(false) }
  }
  async function toggleGpu() {
    if (!gpu?.scope || busy) return
    setErr(''); lock(true)
    try { setGpu(await v2<Gpu>(token, '/asr/consent', json('PUT', { accepted: !gpu.enabled, scope: gpu.scope }))) }
    catch { setErr('Не удалось изменить режим распознавания.') } finally { lock(false) }
  }
  return (
    <div className="processing-prefs">
      {!privacy?.accepted && <div>
        <p className="muted">Для расшифровки OpenLife сохранит аудио и обработает речь. Срок хранения: {privacy?.retention_days ?? '…'} дн.</p>
        <button type="button" disabled={!privacy || busy} onClick={() => void consent()}>Разрешить обработку</button>
      </div>}
      {privacy?.accepted && gpu?.available && <details><summary>Распознавание: {gpu.enabled ? 'GPU' : 'локально'}</summary>
        <p className="muted">Быстрый режим отправляет нормализованную запись на сервер {gpu.host} в частной сети.</p>
        <button disabled={busy} onClick={() => void toggleGpu()}>{gpu.enabled ? 'Вернуть локальную обработку' : 'Разрешить GPU'}</button></details>}
      {err && <p role="alert" className="error">{err}</p>}
    </div>
  )
}

function JobPanel({ token, id, activity, ready, onOpen, onCollapse }: {
  token: string; id: string; ready: boolean
  activity: ReturnType<typeof useActivity>; onOpen: () => void; onCollapse: () => void
}) {
  const a = activity.snapshot
  void token
  return (
    <section className="job" aria-label="Обработка записи">
      <div className="job-head"><div><span className="kicker">{ready ? 'РЕЗУЛЬТАТ' : 'ОБРАБОТКА'}</span>
        <h2>Запись</h2></div>
        {ready && <button className="solid" onClick={onOpen}>Открыть карточку разговора</button>}
        <button onClick={onCollapse}>Свернуть</button></div>
      <p role="status">{describe(a)}{activity.connection === 'offline' || activity.connection === 'reconnecting' ? ' · связи нет, показан последний статус' : ''}</p>
      {a?.record.error_code && <p className="error">{errors[a.record.error_code] ?? 'Обработка не завершена.'}</p>}
      {a?.record.status === 'queued' && <button disabled={Boolean(activity.pending || a.cancel_requested)} onClick={() => void activity.act('cancel')}>Остановить обработку</button>}
      {['failed', 'cancelled'].includes(a?.record.status ?? '') && <button disabled={Boolean(activity.pending)} onClick={() => void activity.act('retry')}>Повторить обработку</button>}
      {activity.notice && <p role="status" className="muted">{activity.notice}</p>}
      {ready && <><Minutes recording={id} token={token} />
        <TranscriptFold id={id} token={token} /></>}
    </section>
  )
}

function TranscriptFold({ id, token }: { id: string; token: string }) {
  const [open, setOpen] = useState(false)
  const [segments, setSegments] = useState<{ id: string; start: number; text: string }[]>(), [failed, fail] = useState(false)
  useEffect(() => {
    if (!open) return
    const c = new AbortController()
    fail(false)
    void request<{ segments: { id: string; start: number; text: string }[] }>(`/recordings/${id}/transcript`, token, { signal: c.signal })
      .then(d => { if (!c.signal.aborted) setSegments(d.segments) })
      .catch(() => { if (!c.signal.aborted) fail(true) })
    return () => c.abort()
  }, [id, open])
  return (
    <details className="transcript-fold" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>Расшифровка</summary>
      {failed ? <p role="alert" className="error">Не удалось получить текст. Закройте и откройте расшифровку ещё раз.</p>
        : !segments ? <p className="muted">Загрузка…</p>
        : segments.length ? segments.map(s => <p key={s.id}><time>{Math.floor(s.start / 60)}:{String(Math.floor(s.start % 60)).padStart(2, '0')}</time> {s.text}</p>)
        : <p className="muted">Речь не обнаружена.</p>}
    </details>
  )
}
