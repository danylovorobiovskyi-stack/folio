import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Laptop,
  LayoutGrid,
  List as ListIcon,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import type { LibraryBook, LibraryFilter, LibraryLayout, LibrarySort } from '../types';
import { PRESET_CATEGORIES, hasBookBeenRead } from '../types';
import { getCachedThumbnailUrl, requestBookThumbnail } from '../lib/pdfWorker';
import { revealInExplorer } from '../lib/tauri';

interface LibraryViewProps {
  booksDir: string | null;
  books: LibraryBook[];
  isScanning: boolean;
  layoutMode: LibraryLayout;
  sort: LibrarySort;
  onChangeLayout: (layout: LibraryLayout) => void;
  onChangeSort: (sort: LibrarySort) => void;
  onSelectFolder: () => void;
  onOpenBook: (book: LibraryBook) => void;
  onUpdateBookMeta: (
    fileHash: string,
    displayTitle: string,
    author: string,
    category: string
  ) => void;
  onToggleFinished: (fileHash: string) => void;
  onRescanAndSync: () => void;
  onOpenSync: () => void;
  onOpenTimer: () => void;
}

interface ContextMenuState {
  book: LibraryBook;
  x: number;
  y: number;
}

// Warm contrast category badge styles (zero green)
const CATEGORY_TONES = [
  'bg-sage-soft text-[#7D4B24] dark:text-[#E8BC96] border-[#E4C9B1] dark:border-[#4D3A29]',
  'bg-fjord-soft text-[#6F5329] dark:text-[#EBD0A4] border-[#E3D3B3] dark:border-[#4C3F2B]',
  'bg-clay-soft text-[#7A3F2B] dark:text-[#E7B099] border-[#E4C1B4] dark:border-[#52352B]',
  'bg-surface-hover text-parchment/85 border-hairline',
];

function getCategoryTone(category: string): string {
  let hash = 0;
  for (let i = 0; i < category.length; i++) {
    hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  }
  return CATEGORY_TONES[hash % CATEGORY_TONES.length];
}

function getProgressPercent(book: LibraryBook): number {
  const { current_page, total_pages, is_finished } = book.progress;
  if (is_finished) return 100;
  if (!total_pages || total_pages <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((current_page / total_pages) * 100)));
}

function formatProgressLabel(book: LibraryBook): string {
  const { current_page, total_pages, is_finished } = book.progress;
  if (is_finished) {
    return total_pages > 0 ? `Finished · ${total_pages}p` : 'Finished';
  }
  if (total_pages > 0) {
    const pct = getProgressPercent(book);
    return `p. ${current_page} / ${total_pages} · ${pct}%`;
  }
  if (hasBookBeenRead(book.progress)) {
    return `Page ${current_page}`;
  }
  return 'Unread';
}

function BookCover({
  book,
  priority = false,
  className = '',
}: {
  book: LibraryBook;
  priority?: boolean;
  className?: string;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    getCachedThumbnailUrl(book.file_hash)
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const cached = getCachedThumbnailUrl(book.file_hash);
    if (cached) {
      setThumbUrl(cached);
      return;
    }

    let cancelled = false;
    const load = () => {
      requestBookThumbnail(book.file_hash, book.file_path).then((url) => {
        if (!cancelled && url) {
          setThumbUrl(url);
        }
      });
    };

    if (priority) {
      load();
      return () => {
        cancelled = true;
      };
    }

    const node = containerRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: '220px' }
    );
    observer.observe(node);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [book.file_hash, book.file_path, priority]);

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden bg-surface-hover border-[1.5px] border-hairline ${className}`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={book.progress.display_title}
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover object-top transition-opacity duration-200"
        />
      ) : (
        <div className="h-full w-full flex flex-col justify-between p-3.5 bg-rail">
          <div className="flex items-center justify-between">
            <span className="h-[3px] w-7 rounded-full bg-copper" />
            <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-muted">
              PDF
            </span>
          </div>
          <div className="my-auto py-2">
            <div className="font-serif font-semibold text-[13px] leading-snug text-parchment line-clamp-4">
              {book.progress.display_title}
            </div>
            {book.progress.author && (
              <div className="mt-1.5 text-[11px] text-muted line-clamp-1">
                {book.progress.author}
              </div>
            )}
          </div>
          <div className="h-[1.5px] w-full bg-hairline" />
        </div>
      )}
    </div>
  );
}

export function LibraryView({
  booksDir,
  books,
  isScanning,
  layoutMode,
  sort,
  onChangeLayout,
  onChangeSort,
  onSelectFolder,
  onOpenBook,
  onUpdateBookMeta,
  onToggleFinished,
  onRescanAndSync,
  onOpenSync,
  onOpenTimer,
}: LibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedOrigin, setSelectedOrigin] = useState<string>('all');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [editingBook, setEditingBook] = useState<LibraryBook | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editCategory, setEditCategory] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    let reading = 0;
    let finished = 0;
    let unread = 0;
    for (const b of books) {
      if (b.progress.is_finished) finished++;
      else if (hasBookBeenRead(b.progress)) reading++;
      else unread++;
    }
    return { total: books.length, reading, finished, unread };
  }, [books]);

  const continueReadingBooks = useMemo(() => {
    return books
      .filter((b) => hasBookBeenRead(b.progress) && !b.progress.is_finished)
      .sort(
        (a, b) =>
          Date.parse(b.progress.last_read_at || '0') -
          Date.parse(a.progress.last_read_at || '0')
      )
      .slice(0, 3);
  }, [books]);

  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of books) {
      const cat = book.progress.category?.trim() || 'General';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [books]);

  const availableOrigins = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of books) {
      const orig = book.progress.origin_device?.trim();
      if (orig) {
        counts.set(orig, (counts.get(orig) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [books]);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = books.filter((book) => {
      const read = hasBookBeenRead(book.progress);
      if (filter === 'reading' && (!read || book.progress.is_finished)) return false;
      if (filter === 'unread' && (read || book.progress.is_finished)) return false;
      if (filter === 'finished' && !book.progress.is_finished) return false;

      if (selectedCategory !== 'all') {
        const cat = book.progress.category?.trim() || 'General';
        if (cat !== selectedCategory) return false;
      }

      if (selectedOrigin !== 'all') {
        if ((book.progress.origin_device?.trim() || '') !== selectedOrigin) return false;
      }

      if (q) {
        const hay = `${book.progress.display_title} ${book.progress.author} ${book.progress.category} ${book.progress.origin_device} ${book.file_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sort === 'title') {
        return a.progress.display_title.localeCompare(b.progress.display_title, undefined, {
          sensitivity: 'base',
        });
      }
      if (sort === 'recently-added') {
        return b.modified_at - a.modified_at;
      }
      const aRead = Date.parse(a.progress.last_read_at || '') || 0;
      const bRead = Date.parse(b.progress.last_read_at || '') || 0;
      if (aRead !== bRead) return bRead - aRead;
      return b.modified_at - a.modified_at;
    });
  }, [books, filter, selectedCategory, selectedOrigin, searchQuery, sort]);

  // Productivity keyboard shortcuts: / search, R resume, V view toggle, 1-4 shelf filters
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingBook) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (document.activeElement === searchInputRef.current) {
          setSearchQuery('');
          searchInputRef.current?.blur();
        }
        return;
      }

      if (isInput || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'r' && continueReadingBooks.length > 0) {
        e.preventDefault();
        onOpenBook(continueReadingBooks[0]);
      } else if (e.key.toLowerCase() === 'v') {
        e.preventDefault();
        onChangeLayout(layoutMode === 'grid' ? 'list' : 'grid');
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        onOpenTimer();
      } else if (e.key === '1') {
        setFilter('all');
      } else if (e.key === '2') {
        setFilter('reading');
      } else if (e.key === '3') {
        setFilter('unread');
      } else if (e.key === '4') {
        setFilter('finished');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [contextMenu, editingBook, continueReadingBooks, onOpenBook, layoutMode, onChangeLayout, onOpenTimer]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const openContextMenu = (book: LibraryBook, clientX: number, clientY: number) => {
    const menuWidth = 200;
    const menuHeight = 148;
    const x = Math.min(clientX, window.innerWidth - menuWidth - 12);
    const y = Math.min(clientY, window.innerHeight - menuHeight - 12);
    setContextMenu({ book, x: Math.max(12, x), y: Math.max(46, y) });
  };

  const openEditModal = (book: LibraryBook) => {
    setContextMenu(null);
    setEditingBook(book);
    setEditTitle(book.progress.display_title);
    setEditAuthor(book.progress.author);
    setEditCategory(book.progress.category || 'General');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook) return;
    const cleanedTitle = editTitle.trim() || editingBook.progress.display_title;
    const cleanedCategory = editCategory.trim() || 'General';
    onUpdateBookMeta(editingBook.file_hash, cleanedTitle, editAuthor.trim(), cleanedCategory);
    setEditingBook(null);
  };

  // First-launch onboarding empty state
  if (!booksDir) {
    return (
      <main className="flex-1 flex items-center justify-center bg-obsidian px-6">
        <div className="max-w-md rounded-2xl border-[1.5px] border-hairline bg-surface p-10 text-center space-y-6">
          <div className="mx-auto h-14 w-14 rounded-xl border-[1.5px] border-[#BDD8CC] bg-sage-soft flex items-center justify-center">
            <BookOpen className="h-6 w-6 text-copper" strokeWidth={2} />
          </div>
          <div className="space-y-2.5">
            <h1 className="font-serif font-semibold text-3xl text-parchment tracking-tight">
              Your quiet reading studio
            </h1>
            <p className="text-sm text-muted leading-relaxed">
              Select the local folder where you keep your PDFs. Folio opens books instantly, tracks
              progress across renames, and syncs effortlessly between your PC and laptop.
            </p>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={onSelectFolder}
              className="inline-flex items-center gap-2.5 rounded-xl bg-copper px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#3F6D5B] transition-colors duration-150"
            >
              <FolderOpen className="h-4 w-4" />
              <span>Select your Books folder</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const primaryResumeBook = continueReadingBooks[0] ?? null;
  const secondaryResumeBooks = continueReadingBooks.slice(1, 3);

  return (
    <div className="flex-1 flex overflow-hidden bg-obsidian">
      {/* Left Scandinavian Productivity Focus Rail */}
      <aside className="hidden md:flex w-[240px] shrink-0 flex-col border-r-[1.5px] border-hairline bg-rail overflow-y-auto">
        <div className="p-4 space-y-5 flex-1">
          {/* Reading Flow Metrics */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border-[1.5px] border-hairline bg-surface px-3 py-2.5">
              <div className="text-lg font-bold text-copper tabular-nums leading-none">
                {stats.reading}
              </div>
              <div className="text-[11px] font-medium text-muted mt-1">In Progress</div>
            </div>
            <div className="rounded-xl border-[1.5px] border-hairline bg-surface px-3 py-2.5">
              <div className="text-lg font-bold text-parchment tabular-nums leading-none">
                {stats.finished}
              </div>
              <div className="text-[11px] font-medium text-muted mt-1">Finished</div>
            </div>
          </div>

          {/* Shelf Views */}
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
              Shelves
            </div>
            {(
              [
                { id: 'all', label: 'All Volumes', count: stats.total, keyHint: '1' },
                { id: 'reading', label: 'Reading Now', count: stats.reading, keyHint: '2' },
                { id: 'unread', label: 'Unread Queue', count: stats.unread, keyHint: '3' },
                { id: 'finished', label: 'Finished', count: stats.finished, keyHint: '4' },
              ] as { id: LibraryFilter; label: string; count: number; keyHint: string }[]
            ).map((item) => {
              const active = filter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors duration-150 ${
                    active
                      ? 'bg-copper text-[#11100E]'
                      : 'text-parchment/85 hover:bg-surface-hover'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span>{item.label}</span>
                  </span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      active ? 'text-[#11100E]/80' : 'text-muted'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Categories */}
          {availableCategories.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2 pb-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                  Categories
                </span>
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('all')}
                    className="text-[10px] font-medium text-copper hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {availableCategories.map(([cat, count]) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(active ? 'all' : cat)}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-150 ${
                        active
                          ? 'bg-sage-soft text-[#7D4B24] dark:text-[#E8BC96] font-semibold border border-[#E4C9B1] dark:border-[#4D3A29]'
                          : 'text-parchment/80 hover:bg-surface-hover'
                      }`}
                    >
                      <span className="truncate">{cat}</span>
                      <span className="font-mono text-[10px] text-muted shrink-0 tabular-nums">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Origin Devices */}
          {availableOrigins.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2 pb-1">
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                  Origin Device
                </span>
                {selectedOrigin !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedOrigin('all')}
                    className="text-[10px] font-medium text-fjord hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {availableOrigins.map(([orig, count]) => {
                  const active = selectedOrigin === orig;
                  return (
                    <button
                      key={orig}
                      type="button"
                      onClick={() => setSelectedOrigin(active ? 'all' : orig)}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-150 ${
                        active
                          ? 'bg-fjord-soft text-[#6F5329] dark:text-[#EBD0A4] font-semibold border border-[#E3D3B3] dark:border-[#4C3F2B]'
                          : 'text-parchment/80 hover:bg-surface-hover'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <Laptop className="h-3 w-3 shrink-0 text-fjord" />
                        <span className="truncate">{orig}</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted shrink-0 tabular-nums">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Tactile Sync Action + Seed Stamp */}
        <div className="p-3.5 border-t-[1.5px] border-hairline space-y-2.5 bg-rail-foot">
          <button
            type="button"
            onClick={onOpenSync}
            className="w-full flex items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#E4C9B1] dark:border-[#4D3A29] bg-sage-soft px-3 py-2 text-xs font-semibold text-[#7D4B24] dark:text-[#E8BC96] hover:opacity-90 transition-opacity duration-150"
          >
            <Wifi className="h-3.5 w-3.5" />
            <span>Sync Devices</span>
          </button>
          <div className="flex items-center justify-between px-1 font-mono text-[10px] text-muted/80">
            <span>R resume · V view</span>
            <span>#AD1F39</span>
          </div>
        </div>
      </aside>

      {/* Main Productivity Workspace */}
      <main className="flex-1 overflow-y-auto bg-obsidian">
        <div className="mx-auto max-w-[1260px] px-7 py-6 space-y-8">
          {/* Top Command Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search titles, authors, categories…"
                className="w-full rounded-xl border-[1.5px] border-hairline bg-surface pl-10 pr-10 py-2 text-sm text-parchment placeholder:text-muted/70 focus:border-copper focus:outline-none transition-colors duration-150"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-parchment"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-hairline bg-obsidian px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted">
                  /
                </kbd>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={sort}
                onChange={(e) => onChangeSort(e.target.value as LibrarySort)}
                aria-label="Sort library"
                className="rounded-xl border-[1.5px] border-hairline bg-surface px-3 py-2 text-xs font-semibold text-parchment focus:border-copper focus:outline-none cursor-pointer"
              >
                <option value="last-read">Sort: Last Read</option>
                <option value="title">Sort: Title A–Z</option>
                <option value="recently-added">Sort: Recently Added</option>
              </select>

              {/* Grid / List View Switcher */}
              <div className="flex items-center rounded-xl border-[1.5px] border-hairline bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => onChangeLayout('grid')}
                  title="Cover Grid (V)"
                  className={`rounded-lg p-1.5 transition-colors duration-150 ${
                    layoutMode === 'grid'
                      ? 'bg-copper text-[#11100E]'
                      : 'text-muted hover:text-parchment'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLayout('list')}
                  title="Compact List (V)"
                  className={`rounded-lg p-1.5 transition-colors duration-150 ${
                    layoutMode === 'list'
                      ? 'bg-copper text-[#11100E]'
                      : 'text-muted hover:text-parchment'
                  }`}
                >
                  <ListIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={onRescanAndSync}
                disabled={isScanning}
                title="Rescan Books folder"
                className="rounded-xl border-[1.5px] border-hairline bg-surface p-2 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${isScanning ? 'animate-spin text-copper' : ''}`} />
              </button>
            </div>
          </div>

          {/* Bold "In Flow — Resume Now" Hero Strip */}
          {primaryResumeBook &&
            !searchQuery &&
            filter === 'all' &&
            selectedCategory === 'all' &&
            selectedOrigin === 'all' && (
              <section className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-serif font-semibold text-2xl text-parchment tracking-tight">
                    Continue Reading
                  </h2>
                  <span className="font-mono text-[11px] font-medium text-muted">
                    Press <kbd className="rounded border border-hairline bg-surface px-1.5 py-0.5 text-parchment">R</kbd> to jump straight back in
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Primary Featured Resume Card */}
                  {(() => {
                    const pct = getProgressPercent(primaryResumeBook);
                    const pagesLeft =
                      primaryResumeBook.progress.total_pages > 0
                        ? Math.max(
                            0,
                            primaryResumeBook.progress.total_pages -
                              primaryResumeBook.progress.current_page
                          )
                        : null;
                    return (
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenBook(primaryResumeBook)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openContextMenu(primaryResumeBook, e.clientX, e.clientY);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenBook(primaryResumeBook);
                          }
                        }}
                        className="lg:col-span-7 group flex gap-5 rounded-2xl border-[1.5px] border-hairline bg-surface p-4 hover:border-copper transition-all duration-150 cursor-pointer"
                      >
                        <BookCover
                          book={primaryResumeBook}
                          priority
                          className="h-[158px] w-[106px] shrink-0 rounded-xl group-hover:-translate-y-0.5 transition-transform duration-150"
                        />
                        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {primaryResumeBook.progress.category && (
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getCategoryTone(primaryResumeBook.progress.category)}`}
                                >
                                  {primaryResumeBook.progress.category}
                                </span>
                              )}
                              {primaryResumeBook.progress.origin_device && (
                                <span className="text-[10px] font-medium text-muted">
                                  From {primaryResumeBook.progress.origin_device}
                                </span>
                              )}
                            </div>
                            <h3 className="font-serif font-semibold text-xl leading-snug text-parchment line-clamp-2">
                              {primaryResumeBook.progress.display_title}
                            </h3>
                            {primaryResumeBook.progress.author && (
                              <p className="text-xs font-medium text-muted truncate">
                                {primaryResumeBook.progress.author}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2.5 pt-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-parchment tabular-nums">
                                {formatProgressLabel(primaryResumeBook)}
                              </span>
                              {pagesLeft !== null && (
                                <span className="text-[11px] font-medium text-muted tabular-nums">
                                  {pagesLeft} pages left
                                </span>
                              )}
                            </div>
                            <div className="h-2 w-full rounded-full bg-surface-hover overflow-hidden">
                              <div
                                className="h-full rounded-full bg-copper transition-all duration-300"
                                style={{ width: `${Math.max(pct, 3)}%` }}
                              />
                            </div>
                            <div className="pt-0.5 flex items-center justify-end">
                              <span className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3.5 py-1.5 text-xs font-semibold text-[#11100E] group-hover:opacity-90 transition-opacity duration-150">
                                <span>Resume Page {primaryResumeBook.progress.current_page}</span>
                                <ArrowRight className="h-3.5 w-3.5" />
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Secondary Active Slots */}
                  {secondaryResumeBooks.length > 0 && (
                    <div className="lg:col-span-5 flex flex-col gap-3">
                      {secondaryResumeBooks.map((book) => {
                        const pct = getProgressPercent(book);
                        return (
                          <div
                            key={book.file_hash}
                            role="button"
                            tabIndex={0}
                            onClick={() => onOpenBook(book)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              openContextMenu(book, e.clientX, e.clientY);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onOpenBook(book);
                              }
                            }}
                            className="group flex-1 flex items-center gap-3.5 rounded-2xl border-[1.5px] border-hairline bg-surface p-3 hover:border-copper transition-all duration-150 cursor-pointer"
                          >
                            <BookCover
                              book={book}
                              priority
                              className="h-[76px] w-[52px] shrink-0 rounded-lg"
                            />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <h4 className="font-serif font-semibold text-sm leading-snug text-parchment line-clamp-1 group-hover:text-copper transition-colors">
                                {book.progress.display_title}
                              </h4>
                              <div className="font-mono text-[11px] text-muted tabular-nums">
                                {formatProgressLabel(book)}
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-surface-hover overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-copper"
                                  style={{ width: `${Math.max(pct, 3)}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

          {/* Main Library Section */}
          <section className="space-y-4 pb-10">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h2 className="font-serif font-semibold text-2xl text-parchment tracking-tight">
                  {selectedCategory !== 'all'
                    ? selectedCategory
                    : filter === 'all'
                      ? 'All Volumes'
                      : filter === 'reading'
                        ? 'Reading Now'
                        : filter === 'unread'
                          ? 'Unread Queue'
                          : 'Finished'}
                </h2>
                {selectedOrigin !== 'all' && (
                  <span className="rounded-full border border-[#E3D3B3] dark:border-[#4C3F2B] bg-fjord-soft px-2.5 py-0.5 text-[11px] font-semibold text-[#6F5329] dark:text-[#EBD0A4]">
                    From {selectedOrigin}
                  </span>
                )}
              </div>
              <span className="text-xs font-medium text-muted tabular-nums">
                {filteredBooks.length} {filteredBooks.length === 1 ? 'volume' : 'volumes'}
              </span>
            </div>

            {books.length === 0 ? (
              <div className="rounded-2xl border-[1.5px] border-dashed border-hairline bg-surface px-8 py-16 text-center space-y-3">
                <Sparkles className="mx-auto h-5 w-5 text-copper" />
                <div className="font-serif font-semibold text-lg text-parchment">
                  {isScanning ? 'Scanning your Books folder…' : 'No PDFs found in this folder'}
                </div>
                <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                  {isScanning
                    ? 'Indexing files and computing rename-proof fingerprints.'
                    : 'Drop PDF files into your selected folder and click Rescan, or sync from your other device.'}
                </p>
              </div>
            ) : filteredBooks.length === 0 ? (
              <div className="rounded-2xl border-[1.5px] border-hairline bg-surface px-8 py-12 text-center space-y-2">
                <div className="font-serif font-semibold text-base text-parchment">
                  No matching books
                </div>
                <p className="text-xs text-muted">
                  Try clearing your search or resetting the active category/shelf filter.
                </p>
              </div>
            ) : layoutMode === 'grid' ? (
              /* Bold Matte Cover Grid */
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-5 gap-y-7">
                {filteredBooks.map((book) => {
                  const pct = getProgressPercent(book);
                  const read = hasBookBeenRead(book.progress);
                  return (
                    <div
                      key={book.file_hash}
                      onClick={() => onOpenBook(book)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openContextMenu(book, e.clientX, e.clientY);
                      }}
                      className="group relative flex flex-col cursor-pointer"
                    >
                      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden group-hover:-translate-y-1 transition-transform duration-150">
                        <BookCover book={book} className="h-full w-full rounded-xl" />

                        {book.progress.is_finished && (
                          <div className="absolute top-2.5 left-2.5 rounded-full bg-clay-soft border border-[#E4C9B6] dark:border-[#533D2E] px-2 py-0.5 flex items-center gap-1">
                            <Check className="h-2.5 w-2.5 text-clay" strokeWidth={2.5} />
                            <span className="text-[9px] font-semibold uppercase tracking-[0.06em] text-[#7D4A2A] dark:text-[#E8C0A2]">
                              Read
                            </span>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            openContextMenu(book, rect.left, rect.bottom + 4);
                          }}
                          aria-label="Book options"
                          className="absolute top-2.5 right-2.5 rounded-lg bg-surface/95 border border-hairline p-1 text-muted hover:text-parchment opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity duration-150"
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>

                        {read && !book.progress.is_finished && pct > 0 && (
                          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-rail-foot">
                            <div
                              className="h-full bg-copper"
                              style={{ width: `${Math.max(pct, 4)}%` }}
                            />
                          </div>
                        )}
                      </div>

                      <div className="mt-2.5 space-y-1 px-0.5">
                        <h3 className="font-serif font-semibold text-[14.5px] leading-snug text-parchment line-clamp-2 group-hover:text-copper transition-colors duration-150">
                          {book.progress.display_title}
                        </h3>
                        {book.progress.author && (
                          <p className="text-[11.5px] text-muted truncate">
                            {book.progress.author}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {book.progress.category && (
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${getCategoryTone(book.progress.category)}`}
                            >
                              {book.progress.category}
                            </span>
                          )}
                          {book.progress.origin_device && (
                            <span className="text-[10px] text-muted truncate">
                              · {book.progress.origin_device}
                            </span>
                          )}
                        </div>
                        {read && (
                          <p className="text-[11px] font-medium text-muted tabular-nums pt-0.5">
                            {formatProgressLabel(book)}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Compact Productivity List View */
              <div className="rounded-2xl border-[1.5px] border-hairline bg-surface overflow-hidden divide-y divide-hairline">
                {filteredBooks.map((book) => {
                  const pct = getProgressPercent(book);
                  const read = hasBookBeenRead(book.progress);
                  return (
                    <div
                      key={book.file_hash}
                      onClick={() => onOpenBook(book)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openContextMenu(book, e.clientX, e.clientY);
                      }}
                      className="group flex items-center gap-4 px-4 py-3 hover:bg-surface-hover/70 transition-colors duration-150 cursor-pointer"
                    >
                      <BookCover
                        book={book}
                        className="h-12 w-8 shrink-0 rounded-md"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-serif font-semibold text-sm text-parchment truncate group-hover:text-copper transition-colors">
                          {book.progress.display_title}
                        </div>
                        <div className="text-xs text-muted truncate">
                          {book.progress.author || book.file_name}
                        </div>
                      </div>

                      {book.progress.category && (
                        <span
                          className={`hidden sm:inline-block shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${getCategoryTone(book.progress.category)}`}
                        >
                          {book.progress.category}
                        </span>
                      )}

                      {book.progress.origin_device && (
                        <span className="hidden lg:inline-block shrink-0 text-[11px] text-muted">
                          {book.progress.origin_device}
                        </span>
                      )}

                      <div className="w-36 shrink-0 flex flex-col items-end gap-1">
                        <span className="font-mono text-[11px] font-medium text-parchment tabular-nums">
                          {formatProgressLabel(book)}
                        </span>
                        <div className="h-1.5 w-28 rounded-full bg-surface-hover overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              book.progress.is_finished ? 'bg-clay' : 'bg-copper'
                            }`}
                            style={{ width: `${read ? Math.max(pct, 4) : 0}%` }}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          openContextMenu(book, rect.left, rect.bottom + 4);
                        }}
                        aria-label="Book options"
                        className="rounded-lg p-1.5 text-muted hover:text-parchment hover:bg-surface"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Right-click / Overflow Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 rounded-xl border-[1.5px] border-hairline bg-surface py-1.5 shadow-xl"
        >
          <button
            type="button"
            onClick={() => openEditModal(contextMenu.book)}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <Pencil className="h-3.5 w-3.5 text-copper" />
            <span>Edit Info &amp; Category</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleFinished(contextMenu.book.file_hash);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-copper" />
            <span>
              {contextMenu.book.progress.is_finished ? 'Mark as Unread' : 'Mark as Finished'}
            </span>
          </button>
          <div className="my-1 h-px bg-hairline" />
          <button
            type="button"
            onClick={() => {
              revealInExplorer(contextMenu.book.file_path).catch(() => {});
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Reveal in Explorer</span>
          </button>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E2421]/40 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditingBook(null);
          }}
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-2xl border-[1.5px] border-hairline bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif font-semibold text-lg text-parchment">Edit Book Info</h3>
              <button
                type="button"
                onClick={() => setEditingBook(null)}
                className="rounded-lg p-1 text-muted hover:text-parchment hover:bg-surface-hover"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Display Title</label>
                <input
                  type="text"
                  autoFocus
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl border-[1.5px] border-hairline bg-obsidian px-3 py-2 text-sm text-parchment focus:border-copper focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-muted mb-1">Author</label>
                <input
                  type="text"
                  value={editAuthor}
                  onChange={(e) => setEditAuthor(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border-[1.5px] border-hairline bg-obsidian px-3 py-2 text-sm text-parchment placeholder:text-muted/60 focus:border-copper focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-muted mb-1">Category</label>
                <input
                  type="text"
                  list="folio-preset-categories"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  placeholder="e.g. Philosophy, Business, Fiction…"
                  className="w-full rounded-xl border-[1.5px] border-hairline bg-obsidian px-3 py-2 text-sm text-parchment placeholder:text-muted/60 focus:border-copper focus:outline-none"
                />
                <datalist id="folio-preset-categories">
                  {PRESET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div className="rounded-xl bg-obsidian border-[1.5px] border-hairline px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted mb-0.5">
                    Source File
                  </div>
                  <div className="font-mono text-[11px] text-muted truncate">
                    {editingBook.file_name}
                  </div>
                </div>
                {editingBook.progress.origin_device && (
                  <div className="shrink-0 text-right">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted mb-0.5">
                      Origin
                    </div>
                    <div className="text-xs font-semibold text-fjord">
                      {editingBook.progress.origin_device}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingBook(null)}
                className="rounded-xl border-[1.5px] border-hairline px-4 py-1.5 text-xs font-medium text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-copper px-4 py-1.5 text-xs font-semibold text-[#FAF8F3] hover:bg-[#3F6D5B] transition-colors duration-150"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
