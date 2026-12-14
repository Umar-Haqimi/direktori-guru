// Launcher icons arrive as lucide names (kebab-case). A curated set keeps the bundle small; anything else
// falls back to a generic app glyph.
import {
  AppWindow, BookOpen, Calendar, CalendarCheck, ChartBar, ClipboardCheck, ClipboardList, FileText, GraduationCap,
  House, Library, MessageSquare, NotebookPen, School, Trophy, Users, Wallet, BedDouble, Bus, Utensils, Medal,
} from 'lucide-react'

const ICONS = {
  'app-window': AppWindow,
  'book-open': BookOpen,
  calendar: Calendar,
  'calendar-check': CalendarCheck,
  'chart-bar': ChartBar,
  'clipboard-check': ClipboardCheck,
  'clipboard-list': ClipboardList,
  'file-text': FileText,
  'graduation-cap': GraduationCap,
  house: House,
  home: House,
  library: Library,
  'message-square': MessageSquare,
  'notebook-pen': NotebookPen,
  school: School,
  trophy: Trophy,
  users: Users,
  wallet: Wallet,
  'bed-double': BedDouble,
  bus: Bus,
  utensils: Utensils,
  medal: Medal,
}

export const appIcon = (name) => ICONS[name] ?? AppWindow
