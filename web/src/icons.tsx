// Icon bridge: every existing <Icon name> call renders a Lucide icon, so the
// whole app shares one icon system (spec: Lucide). The public API is stable —
// components keep calling <Icon name="mic" size={18} />.
import {
  Archive, BookOpen, Bell, Bookmark, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight,
  Clock, Download, FileAudio, FileText, Flag, History, Home, ListChecks, Menu, Mic, MessageCircle,
  PanelLeft, Pause, PencilLine, Play, Search, Settings, ShieldCheck,
  Sparkles, Square, TrendingDown, TrendingUp, Upload, User, Users, X,
  type LucideIcon,
} from 'lucide-react'

export type IconName =
  | 'upload' | 'download' | 'home' | 'calendar' | 'chat' | 'memory' | 'tasks' | 'settings'
  | 'mic' | 'stop' | 'pause' | 'play' | 'bookmark' | 'bookmark-filled'
  | 'search' | 'bell' | 'check' | 'close' | 'left' | 'right' | 'flag' | 'user' | 'admin'
  | 'menu' | 'spark' | 'panel' | 'down' | 'clock' | 'trend-up' | 'trend-down'
  | 'audio-file' | 'transcript' | 'speakers' | 'history' | 'archive' | 'edit'

const ICONS: Record<IconName, LucideIcon> = {
  upload: Upload,
  download: Download,
  home: Home,
  calendar: CalendarDays,
  chat: MessageCircle,
  memory: BookOpen,
  tasks: ListChecks,
  settings: Settings,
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
  flag: Flag,
  user: User,
  admin: ShieldCheck,
  menu: Menu,
  spark: Sparkles,
  panel: PanelLeft,
  down: ChevronDown,
  clock: Clock,
  'trend-up': TrendingUp,
  'trend-down': TrendingDown,
  'audio-file': FileAudio,
  transcript: FileText,
  speakers: Users,
  history: History,
  archive: Archive,
  edit: PencilLine,
}

// Icons that read better filled in this UI (play head, saved bookmark).
const FILLED = new Set<IconName>(['play', 'bookmark-filled'])

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  const Cmp = ICONS[name] ?? Sparkles
  return (
    <Cmp
      width={size}
      height={size}
      strokeWidth={1.75}
      aria-hidden
      {...(className ? { className } : {})}
      {...(FILLED.has(name) ? { fill: 'currentColor' } : {})}
    />
  )
}
