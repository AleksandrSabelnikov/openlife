// Minutes (web minutes.tsx, spec §4 — сервер-драйвенные секции).
//
// GET /api/v2/conversations/{recording}/minutes → Draft {title, note,
// sections: [{id, title, limited, items: [{text, quote, start, end,
// segment_id, status}]}]}. Секции и заголовки приходят от сервера —
// без хардкода названий ([РАЗН]). Действия: «Скачать DOCX» и «Обновить
// черновик». DOCX на mobile: fetch с Bearer → файл в Documents → системный
// share-sheet (эквивалент «Документ передан браузеру для скачивания.» —
// см. docs/mobile/WEB_MOBILE_PARITY.md).

import React, { useEffect, useState } from 'react'
import { Pressable, Share, View } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { API_URL } from '../../config/env'
import { getToken } from '../../services/auth/auth'
import { v2 } from '../../services/api/client'
import { Icon } from '../ui/Icon'
import { Button, OLText } from '../ui/primitives'
import { fmtClock } from '../../utils/format'
import { useTheme } from '../../theme/ThemeProvider'

interface Entry {
  text: string
  quote: string
  start: number
  end: number
  segment_id: string
  status: string | null
}

interface Draft {
  title: string
  note: string
  sections: Array<{ id: string; title: string; limited: boolean; items: Entry[] }>
}

export function MinutesTab({ recording }: { recording: string }) {
  const { c } = useTheme()
  const [doc, setDoc] = useState<Draft | undefined>()
  const [err, setErr] = useState('')
  const [ver, setVer] = useState(0)
  const [down, setDown] = useState(false)
  const [notice, setNotice] = useState('')
  const [openQuote, setOpenQuote] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void v2<Draft>(`/conversations/${recording}/minutes`)
      .then(d => {
        if (alive) { setDoc(d); setErr(''); setNotice('') }
      })
      .catch(() => {
        if (alive) setErr('Не удалось обновить черновик.')
      })
    return () => {
      alive = false
    }
  }, [recording, ver])

  async function downloadDocx() {
    if (down || !doc) return
    setDown(true)
    setNotice('')
    try {
      const token = getToken() ?? ''
      const res = await fetch(
        `${API_URL}/api/v2/conversations/${recording}/minutes.docx`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      const ct = res.headers.get('content-type') ?? ''
      if (!res.ok || !ct.includes('wordprocessingml')) throw new Error('bad_response')
      const buf = new Uint8Array(await res.arrayBuffer())
      const file = new File(Paths.document, `Протокол-${recording}.docx`)
      file.writeSync(buf)
      try {
        // iOS share sheet: a file:// URI is handed to the system as a document.
        await Share.share({ url: file.uri, title: 'Протокол встречи' })
      } catch {
        // Share sheet unavailable — the file itself is already in Documents.
      }
      setNotice('Документ передан в систему для скачивания.')
    } catch {
      setNotice('Не удалось скачать DOCX. Черновик остаётся доступен.')
    } finally {
      setDown(false)
    }
  }

  const withItems = (doc?.sections ?? []).filter(s => s.items.length > 0)

  return (
    <View accessibilityLabel="Черновик протокола" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <OLText variant="meta" color={c.faint} style={{ letterSpacing: 1.2 }}>
            ДОКУМЕНТ · ЧЕРНОВИК
          </OLText>
          <OLText variant="heading" color={c.ink}>
            Протокол встречи
          </OLText>
        </View>
        <Button variant="secondary" loading={down} disabled={!doc || down} onPress={() => void downloadDocx()}>
          <Icon name="download" size={16} color={c.ink} />
          {down ? 'Получаем файл…' : 'Скачать DOCX'}
        </Button>
      </View>

      {err ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
          <OLText variant="body" color={c.danger} style={{ flex: 1 }}>
            {err}
          </OLText>
          <Button variant="ghost" onPress={() => setVer(v => v + 1)}>
            Повторить
          </Button>
        </View>
      ) : null}

      {doc === undefined && !err ? (
        <OLText variant="body" color={c.muted} accessibilityLiveRegion="polite">
          Открываем протокол…
        </OLText>
      ) : null}

      {doc ? (
        <View style={{ gap: 14 }}>
          {doc.note ? (
            <OLText variant="body" color={c.muted}>
              {doc.note}
            </OLText>
          ) : null}
          {withItems.length === 0 ? (
            <OLText variant="body" color={c.faint}>
              В записи не найдено высказываний для протокола.
            </OLText>
          ) : null}
          {withItems.map((s, i) => (
            <View key={s.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <OLText variant="metaMono" color={c.faint}>
                  {String(i + 1).padStart(2, '0')}
                </OLText>
                <OLText variant="heading" color={c.ink} style={{ flex: 1 }}>
                  {s.title}
                </OLText>
              </View>
              <View style={{ gap: 8 }}>
                {s.items.map((item, j) => {
                  const qk = `${s.id}:${j}`
                  return (
                    <View key={j} style={{ gap: 4, paddingLeft: 26 }}>
                      <OLText variant="sub" color={c.ink}>
                        {item.status ? (
                          <OLText variant="subStrong" color={c.ink}>
                            {item.status}:{' '}
                          </OLText>
                        ) : null}
                        {item.text}
                      </OLText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Источник · ${fmtClock(item.start)}–${fmtClock(item.end)}`}
                        hitSlop={6}
                        onPress={() => setOpenQuote(openQuote === qk ? null : qk)}
                      >
                        <OLText variant="caption" color={c.faint}>
                          Источник · {fmtClock(item.start)}–{fmtClock(item.end)}
                        </OLText>
                      </Pressable>
                      {openQuote === qk ? (
                        <OLText
                          variant="caption"
                          color={c.muted}
                          style={{ paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: c.border }}
                        >
                          {item.quote}
                        </OLText>
                      ) : null}
                    </View>
                  )
                })}
                {s.limited ? (
                  <OLText variant="meta" color={c.faint} style={{ paddingLeft: 26 }}>
                    Приведена выборка. Полный текст — в расшифровке.
                  </OLText>
                ) : null}
              </View>
            </View>
          ))}
          <Button variant="ghost" onPress={() => setVer(v => v + 1)}>
            <Icon name="refresh" size={16} color={c.muted} />
            Обновить черновик
          </Button>
        </View>
      ) : null}

      {notice ? (
        <OLText variant="body" color={c.muted} accessibilityLiveRegion="polite">
          {notice}
        </OLText>
      ) : null}
    </View>
  )
}
