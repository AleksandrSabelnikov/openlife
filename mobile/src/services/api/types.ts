// Typed contracts for the OpenLife backend, ported from the backend audit
// (openlife/api.py, api_v2.py, api_product.py, schemas.py) and web/src/api.ts.
// Single source of truth for shapes used by mobile screens.

// ---------- auth & account ----------

export interface Token {
  access_token: string
  token_type: 'bearer'
}

export interface Profile {
  name: string | null
  email: string
  is_admin: boolean
  /** 0..4; >= 4 means onboarding completed. */
  onboarding: number
  email_verified: boolean
}

export interface Preferences {
  accepted: boolean
  policy_version: string
  retention_days: number
  external_embeddings: boolean
}

export interface SessionInfo {
  created_at: string
  user_agent: string | null
  expires_at: string
  current: boolean
}

// ---------- recordings & processing ----------

export interface RecordingView {
  id: string
  status: RecordingStatus
  error_code: string | null
  size_bytes: number
  created_at: string
  recorded_at: string
  /**
   * web Recording-совместимость: activity-снапшот их не возвращает, но web-UI
   * читает a.record.title / duration_seconds (h1-заголовок, cd-meta).
   */
  title?: string | null
  duration_seconds?: number | null
  media_format?: string | null
}

export type RecordingStatus =
  | 'uploading' | 'upload_failed' | 'queued' | 'starting' | 'downloading'
  | 'normalizing' | 'transcribing' | 'diarizing' | 'extracting' | 'embedding'
  | 'saving' | 'ready' | 'failed' | 'cancelled'

export interface RecordingLimits {
  max_upload_bytes: number
  max_audio_seconds: number
}

/** Remote GPU ASR config (GET /api/v2/asr/config). */
export interface Gpu {
  available: boolean
  enabled: boolean
  scope: string | null
  host: string | null
  model: string | null
}

/** /api/v1/settings/privacy — same shape as the consent payload. */
export type Privacy = Preferences

export interface TranscriptSegment {
  id: string
  start: number
  end: number
  text: string
  speaker: string | null
}

export interface TranscriptView {
  recording_id: string
  language: string
  provider: string
  segments: TranscriptSegment[]
}

export interface ActivityEvent {
  sequence: number
  stage: string
  at: string
  attempt: number
}

export interface ActivitySnapshot {
  record: RecordingView
  run_id: string
  generation: number
  sequence: number
  cancel_requested: boolean
  events: ActivityEvent[]
}

// ---------- citations & search ----------

export interface Source {
  recording_id: string
  segment_id: string
  start: number
  end: number
  quote: string
}

export interface MemoryView {
  id: string
  observed_at: string
  summary: string
  evidence: 'asr_excerpt' | 'user_edited'
  source: Source
}



export interface TaskView {
  id: string
  description: string
  status: TaskStatus | null
  origin: string
  source: Source | null
  deadline: string | null
  assignee: string | null
  priority: 'low' | 'normal' | 'high'
}

export type TaskStatus = 'suggested' | 'accepted' | 'in_progress' | 'done' | 'dismissed' | 'cancelled'

export interface EventView {
  id: string
  occurred_at: string
  description: string
  evidence: 'reported_speech'
  source: Source
}

export interface SearchQuery {
  query: string
  since?: string
  until?: string
  limit?: number
  recording_id?: string | null
}

export interface Answer {
  kind: 'asr_excerpts' | 'no_matching_sources'
  citations: Source[]
}

export interface GlobalSearchResult {
  transcripts?: Array<{ recording_id: string; segment_id: string; start: number; end: number; text: string }>
  conversations?: Array<{ id: string; title: string; recorded_at: string; status: string }>
  tasks?: Array<{ id: string; description: string; status: string | null }>
  moments?: Array<{ id: string; kind: string; value: string; observed_at: string }>
  memory?: Array<{ id: string; summary: string; evidence: string; observed_at: string; source: Source; rank_score: number }>
}

// ---------- v2 product surface ----------

export interface ConversationRow {
  id: string
  title: string
  recorded_at: string
  created_at: string
  status: string
  duration_seconds: number | null
  speakers: number
  tasks: number
  bookmarked: boolean
  size_bytes: number
}

export interface DayStats {
  conversations: number
  audio_seconds: number
  tasks_suggested: number
  tasks_confirmed: number
  important_moments: number
}

export interface Day {
  date: string
  timezone: string
  stats: DayStats
  conversations: ConversationRow[]
}

export interface Mark {
  id: string
  start: number
  end: number
  label: string | null
}

export interface SpeakerInfo {
  label: string
  display_name: string | null
}

export interface Conversation {
  recording_id: string
  language: string
  recorded_at: string
  speakers: SpeakerInfo[]
  turns: Array<{ start: number; end: number; label: string }>
  segments: Array<{
    speaker: string | null
    display_name: string | null
    source: Source
  }>
  truncated: boolean
  observations: string[]
}

export interface MinutesItem {
  text: string
  start: number
  end: number
  quote: string
  segment_id: string
  status: 'Предложено' | 'Подтверждено' | 'Отклонено' | 'Выполнено' | null
}

export interface MinutesSection {
  id: 'summary' | 'decisions' | 'tasks' | 'deadlines' | 'questions'
  title: string
  items: MinutesItem[]
  limited: boolean
}

export interface Minutes {
  title: string
  note: string
  sections: MinutesSection[]
}

export interface ExportJson {
  format: 'openlife.conversation/1'
  conversation: Conversation
  minutes: Minutes | null
  marks: Mark[]
  tasks: Array<{ id: string; description: string; status: string | null; deadline: string | null; assignee: string | null; priority: string }>
}

export type NotificationKind = 'conversation.ready' | 'conversation.failed' | 'tasks.proposed'

export interface NotificationItem {
  id: string
  kind: NotificationKind
  payload: Record<string, unknown>
  created_at: string
  read: boolean
}

export interface WebhookRow {
  id: string
  url: string
  events: NotificationKind[]
  active: boolean
  created_at: string
}

// ---------- chat (v2) ----------

export type ChatMode = 'llm' | 'extractive'

export interface ChatQuery {
  query: string
  since?: string
  until?: string
  limit?: number
  recording_id?: string | null
  mode?: ChatMode
}

export interface ChatClaim {
  text: string
  source: Source
}

export interface ChatResult {
  kind: 'grounded' | 'insufficient' | 'unavailable'
  mode: ChatMode
  claims: ChatClaim[]
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null
  reason: string | null
}

export type AvatarState = 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING' | 'SLEEPING' | 'ERROR' | 'DISCONNECTED'

export interface AvatarEvent {
  version: string
  sequence: number
  timestamp: string
  event: string
  previous: AvatarState
  state: AvatarState
}

export interface StageEvent {
  schema_version: number
  run_id: string
  sequence: number
  phase: 'retrieval' | 'composing' | 'verifying'
  occurred_at: string
  sources_count: number | null
}

export interface ChatTurn {
  id: string
  question: string
  kind: ChatResult['kind']
  mode: ChatMode
  claims: ChatClaim[]
  usage: ChatResult['usage']
  created_at: string
}

export interface ChatConfig {
  provider: 'off' | 'external'
  external_consent_scope: string | null
  allowed: boolean
}

export interface AsrConfig {
  available: boolean
  enabled: boolean
  scope: string | null
  host: string | null
  model: 'large-v3-turbo' | null
}

// ---------- memory v2 ----------

export type MemoryFamily = 'episodic' | 'semantic' | 'entity' | 'task'

export interface Insight {
  id: string
  kind: string
  family: MemoryFamily
  value: string
  version: number
  evidence: string
  polarity: string
  source: Source
  sources: Array<{ id: string; version: number; source: Source }>
  possible_conflict: boolean
}

export interface InsightRevision {
  version: number
  value: string
  evidence: string
  replaced_at: string
}

// ---------- agent run ----------

export interface AgentEvent {
  schema_version: number
  event_id: string
  resource_id: string
  run_id: string
  sequence: number
  type: 'agent.tool.started' | 'agent.tool.completed' | 'agent.completed' | 'agent.failed'
  occurred_at: string
  payload: Record<string, unknown>
}

// ---------- activity SSE ----------

export interface ActivitySseEnvelope {
  schema_version: number
  event_id: string
  resource_id: string
  run_id: string
  sequence: number
  type: string
  occurred_at: string
  payload: Record<string, unknown>
}
