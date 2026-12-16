import { Directory, File, Paths } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import { api, json, type Session } from './api'
import { pendingName } from './day'

export type Take = NonNullable<ReturnType<typeof pendingName>>

function folder(session: Session) {
  return new Directory(Paths.document, 'recordings', session.owner)
}

export function pending(session: Session) {
  const dir = folder(session)
  return dir.exists
    ? dir
        .list()
        .map((f) => pendingName(f.name))
        .filter((item): item is Take => !!item)
        .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
    : []
}

export function saveDraft(session: Session, uri: string, start: number) {
  const dir = folder(session)
  dir.create({ intermediates: true, idempotent: true })
  const file = new File(uri)
  if (!file.size) throw new Error('empty_recording')
  file.moveSync(new File(dir, `draft-${start}-${randomUUID()}.m4a`))
}

export function removeTake(session: Session, item: Take) {
  new File(folder(session), item.name).delete()
}

export function enqueue(session: Session, item: Take) {
  const dir = folder(session)
  new File(dir, item.name).moveSync(new File(dir, item.name.replace(/^draft-/, 'send-')))
}

export async function permissions(session: Session) {
  const [privacy, asr] = await Promise.all([
    api<{ accepted: boolean; policy_version: string }>(session, 'v1/settings/privacy'),
    api<{ available: boolean; enabled: boolean; host: string; scope: string }>(session, 'v2/asr/config'),
  ])
  return { privacy, asr }
}

export async function consent(session: Session, { privacy, asr }: Awaited<ReturnType<typeof permissions>>) {
  if (!privacy.accepted)
    await api(
      session,
      'v1/settings/consent',
      json('PUT', {
        accepted: true,
        policy_version: privacy.policy_version,
      }),
    )
  if (!asr.enabled) await api(session, 'v2/asr/consent', json('PUT', { accepted: true, scope: asr.scope }))
}

export async function upload(session: Session, item: Take, signal: AbortSignal) {
  if (!item.queued) throw new Error('draft')
  const { privacy, asr } = await permissions(session)
  if (!privacy.accepted || !asr.enabled) throw new Error('permission_required')
  const file = new File(folder(session), item.name)
  const result = await api<{ id: string; size_bytes: number }>(session, 'v1/recordings', {
    signal,
    method: 'POST',
    body: file,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Idempotency-Key': item.key,
      'X-Recorded-At': item.recordedAt,
    },
  })
  if (!result.id || result.size_bytes !== file.size) throw new Error('missing_receipt')
  file.delete()
}
