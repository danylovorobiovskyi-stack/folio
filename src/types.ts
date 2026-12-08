export type UiTheme = 'light' | 'dark';

export type ReadingTheme = 'obsidian' | 'warm-paper' | 'original';

export type ReaderViewMode = 'continuous' | 'single';

export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

export type LibraryLayout = 'grid' | 'list';

export type TimerMode = 'normal' | 'pomodoro' | 'tapered';

export type TaperedPresetId = 'shifted-40' | 'dense-35' | 'deep-45' | 'classic-50' | 'custom';

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'local-only';

export type LibraryFilter = 'all' | 'reading' | 'unread' | 'finished';

export type LibrarySort = 'last-read' | 'title' | 'recently-added';

export interface Bookmark {
  id: string;
  page: number;
  note: string;
  created_at: string;
}

export interface BookProgress {
  file_hash: string;
  display_title: string;
  author: string;
  category: string;
  origin_device: string;
  current_page: number;
  scroll_ratio: number;
  total_pages: number;
  bookmarks: Bookmark[];
  is_finished: boolean;
  last_read_at: string;
  updated_at: string;
}

export interface AppSettings {
  books_dir: string | null;
  device_name: string;
  my_pairing_code?: string;
  ui_theme: UiTheme;
  reopen_last_book: boolean;
  default_theme: ReadingTheme;
  default_view_mode: ReaderViewMode;
  default_zoom_mode: ZoomMode;
  default_zoom_scale: number;
  library_layout: LibraryLayout;
  library_sort: LibrarySort;
  sound_effects_enabled: boolean;
  timer_mode: TimerMode;
  timer_taper_preset: TaperedPresetId;
  timer_normal_min: number;
  timer_pomo_focus_min: number;
  timer_pomo_break_min: number;
  timer_taper_start_min: number;
  timer_taper_step_min: number;
  timer_taper_min_min: number;
  timer_taper_break_min: number;
  folder_sync_enabled: boolean;
  last_peer_address: string;
  last_peer_code: string;
  supabase_url: string;
  supabase_anon_key: string;
  last_opened_hash: string | null;
}

export interface DetectedSyncFolder {
  label: string;
  path: string;
}

export interface DiscoveredPeer {
  instance_id: string;
  device_name: string;
  address: string;
  last_seen_ms: number;
}

export interface SyncServerStatus {
  running: boolean;
  address: string;
  port: number;
  pairing_code: string;
  device_name: string;
  internet_url: string | null;
}

export interface SyncProgressEvent {
  phase: string;
  current: number;
  total: number;
  file_name: string;
}

export interface PeerSyncReport {
  peer_name: string;
  progress_updated: number;
  pdfs_downloaded: number;
  pdfs_uploaded: number;
  errors: string[];
  merged_books: Record<string, BookProgress>;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  download_url: string;
  release_url: string;
}

export interface AppState {
  settings: AppSettings;
  books: Record<string, BookProgress>;
}

export interface ScannedBook {
  file_hash: string;
  file_path: string;
  file_name: string;
  file_size: number;
  modified_at: number;
}

export interface LibraryBook extends ScannedBook {
  progress: BookProgress;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'neutral' | 'accent' | 'error';
}

export const PRESET_CATEGORIES = [
  'Business & Marketing',
  'Philosophy',
  'Psychology & Mindset',
  'History & Classics',
  'Fiction',
  'Science & Engineering',
  'Health & Fitness',
  'General',
] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  books_dir: null,
  device_name: '',
  ui_theme: 'dark',
  reopen_last_book: false,
  default_theme: 'obsidian',
  default_view_mode: 'continuous',
  default_zoom_mode: 'fit-width',
  default_zoom_scale: 1.25,
  library_layout: 'grid',
  library_sort: 'last-read',
  sound_effects_enabled: true,
  timer_mode: 'tapered',
  timer_taper_preset: 'shifted-40',
  timer_normal_min: 30,
  timer_pomo_focus_min: 25,
  timer_pomo_break_min: 5,
  timer_taper_start_min: 50,
  timer_taper_step_min: 10,
  timer_taper_min_min: 10,
  timer_taper_break_min: 10,
  folder_sync_enabled: true,
  last_peer_address: '',
  last_peer_code: '',
  supabase_url: '',
  supabase_anon_key: '',
  last_opened_hash: null,
};

export const DEFAULT_STATE: AppState = {
  settings: DEFAULT_SETTINGS,
  books: {},
};

export const EPOCH_ZERO_ISO = '1970-01-01T00:00:00.000Z';

export function hasBookBeenRead(progress: BookProgress): boolean {
  if (!progress.last_read_at || progress.last_read_at === EPOCH_ZERO_ISO) {
    return progress.is_finished || progress.current_page > 1 || progress.scroll_ratio > 0.01;
  }
  return true;
}

export function cleanBookFilename(fileName: string): { displayTitle: string; author: string } {
  let name = fileName.replace(/\.pdf$/i, '').trim();

  // Strip common digital library / download artifacts
  const junkPatterns = [
    /\s*[\(\[]\s*(?:z-lib\.org|z-library|libgen(?:\.[a-z]+)?|anna['’]?s archive|pdfdrive|oceanofpdf|b-ok\.[a-z]+|epub|pdf)\s*[\)\]]/gi,
    /\s*--\s*anna['’]?s archive.*$/gi,
    /\s*[\(\[]\s*\d+\s*[\)\]]\s*$/g,
    /(?:[_\s-]+)(?:final|v\d+|copy|compressed|ocr|hq|lq)+$/gi,
  ];

  for (const pattern of junkPatterns) {
    name = name.replace(pattern, '');
  }

  name = name.replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim();
  name = name.replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim();

  // Attempt clean "Author - Title" extraction when there is a single clear separator
  const dashParts = name.split(/\s+[-–—]\s+/);
  if (dashParts.length === 2) {
    const [left, right] = dashParts.map((s) => s.trim());
    if (left.length >= 3 && left.length <= 48 && right.length >= 2 && !/^\d+$/.test(left)) {
      return { displayTitle: right, author: left };
    }
  }

  return {
    displayTitle: name || 'Untitled Document',
    author: '',
  };
}

export function guessBookCategory(title: string, fileName: string): string {
  const hay = `${title} ${fileName}`.toLowerCase();
  if (/(hormozi|100m|marketing|advertising|ogilvy|copywriter|kotler|prospecting|mom test|split the difference|negotiation|sales|business|startup)/.test(hay)) {
    return 'Business & Marketing';
  }
  if (/(meditations|marcus aurelius|obstacle is the way|zarathustra|nietzsche|mishima|sun.*steel|stoic|philosophy|epictetus|seneca)/.test(hay)) {
    return 'Philosophy';
  }
  if (/(habits|deep work|power of now|untethered soul|courage to be disliked|search for meaning|war of art|superior man|transerfing|transurfing|mindset|psychology|easy peasy)/.test(hay)) {
    return 'Psychology & Mindset';
  }
  if (/(apollodorus|greek mythology|rubic[oó]n|history|roman|empire|synagogue|camp of the saints)/.test(hay)) {
    return 'History & Classics';
  }
  if (/(james bond|casino royale|moonraker|live and let die|novel|fiction)/.test(hay)) {
    return 'Fiction';
  }
  if (/(statistics|máquinas|maquinas|engineering|physics|math|algorithm|programming|software|computer)/.test(hay)) {
    return 'Science & Engineering';
  }
  if (/(training|mentzer|hypertrophy|hyperthofy|fitness|muscle|workout|health|nutrition)/.test(hay)) {
    return 'Health & Fitness';
  }
  return 'General';
}

export function createInitialProgress(scanned: ScannedBook, originDevice = ''): BookProgress {
  const { displayTitle, author } = cleanBookFilename(scanned.file_name);
  return {
    file_hash: scanned.file_hash,
    display_title: displayTitle,
    author,
    category: guessBookCategory(displayTitle, scanned.file_name),
    origin_device: originDevice,
    current_page: 1,
    scroll_ratio: 0,
    total_pages: 0,
    bookmarks: [],
    is_finished: false,
    last_read_at: '',
    updated_at: '',
  };
}
