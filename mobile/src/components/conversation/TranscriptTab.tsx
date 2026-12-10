// TranscriptTab (web features/detail.tsx TranscriptTab, spec §3 C) —
// плеер + волна (peaks) + синхронная расшифровка + отметки + спикеры.
//
// Мобильные эквиваленты web-механик:
// <audio> + blob → expo-audio useAudioPlayer с Bearer-заголовками
// (GET /api/v2/media/{id}/audio стримится напрямую — CORS не нужен);
// canvas-волна → react-native-svg Rect-бары (тот же алгоритм отрисовки:
// played/rest, mark ticks, playhead); scrollIntoView → FlatList.scrollToIndex.

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  FlatList,
  Pressable,
  TextInput,
  View,
  type NativeSyntheticEvent,
} from 'react-native'
import { useAudioPlayer, useAudioPlayerStatus, type AudioSource } from 'expo-audio'
import { Svg, Rect } from 'react-native-svg'
import { API_URL } from '../../config/env'
import { getToken } from '../../services/auth/auth'
import { v1, v2 } from '../../services/api/client'
import { Icon } from '../ui/Icon'
import { Button, OLText } from '../ui/primitives'
import { fmtClock } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

interface Segment {
  id: string
  start: number
  end: number
  text: string
  speaker: string | null
}

export interface MarkRow {
  id: string
  start: number
  end: number
  label: string | null
}

export interface SpeakerRow {
  label: string
  display_name: string | null
}

const BAR_COUNT = 96

interface TranscriptTabProps {
  initialSeek?: number
  recording: string
  speakers: SpeakerRow[]
  onSpeakersChanged: () => void
  marks: MarkRow[]
  onMarks: (m: MarkRow[]) => void
}

export function TranscriptTab({ recording, speakers, onSpeakersChanged, marks, onMarks,initialSeek }: TranscriptTabProps) {
  const { c } = useTheme()
  const token = getToken() ?? ''
  const audioUri = `${API_URL}/api/v2/media/${recording}/audio`
  const source: AudioSource = useMemo(
    () => ({ uri: audioUri, headers: { Authorization: `Bearer ${token}` } }),
    [audioUri, token],
  )
  const player = useAudioPlayer(source, { updateInterval: 250 })
  const status = useAudioPlayerStatus(player)
  const sought = useRef(false)
  useEffect(()=>{
    if(!sought.current && initialSeek && Number.isFinite(initialSeek) && initialSeek>0 && status.isLoaded && status.duration>0){
      sought.current=true
      void player.seekTo(Math.min(initialSeek,status.duration)).catch(()=>{})
    }
  },[player,status.isLoaded,status.duration,initialSeek])

  const [segments, setSegments] = useState<Segment[] | undefined>()
  const [failed, setFailed] = useState(false)
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [err, setErr] = useState('')
  const [audioErr, setAudioErr] = useState('')
  const [speed, setSpeed] = useState(1)
  const [markLabel, setMarkLabel] = useState('')
  const [renamingSpeaker, setRenamingSpeaker] = useState('')
  const [newName, setNewName] = useState('')
  const [waveW, setWaveW] = useState(0)

  const current = status.currentTime ?? 0
  const duration = status.duration ?? 0
  const playing = status.playing

  const listRef = useRef<FlatList<Segment>>(null)

  useEffect(() => {
    const c1 = new AbortController()
    void v1<{ segments: Segment[] }>(`/recordings/${recording}/transcript`, { signal: c1.signal })
      .then(d => { if (!c1.signal.aborted) { setFailed(false); setSegments(d.segments) } })
      .catch(() => {
        if (!c1.signal.aborted) setFailed(true)
      })
    void v2<number[]>(`/media/${recording}/peaks`, { signal: c1.signal })
      .then(p => {
        if (!c1.signal.aborted && Array.isArray(p)) setPeaks(p)
      })
      .catch(() => {})
    return () => c1.abort()
  }, [recording])

  // Availability probe: the player just fails to load when the media is gone.
  useEffect(() => {
    const t = setTimeout(() => {
      setAudioErr(!player.isLoaded && !status.isBuffering ? 'Аудио недоступно.' : '')
    }, 4000)
    return () => clearTimeout(t)
  }, [recording, player, status.isBuffering])

  // Synced line: the last segment whose start is at or before the playhead.
  const synced = useMemo(() => {
    if (!segments || segments.length === 0) return 0
    let lo = 0
    let hi = segments.length - 1
    let found = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (segments[mid].start <= current) {
        found = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return found
  }, [current, segments])

  // Auto-scroll the current line into view (web: scrollIntoView nearest).
  useEffect(() => {
    if (!playing || !segments?.length) return
    listRef.current?.scrollToIndex({ index: synced, viewPosition: 0.5, animated: false })
  }, [synced, playing, segments])

  function seekTo(time: number) {
    if (!Number.isFinite(time)) return
    void player.seekTo(Math.max(0, Math.min(time, duration || time)))
  }

  async function addMark() {
    try {
      const res = await v2<{ id: string }>(`/conversations/${recording}/marks`, {
        method: 'POST',
        body: {
          start: current,
          end: Math.min(current + 5, duration || current + 5),
          label: markLabel.trim() || null,
        },
      })
      const row: MarkRow = { id: res.id, start: current, end: current + 5, label: markLabel.trim() || null }
      onMarks([...marks, row].sort((x, y) => x.start - y.start))
      setMarkLabel('')
    } catch {
      setErr('Отметка не сохранена.')
    }
  }

  const speakerName = (label: string | null) => {
    if (!label) return '—'
    const s = speakers.find(x => x.label === label)
    return s?.display_name || s?.label || label
  }

  async function saveSpeakerName(label: string) {
    try {
      await v2(`/conversations/${recording}/speakers/${encodeURIComponent(label)}`, {
        method: 'PATCH',
        body: { display_name: newName.trim() || null },
      })
      setRenamingSpeaker('')
      onSpeakersChanged()
    } catch {
      setErr('Имя спикера не сохранено.')
    }
  }

  function toggleSpeed(v: number) {
    player.setPlaybackRate(v)
    setSpeed(v)
  }

  // Waveform: real peaks, played/rest split, mark ticks, playhead (spec §20).
  const played = duration ? current / duration : 0
  const bars = useMemo(() => {
    const out: Array<{ v: number; x: number }> = []
    for (let i = 0; i < BAR_COUNT; i++) {
      const v = peaks ? peaks[Math.floor((i / BAR_COUNT) * peaks.length)] : 0.25
      out.push({ v, x: (i / BAR_COUNT) * waveW })
    }
    return out
  }, [peaks, waveW])
  const waveH = 52
  const barW = waveW > 0 ? Math.max(1, waveW / BAR_COUNT - 2) : 1

  function onWavePress(e: NativeSyntheticEvent<{ locationX: number }>) {
    if (waveW <= 0 || duration <= 0) return
    const t = (e.nativeEvent.locationX / waveW) * duration
    seekTo(t)
  }

  const playerHeader = (
    <View style={{ gap: 10 }}>
      <View
        style={{
          backgroundColor: c.surface,
          borderColor: c.borderSubtle,
          borderWidth: 1,
          borderRadius: 16,
          padding: 12,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? 'Пауза' : 'Слушать'}
            onPress={() => {
              if (playing) player.pause()
              else player.play()
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: c.ink,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Icon name={playing ? 'pause' : 'play'} size={20} color={c.invertedInk} />
          </Pressable>
          <OLText variant="metaMono" color={c.muted}>
            {fmtClock(current)} / {fmtClock(duration)}
          </OLText>
        </View>

        {audioErr ? (
          <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
            {audioErr}
          </OLText>
        ) : null}

        <View onLayout={e => setWaveW(e.nativeEvent.layout.width)}>
          {waveW > 0 ? (
            <Pressable onPress={onWavePress} accessibilityLabel="Перемотать" style={{ height: waveH }}>
              <Svg width={waveW} height={waveH}>
                {bars.map((b, i) => {
                  const h = Math.max(2, b.v * waveH * 0.92)
                  return (
                    <Rect
                      key={i}
                      x={b.x + 1}
                      y={(waveH - h) / 2}
                      width={barW}
                      height={h}
                      fill={i / BAR_COUNT <= played ? c.accent : c.fillHover}
                    />
                  )
                })}
                {duration > 0 &&
                  marks.map(m => (
                    <Rect
                      key={m.id}
                      x={Math.round((m.start / duration) * waveW)}
                      y={0}
                      width={1}
                      height={waveH}
                      fill={c.ink}
                      fillOpacity={0.55}
                    />
                  ))}
                {current > 0 && current < duration ? (
                  <Rect x={Math.round(played * waveW) + 0.5} y={0} width={1} height={waveH} fill={c.ink} />
                ) : null}
              </Svg>
            </Pressable>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {([1, 1.5, 2] as const).map(v => (
            <Pressable
              key={v}
              accessibilityRole="button"
              accessibilityState={{ selected: speed === v }}
              accessibilityLabel={`Скорость ${v}×`}
              onPress={() => toggleSpeed(v)}
              style={({ pressed }) => ({
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 8,
                backgroundColor: speed === v ? c.fill : 'transparent',
                borderWidth: 1,
                borderColor: c.borderSubtle,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <OLText variant="metaMono" color={speed === v ? c.ink : c.muted}>
                {v}×
              </OLText>
            </Pressable>
          ))}
          <View style={{ flex: 1 }} />
          {marks.slice(0, 4).map(m => (
            <Pressable
              key={m.id}
              accessibilityRole="button"
              accessibilityLabel={`Момент ${fmtClock(m.start)}`}
              hitSlop={6}
              onPress={() => seekTo(m.start)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 3, opacity: pressed ? 0.6 : 1 })}
            >
              <Icon name="flag" size={12} color={c.muted} />
              <OLText variant="metaMono" color={c.muted}>
                {fmtClock(m.start)}
              </OLText>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={markLabel}
          onChangeText={setMarkLabel}
          maxLength={120}
          placeholder="Подпись к моменту (необязательно)"
          placeholderTextColor={c.faint}
          accessibilityLabel="Подпись к моменту"
          style={{
            flex: 1,
            minHeight: 40,
            paddingHorizontal: 12,
            borderRadius: 12,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.borderSubtle,
            color: c.ink,
            fontSize: 15,
          }}
        />
        <Button
          disabled={current === 0 && duration === 0}
          onPress={() => void addMark()}
          accessibilityLabel={current > 0 ? `Отметить ${fmtClock(current)}` : 'Отметить'}
        >
          <Icon name="flag" size={15} color={c.invertedInk} />
          Отметить{current > 0 ? ` ${fmtClock(current)}` : ''}
        </Button>
      </View>

      {err ? (
        <OLText variant="body" color={c.danger} accessibilityLiveRegion="polite">
          {err}
        </OLText>
      ) : null}
    </View>
  )

  const speakersFooter: React.ReactElement | undefined =
    speakers.length > 0 ? (
      <View style={{ backgroundColor: c.surface, borderColor: c.borderSubtle, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10, marginTop: 12 }}>
        <OLText variant="subStrong" color={c.ink}>
          Спикеры · {speakers.length}
        </OLText>
        {speakers.map(s => (
          <View key={s.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <OLText variant="sub" color={c.ink} style={{ flex: 1 }}>
              {s.display_name || s.label}
            </OLText>
            {renamingSpeaker === s.label ? (
              <>
                <TextInput
                  value={newName}
                  onChangeText={setNewName}
                  maxLength={80}
                  autoFocus
                  accessibilityLabel={`Имя для ${s.label}`}
                  placeholder={s.label}
                  placeholderTextColor={c.faint}
                  style={{
                    width: 130,
                    minHeight: 36,
                    paddingHorizontal: 10,
                    borderRadius: 10,
                    backgroundColor: c.bg,
                    borderWidth: 1,
                    borderColor: c.border,
                    color: c.ink,
                    fontSize: 14,
                  }}
                />
                <Button variant="secondary" onPress={() => void saveSpeakerName(s.label)}>
                  Сохранить
                </Button>
                <Button variant="ghost" onPress={() => setRenamingSpeaker('')}>
                  Отмена
                </Button>
              </>
            ) : (
              <Button variant="ghost" onPress={() => { setRenamingSpeaker(s.label); setNewName(s.display_name ?? '') }}>
                Переименовать
              </Button>
            )}
          </View>
        ))}
      </View>
    ) : undefined

  return (
    <FlatList
      ref={listRef}
      data={segments ?? []}
      keyExtractor={s => s.id}
      renderItem={({ item, index }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${fmtClock(item.start)} ${speakerName(item.speaker)} ${item.text}`}
          onPress={() => seekTo(item.start)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            gap: 8,
            paddingVertical: 8,
            paddingHorizontal: 10,
            borderRadius: 10,
            backgroundColor: index === synced && playing ? c.fill : 'transparent',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <OLText variant="metaMono" color={c.faint} style={{ width: 40 }}>
            {fmtClock(item.start)}
          </OLText>
          <OLText variant="caption" color={c.muted} style={{ width: 88 }} numberOfLines={1}>
            {speakerName(item.speaker)}
          </OLText>
          <OLText variant="sub" color={c.ink} style={{ flex: 1 }}>
            {item.text}
          </OLText>
        </Pressable>
      )}
      ListHeaderComponent={playerHeader}
      ListFooterComponent={speakersFooter}
      contentContainerStyle={{ paddingVertical: 4, paddingBottom: 24 }}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={
        failed ? (
          <OLText variant="body" color={c.danger} style={{ padding: 16 }} accessibilityLiveRegion="polite">
            Не удалось получить текст.
          </OLText>
        ) : segments === undefined ? (
          <OLText variant="body" color={c.muted} style={{ padding: 16 }} accessibilityLiveRegion="polite">
            Загрузка расшифровки…
          </OLText>
        ) : (
          <OLText variant="body" color={c.muted} style={{ padding: 16 }}>
            Речь не обнаружена.
          </OLText>
        )
      }
    />
  )
}
