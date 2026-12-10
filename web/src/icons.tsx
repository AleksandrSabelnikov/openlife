// Icon bridge: every existing <Icon name> call renders a Lucide icon, so the
// whole app shares one icon system (spec: Lucide). The public API is stable —
// components keep calling <Icon name="mic" size={18} />.
import {
  BookOpen, Bell, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp,
  Clock, Download, Flag, Folder, Handshake, Home, ListChecks, Menu, Mic, MessageCircle,
  Moon, MoreHorizontal, PanelLeft, Pause, Play, Scale, Search, Settings, ShieldCheck,
  Sparkles, Square, Sun, TrendingDown, TrendingUp, Upload, User, X,
  type LucideIcon,
} from 'lucide-react'

export type IconName =
  | 'upload' | 'download' | 'home' | 'chat' | 'memory' | 'tasks' | 'settings'
  | 'mic' | 'stop' | 'pause' | 'play' | 'bookmark' | 'bookmark-filled'
  | 'search' | 'bell' | 'check' | 'close' | 'left' | 'right' | 'flag' | 'user' | 'admin'
  | 'menu' | 'spark' | 'panel' | 'moon' | 'sun' | 'down'
  | 'clock' | 'dots' | 'trend-up' | 'trend-down'
  | 'scale' | 'handshake' | 'help' | 'folder'

const ICONS: Record<IconName, LucideIcon> = {
  upload: Upload,
  download: Download,
  home: Home,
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
  menu: PanelLeft,
  spark: Sparkles,
  panel: PanelLeft,
  moon: Moon,
  sun: Sun,
  down: ChevronDown,
  clock: Clock,
  dots: MoreHorizontal,
  'trend-up': TrendingUp,
  'trend-down': TrendingDown,
  scale: Scale,
  handshake: Handshake,
  help: CircleHelp,
  folder: Folder,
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
