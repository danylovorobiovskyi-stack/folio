export type ReadingTheme = 'obsidian' | 'warm-paper' | 'original';

export type ReaderViewMode = 'continuous' | 'single';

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
  reopen_last_book: boolean;
  default_theme: ReadingTheme;
  default_view_mode: ReaderViewMode;
  folder_sync_enabled: boolean;
  supabase_url: string;
  supabase_anon_key: string;
  last_opened_hash: string | null;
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

export const DEFAULT_SETTINGS: AppSettings = {
  books_dir: null,
  reopen_last_book: false,
  default_theme: 'obsidian',
  default_view_mode: 'continuous',
  folder_sync_enabled: true,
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

export function createInitialProgress(scanned: ScannedBook): BookProgress {
  const { displayTitle, author } = cleanBookFilename(scanned.file_name);
  return {
    file_hash: scanned.file_hash,
    display_title: displayTitle,
    author,
    current_page: 1,
    scroll_ratio: 0,
    total_pages: 0,
    bookmarks: [],
    is_finished: false,
    last_read_at: '',
    updated_at: '',
  };
}
