import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  FolderOpen,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  ExternalLink,
  X,
} from 'lucide-react';
import type { LibraryBook, LibraryFilter, LibrarySort } from '../types';
import { PRESET_CATEGORIES, hasBookBeenRead } from '../types';
import { getCachedThumbnailUrl, requestBookThumbnail } from '../lib/pdfWorker';
import { revealInExplorer } from '../lib/tauri';

interface LibraryViewProps {
  booksDir: string | null;
  books: LibraryBook[];
  isScanning: boolean;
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
}

interface ContextMenuState {
  book: LibraryBook;
  x: number;
  y: number;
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
    return total_pages > 0 ? `Finished · ${total_pages} pages` : 'Finished';
  }
  if (total_pages > 0) {
    const pct = getProgressPercent(book);
    return `Page ${current_page} / ${total_pages} · ${pct}%`;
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
      className={`relative overflow-hidden bg-[#17130F] border border-hairline/90 ${className}`}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={book.progress.display_title}
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover object-top transition-opacity duration-300"
        />
      ) : (
        <div className="h-full w-full flex flex-col justify-between p-4 bg-gradient-to-b from-[#1A1511] via-[#14110E] to-[#100D0A]">
          <div className="flex items-center justify-between">
            <span className="h-px w-6 bg-copper/60" />
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted/70">
              PDF
            </span>
          </div>
          <div className="my-auto py-2">
            <div className="font-serif text-[13px] leading-snug text-parchment/90 line-clamp-4">
              {book.progress.display_title}
            </div>
            {book.progress.author && (
              <div className="mt-2 text-[11px] text-muted line-clamp-1">
                {book.progress.author}
              </div>
            )}
          </div>
          <div className="h-px w-full bg-hairline/70" />
        </div>
      )}
    </div>
  );
}

export function LibraryView({
  booksDir,
  books,
  isScanning,
  onSelectFolder,
  onOpenBook,
  onUpdateBookMeta,
  onToggleFinished,
  onRescanAndSync,
  onOpenSync,
}: LibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [sort, setSort] = useState<LibrarySort>('last-read');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [editingBook, setEditingBook] = useState<LibraryBook | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editCategory, setEditCategory] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Instant "/" keyboard shortcut to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingBook) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === '/' && !isInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (document.activeElement === searchInputRef.current) {
          setSearchQuery('');
          searchInputRef.current?.blur();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [contextMenu, editingBook]);

  // Dismiss context menu on outside click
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

  const continueReadingBooks = useMemo(() => {
    return books
      .filter((b) => hasBookBeenRead(b.progress) && !b.progress.is_finished)
      .sort((a, b) => Date.parse(b.progress.last_read_at || '0') - Date.parse(a.progress.last_read_at || '0'))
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
      // last-read: recently read first, then recently modified
      const aRead = Date.parse(a.progress.last_read_at || '') || 0;
      const bRead = Date.parse(b.progress.last_read_at || '') || 0;
      if (aRead !== bRead) return bRead - aRead;
      return b.modified_at - a.modified_at;
    });
  }, [books, filter, selectedCategory, searchQuery, sort]);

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
        <div className="max-w-md text-center space-y-6">
          <div className="mx-auto h-14 w-14 rounded-2xl border border-hairline bg-surface flex items-center justify-center shadow-lg">
            <BookOpen className="h-6 w-6 text-copper" strokeWidth={1.6} />
          </div>
          <div className="space-y-2.5">
            <h1 className="font-serif text-3xl text-parchment tracking-tight">
              A quiet home for your books
            </h1>
            <p className="text-sm text-muted leading-relaxed">
              Choose the local folder where you keep your PDFs. Folio reads directly from disk,
              remembers your place across renames, and syncs progress seamlessly.
            </p>
          </div>
          <div className="pt-2">
            <button
              type="button"
              onClick={onSelectFolder}
              className="inline-flex items-center gap-2.5 rounded-lg bg-copper px-5 py-2.5 text-sm font-medium text-obsidian hover:bg-copper/90 transition-colors duration-150 shadow-md"
            >
              <FolderOpen className="h-4 w-4" />
              <span>Select your Books folder</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto bg-obsidian">
      <div className="mx-auto max-w-[1380px] px-8 py-8 space-y-10">
        {/* Top Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Search */}
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles or authors…"
              className="w-full rounded-lg border border-hairline bg-surface pl-9 pr-10 py-2 text-sm text-parchment placeholder:text-muted/65 focus:border-copper/70 focus:outline-none transition-colors duration-150"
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
              <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-hairline bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-muted">
                /
              </kbd>
            )}
          </div>

          {/* Filter pills + Sort + Rescan */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center rounded-lg border border-hairline bg-surface p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'reading', label: 'Reading' },
                  { id: 'unread', label: 'Unread' },
                  { id: 'finished', label: 'Finished' },
                ] as { id: LibraryFilter; label: string }[]
              ).map((pill) => {
                const active = filter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setFilter(pill.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? 'bg-surface-hover text-parchment shadow-sm'
                        : 'text-muted hover:text-parchment'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as LibrarySort)}
              aria-label="Sort library"
              className="rounded-lg border border-hairline bg-surface px-3 py-2 text-xs font-medium text-parchment focus:border-copper/70 focus:outline-none cursor-pointer transition-colors duration-150"
            >
              <option value="last-read">Last Read</option>
              <option value="title">Title</option>
              <option value="recently-added">Recently Added</option>
            </select>

            <button
              type="button"
              onClick={onOpenSync}
              title="Sync Devices"
              className="inline-flex items-center gap-1.5 rounded-lg border border-copper/40 bg-copper/10 px-3 py-2 text-xs font-medium text-copper hover:bg-copper/20 transition-colors duration-150"
            >
              <span>Sync Devices</span>
            </button>

            <button
              type="button"
              onClick={onRescanAndSync}
              disabled={isScanning}
              title="Rescan folder"
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-2 text-xs font-medium text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin text-copper' : ''}`} />
            </button>
          </div>
        </div>

        {/* Category Filter Strip */}
        {availableCategories.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mt-4">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs transition-colors duration-150 ${
                selectedCategory === 'all'
                  ? 'border-copper/60 bg-copper/15 text-parchment'
                  : 'border-hairline bg-surface text-muted hover:text-parchment'
              }`}
            >
              All Categories
            </button>
            {availableCategories.map(([cat, count]) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(active ? 'all' : cat)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors duration-150 ${
                    active
                      ? 'border-copper/60 bg-copper/15 text-parchment'
                      : 'border-hairline bg-surface text-muted hover:text-parchment'
                  }`}
                >
                  <span>{cat}</span>
                  <span className="font-mono text-[10px] text-muted tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Continue Reading Shelf */}
        {continueReadingBooks.length > 0 && !searchQuery && filter === 'all' && (
          <section className="space-y-4">
            <div className="flex items-baseline justify-between">
              <h2 className="font-serif text-xl text-parchment">Continue Reading</h2>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {continueReadingBooks.length} active
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {continueReadingBooks.map((book) => {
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
                    className="group relative flex gap-4 rounded-xl border border-hairline bg-surface p-3.5 hover:bg-surface-hover hover:border-copper/40 transition-all duration-150 cursor-pointer"
                  >
                    <BookCover
                      book={book}
                      priority
                      className="h-[132px] w-[88px] shrink-0 rounded-md shadow-md group-hover:-translate-y-0.5 transition-transform duration-150"
                    />
                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                      <div>
                        <h3 className="font-serif text-[16px] leading-snug text-parchment line-clamp-2 group-hover:text-parchment">
                          {book.progress.display_title}
                        </h3>
                        {book.progress.author && (
                          <p className="mt-1 text-xs text-muted truncate">
                            {book.progress.author}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-muted tabular-nums">
                            {formatProgressLabel(book)}
                          </span>
                        </div>
                        <div className="h-[3px] w-full rounded-full bg-hairline overflow-hidden">
                          <div
                            className="h-full rounded-full bg-copper transition-all duration-300"
                            style={{ width: `${Math.max(pct, 2)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* All Books Grid */}
        <section className="space-y-4 pb-8">
          <div className="flex items-baseline justify-between">
            <h2 className="font-serif text-xl text-parchment">
              {filter === 'all'
                ? 'Library'
                : filter === 'reading'
                  ? 'Currently Reading'
                  : filter === 'unread'
                    ? 'Unread'
                    : 'Finished'}
            </h2>
            <span className="font-mono text-[11px] text-muted tabular-nums">
              {filteredBooks.length} {filteredBooks.length === 1 ? 'volume' : 'volumes'}
            </span>
          </div>

          {books.length === 0 ? (
            <div className="rounded-xl border border-dashed border-hairline bg-surface/50 px-8 py-16 text-center space-y-3">
              <Sparkles className="mx-auto h-5 w-5 text-copper/70" />
              <div className="font-serif text-lg text-parchment">
                {isScanning ? 'Scanning your Books folder…' : 'No PDFs found in this folder'}
              </div>
              <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                {isScanning
                  ? 'Indexing files and computing rename-proof fingerprints.'
                  : 'Drop PDF files into your selected folder and click Sync, or pick a different folder in Settings.'}
              </p>
            </div>
          ) : filteredBooks.length === 0 ? (
            <div className="rounded-xl border border-hairline bg-surface/40 px-8 py-12 text-center space-y-2">
              <div className="font-serif text-base text-parchment">No matching books</div>
              <p className="text-xs text-muted">
                Try clearing your search query or switching the active filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-6 gap-y-8">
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
                    {/* 2:3 Cover */}
                    <div className="relative aspect-[2/3] w-full rounded-lg overflow-hidden shadow-md group-hover:-translate-y-1 group-hover:shadow-xl group-hover:shadow-black/50 transition-all duration-150">
                      <BookCover book={book} className="h-full w-full rounded-lg" />

                      {/* Finished badge */}
                      {book.progress.is_finished && (
                        <div className="absolute top-2 left-2 rounded-full bg-obsidian/85 backdrop-blur-sm border border-copper/40 px-2 py-0.5 flex items-center gap-1">
                          <Check className="h-2.5 w-2.5 text-copper" />
                          <span className="font-mono text-[9px] uppercase tracking-[0.06em] text-parchment">
                            Read
                          </span>
                        </div>
                      )}

                      {/* Subtle hover menu button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          openContextMenu(book, rect.left, rect.bottom + 4);
                        }}
                        aria-label="Book options"
                        className="absolute top-2 right-2 rounded-md bg-obsidian/80 backdrop-blur-sm border border-hairline p-1 text-muted hover:text-parchment opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity duration-150"
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {/* Bottom reading progress hairline */}
                      {read && !book.progress.is_finished && pct > 0 && (
                        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/60">
                          <div
                            className="h-full bg-copper"
                            style={{ width: `${Math.max(pct, 3)}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Metadata */}
                    <div className="mt-2.5 space-y-0.5 px-0.5">
                      <h3 className="font-serif text-[14px] leading-snug text-parchment line-clamp-2 group-hover:text-copper transition-colors duration-150">
                        {book.progress.display_title}
                      </h3>
                      {book.progress.author && (
                        <p className="text-[11px] text-muted truncate">{book.progress.author}</p>
                      )}
                      <div className="flex items-center gap-1.5 text-[10px] text-muted/75 truncate pt-0.5">
                        {book.progress.category && (
                          <span className="truncate text-copper/80">{book.progress.category}</span>
                        )}
                        {book.progress.category && book.progress.origin_device && <span>·</span>}
                        {book.progress.origin_device && (
                          <span className="truncate">From {book.progress.origin_device}</span>
                        )}
                      </div>
                      {read && (
                        <p className="font-mono text-[10px] text-muted/85 tabular-nums pt-0.5">
                          {formatProgressLabel(book)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Right-click / Overflow Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded-lg border border-hairline bg-surface py-1.5 shadow-2xl"
        >
          <button
            type="button"
            onClick={() => openEditModal(contextMenu.book)}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <Pencil className="h-3.5 w-3.5 text-copper" />
            <span>Edit Info</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleFinished(contextMenu.book.file_hash);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-parchment hover:bg-surface-hover transition-colors duration-150"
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
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Reveal in Explorer</span>
          </button>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditingBook(null);
          }}
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-xl border border-hairline bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg text-parchment">Edit Book Info</h3>
              <button
                type="button"
                onClick={() => setEditingBook(null)}
                className="rounded p-1 text-muted hover:text-parchment hover:bg-surface-hover"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-muted mb-1">Display Title</label>
                <input
                  type="text"
                  autoFocus
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 text-sm text-parchment focus:border-copper focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-muted mb-1">Author</label>
                <input
                  type="text"
                  value={editAuthor}
                  onChange={(e) => setEditAuthor(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 text-sm text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-muted mb-1">Category</label>
                <input
                  type="text"
                  list="folio-preset-categories"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  placeholder="e.g. Philosophy, Business, Fiction…"
                  className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 text-sm text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none"
                />
                <datalist id="folio-preset-categories">
                  {PRESET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div className="rounded-md bg-obsidian/70 border border-hairline/70 px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-[0.08em] text-muted mb-0.5">
                    Source File
                  </div>
                  <div className="font-mono text-[11px] text-muted truncate">
                    {editingBook.file_name}
                  </div>
                </div>
                {editingBook.progress.origin_device && (
                  <div className="shrink-0 text-right">
                    <div className="text-[10px] uppercase tracking-[0.08em] text-muted mb-0.5">
                      Origin
                    </div>
                    <div className="text-[11px] text-copper">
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
                className="rounded-lg border border-hairline px-3.5 py-1.5 text-xs text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-copper px-4 py-1.5 text-xs font-medium text-obsidian hover:bg-copper/90 transition-colors duration-150"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
