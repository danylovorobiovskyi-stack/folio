import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  DEFAULT_STATE,
  createInitialProgress,
  guessBookCategory,
  type AppSettings,
  type AppState,
  type BookProgress,
  type LibraryBook,
  type PeerSyncReport,
  type ReaderViewMode,
  type ReadingTheme,
  type ScannedBook,
  type SyncStatus,
  type ToastMessage,
  type UpdateInfo,
} from './types';
import {
  checkForUpdate,
  installUpdate,
  isTauriRuntime,
  loadLocalState,
  pickBooksFolder,
  readFolderProgress,
  saveLocalState,
  scanLibrary,
  writeFolderProgress,
} from './lib/tauri';
import {
  fetchAllRemoteBooks,
  fetchRemoteBook,
  isRemoteStrictlyNewer,
  isSupabaseConfigured,
  mergeLibraryProgress,
  upsertBookProgress,
  upsertBooksBatch,
} from './lib/supabase';
import { TitleBar } from './components/TitleBar';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { SettingsModal } from './components/SettingsModal';
import { SyncModal } from './components/SyncModal';

const LOCAL_SAVE_DEBOUNCE_MS = 400;
const FOLDER_SYNC_DEBOUNCE_MS = 1200;
const CLOUD_SYNC_DEBOUNCE_MS = 2500;

export function App() {
  const [appState, setAppState] = useState<AppState>(DEFAULT_STATE);
  const [scannedBooks, setScannedBooks] = useState<ScannedBook[]>([]);
  const [activeBookHash, setActiveBookHash] = useState<string | null>(null);
  const [isBooting, setIsBooting] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local-only');
  const [isSyncing, setIsSyncing] = useState(false);
  const [readerHudVisible, setReaderHudVisible] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const stateRef = useRef<AppState>(appState);
  stateRef.current = appState;

  // Apply Nordic Light / Nordic Dark class to <html>
  useEffect(() => {
    const isDark = appState.settings.ui_theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
  }, [appState.settings.ui_theme]);

  const localSaveTimerRef = useRef<number | null>(null);
  const folderSyncTimerRef = useRef<number | null>(null);
  const cloudSyncTimerRef = useRef<number | null>(null);
  const dirtyFolderSyncRef = useRef<boolean>(false);
  const dirtyCloudHashesRef = useRef<Set<string>>(new Set());
  const toastIdRef = useRef(0);

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'neutral') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  // Debounced atomic local write (400ms)
  const scheduleLocalSave = useCallback((nextState: AppState) => {
    stateRef.current = nextState;
    if (localSaveTimerRef.current) {
      window.clearTimeout(localSaveTimerRef.current);
    }
    localSaveTimerRef.current = window.setTimeout(() => {
      localSaveTimerRef.current = null;
      saveLocalState(stateRef.current).catch(() => {});
    }, LOCAL_SAVE_DEBOUNCE_MS);
  }, []);

  const flushLocalSaveNow = useCallback(async () => {
    if (localSaveTimerRef.current) {
      window.clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = null;
    }
    try {
      await saveLocalState(stateRef.current);
    } catch {
      // Ignore write failure on shutdown
    }
  }, []);

  // Compute sync badge label for TitleBar tooltip
  const syncModeLabel = useMemo(() => {
    const hasFolder = Boolean(appState.settings.folder_sync_enabled && appState.settings.books_dir);
    const hasCloud = isSupabaseConfigured(
      appState.settings.supabase_url,
      appState.settings.supabase_anon_key
    );
    if (hasFolder && hasCloud) return 'Folder Sync + Supabase Cloud active';
    if (hasFolder) return 'Folder Sync active (.folio-progress.json via Syncthing)';
    if (hasCloud) return 'Supabase Cloud sync active';
    return 'Local only';
  }, [
    appState.settings.folder_sync_enabled,
    appState.settings.books_dir,
    appState.settings.supabase_url,
    appState.settings.supabase_anon_key,
  ]);

  // Merge and write .folio-progress.json inside books_dir (Syncthing-safe)
  const syncFolderProgress = useCallback(
    async (forceWrite = false): Promise<boolean> => {
      const { books_dir, folder_sync_enabled, supabase_url, supabase_anon_key } =
        stateRef.current.settings;
      const hasCloud = isSupabaseConfigured(supabase_url, supabase_anon_key);

      if (!folder_sync_enabled || !books_dir) {
        if (!hasCloud) setSyncStatus('local-only');
        dirtyFolderSyncRef.current = false;
        return false;
      }

      try {
        const diskBooks = await readFolderProgress(books_dir);
        const { mergedBooks, localNewerToPush, remoteAppliedCount } = mergeLibraryProgress(
          stateRef.current.books,
          diskBooks
        );

        let workingBooks = stateRef.current.books;
        if (remoteAppliedCount > 0) {
          workingBooks = mergedBooks;
          const nextState: AppState = {
            ...stateRef.current,
            books: mergedBooks,
          };
          setAppState(nextState);
          scheduleLocalSave(nextState);
        }

        if (forceWrite || dirtyFolderSyncRef.current || localNewerToPush.length > 0) {
          dirtyFolderSyncRef.current = false;
          const finalMerged = await writeFolderProgress(books_dir, workingBooks);
          // Apply any concurrent updates that landed right as we wrote
          const postMerge = mergeLibraryProgress(stateRef.current.books, finalMerged);
          if (postMerge.remoteAppliedCount > 0) {
            const nextState: AppState = {
              ...stateRef.current,
              books: postMerge.mergedBooks,
            };
            setAppState(nextState);
            scheduleLocalSave(nextState);
          }
        }

        if (!hasCloud) {
          setSyncStatus('synced');
        }
        return true;
      } catch {
        if (!hasCloud) {
          setSyncStatus('offline');
        }
        return false;
      }
    },
    [scheduleLocalSave]
  );

  const flushFolderSyncNow = useCallback(async () => {
    if (folderSyncTimerRef.current) {
      window.clearTimeout(folderSyncTimerRef.current);
      folderSyncTimerRef.current = null;
    }
    if (!dirtyFolderSyncRef.current) return;
    await syncFolderProgress(true);
  }, [syncFolderProgress]);

  const scheduleFolderSync = useCallback(
    (immediate = false) => {
      const { books_dir, folder_sync_enabled } = stateRef.current.settings;
      if (!folder_sync_enabled || !books_dir) return;

      dirtyFolderSyncRef.current = true;
      if (immediate) {
        flushFolderSyncNow();
        return;
      }

      if (folderSyncTimerRef.current) {
        window.clearTimeout(folderSyncTimerRef.current);
      }
      folderSyncTimerRef.current = window.setTimeout(() => {
        folderSyncTimerRef.current = null;
        flushFolderSyncNow();
      }, FOLDER_SYNC_DEBOUNCE_MS);
    },
    [flushFolderSyncNow]
  );

  // Push any dirty books to Supabase immediately
  const flushCloudSyncNow = useCallback(async () => {
    if (cloudSyncTimerRef.current) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }

    const { supabase_url, supabase_anon_key, folder_sync_enabled, books_dir } =
      stateRef.current.settings;
    if (!isSupabaseConfigured(supabase_url, supabase_anon_key)) {
      setSyncStatus(folder_sync_enabled && books_dir ? 'synced' : 'local-only');
      dirtyCloudHashesRef.current.clear();
      return;
    }

    const hashes = Array.from(dirtyCloudHashesRef.current);
    if (hashes.length === 0) return;
    dirtyCloudHashesRef.current.clear();

    const booksToSync = hashes
      .map((h) => stateRef.current.books[h])
      .filter((b): b is BookProgress => Boolean(b));

    if (booksToSync.length === 0) return;

    setSyncStatus('syncing');
    setIsSyncing(true);
    try {
      if (booksToSync.length === 1) {
        await upsertBookProgress(supabase_url, supabase_anon_key, booksToSync[0]);
      } else {
        await upsertBooksBatch(supabase_url, supabase_anon_key, booksToSync);
      }
      setSyncStatus('synced');
    } catch {
      // Put hashes back so next flush retries seamlessly
      for (const h of hashes) dirtyCloudHashesRef.current.add(h);
      setSyncStatus('offline');
    } finally {
      setIsSyncing(false);
    }
  }, []);

  // Debounced cloud upsert (2.5s while reading)
  const scheduleCloudSync = useCallback(
    (fileHash: string, immediate = false) => {
      const { supabase_url, supabase_anon_key, folder_sync_enabled, books_dir } =
        stateRef.current.settings;
      if (!isSupabaseConfigured(supabase_url, supabase_anon_key)) {
        setSyncStatus(folder_sync_enabled && books_dir ? 'synced' : 'local-only');
        return;
      }

      dirtyCloudHashesRef.current.add(fileHash);

      if (immediate) {
        flushCloudSyncNow();
        return;
      }

      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
      cloudSyncTimerRef.current = window.setTimeout(() => {
        cloudSyncTimerRef.current = null;
        flushCloudSyncNow();
      }, CLOUD_SYNC_DEBOUNCE_MS);
    },
    [flushCloudSyncNow]
  );

  // Full library pull + last-write-wins merge with Supabase
  const syncFullLibrary = useCallback(
    async (overrideUrl?: string, overrideKey?: string): Promise<boolean> => {
      const url = overrideUrl ?? stateRef.current.settings.supabase_url;
      const key = overrideKey ?? stateRef.current.settings.supabase_anon_key;

      if (!isSupabaseConfigured(url, key)) {
        setSyncStatus('local-only');
        return false;
      }

      setSyncStatus('syncing');
      setIsSyncing(true);
      try {
        const remoteBooks = await fetchAllRemoteBooks(url, key);
        const { mergedBooks, localNewerToPush, remoteAppliedCount } = mergeLibraryProgress(
          stateRef.current.books,
          remoteBooks
        );

        if (remoteAppliedCount > 0) {
          const nextState: AppState = {
            ...stateRef.current,
            books: mergedBooks,
          };
          setAppState(nextState);
          scheduleLocalSave(nextState);
        }

        if (localNewerToPush.length > 0) {
          await upsertBooksBatch(url, key, localNewerToPush);
        }

        setSyncStatus('synced');
        return true;
      } catch {
        setSyncStatus('offline');
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [scheduleLocalSave]
  );

  // Scan local Books folder via Rust
  const runFolderScan = useCallback(
    async (folderPath: string): Promise<ScannedBook[]> => {
      setIsScanning(true);
      try {
        const found = await scanLibrary(folderPath);
        setScannedBooks(found);

        // Seed clean metadata, category, and origin device for newly discovered or older records
        setAppState((prev) => {
          let changed = false;
          const nextBooks = { ...prev.books };
          const originName = prev.settings.device_name || '';
          for (const item of found) {
            const existing = nextBooks[item.file_hash];
            if (!existing) {
              nextBooks[item.file_hash] = createInitialProgress(item, originName);
              changed = true;
            } else {
              const needsCategory = !existing.category;
              const needsOrigin = !existing.origin_device && Boolean(originName);
              if (needsCategory || needsOrigin) {
                nextBooks[item.file_hash] = {
                  ...existing,
                  category: existing.category || guessBookCategory(existing.display_title, item.file_name),
                  origin_device: existing.origin_device || originName,
                };
                changed = true;
              }
            }
          }
          if (!changed) return prev;
          const nextState: AppState = { ...prev, books: nextBooks };
          scheduleLocalSave(nextState);
          return nextState;
        });

        return found;
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Failed to scan Books folder',
          'error'
        );
        return [];
      } finally {
        setIsScanning(false);
      }
    },
    [pushToast, scheduleLocalSave]
  );

  // App startup bootstrap: load local state -> scan folder -> pull cloud -> optionally reopen last book
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const loaded = await loadLocalState();
        if (cancelled) return;

        setAppState(loaded);
        stateRef.current = loaded;

        const configured = isSupabaseConfigured(
          loaded.settings.supabase_url,
          loaded.settings.supabase_anon_key
        );
        const hasFolderSync = Boolean(
          loaded.settings.folder_sync_enabled && loaded.settings.books_dir
        );
        setSyncStatus(configured || hasFolderSync ? 'syncing' : 'local-only');

        let found: ScannedBook[] = [];
        if (loaded.settings.books_dir) {
          found = await runFolderScan(loaded.settings.books_dir);
          if (!cancelled && loaded.settings.folder_sync_enabled) {
            await syncFolderProgress(false);
          }
        }
        if (cancelled) return;

        if (configured) {
          syncFullLibrary(loaded.settings.supabase_url, loaded.settings.supabase_anon_key).catch(
            () => {}
          );
        }

        // Auto-reopen last read book if enabled
        if (
          loaded.settings.reopen_last_book &&
          loaded.settings.last_opened_hash &&
          found.some((b) => b.file_hash === loaded.settings.last_opened_hash)
        ) {
          setActiveBookHash(loaded.settings.last_opened_hash);
        }

        // Silent background check for newer GitHub Release
        window.setTimeout(() => {
          checkForUpdate()
            .then((info) => {
              if (!cancelled && info) setUpdateInfo(info);
            })
            .catch(() => {});
        }, 3000);
      } finally {
        if (!cancelled) setIsBooting(false);
      }
    };

    boot();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Immediate flush on window blur, visibility change, and app close
  useEffect(() => {
    const handleFlush = () => {
      flushLocalSaveNow();
      flushFolderSyncNow();
      flushCloudSyncNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        handleFlush();
      }
    };

    window.addEventListener('blur', handleFlush);
    window.addEventListener('beforeunload', handleFlush);
    document.addEventListener('visibilitychange', handleVisibility);

    // Auto-pull synced folder progress when window regains focus
    const handleFocus = () => {
      if (stateRef.current.settings.folder_sync_enabled && stateRef.current.settings.books_dir) {
        syncFolderProgress(false);
      }
    };
    window.addEventListener('focus', handleFocus);

    let unlistenClose: (() => void) | undefined;
    if (isTauriRuntime()) {
      getCurrentWindow()
        .onCloseRequested(async () => {
          await Promise.race([
            Promise.allSettled([
              flushLocalSaveNow(),
              flushFolderSyncNow(),
              flushCloudSyncNow(),
            ]),
            new Promise((resolve) => window.setTimeout(resolve, 600)),
          ]);
        })
        .then((fn) => {
          unlistenClose = fn;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('blur', handleFlush);
      window.removeEventListener('beforeunload', handleFlush);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (unlistenClose) unlistenClose();
    };
  }, [flushLocalSaveNow, flushFolderSyncNow, flushCloudSyncNow, syncFolderProgress]);

  // Combine scanned files with persisted reading state
  const libraryBooks: LibraryBook[] = useMemo(() => {
    return scannedBooks.map((scanned) => ({
      ...scanned,
      progress: appState.books[scanned.file_hash] ?? createInitialProgress(scanned),
    }));
  }, [scannedBooks, appState.books]);

  const activeBook = useMemo(() => {
    if (!activeBookHash) return null;
    return libraryBooks.find((b) => b.file_hash === activeBookHash) ?? null;
  }, [activeBookHash, libraryBooks]);

  const handleSaveSettings = useCallback(
    (nextSettings: AppSettings) => {
      const prevDir = stateRef.current.settings.books_dir;
      const prevFolderSync = stateRef.current.settings.folder_sync_enabled;
      const nextState: AppState = {
        ...stateRef.current,
        settings: nextSettings,
      };
      setAppState(nextState);
      scheduleLocalSave(nextState);

      const hasCloud = isSupabaseConfigured(
        nextSettings.supabase_url,
        nextSettings.supabase_anon_key
      );
      const hasFolder = Boolean(nextSettings.folder_sync_enabled && nextSettings.books_dir);

      if (!hasCloud && !hasFolder) {
        setSyncStatus('local-only');
      }

      if (nextSettings.books_dir && nextSettings.books_dir !== prevDir) {
        // Flush state.json immediately so Rust sync commands see the new books_dir right away
        saveLocalState(nextState).catch(() => {});
        runFolderScan(nextSettings.books_dir).then(() => {
          if (nextSettings.folder_sync_enabled) {
            syncFolderProgress(true);
          }
        });
      } else if (nextSettings.folder_sync_enabled && !prevFolderSync && nextSettings.books_dir) {
        syncFolderProgress(true);
      }
    },
    [scheduleLocalSave, runFolderScan, syncFolderProgress]
  );

  const handlePickFolder = useCallback(async (): Promise<string | null> => {
    const selected = await pickBooksFolder(stateRef.current.settings.books_dir);
    if (selected) {
      handleSaveSettings({
        ...stateRef.current.settings,
        books_dir: selected,
      });
    }
    return selected;
  }, [handleSaveSettings]);

  const handleRescanAndSync = useCallback(async () => {
    const dir = stateRef.current.settings.books_dir;
    if (dir) {
      await runFolderScan(dir);
    }
    const { supabase_url, supabase_anon_key, folder_sync_enabled } = stateRef.current.settings;
    let folderSynced = false;
    if (folder_sync_enabled && dir) {
      folderSynced = await syncFolderProgress(true);
    }

    if (isSupabaseConfigured(supabase_url, supabase_anon_key)) {
      const ok = await syncFullLibrary();
      pushToast(ok ? 'Library synced' : folderSynced ? 'Folder synced (cloud offline)' : 'Rescanned locally (offline)');
    } else if (folderSynced) {
      pushToast('Folder progress synced');
    } else {
      pushToast('Library rescanned');
    }
  }, [runFolderScan, syncFolderProgress, syncFullLibrary, pushToast]);

  const handleOpenBook = useCallback(
    (book: LibraryBook) => {
      setActiveBookHash(book.file_hash);
      setAppState((prev) => {
        const nextState: AppState = {
          ...prev,
          settings: {
            ...prev.settings,
            last_opened_hash: book.file_hash,
          },
        };
        scheduleLocalSave(nextState);
        return nextState;
      });
    },
    [scheduleLocalSave]
  );

  const handleBackToLibrary = useCallback(async () => {
    setActiveBookHash(null);
    setReaderHudVisible(true);
    await flushLocalSaveNow();
    await flushFolderSyncNow();
    await flushCloudSyncNow();
  }, [flushLocalSaveNow, flushFolderSyncNow, flushCloudSyncNow]);

  const handleUpdateBookProgress = useCallback(
    (fileHash: string, patch: Partial<BookProgress>, immediateCloud = false) => {
      const nowIso = new Date().toISOString();
      setAppState((prev) => {
        const existing = prev.books[fileHash];
        if (!existing) return prev;
        const updated: BookProgress = {
          ...existing,
          ...patch,
          updated_at: nowIso,
        };
        const nextState: AppState = {
          ...prev,
          books: {
            ...prev.books,
            [fileHash]: updated,
          },
        };
        scheduleLocalSave(nextState);
        return nextState;
      });
      scheduleFolderSync(immediateCloud);
      scheduleCloudSync(fileHash, immediateCloud);
    },
    [scheduleLocalSave, scheduleFolderSync, scheduleCloudSync]
  );

  const handleUpdateBookMeta = useCallback(
    (fileHash: string, displayTitle: string, author: string, category: string) => {
      handleUpdateBookProgress(
        fileHash,
        { display_title: displayTitle, author, category },
        true
      );
      pushToast('Book info updated');
    },
    [handleUpdateBookProgress, pushToast]
  );

  const handlePeerSyncCompleted = useCallback(
    async (report: PeerSyncReport) => {
      setAppState((prev) => {
        const nextState: AppState = {
          ...prev,
          books: { ...prev.books, ...report.merged_books },
        };
        scheduleLocalSave(nextState);
        return nextState;
      });
      setSyncStatus('synced');
      if (stateRef.current.settings.books_dir) {
        await runFolderScan(stateRef.current.settings.books_dir);
      }
      pushToast(`Synced with ${report.peer_name}`, 'accent');
    },
    [scheduleLocalSave, runFolderScan, pushToast]
  );

  const handleToggleFinished = useCallback(
    (fileHash: string) => {
      const existing = stateRef.current.books[fileHash];
      if (!existing) return;
      const nextFinished = !existing.is_finished;
      handleUpdateBookProgress(
        fileHash,
        {
          is_finished: nextFinished,
          current_page: nextFinished
            ? existing.total_pages || existing.current_page
            : 1,
          scroll_ratio: 0,
          last_read_at: nextFinished ? new Date().toISOString() : '',
        },
        true
      );
      pushToast(nextFinished ? 'Marked as finished' : 'Marked as unread');
    },
    [handleUpdateBookProgress, pushToast]
  );

  const checkRemoteBeforeOpen = useCallback(
    async (fileHash: string): Promise<BookProgress | null> => {
      const { books_dir, folder_sync_enabled, supabase_url, supabase_anon_key } =
        stateRef.current.settings;

      let newest: BookProgress | null = null;
      const local = stateRef.current.books[fileHash];

      // 1. Check Syncthing folder progress file first (instant local disk read)
      if (folder_sync_enabled && books_dir) {
        try {
          const folderBooks = await readFolderProgress(books_dir);
          const candidate = folderBooks[fileHash];
          if (candidate && isRemoteStrictlyNewer(local, candidate)) {
            newest = candidate;
          }
        } catch {
          // Ignore folder read error
        }
      }

      // 2. Check optional Supabase cloud if configured
      if (isSupabaseConfigured(supabase_url, supabase_anon_key)) {
        setSyncStatus('syncing');
        try {
          const remote = await fetchRemoteBook(supabase_url, supabase_anon_key, fileHash);
          setSyncStatus('synced');
          if (remote && isRemoteStrictlyNewer(newest ?? local, remote)) {
            newest = remote;
          }
        } catch {
          setSyncStatus('offline');
        }
      }

      if (!newest) return null;

      const merged: BookProgress = {
        ...(local ?? newest),
        ...newest,
        total_pages: newest.total_pages || local?.total_pages || 0,
      };
      const nextState: AppState = {
        ...stateRef.current,
        books: {
          ...stateRef.current.books,
          [fileHash]: merged,
        },
      };
      setAppState(nextState);
      scheduleLocalSave(nextState);
      return merged;
    },
    [scheduleLocalSave]
  );

  const handleChangeTheme = useCallback(
    (theme: ReadingTheme) => {
      handleSaveSettings({
        ...stateRef.current.settings,
        default_theme: theme,
      });
    },
    [handleSaveSettings]
  );

  const handleChangeViewMode = useCallback(
    (viewMode: ReaderViewMode) => {
      handleSaveSettings({
        ...stateRef.current.settings,
        default_view_mode: viewMode,
      });
    },
    [handleSaveSettings]
  );

  const handleCheckForUpdate = useCallback(async (): Promise<UpdateInfo | null> => {
    try {
      const info = await checkForUpdate();
      if (info) setUpdateInfo(info);
      return info;
    } catch {
      return null;
    }
  }, []);

  const handleToggleUiTheme = useCallback(() => {
    const next = stateRef.current.settings.ui_theme === 'dark' ? 'light' : 'dark';
    handleSaveSettings({
      ...stateRef.current.settings,
      ui_theme: next,
    });
  }, [handleSaveSettings]);

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo?.download_url) return;
    setIsInstallingUpdate(true);
    pushToast(`Downloading Folio v${updateInfo.latest_version} — app will restart automatically…`, 'accent');
    try {
      await flushLocalSaveNow();
      await flushFolderSyncNow();
      await installUpdate(updateInfo.download_url);
    } catch (err) {
      setIsInstallingUpdate(false);
      pushToast(
        err instanceof Error ? err.message : 'Update failed to download',
        'error'
      );
    }
  }, [updateInfo, flushLocalSaveNow, flushFolderSyncNow, pushToast]);

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian text-parchment overflow-hidden">
      <TitleBar
        mode={activeBook ? 'reader' : 'library'}
        readerTitle={activeBook?.progress.display_title}
        uiTheme={appState.settings.ui_theme || 'light'}
        onToggleUiTheme={handleToggleUiTheme}
        syncStatus={syncStatus}
        syncModeLabel={syncModeLabel}
        isSyncing={isSyncing || isScanning}
        updateInfo={updateInfo}
        isInstallingUpdate={isInstallingUpdate}
        onInstallUpdate={handleInstallUpdate}
        onBackToLibrary={activeBook ? handleBackToLibrary : undefined}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSync={() => setSyncModalOpen(true)}
        onManualSync={activeBook ? undefined : handleRescanAndSync}
        hiddenInReader={Boolean(activeBook && !readerHudVisible)}
      />

      {isBooting ? (
        <div className="flex-1 flex items-center justify-center bg-obsidian">
          <div className="flex flex-col items-center gap-3">
            <span className="font-serif italic text-xl text-parchment/90">Folio</span>
            <div className="h-0.5 w-16 overflow-hidden rounded-full bg-hairline">
              <div className="h-full w-1/2 bg-copper animate-pulse" />
            </div>
          </div>
        </div>
      ) : activeBook ? (
        <ReaderView
          key={activeBook.file_hash}
          book={activeBook}
          theme={appState.settings.default_theme}
          viewMode={appState.settings.default_view_mode}
          checkRemoteBeforeOpen={() => checkRemoteBeforeOpen(activeBook.file_hash)}
          onUpdateProgress={(patch, immediate) =>
            handleUpdateBookProgress(activeBook.file_hash, patch, immediate)
          }
          onChangeTheme={handleChangeTheme}
          onChangeViewMode={handleChangeViewMode}
          onBackToLibrary={handleBackToLibrary}
          onToast={pushToast}
          onHudVisibilityChange={setReaderHudVisible}
        />
      ) : (
        <LibraryView
          booksDir={appState.settings.books_dir}
          books={libraryBooks}
          isScanning={isScanning}
          onSelectFolder={handlePickFolder}
          onOpenBook={handleOpenBook}
          onUpdateBookMeta={handleUpdateBookMeta}
          onToggleFinished={handleToggleFinished}
          onRescanAndSync={handleRescanAndSync}
          onOpenSync={() => setSyncModalOpen(true)}
        />
      )}

      <SyncModal
        isOpen={syncModalOpen}
        settings={appState.settings}
        onClose={() => setSyncModalOpen(false)}
        onSaveSettings={handleSaveSettings}
        onSyncCompleted={handlePeerSyncCompleted}
        onManualFolderSync={handleRescanAndSync}
      />

      <SettingsModal
        isOpen={settingsOpen}
        settings={appState.settings}
        updateInfo={updateInfo}
        isInstallingUpdate={isInstallingUpdate}
        onCheckForUpdate={handleCheckForUpdate}
        onInstallUpdate={handleInstallUpdate}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={handleSaveSettings}
        onPickFolder={handlePickFolder}
        onRescanNow={async () => {
          if (stateRef.current.settings.books_dir) {
            await runFolderScan(stateRef.current.settings.books_dir);
            pushToast('Folder rescanned');
          }
        }}
        onSyncNow={syncFullLibrary}
      />

      {/* Non-intrusive bottom-right toast stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl border-[1.5px] px-3.5 py-2 text-xs font-medium shadow-lg transition-all duration-150 ${
                toast.tone === 'accent'
                  ? 'border-[#BDD8CC] dark:border-[#324D42] bg-sage-soft text-[#254A3C] dark:text-[#B5DEC8]'
                  : toast.tone === 'error'
                    ? 'border-[#E6B8B2] dark:border-[#6B322C] bg-[#F7E3E0] dark:bg-[#3A201E] text-[#8E352B] dark:text-[#F0B4AE]'
                    : 'border-hairline bg-surface text-parchment'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {toast.tone === 'accent' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-copper" />
                )}
                <span>{toast.text}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
