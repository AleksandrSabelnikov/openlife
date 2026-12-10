// Диалоги (web features/ai.tsx, spec §8 — дословно).
//
// PageIntro «ДИАЛОГИ» + DotField-орб ассистента (web ParticleOrb 64) →
// consent-gate → composer (Вопрос / Режим / Где искать / Спросить) →
// progress стадий → turn (claims с источниками и «Копировать») →
// AgentSection → история вопросов.
//
// Мобильные эквиваленты: web select → Segmented (режим) и BottomSheet
// (область поиска); Ctrl+Enter — недоступен (подпись-хинт не выводится);
// navigator.clipboard → expo-clipboard.

import React, { useEffect, useRef, useState } from 'react'
import { Keyboard, Pressable, ScrollView, TextInput, View } from 'react-native'
import { KeyboardScreen, formScroll } from '../../../components/ui/KeyboardScreen'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import { openSse, v2 } from '../../../services/api/client'
import type {
  AgentEvent,
  ChatClaim,
  ChatConfig,
  ChatResult,
  ChatTurn,
  ConversationRow,
} from '../../../services/api/types'
import { DotField } from '../../../components/voice/DotField'
import type { OrbState } from '../../../components/voice/dotSim'
import { Icon } from '../../../components/ui/Icon'
import { Button, EmptyState, OLText, PageIntro } from '../../../components/ui/primitives'
import { BottomSheet, Segmented } from '../../../components/ui/controls'
import { fmtClock, fmtStamp } from '../../../utils/format'
import { useTheme } from '../../../theme/ThemeProvider'

type StageInfo = { phase: string; sources_count: number | null }
type ChatMode = 'extractive' | 'llm'

// The backend avatar contract speaks uppercase states (spec §8 D.2). Unknown
// values must not be invented visually.
const AVATAR_TO_ORB: Record<string, OrbState> = {
  IDLE: 'idle',
  LISTENING: 'listening',
  THINKING: 'thinking',
  SPEAKING: 'speaking',
  SLEEPING: 'idle',
  ERROR: 'error',
  DISCONNECTED: 'error',
}

function stageToOrb(phase: string): OrbState {
  return phase === 'retrieval' ? 'searching' : 'thinking'
}

function stageText(phase: string, m: ChatMode): string {
  switch (phase) {
    case 'retrieval':
      return 'Ищем цитаты в ваших записях'
    case 'composing':
      return m === 'llm' ? 'Модель формулирует выводы' : 'Собираем выдержки'
    case 'verifying':
      return 'Проверяем актуальность источников'
    default:
      return 'Обрабатываем запрос'
  }
}

function agentLine(ev: AgentEvent): string {
  const p = ev.payload
  switch (ev.type) {
    case 'agent.tool.started':
      return `Вызываю инструмент: ${String(p.tool)}`
    case 'agent.tool.completed':
      return p.error
        ? `Инструмент ${String(p.tool)}: ${String(p.error)}`
        : `Инструмент ${String(p.tool)}: результат получен`
    default:
      return ev.type
  }
}

// web failText, в терминах ApiError openSse (code = detail-строка).
function sseErrorText(e: { code: string; isNetwork: boolean }): string {
  if (e.code === 'llm_disabled') return 'Режим модели отключён на сервере.'
  if (e.isNetwork || e.code === 'stream_idle_timeout')
    return 'Не удалось получить ответ. Попробуйте ещё раз.'
  return e.code
}

function ClaimRow({ c }: { c: ChatClaim }) {
  const { c: t } = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <View style={{ gap: 4 }}>
      <OLText variant="body" color={t.ink}>
        {c.text}
      </OLText>
      <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setOpen(o => !o)}>
        <OLText variant="caption" color={t.faint}>
          Источник · {fmtClock(c.source.start)}–{fmtClock(c.source.end)}
        </OLText>
      </Pressable>
      {open ? (
        <OLText
          variant="caption"
          color={t.muted}
          style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: t.border }}
        >
          {c.source.quote}
        </OLText>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Копировать утверждение"
        hitSlop={6}
        onPress={() => void Clipboard.setStringAsync(c.text)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, alignSelf: 'flex-start' })}
      >
        <OLText variant="caption" color={t.muted}>
          Копировать
        </OLText>
      </Pressable>
    </View>
  )
}

function AgentSection() {
  const { c } = useTheme()
  const [instruction, setInstruction] = useState('')
  const [running, setRunning] = useState(false)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [err, setErr] = useState('')
  const abortRef = useRef<{ abort: () => void } | null>(null)
  const runAborted = useRef(false)
  const runFailed = useRef(false)

  function run() {
    const text = instruction.trim()
    if (text.length < 3 || text.length > 500 || running) return
    setRunning(true)
    setErr('')
    setEvents([])
    runAborted.current = false
    runFailed.current = false
    const handle = openSse({
      path: '/api/v2/agents/run',
      method: 'POST',
      body: { instruction: text },
      onEvent: (_event, data) => {
        try {
          const ev = JSON.parse(data) as AgentEvent
          if (ev.type) setEvents(prev => [...prev, ev])
        } catch {
          /* malformed frame */
        }
      },
      // web: очистка поля — только после полного успеха; abort — без error.
      onClose: () => {
        if (!runFailed.current && !runAborted.current) setInstruction('')
        setRunning(false)
        abortRef.current = null
      },
      onError: e => {
        runFailed.current = true
        if (!runAborted.current) setErr('Поручение не выполнено. Попробуйте ещё раз.')
        setRunning(false)
        abortRef.current = null
      },
    })
    abortRef.current = handle
  }

  const last = events[events.length - 1]
  const done = last?.type === 'agent.completed'
  const failed = last?.type === 'agent.failed'

  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderColor: c.borderSubtle,
        borderWidth: 1,
        borderRadius: 20,
        padding: 16,
        gap: 10,
      }}
    >
      <OLText variant="heading" color={c.ink}>
        Агент
      </OLText>
      <OLText variant="caption" color={c.muted}>
        Выполняет поручение по вашим данным: ищет разговоры, читает протоколы, предлагает задачи (вы подтверждаете).
      </OLText>
      <TextInput
        value={instruction}
        onChangeText={setInstruction}
        maxLength={500}
        multiline
        // web: minLength 3 — enforced in run() (RN TextInput has no minLength)
        placeholder="Например: найди, что мы обсуждали по релизу, и предложи задачу-напоминание"
        placeholderTextColor={c.faint}
        accessibilityLabel="Поручение агенту"
        style={{
          minHeight: 52,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: 12,
          backgroundColor: c.fill,
          borderWidth: 1,
          borderColor: c.borderSubtle,
          color: c.ink,
          fontSize: 15,
          textAlignVertical: 'top',
        }}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button disabled={running || instruction.trim().length < 3} onPress={run}>
          {running ? 'Работает…' : 'Запустить'}
        </Button>
        {running ? (
          <Button
            variant="ghost"
            onPress={() => {
              runAborted.current = true
              abortRef.current?.abort()
            }}
          >
            Остановить
          </Button>
        ) : null}
      </View>
      {err ? (
        <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
          {err}
        </OLText>
      ) : null}
      {events.length > 0 ? (
        <View style={{ gap: 6, marginTop: 4 }}>
          {events.map(ev => (
            <OLText key={ev.event_id} variant="caption" color={c.muted}>
              {agentLine(ev)}
            </OLText>
          ))}
          {done ? (
            <OLText variant="sub" color={c.success}>
              {String((last?.payload?.summary as string) ?? 'Готово.')}
            </OLText>
          ) : null}
          {failed ? (
            <OLText variant="sub" color={c.danger}>
              {String((last?.payload?.reason as string) ?? 'Не удалось выполнить.')}
            </OLText>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

// ---------- screen ----------

export default function ChatScreen() {
  const { c } = useTheme()
  const [cfg, setCfg] = useState<ChatConfig>()
  const [convs, setConvs] = useState<ConversationRow[]>([])
  const [history, setHistory] = useState<ChatTurn[]>([])
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<ChatMode>('extractive')
  const [scope, setScope] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const feed = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const [agentOpen, setAgentOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stages, setStages] = useState<StageInfo[]>([])
  const [turn, setTurn] = useState<{ q: string; res?: ChatResult } | null>(null)
  const [err, setErr] = useState('')
  const [orb, setOrb] = useState<OrbState>('idle')
  const [ver, setVer] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const chatAbort = useRef<{ abort: () => void } | null>(null)
  const chatAborted = useRef(false)
  const follow = useRef(true)
  useEffect(() => () => { chatAborted.current = true; chatAbort.current?.abort() }, [])

  // Transient success/error: the field settles back to the calm sphere.
  useEffect(() => {
    if (orb !== 'success' && orb !== 'error') return
    const t = setTimeout(() => setOrb('idle'), orb === 'success' ? 1600 : 2400)
    return () => clearTimeout(t)
  }, [orb])

  useEffect(() => {
    let alive = true
    void v2<ChatConfig>('/chat/config')
      .then(d => {
        if (alive) setCfg(d)
      })
      .catch(() => {
        if (alive) setErr('Не удалось открыть диалоги. Проверьте соединение.')
      })
    void v2<ConversationRow[]>('/conversations?limit=50')
      .then(d => {
        if (alive) setConvs(d)
      })
      .catch(() => {})
    void v2<ChatTurn[]>('/chat/history?limit=20')
      .then(d => {
        if (alive) setHistory(d)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [ver])

  async function consent() {
    if (!cfg?.external_consent_scope || busy) return
    setErr('')
    setBusy(true)
    try {
      const d = await v2<ChatConfig>('/chat/consent', {
        method: 'PUT',
        body: { accepted: true, scope: cfg.external_consent_scope },
      })
      setCfg(d)
    } catch {
      setErr('Согласие не сохранено. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  function ask() {
    const q = query.trim()
    if (!q || busy || !cfg?.allowed) return
    follow.current = true
    setBusy(true)
    setErr('')
    setStages([])
    setTurn({ q })
    setOrb('thinking')
    chatAborted.current = false
    let result: ChatResult | undefined
    const handle = openSse({
      path: '/api/v2/chat',
      method: 'POST',
      body: { query: q, mode, limit: 5, recording_id: scope || null },
      onEvent: (event, data) => {
        try {
          const parsed = JSON.parse(data)
          if (event === 'avatar') {
            const st = (parsed as { state?: string })?.state
            if (st && st in AVATAR_TO_ORB) setOrb(AVATAR_TO_ORB[st])
          } else if (event === 'stage' && typeof (parsed as StageInfo)?.phase === 'string') {
            const s = parsed as StageInfo
            setStages(prev => (prev.some(p => p.phase === s.phase) ? prev : [...prev, s]))
            setOrb(prev => (prev === 'error' ? prev : stageToOrb(s.phase)))
          } else if (event === 'answer') {
            result = parsed as ChatResult
            setTurn({ q, res: result })
            setOrb(result.kind === 'grounded' ? 'success' : 'idle')
          }
        } catch {
          /* malformed frame */
        }
      },
      // User-initiated abort arrives here without onError (openSse contract).
      onClose: () => {
        if (result) {
          const done = result
          setHistory(h =>
            [
              {
                id: `local-${Date.now()}`,
                question: q,
                kind: done.kind,
                mode,
                claims: done.claims,
                usage: null,
                created_at: new Date().toISOString(),
              },
              ...h,
            ].slice(0, 20),
          )
        }
        if (chatAborted.current) { setOrb('idle'); if (!result) setTurn(null) }
        setBusy(false)
        setStages([])
        chatAbort.current = null
      },
      onError: e => {
        // web failText: detail-строка (llm_disabled и пр.) или нейтральный текст.
        setErr(sseErrorText(e))
        setTurn(null)
        setOrb('error')
        setBusy(false)
        setStages([])
        chatAbort.current = null
      },
    })
    chatAbort.current = handle
  }

  const readyConvs = convs.filter(cv => cv.status === 'ready')

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <KeyboardScreen>
      <ScrollView ref={feed} {...formScroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 20 }}
        scrollEventThrottle={32} onScroll={({nativeEvent: e}) => { follow.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 64 }}
        onContentSizeChange={() => { if (turn && follow.current && !optionsOpen && !historyOpen) feed.current?.scrollToEnd({animated:false}) }}>
        <PageIntro kicker="" title="AI" />

        {/* The assistant's presence: driven by real avatar/stage/answer events. */}
        {busy ? <View style={{ alignItems: 'center', gap: 4 }}>
          <DotField width={96} height={96} state={orb} />
        </View> : null}

        {cfg && !cfg.allowed ? (
          <View style={{ gap: 8 }}>
            {cfg.provider === 'off' ? (
              <OLText variant="body" color={c.muted}>
                Диалоги отключены на сервере.
              </OLText>
            ) : null}
            {cfg.provider === 'external' ? (
              <>
                <OLText variant="body" color={c.muted}>
                  Для выводов используется внешняя модель. Она получает только найденные цитаты из ваших записей.
                </OLText>
                <Button loading={busy} onPress={() => void consent()}>
                  {busy ? 'Сохраняем…' : 'Разрешить диалоги'}
                </Button>
              </>
            ) : null}
            {(cfg.provider as string) === 'local' ? (
              <OLText variant="body" color={c.muted}>
                Сначала разрешите обработку записей.
              </OLText>
            ) : null}
          </View>
        ) : null}

        {cfg?.allowed && optionsOpen ? (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <OLText variant="meta" color={c.muted} style={{ marginBottom: 4 }}>
                  Режим
                </OLText>
                <Segmented
                  segments={[
                    { value: 'extractive', label: 'Только выдержки' },
                    { value: 'llm', label: 'Выводы модели' },
                  ]}
                  value={mode}
                  onChange={v => setMode(v as ChatMode)}
                />
              </View>
            </View>
            <View style={{ gap: 4 }}>
              <OLText variant="meta" color={c.muted}>
                Где искать
              </OLText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Область поиска"
                onPress={() => setScopeOpen(true)}
                style={({ pressed }) => ({
                  minHeight: 40,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  backgroundColor: c.surface,
                  borderWidth: 1,
                  borderColor: c.borderSubtle,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <OLText variant="sub" color={c.ink} numberOfLines={1}>
                  {scope ? (convs.find(cv => cv.id === scope)?.title ?? 'Выбран разговор') : 'Все разговоры'}
                </OLText>
                <Icon name="down" size={14} color={c.faint} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {busy && stages.length > 0 ? (
          <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
            <OLText variant="subStrong" color={c.ink}>
              Обрабатываем запрос
            </OLText>
            {stages.map((s, i) => (
              <View key={s.phase} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: i === stages.length - 1 ? c.ink : c.faint,
                  }}
                />
                <OLText variant="sub" color={i === stages.length - 1 ? c.ink : c.muted} style={{ flex: 1 }}>
                  {stageText(s.phase, mode)}
                </OLText>
                {typeof s.sources_count === 'number' && s.sources_count > 0 ? (
                  <OLText variant="caption" color={c.faint}>
                    найдено источников: {s.sources_count}
                  </OLText>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {!busy && !turn && history.length === 0 && cfg?.allowed ? (
          <EmptyState
            icon={<Icon name="chat" size={28} color={c.muted} />}
            title="Задайте первый вопрос"
            hint="Ответ строится по вашим записям — с цитатами и указанием источника для каждого утверждения."
          />
        ) : null}

        {turn ? (
          <View
            style={{
              backgroundColor: c.surface,
              borderColor: c.borderSubtle,
              borderWidth: 1,
              borderRadius: 16,
              padding: 14,
              gap: 10,
            }}
          >
            <OLText variant="subStrong" color={c.ink}>
              {turn.q}
            </OLText>
            {!turn.res ? (
              <OLText variant="body" color={c.muted} accessibilityLiveRegion="polite">
                Ищем по вашим записям…
              </OLText>
            ) : null}
            {turn.res && turn.res.kind === 'grounded' ? (
              turn.res.claims.length ? (
                turn.res.claims.map((cl, j) => <ClaimRow key={j} c={cl} />)
              ) : (
                <OLText variant="body" color={c.muted}>
                  Ответ построен по вашим записям, но без конкретных выдержек.
                </OLText>
              )
            ) : null}
            {turn.res && turn.res.kind === 'insufficient' ? (
              <OLText variant="body" color={c.muted}>
                По вашим записям не нашлось достоверных выдержек по этому вопросу.
              </OLText>
            ) : null}
            {turn.res && turn.res.kind !== 'grounded' && turn.res.kind !== 'insufficient' ? (
              <OLText variant="body" color={c.muted}>
                Диалоги сейчас недоступны. Попробуйте позже.
              </OLText>
            ) : null}
          </View>
        ) : null}

        <Button variant="ghost" accessibilityState={{ expanded: agentOpen }} onPress={() => setAgentOpen(v => !v)}>
          {agentOpen ? 'Свернуть агента' : 'Действия агента'}
        </Button>
        <View style={{ display: agentOpen ? 'flex' : 'none' }}><AgentSection /></View>

        {history.length > 0 ? (
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: historyOpen }}
              onPress={() => setHistoryOpen(o => !o)}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, flexDirection: 'row', gap: 6 })}
            >
              <OLText variant="subStrong" color={c.ink}>
                История вопросов
              </OLText>
              <OLText variant="meta" color={c.faint}>
                {history.length}
              </OLText>
              <Icon name="down" size={14} color={c.faint} style={{ transform: [{ rotate: historyOpen ? '180deg' : '0deg' }] }} />
            </Pressable>
            {historyOpen ? (
              <View style={{ gap: 4 }}>
                {history.map((h, i) => (
                  <Pressable
                    key={`${h.id}-${i}`}
                    accessibilityRole="button"
                    onPress={() => setQuery(h.question)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor: c.surface,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <OLText variant="caption" color={c.ink} numberOfLines={2} style={{ flex: 1 }}>
                      {h.question}
                    </OLText>
                    <OLText variant="meta" color={c.faint}>
                      {fmtStamp(h.created_at)}
                    </OLText>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      {err ? <View style={{ paddingHorizontal: 16 }}>
        <OLText color={c.danger} accessibilityLiveRegion="polite">{err}</OLText>
        {!cfg ? <Button variant="ghost" onPress={() => { setErr(''); setVer(v => v + 1) }}>Повторить</Button> : null}
      </View> : null}
      {cfg?.allowed && !scopeOpen ? (
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6, backgroundColor: c.bg2, borderTopColor: c.borderSubtle, borderTopWidth: 1 }}>
          <TextInput value={query} onChangeText={setQuery} multiline maxLength={500}
            accessibilityLabel="Вопрос" placeholder="Что найти в разговорах?" placeholderTextColor={c.faint}
            style={{ minHeight: 44, maxHeight: 100, padding: 12, borderRadius: 14, color: c.ink, fontSize: 16, backgroundColor: c.surface }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Button variant="ghost" accessibilityState={{ expanded: optionsOpen }} onPress={() => {
              Keyboard.dismiss()
              if (!optionsOpen) feed.current?.scrollTo({ y: 0, animated: true })
              setOptionsOpen(v => !v)
            }}>
              {optionsOpen ? 'Скрыть параметры' : 'Параметры'}
            </Button>
            {busy ? <Button variant="secondary" onPress={() => { chatAborted.current = true; chatAbort.current?.abort() }}>Завершить</Button>
              : <Button disabled={!query.trim()} onPress={() => { Keyboard.dismiss(); setOptionsOpen(false); ask() }}>Спросить</Button>}
          </View>
        </View>
      ) : null}
      </KeyboardScreen>

      <BottomSheet open={scopeOpen} onClose={() => setScopeOpen(false)} title="Где искать">
        <View style={{ gap: 4, paddingBottom: 24 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: scope === '' }}
            onPress={() => {
              setScope('')
              setScopeOpen(false)
            }}
            style={({ pressed }) => ({
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 12,
              backgroundColor: scope === '' ? c.fill : 'transparent',
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <OLText variant="sub" color={c.ink}>
              Все разговоры
            </OLText>
          </Pressable>
          {readyConvs.map(cv => (
            <Pressable
              key={cv.id}
              accessibilityRole="button"
              accessibilityState={{ selected: scope === cv.id }}
              onPress={() => {
                setScope(cv.id)
                setScopeOpen(false)
              }}
              style={({ pressed }) => ({
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: scope === cv.id ? c.fill : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="sub" color={c.ink} numberOfLines={1}>
                {cv.title}
              </OLText>
            </Pressable>
          ))}
        </View>
      </BottomSheet>
    </SafeAreaView>
  )
}
