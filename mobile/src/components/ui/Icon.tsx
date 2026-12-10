// Icon bridge: maps the web's IconName vocabulary to lucide-react-native so
// the mobile app shares one icon system (spec: Lucide, web/icons.tsx).
//
// The vocabulary mirrors web/src/icons.tsx exactly (scale/handshake/help/
// folder included); 'help' maps to CircleQuestionMark — this lucide build
// predates the CircleHelp rename.

import React from 'react'
import type { ViewStyle } from 'react-native'
import {
  Home, MessageCircle, BookOpen, ListChecks, Sparkles, Settings,
  Mic, Square, Pause, Play, Bookmark, Search, Bell, Check, X,
  ChevronLeft, ChevronRight, ChevronDown, User, ShieldCheck,
  Clock, MoreHorizontal, TrendingUp, TrendingDown, Download,
  Upload, Flag, Moon, Sun, PanelLeft, Menu, AlertTriangle,
  Scale, Handshake, CircleQuestionMark, Folder,
  LogOut, FileText, Calendar, AudioLines, Eye, EyeOff, Send,
  RefreshCw, LoaderCircle, Plus,
  type LucideIcon,
} from 'lucide-react-native'

export type IconName =
  | 'home' | 'chat' | 'memory' | 'tasks' | 'settings' | 'spark'
  | 'mic' | 'stop' | 'pause' | 'play' | 'bookmark' | 'bookmark-filled'
  | 'search' | 'bell' | 'check' | 'close' | 'left' | 'right' | 'down'
  | 'user' | 'admin' | 'menu' | 'panel' | 'moon' | 'sun'
  | 'clock' | 'dots' | 'trend-up' | 'trend-down' | 'upload' | 'download'
  | 'flag' | 'shield' | 'alert'
  | 'scale' | 'handshake' | 'help' | 'folder'
  | 'logout' | 'file' | 'calendar' | 'audio' | 'eye' | 'eye-off'
  | 'send' | 'refresh' | 'loader' | 'plus'

const MAP: Record<IconName, LucideIcon> = {
  home: Home,
  chat: MessageCircle,
  memory: BookOpen,
  tasks: ListChecks,
  settings: Settings,
  spark: Sparkles,
  mic: Mic,
  stop: Square,
  pause: Pause,
  play: Play,
  bookmark: Bookmark,
  'bookmark-filled': Bookmark,
  search: Search,
  bell: Bell,
  check: Check,
  close: X,
  left: ChevronLeft,
  right: ChevronRight,
  down: ChevronDown,
  user: User,
  admin: ShieldCheck,
  menu: Menu,
  panel: PanelLeft,
  moon: Moon,
  sun: Sun,
  clock: Clock,
  dots: MoreHorizontal,
  'trend-up': TrendingUp,
  'trend-down': TrendingDown,
  upload: Upload,
  download: Download,
  flag: Flag,
  shield: ShieldCheck,
  alert: AlertTriangle,
  scale: Scale,
  handshake: Handshake,
  help: CircleQuestionMark,
  folder: Folder,
  logout: LogOut,
  file: FileText,
  calendar: Calendar,
  audio: AudioLines,
  eye: Eye,
  'eye-off': EyeOff,
  send: Send,
  refresh: RefreshCw,
  loader: LoaderCircle,
  plus: Plus,
}

export function Icon({
  name,
  size = 20,
  color,
  filled = false,
  style,
}: {
  name: IconName
  size?: number
  color?: string
  filled?: boolean
  style?: ViewStyle
}) {
  const Cmp = MAP[name]
  return (
    <Cmp size={size} color={color} fill={filled ? color : 'none'} strokeWidth={1.8} style={style} />
  )
}

/** Web KIND_ICON mapping (today.tsx): insight kind → icon name. */
export const KIND_ICON: Record<string, IconName> = {
  decision: 'scale',
  agreement: 'handshake',
  deadline: 'clock',
  open_question: 'help',
  task: 'tasks',
  project: 'folder',
  person: 'user',
}

/** Web KIND_LABEL mapping (today.tsx), дословно. */
export const KIND_LABEL: Record<string, string> = {
  decision: 'Решение',
  agreement: 'Соглашение',
  deadline: 'Дедлайн',
  open_question: 'Вопрос',
  task: 'Задача',
  project: 'Проект',
  person: 'Человек',
}
