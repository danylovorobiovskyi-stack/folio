import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  BookmarkCheck,
  ChevronRight,
  Columns2,
  List,
  Maximize2,
  Minus,
  Plus,
  ScrollText,
  Sun,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BookProgress,
  Bookmark,
  LibraryBook,
  ReaderViewMode,
  ReadingTheme,
  ZoomMode,
} from '../types';
import {
  openPdfDocument,
  pauseThumbnailQueue,
  pdfjsLib,
  resumeThumbnailQueue,
} from '../lib/pdfWorker';
import { playBookmarkSound } from '../lib/sound';
import { isTauriRuntime } from '../lib/tauri';

interface ReaderViewProps {
  book: LibraryBook;
  theme: ReadingTheme;
  viewMode: ReaderViewMode;
  zoomMode: ZoomMode;
  customScale: number;
  timerRunning: boolean;
  checkRemoteBeforeOpen: () => Promise<BookProgress | null>;
  onUpdateProgress: (patch: Partial<BookProgress>, immediateCloud?: boolean) => void;
  onChangeTheme: (theme: ReadingTheme) => void;
  onChangeViewMode: (mode: ReaderViewMode) => void;
  onChangeZoom: (mode: ZoomMode, scale: number) => void;
  onOpenTimer: () => void;
  onBackToLibrary: () => void;
  onToast: (text: string, tone?: 'neutral' | 'accent' | 'error') => void;
  onHudVisibilityChange: (visible: boolean) => void;
}

type DrawerTab = 'toc' | 'bookmarks' | null;

interface PageDimension {
  width: number;
  height: number;
  exact: boolean;
}

interface OutlineItem {
  title: string;
  pageNumber: number | null;
  children: OutlineItem[];
}

const PAGE_GAP = 20;
const TOP_PADDING = 64;
const BOTTOM_PADDING = 104;

const THEME_ORDER: ReadingTheme[] = ['obsidian', 'warm-paper', 'original'];
const THEME_LABELS: Record<ReadingTheme, string> = {
  obsidian: 'Obsidian',
  'warm-paper': 'Warm Paper',
  original: 'Original',
};

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  theme: ReadingTheme;
  width: number;
  height: number;
  onNaturalDimension: (pageNumber: number, width: number, height: number) => void;
}

const PdfPageCanvas = memo(function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  theme,
  width,
  height,
  onNaturalDimension,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    const run = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        onNaturalDimension(pageNumber, baseViewport.width, baseViewport.height);

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        const backingWidth = Math.max(1, Math.floor(viewport.width * dpr));
        const backingHeight = Math.max(1, Math.floor(viewport.height * dpr));

        canvas.width = backingWidth;
        canvas.height = backingHeight;
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, backingWidth, backingHeight);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });

        await renderTask.promise;
        if (cancelled) return;
        setRendered(true);

        // Render selectable text layer over the canvas
        const textContainer = textLayerRef.current;
        if (textContainer && !cancelled) {
          textContainer.innerHTML = '';
          textContainer.style.setProperty('--scale-factor', String(viewport.scale));
          textContainer.style.setProperty('--user-unit', '1');
          const textContent = await page.getTextContent();
          if (cancelled) return;

          textLayerInstance = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          await textLayerInstance.render();
        }
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name !== 'RenderingCancelledException' && !cancelled) {
          // Silently ignore expected cancellation races during rapid scroll/zoom
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
      if (textLayerInstance) {
        try {
          textLayerInstance.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
    };
  }, [pdfDoc, pageNumber, scale, onNaturalDimension]);

  const shaderClass =
    theme === 'obsidian'
      ? 'folio-shader-obsidian'
      : theme === 'warm-paper'
        ? 'folio-shader-warm-paper'
        : 'folio-shader-original';

  return (
    <div
      style={{ width, height }}
      className={`relative overflow-hidden select-none ${
        theme === 'obsidian'
          ? 'bg-[#120F0C] ring-1 ring-hairline/50'
          : 'bg-[#F5F1E8] shadow-2xl shadow-black/45'
      }`}
    >
      {/* Shader-wrapped canvas */}
      <div className={`relative w-full h-full ${shaderClass}`}>
        <canvas
          ref={canvasRef}
          className={`block transition-opacity duration-150 ${rendered ? 'opacity-100' : 'opacity-0'}`}
        />
        {theme === 'warm-paper' && <div className="folio-warm-paper-tint" />}
      </div>

      {/* Unfiltered selectable text overlay */}
      <div ref={textLayerRef} className="folio-text-layer" />
    </div>
  );
});

async function resolveOutlineItems(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  rawItems: Awaited<ReturnType<pdfjsLib.PDFDocumentProxy['getOutline']>>
): Promise<OutlineItem[]> {
  if (!rawItems || rawItems.length === 0) return [];

  const results: OutlineItem[] = [];
  for (const item of rawItems) {
    let pageNumber: number | null = null;
    try {
      let dest = item.dest;
      if (typeof dest === 'string') {
        dest = await pdfDoc.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        const pageIndex = await pdfDoc.getPageIndex(dest[0]);
        pageNumber = pageIndex + 1;
      }
    } catch {
      pageNumber = null;
    }

    const children =
      item.items && item.items.length > 0
        ? await resolveOutlineItems(pdfDoc, item.items)
        : [];

    results.push({
      title: item.title || 'Untitled section',
      pageNumber,
      children,
    });
  }
  return results;
}

export function ReaderView({
  book,
  theme,
  viewMode,
  zoomMode,
  customScale,
  timerRunning,
  checkRemoteBeforeOpen,
  onUpdateProgress,
  onChangeTheme,
  onChangeViewMode,
  onChangeZoom,
  onOpenTimer,
  onBackToLibrary,
  onToast,
  onHudVisibilityChange,
}: ReaderViewProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState<number>(book.progress.total_pages || 0);
  const [pageDimensions, setPageDimensions] = useState<PageDimension[]>([]);
  const [outline, setOutline] = useState<OutlineItem[]>([]);

  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, book.progress.current_page || 1));
  const [scrollRatio, setScrollRatio] = useState<number>(book.progress.scroll_ratio || 0);
  const [isPositioned, setIsPositioned] = useState(false);

  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  const [hudPinned, setHudPinned] = useState(false);
  const [edgeHover, setEdgeHover] = useState(false);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(null);
  const [jumpModalOpen, setJumpModalOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('');
  const [scrubPreviewPage, setScrubPreviewPage] = useState<number | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const hasRestoredRef = useRef(false);
  const initialTargetRef = useRef<{ page: number; ratio: number }>({
    page: Math.max(1, book.progress.current_page || 1),
    ratio: book.progress.scroll_ratio || 0,
  });
  const currentPageRef = useRef(currentPage);
  const scrollRatioRef = useRef(scrollRatio);
  const pendingAnchorRef = useRef<{ page: number; ratio: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const cursorTimerRef = useRef<number | null>(null);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const isScrubbingRef = useRef(false);

  currentPageRef.current = currentPage;
  scrollRatioRef.current = scrollRatio;

  const hudVisible = hudPinned || edgeHover || drawerTab !== null || jumpModalOpen;

  useEffect(() => {
    onHudVisibilityChange(hudVisible);
    return () => onHudVisibilityChange(true);
  }, [hudVisible, onHudVisibilityChange]);

  // Observe scroll viewport dimensions
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF via instant byte-range streaming + check synced progress in parallel
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    hasRestoredRef.current = false;
    setIsPositioned(false);
    setLoadError(null);
    setPdfDoc(null);
    setOutline([]);

    // Pause background Library thumbnails so the active book gets 100% of PDF.js worker & I/O
    pauseThumbnailQueue();

    initialTargetRef.current = {
      page: Math.max(1, book.progress.current_page || 1),
      ratio: book.progress.scroll_ratio || 0,
    };

    const load = async () => {
      try {
        const [task, remoteNewer] = await Promise.all([
          openPdfDocument(book.file_path, book.file_size),
          checkRemoteBeforeOpen().catch(() => null),
        ]);
        loadingTask = task;

        if (cancelled) {
          task.destroy().catch(() => {});
          return;
        }

        if (remoteNewer) {
          const syncedPage = Math.max(1, remoteNewer.current_page || 1);
          const syncedRatio = remoteNewer.scroll_ratio || 0;
          if (syncedPage !== initialTargetRef.current.page) {
            onToast(`Synced to page ${syncedPage}`, 'accent');
          }
          initialTargetRef.current = { page: syncedPage, ratio: syncedRatio };
          setCurrentPage(syncedPage);
          setScrollRatio(syncedRatio);
        }

        loadedDoc = await task.promise;
        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }

        const total = loadedDoc.numPages;
        const clampedPage = Math.min(Math.max(1, initialTargetRef.current.page), total);
        initialTargetRef.current.page = clampedPage;

        // Read the target page's viewport directly so opening page 142 doesn't even wait on page 1
        const targetPageProxy = await loadedDoc.getPage(clampedPage);
        if (cancelled) return;

        const baseVp = targetPageProxy.getViewport({ scale: 1 });
        const initialDims: PageDimension[] = Array.from({ length: total }, (_, idx) => ({
          width: baseVp.width,
          height: baseVp.height,
          exact: idx === clampedPage - 1,
        }));

        setNumPages(total);
        setPageDimensions(initialDims);
        setCurrentPage(clampedPage);
        setPdfDoc(loadedDoc);

        onUpdateProgress({
          total_pages: total,
          current_page: clampedPage,
          scroll_ratio: initialTargetRef.current.ratio,
          last_read_at: new Date().toISOString(),
        });

        // Parse outline asynchronously so it never delays first page paint
        loadedDoc
          .getOutline()
          .then((raw) => (loadedDoc && !cancelled ? resolveOutlineItems(loadedDoc, raw) : []))
          .then((items) => {
            if (!cancelled) setOutline(items);
          })
          .catch(() => {});
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to open this PDF file.');
        }
      }
    };

    load();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        loadedDoc.destroy().catch(() => {});
      } else if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
      resumeThumbnailQueue();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.file_hash, book.file_path]);

  // Compute effective scale from zoom mode & viewport size
  const effectiveScale = useMemo(() => {
    const baseWidth = pageDimensions[0]?.width || 612;
    const baseHeight = pageDimensions[0]?.height || 792;
    const vw = Math.max(viewportSize.width, 320);
    const vh = Math.max(viewportSize.height, 320);

    if (zoomMode === 'fit-width') {
      const targetWidth = Math.min(vw - 72, 1180);
      return Math.min(Math.max(targetWidth / baseWidth, 0.45), 3.0);
    }
    if (zoomMode === 'fit-page') {
      const wScale = (vw - 72) / baseWidth;
      const hScale = (vh - 88) / baseHeight;
      return Math.min(Math.max(Math.min(wScale, hScale), 0.4), 3.0);
    }
    return customScale;
  }, [zoomMode, customScale, viewportSize.width, viewportSize.height, pageDimensions]);

  // Compute virtual scroll layout for all pages
  const { pageLayouts, totalHeight } = useMemo(() => {
    let top = TOP_PADDING;
    const layouts = pageDimensions.map((dim, idx) => {
      const width = Math.round(dim.width * effectiveScale);
      const height = Math.round(dim.height * effectiveScale);
      const item = { pageNumber: idx + 1, width, height, top };
      top += height + PAGE_GAP;
      return item;
    });
    return {
      pageLayouts: layouts,
      totalHeight: layouts.length > 0 ? top - PAGE_GAP + BOTTOM_PADDING : 0,
    };
  }, [pageDimensions, effectiveScale]);

  // Refine individual page dimensions dynamically without causing scroll jump
  const handleNaturalDimension = useCallback(
    (pageNumber: number, naturalWidth: number, naturalHeight: number) => {
      setPageDimensions((prev) => {
        const idx = pageNumber - 1;
        const current = prev[idx];
        if (!current) return prev;
        if (
          current.exact &&
          Math.abs(current.width - naturalWidth) < 0.5 &&
          Math.abs(current.height - naturalHeight) < 0.5
        ) {
          return prev;
        }

        const deltaHeight = (naturalHeight - current.height) * effectiveScale;
        if (
          viewMode === 'continuous' &&
          pageNumber < currentPageRef.current &&
          Math.abs(deltaHeight) > 0.5 &&
          scrollContainerRef.current
        ) {
          scrollContainerRef.current.scrollTop += deltaHeight;
        }

        const next = [...prev];
        next[idx] = { width: naturalWidth, height: naturalHeight, exact: true };
        return next;
      });
    },
    [effectiveScale, viewMode]
  );

  // Instant restore BEFORE browser paint (zero flash of page 1, no cancellable rAF race)
  useLayoutEffect(() => {
    if (!pdfDoc || pageLayouts.length === 0 || viewportSize.width === 0) return;
    if (hasRestoredRef.current) return;

    const container = scrollContainerRef.current;
    const target = initialTargetRef.current;

    if (viewMode === 'continuous' && container) {
      const layout = pageLayouts[Math.min(target.page - 1, pageLayouts.length - 1)];
      if (layout) {
        container.scrollTop = Math.max(0, layout.top + target.ratio * layout.height - 16);
      }
    }

    hasRestoredRef.current = true;
    setIsPositioned(true);
  }, [pdfDoc, pageLayouts, viewportSize.width, viewMode]);

  // Preserve reading position across zoom or mode transitions
  useLayoutEffect(() => {
    if (!pendingAnchorRef.current || pageLayouts.length === 0) return;
    const anchor = pendingAnchorRef.current;
    pendingAnchorRef.current = null;

    if (viewMode === 'continuous' && scrollContainerRef.current) {
      const layout = pageLayouts[Math.min(anchor.page - 1, pageLayouts.length - 1)];
      if (layout) {
        scrollContainerRef.current.scrollTop = Math.max(
          0,
          layout.top + anchor.ratio * layout.height - 16
        );
      }
    }
  }, [pageLayouts, viewMode]);

  const jumpToPage = useCallback(
    (page: number, ratio = 0, smooth = false) => {
      if (numPages <= 0) return;
      const clamped = Math.min(Math.max(1, Math.round(page)), numPages);
      setCurrentPage(clamped);
      setScrollRatio(ratio);

      if (viewMode === 'continuous' && scrollContainerRef.current && pageLayouts[clamped - 1]) {
        const layout = pageLayouts[clamped - 1];
        const targetTop = Math.max(0, layout.top + ratio * layout.height - 16);
        scrollContainerRef.current.scrollTo({
          top: targetTop,
          behavior: smooth ? 'smooth' : 'auto',
        });
      }

      onUpdateProgress({
        current_page: clamped,
        scroll_ratio: ratio,
        is_finished: clamped >= numPages && numPages > 1 ? true : book.progress.is_finished,
        last_read_at: new Date().toISOString(),
      });
    },
    [numPages, viewMode, pageLayouts, onUpdateProgress, book.progress.is_finished]
  );

  // Track scroll position in continuous mode via binary search over pageLayouts
  const handleScroll = useCallback(() => {
    if (viewMode !== 'continuous' || !hasRestoredRef.current) return;
    const container = scrollContainerRef.current;
    if (!container || pageLayouts.length === 0) return;

    const scrollTop = container.scrollTop;
    const probeY = scrollTop + Math.min(container.clientHeight * 0.25, 160);

    let lo = 0;
    let hi = pageLayouts.length - 1;
    let found = 0;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const item = pageLayouts[mid];
      if (probeY < item.top) {
        hi = mid - 1;
      } else if (probeY > item.top + item.height + PAGE_GAP) {
        lo = mid + 1;
      } else {
        found = mid;
        break;
      }
      found = lo < pageLayouts.length ? lo : pageLayouts.length - 1;
    }

    const active = pageLayouts[found];
    if (!active) return;

    const ratio = Math.min(
      1,
      Math.max(0, (scrollTop - active.top + 16) / Math.max(active.height, 1))
    );

    if (active.pageNumber !== currentPageRef.current) {
      setCurrentPage(active.pageNumber);
    }
    setScrollRatio(ratio);

    const finished =
      active.pageNumber >= numPages && numPages > 1 && ratio > 0.5
        ? true
        : book.progress.is_finished;

    onUpdateProgress({
      current_page: active.pageNumber,
      scroll_ratio: Number(ratio.toFixed(4)),
      is_finished: finished,
      last_read_at: new Date().toISOString(),
    });
  }, [viewMode, pageLayouts, numPages, book.progress.is_finished, onUpdateProgress]);

  // Zoom helpers keeping reading position anchored & persisting zoom across relaunches
  const applyZoom = useCallback(
    (nextMode: ZoomMode, nextScale?: number) => {
      pendingAnchorRef.current = {
        page: currentPageRef.current,
        ratio: scrollRatioRef.current,
      };
      const clampedScale =
        nextScale !== undefined
          ? Math.min(3.5, Math.max(0.4, Number(nextScale.toFixed(2))))
          : customScale;
      onChangeZoom(nextMode, clampedScale);
    },
    [customScale, onChangeZoom]
  );

  const zoomIn = useCallback(() => {
    applyZoom('custom', effectiveScale + 0.15);
  }, [applyZoom, effectiveScale]);

  const zoomOut = useCallback(() => {
    applyZoom('custom', effectiveScale - 0.15);
  }, [applyZoom, effectiveScale]);

  const cycleTheme = useCallback(() => {
    const idx = THEME_ORDER.indexOf(theme);
    const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    onChangeTheme(next);
    onToast(`Theme: ${THEME_LABELS[next]}`);
  }, [theme, onChangeTheme, onToast]);

  // Bookmark toggle for current page
  const currentBookmarks = book.progress.bookmarks ?? [];
  const isCurrentPageBookmarked = currentBookmarks.some((b) => b.page === currentPage);

  const toggleBookmark = useCallback(() => {
    const existing = currentBookmarks.find((b) => b.page === currentPage);
    let nextBookmarks: Bookmark[];
    if (existing) {
      nextBookmarks = currentBookmarks.filter((b) => b.page !== currentPage);
      onToast(`Removed bookmark on page ${currentPage}`);
    } else {
      const created: Bookmark = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        page: currentPage,
        note: '',
        created_at: new Date().toISOString(),
      };
      nextBookmarks = [...currentBookmarks, created].sort((a, b) => a.page - b.page);
      playBookmarkSound();
      onToast(`Bookmarked page ${currentPage}`, 'accent');
    }
    onUpdateProgress({ bookmarks: nextBookmarks }, true);
  }, [currentBookmarks, currentPage, onToast, onUpdateProgress]);

  const updateBookmarkNote = useCallback(
    (id: string, note: string) => {
      const next = currentBookmarks.map((b) => (b.id === id ? { ...b, note } : b));
      onUpdateProgress({ bookmarks: next });
    },
    [currentBookmarks, onUpdateProgress]
  );

  const removeBookmark = useCallback(
    (id: string) => {
      const next = currentBookmarks.filter((b) => b.id !== id);
      onUpdateProgress({ bookmarks: next }, true);
    },
    [currentBookmarks, onUpdateProgress]
  );

  const toggleFullscreen = useCallback(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    win
      .isFullscreen()
      .then((fs) => win.setFullscreen(!fs))
      .catch(() => {});
  }, []);

  // Sync folio-cursor-hidden directly onto <html> so WebView2 on Windows desktop reliably hides the cursor
  useEffect(() => {
    const shouldHide = cursorHidden && !hudVisible;
    document.documentElement.classList.toggle('folio-cursor-hidden', shouldHide);
    return () => {
      document.documentElement.classList.remove('folio-cursor-hidden');
    };
  }, [cursorHidden, hudVisible]);

  // Global mouse edge detection for auto-hiding HUD + YouTube-style idle cursor hide (with 6px desktop mouse deadzone)
  useEffect(() => {
    const resetCursorIdle = (allowHide: boolean) => {
      setCursorHidden(false);
      if (cursorTimerRef.current) {
        window.clearTimeout(cursorTimerRef.current);
        cursorTimerRef.current = null;
      }
      if (allowHide) {
        cursorTimerRef.current = window.setTimeout(() => {
          setCursorHidden(true);
          cursorTimerRef.current = null;
        }, 2200);
      }
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      // Ignore tiny 1-5px desktop mouse DPI micro-jitter so cursor actually hides on PC
      const prev = lastMousePosRef.current;
      if (prev && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        return;
      }
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };

      const nearTop = e.clientY <= 108;
      const nearBottom = window.innerHeight - e.clientY <= 92;
      if (nearTop || nearBottom) {
        if (hideTimerRef.current) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        setEdgeHover(true);
        resetCursorIdle(false);
      } else if (!isScrubbingRef.current) {
        if (!hideTimerRef.current) {
          hideTimerRef.current = window.setTimeout(() => {
            setEdgeHover(false);
            hideTimerRef.current = null;
          }, 900);
        }
        resetCursorIdle(!hudPinned && drawerTab === null && !jumpModalOpen);
      }
    };

    const handleMouseDown = () => {
      resetCursorIdle(!hudPinned && !edgeHover && drawerTab === null && !jumpModalOpen);
    };

    // Start idle timer on initial mount / when HUD closes
    if (!hudPinned && !edgeHover && drawerTab === null && !jumpModalOpen) {
      cursorTimerRef.current = window.setTimeout(() => {
        setCursorHidden(true);
        cursorTimerRef.current = null;
      }, 2200);
    } else {
      setCursorHidden(false);
    }

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mousedown', handleMouseDown, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mousedown', handleMouseDown);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (cursorTimerRef.current) {
        window.clearTimeout(cursorTimerRef.current);
        cursorTimerRef.current = null;
      }
    };
  }, [hudPinned, edgeHover, drawerTab, jumpModalOpen]);

  // Ctrl + Wheel zooming
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (e.deltaY < 0) {
          applyZoom('custom', effectiveScale + 0.12);
        } else {
          applyZoom('custom', effectiveScale - 0.12);
        }
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [applyZoom, effectiveScale]);

  // Complete reader keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (jumpModalOpen) {
          setJumpModalOpen(false);
          return;
        }
        if (drawerTab !== null) {
          setDrawerTab(null);
          return;
        }
        onBackToLibrary();
        return;
      }

      if (isInput) return;

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          zoomIn();
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          zoomOut();
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          applyZoom('fit-width');
          return;
        }
        return;
      }

      const key = e.key.toLowerCase();

      if (e.key === 'F11' || key === 'f') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (key === 't') {
        e.preventDefault();
        cycleTheme();
        return;
      }
      if (key === 'b') {
        e.preventDefault();
        toggleBookmark();
        return;
      }
      if (key === 'g') {
        e.preventDefault();
        setJumpInput(String(currentPageRef.current));
        setJumpModalOpen(true);
        return;
      }
      if (key === 'h') {
        e.preventDefault();
        setHudPinned((prev) => !prev);
        return;
      }
      if (key === 'm') {
        e.preventDefault();
        onOpenTimer();
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        jumpToPage(currentPageRef.current + 1, 0, false);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToPage(currentPageRef.current - 1, 0, false);
        return;
      }

      if (key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (viewMode === 'single') {
          jumpToPage(currentPageRef.current + 1, 0, false);
        } else {
          scrollContainerRef.current?.scrollBy({ top: 220, behavior: 'smooth' });
        }
        return;
      }

      if (key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (viewMode === 'single') {
          jumpToPage(currentPageRef.current - 1, 0, false);
        } else {
          scrollContainerRef.current?.scrollBy({ top: -220, behavior: 'smooth' });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    jumpModalOpen,
    drawerTab,
    onBackToLibrary,
    zoomIn,
    zoomOut,
    applyZoom,
    toggleFullscreen,
    cycleTheme,
    toggleBookmark,
    jumpToPage,
    viewMode,
    onOpenTimer,
  ]);

  // Scrubber drag handling
  const resolveScrubPage = (clientX: number): number => {
    const bar = scrubberRef.current;
    if (!bar || numPages <= 1) return 1;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(rect.width, 1)));
    return Math.min(numPages, Math.max(1, Math.round(ratio * (numPages - 1)) + 1));
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    isScrubbingRef.current = true;
    const targetPage = resolveScrubPage(e.clientX);
    setScrubPreviewPage(targetPage);
    jumpToPage(targetPage, 0, false);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const hoverPage = resolveScrubPage(e.clientX);
    setScrubPreviewPage(hoverPage);
    if (isScrubbingRef.current) {
      jumpToPage(hoverPage, 0, false);
    }
  };

  const handleScrubPointerUp = () => {
    isScrubbingRef.current = false;
    setScrubPreviewPage(null);
  };

  // Virtualized window: only mount currentPage - 2 through currentPage + 2
  const visiblePageNumbers = useMemo(() => {
    if (!pdfDoc || numPages <= 0) return [];
    if (viewMode === 'single') {
      return [Math.min(Math.max(1, currentPage), numPages)];
    }
    const start = Math.max(1, currentPage - 2);
    const end = Math.min(numPages, currentPage + 2);
    const list: number[] = [];
    for (let p = start; p <= end; p++) {
      list.push(p);
    }
    return list;
  }, [pdfDoc, numPages, currentPage, viewMode]);

  const progressPct = numPages > 0 ? Math.round((currentPage / numPages) * 100) : 0;

  const readerBackdropClass =
    theme === 'obsidian'
      ? 'bg-[#11100E]'
      : theme === 'warm-paper'
        ? 'bg-[#EAE3D7]'
        : 'bg-[#EFEAE0]';

  const renderOutlineTree = (items: OutlineItem[], depth = 0) =>
    items.map((item, idx) => (
      <div key={`${depth}-${idx}-${item.title}`}>
        <button
          type="button"
          disabled={item.pageNumber === null}
          onClick={() => {
            if (item.pageNumber !== null) {
              jumpToPage(item.pageNumber, 0, false);
            }
          }}
          style={{ paddingLeft: `${12 + depth * 14}px` }}
          className="w-full flex items-center justify-between gap-3 pr-3 py-2 text-left text-xs rounded-md text-parchment/85 hover:bg-surface-hover hover:text-parchment disabled:opacity-45 transition-colors duration-150"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {item.children.length > 0 && (
              <ChevronRight className="h-3 w-3 shrink-0 text-muted" />
            )}
            <span className="truncate">{item.title}</span>
          </span>
          {item.pageNumber !== null && (
            <span className="font-mono text-[11px] text-muted shrink-0 tabular-nums">
              {item.pageNumber}
            </span>
          )}
        </button>
        {item.children.length > 0 && renderOutlineTree(item.children, depth + 1)}
      </div>
    ));

  return (
    <div
      className={`relative flex-1 overflow-hidden ${readerBackdropClass} transition-colors duration-200 ${
        cursorHidden && !hudVisible ? 'folio-cursor-hidden' : ''
      }`}
    >
      {/* Loading / Error State */}
      {loadError ? (
        <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-4">
          <div className="font-serif text-xl text-parchment">Could not open PDF</div>
          <p className="text-xs text-muted max-w-md">{loadError}</p>
          <button
            type="button"
            onClick={onBackToLibrary}
            className="rounded-lg border border-hairline bg-surface px-4 py-2 text-xs text-parchment hover:bg-surface-hover"
          >
            Return to Library
          </button>
        </div>
      ) : (
        /* Scroll Viewport */
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className={`h-full w-full overflow-auto transition-opacity duration-150 ${
            isPositioned ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {pdfDoc && viewMode === 'continuous' && (
            <div
              className="relative mx-auto"
              style={{
                height: `${totalHeight}px`,
                minWidth: '100%',
              }}
            >
              {visiblePageNumbers.map((pageNum) => {
                const layout = pageLayouts[pageNum - 1];
                if (!layout) return null;
                return (
                  <div
                    key={pageNum}
                    style={{
                      position: 'absolute',
                      top: `${layout.top}px`,
                      left: '50%',
                      transform: 'translateX(-50%)',
                    }}
                  >
                    <PdfPageCanvas
                      pdfDoc={pdfDoc}
                      pageNumber={pageNum}
                      scale={effectiveScale}
                      theme={theme}
                      width={layout.width}
                      height={layout.height}
                      onNaturalDimension={handleNaturalDimension}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {pdfDoc && viewMode === 'single' && (
            <div className="min-h-full flex items-center justify-center py-14 px-8">
              {visiblePageNumbers.map((pageNum) => {
                const layout = pageLayouts[pageNum - 1];
                if (!layout) return null;
                return (
                  <PdfPageCanvas
                    key={pageNum}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    scale={effectiveScale}
                    theme={theme}
                    width={layout.width}
                    height={layout.height}
                    onNaturalDimension={handleNaturalDimension}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Subtle loading indicator while restoring page before reveal */}
      {!loadError && !isPositioned && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <div className="h-5 w-5 rounded-full border-2 border-hairline border-t-copper animate-spin" />
            <span className="font-serif italic text-sm text-muted">
              Opening {book.progress.display_title}…
            </span>
          </div>
        </div>
      )}

      {/* Top Auto-Hiding HUD (sits neatly below fixed 38px TitleBar) */}
      <div
        className={`absolute top-[48px] inset-x-4 z-30 flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface/92 backdrop-blur-md px-3 py-1.5 shadow-2xl transition-all duration-150 ${
          hudVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
      >
        {/* Left: Back & Book Title */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToLibrary}
            title="Back to Library (Esc)"
            className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Library</span>
          </button>

          <div className="h-4 w-px bg-hairline" />

          <div className="truncate font-serif text-sm text-parchment max-w-[260px] lg:max-w-[360px]">
            {book.progress.display_title}
          </div>
        </div>

        {/* Right: Reader Tools */}
        <div className="flex items-center gap-1 shrink-0">
          {/* TOC Drawer */}
          <button
            type="button"
            onClick={() => setDrawerTab((prev) => (prev === 'toc' ? null : 'toc'))}
            title="Table of Contents"
            className={`rounded-lg p-1.5 transition-colors duration-150 ${
              drawerTab === 'toc'
                ? 'bg-surface-hover text-copper'
                : 'text-muted hover:text-parchment hover:bg-surface-hover'
            }`}
          >
            <List className="h-4 w-4" />
          </button>

          {/* Bookmarks Drawer */}
          <button
            type="button"
            onClick={() => setDrawerTab((prev) => (prev === 'bookmarks' ? null : 'bookmarks'))}
            title="Bookmarks"
            className={`relative rounded-lg p-1.5 transition-colors duration-150 ${
              drawerTab === 'bookmarks'
                ? 'bg-surface-hover text-copper'
                : 'text-muted hover:text-parchment hover:bg-surface-hover'
            }`}
          >
            <BookmarkIcon className="h-4 w-4" />
            {currentBookmarks.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 h-3.5 min-w-[14px] rounded-full bg-copper px-1 font-mono text-[9px] font-medium leading-[14px] text-obsidian text-center tabular-nums">
                {currentBookmarks.length}
              </span>
            )}
          </button>

          {/* Toggle Bookmark on Current Page */}
          <button
            type="button"
            onClick={toggleBookmark}
            title={isCurrentPageBookmarked ? 'Remove bookmark (B)' : 'Bookmark this page (B)'}
            className={`rounded-lg px-2 py-1.5 flex items-center gap-1 text-xs transition-colors duration-150 ${
              isCurrentPageBookmarked
                ? 'bg-copper/15 text-copper'
                : 'text-muted hover:text-parchment hover:bg-surface-hover'
            }`}
          >
            {isCurrentPageBookmarked ? (
              <BookmarkCheck className="h-3.5 w-3.5" />
            ) : (
              <BookmarkIcon className="h-3.5 w-3.5" />
            )}
          </button>

          <div className="mx-1 h-4 w-px bg-hairline" />

          {/* Theme Switcher */}
          <button
            type="button"
            onClick={cycleTheme}
            title="Cycle Reading Theme (T)"
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <Sun className="h-3.5 w-3.5 text-copper" />
            <span className="hidden md:inline">{THEME_LABELS[theme]}</span>
          </button>

          <div className="mx-1 h-4 w-px bg-hairline" />

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 rounded-lg border border-hairline bg-obsidian/70 p-0.5">
            <button
              type="button"
              onClick={() => applyZoom('fit-width')}
              title="Fit Width (Ctrl+0)"
              className={`rounded px-2 py-1 text-[11px] transition-colors duration-150 ${
                zoomMode === 'fit-width'
                  ? 'bg-surface-hover text-copper'
                  : 'text-muted hover:text-parchment'
              }`}
            >
              Width
            </button>
            <button
              type="button"
              onClick={() => applyZoom('fit-page')}
              title="Fit Page"
              className={`rounded px-2 py-1 text-[11px] transition-colors duration-150 ${
                zoomMode === 'fit-page'
                  ? 'bg-surface-hover text-copper'
                  : 'text-muted hover:text-parchment'
              }`}
            >
              Page
            </button>
            <button
              type="button"
              onClick={zoomOut}
              title="Zoom Out (Ctrl+−)"
              className="rounded p-1 text-muted hover:text-parchment hover:bg-surface-hover"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="min-w-[40px] text-center font-mono text-[11px] text-parchment/90 tabular-nums">
              {Math.round(effectiveScale * 100)}%
            </span>
            <button
              type="button"
              onClick={zoomIn}
              title="Zoom In (Ctrl++)"
              className="rounded p-1 text-muted hover:text-parchment hover:bg-surface-hover"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          {/* Continuous vs Single Page Toggle */}
          <button
            type="button"
            onClick={() => {
              pendingAnchorRef.current = {
                page: currentPageRef.current,
                ratio: 0,
              };
              const nextMode: ReaderViewMode = viewMode === 'continuous' ? 'single' : 'continuous';
              onChangeViewMode(nextMode);
              onToast(nextMode === 'continuous' ? 'Continuous scroll' : 'Single-page view');
            }}
            title={
              viewMode === 'continuous'
                ? 'Switch to Single-Page view'
                : 'Switch to Continuous Scroll'
            }
            className="rounded-lg p-1.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            {viewMode === 'continuous' ? (
              <ScrollText className="h-4 w-4" />
            ) : (
              <Columns2 className="h-4 w-4" />
            )}
          </button>

          {/* Quiet Focus Timer trigger (no distracting countdown shown) */}
          <button
            type="button"
            onClick={onOpenTimer}
            title={timerRunning ? 'Focus Timer running (M)' : 'Focus Timer (M)'}
            className={`relative rounded-lg p-1.5 transition-colors duration-150 ${
              timerRunning
                ? 'text-copper hover:bg-surface-hover'
                : 'text-muted hover:text-parchment hover:bg-surface-hover'
            }`}
          >
            <Timer className="h-3.5 w-3.5" />
            {timerRunning && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-copper animate-pulse-subtle" />
            )}
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
            className="rounded-lg p-1.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom Auto-Hiding Scrubber HUD */}
      <div
        className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-[min(640px,calc(100%-32px))] rounded-xl border border-hairline bg-surface/92 backdrop-blur-md px-4 py-2.5 shadow-2xl transition-all duration-150 ${
          hudVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-4">
          {/* Interactive Progress Track with Bookmark Markers */}
          <div
            ref={scrubberRef}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
            onPointerUp={handleScrubPointerUp}
            onPointerLeave={() => {
              if (!isScrubbingRef.current) setScrubPreviewPage(null);
            }}
            className="relative flex-1 h-5 flex items-center cursor-pointer group"
          >
            {/* Track background */}
            <div className="w-full h-[3px] rounded-full bg-hairline group-hover:h-[4px] transition-all duration-150 relative">
              {/* Copper progress fill */}
              <div
                className="h-full rounded-full bg-copper"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Bookmark pins on track */}
            {numPages > 1 &&
              currentBookmarks.map((bm) => {
                const leftPct = ((bm.page - 1) / (numPages - 1)) * 100;
                return (
                  <button
                    key={bm.id}
                    type="button"
                    title={bm.note ? `Page ${bm.page} — ${bm.note}` : `Bookmark · Page ${bm.page}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpToPage(bm.page, 0, false);
                    }}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-2.5 w-1 rounded-full bg-parchment hover:bg-copper hover:scale-y-125 transition-transform duration-150"
                  />
                );
              })}

            {/* Current thumb dot */}
            <div
              style={{ left: `${progressPct}%` }}
              className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full bg-copper ring-2 ring-surface shadow"
            />

            {/* Hover/Scrub preview pill */}
            {scrubPreviewPage !== null && numPages > 1 && (
              <div
                style={{
                  left: `${((scrubPreviewPage - 1) / (numPages - 1)) * 100}%`,
                }}
                className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded bg-obsidian border border-hairline px-2 py-0.5 font-mono text-[10px] text-parchment shadow-md tabular-nums whitespace-nowrap"
              >
                Page {scrubPreviewPage}
              </div>
            )}
          </div>

          {/* Clickable Page Indicator (opens Jump to Page modal) */}
          <button
            type="button"
            onClick={() => {
              setJumpInput(String(currentPage));
              setJumpModalOpen(true);
            }}
            title="Jump to page (G)"
            className="shrink-0 font-mono text-xs text-parchment/90 hover:text-copper transition-colors duration-150 tabular-nums"
          >
            {currentPage} / {numPages || '—'} · {progressPct}%
          </button>
        </div>
      </div>

      {/* Slide-Over Sidebar Drawer (TOC / Bookmarks) */}
      {drawerTab && (
        <aside className="absolute top-[102px] bottom-4 right-4 z-40 w-80 flex flex-col rounded-xl border border-hairline bg-surface/96 backdrop-blur-md shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <div className="flex items-center gap-1 rounded-lg bg-obsidian p-0.5 border border-hairline">
              <button
                type="button"
                onClick={() => setDrawerTab('toc')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                  drawerTab === 'toc' ? 'bg-surface-hover text-parchment' : 'text-muted hover:text-parchment'
                }`}
              >
                Contents
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('bookmarks')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                  drawerTab === 'bookmarks'
                    ? 'bg-surface-hover text-parchment'
                    : 'text-muted hover:text-parchment'
                }`}
              >
                Bookmarks ({currentBookmarks.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setDrawerTab(null)}
              className="rounded p-1 text-muted hover:text-parchment hover:bg-surface-hover"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5">
            {drawerTab === 'toc' ? (
              outline.length > 0 ? (
                <div className="space-y-0.5">{renderOutlineTree(outline)}</div>
              ) : (
                <div className="py-12 px-4 text-center space-y-1.5">
                  <p className="font-serif text-sm text-parchment/90">No Table of Contents</p>
                  <p className="text-xs text-muted">
                    This PDF does not include embedded outline bookmarks.
                  </p>
                </div>
              )
            ) : currentBookmarks.length > 0 ? (
              <div className="space-y-2">
                {currentBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="rounded-lg border border-hairline bg-obsidian/70 p-2.5 space-y-2 hover:border-copper/40 transition-colors duration-150"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => jumpToPage(bm.page, 0, false)}
                        className="font-mono text-xs text-copper hover:underline tabular-nums"
                      >
                        Page {bm.page}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeBookmark(bm.id)}
                        aria-label="Remove bookmark"
                        className="rounded p-1 text-muted hover:text-red-400 hover:bg-surface-hover"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={bm.note}
                      onChange={(e) => updateBookmarkNote(bm.id, e.target.value)}
                      placeholder="Add a brief note…"
                      className="w-full rounded border border-transparent bg-surface px-2 py-1 text-xs text-parchment placeholder:text-muted/50 focus:border-copper/60 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 px-4 text-center space-y-2">
                <p className="font-serif text-sm text-parchment/90">No bookmarks yet</p>
                <p className="text-xs text-muted">
                  Press <kbd className="rounded border border-hairline bg-obsidian px-1.5 py-0.5 font-mono text-[10px]">B</kbd> while reading to bookmark the current page.
                </p>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Quick "Jump to Page" Modal (G) */}
      {jumpModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setJumpModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(jumpInput, 10);
              if (Number.isFinite(parsed) && parsed >= 1 && parsed <= numPages) {
                jumpToPage(parsed, 0, false);
              }
              setJumpModalOpen(false);
            }}
            className="w-72 rounded-xl border border-hairline bg-surface p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base text-parchment">Jump to Page</h3>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                1–{numPages}
              </span>
            </div>
            <input
              type="number"
              min={1}
              max={numPages || 1}
              autoFocus
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 font-mono text-sm text-parchment focus:border-copper focus:outline-none tabular-nums"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setJumpModalOpen(false)}
                className="rounded-lg border border-hairline px-3 py-1.5 text-xs text-muted hover:text-parchment"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-copper px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F3] hover:bg-[#3F6D5B]"
              >
                Go
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
