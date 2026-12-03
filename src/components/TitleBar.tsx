import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowLeft,
  Download,
  Minus,
  Moon,
  Settings,
  Square,
  Sun,
  Timer,
  Copy,
  X,
  RefreshCw,
} from 'lucide-react';
import type { SyncStatus, UiTheme, UpdateInfo } from '../types';
import { isTauriRuntime } from '../lib/tauri';

interface TitleBarProps {
  mode: 'library' | 'reader';
  readerTitle?: string;
  uiTheme: UiTheme;
  onToggleUiTheme: () => void;
  timerRunning: boolean;
  onOpenTimer: () => void;
  syncStatus: SyncStatus;
  syncModeLabel?: string;
  isSyncing: boolean;
  updateInfo?: UpdateInfo | null;
  isInstallingUpdate?: boolean;
  onInstallUpdate?: () => void;
  onBackToLibrary?: () => void;
  onOpenSettings: () => void;
  onOpenSync: () => void;
  onManualSync?: () => void;
  hiddenInReader?: boolean;
}

export function TitleBar({
  mode,
  readerTitle,
  uiTheme,
  onToggleUiTheme,
  timerRunning,
  onOpenTimer,
  syncStatus,
  syncModeLabel,
  isSyncing,
  updateInfo,
  isInstallingUpdate = false,
  onInstallUpdate,
  onBackToLibrary,
  onOpenSettings,
  onOpenSync,
  onManualSync,
  hiddenInReader = false,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;

    win
      .isMaximized()
      .then(setIsMaximized)
      .catch(() => {});

    win
      .onResized(() => {
        win
          .isMaximized()
          .then(setIsMaximized)
          .catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    if (!isTauriRuntime()) return;
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    if (!isTauriRuntime()) return;
    getCurrentWindow().close().catch(() => {});
  };

  const syncDotClass =
    syncStatus === 'synced'
      ? 'bg-emerald-500/90'
      : syncStatus === 'syncing'
        ? 'bg-copper animate-pulse-subtle'
        : 'bg-amber-500/80';

  const syncTooltip =
    syncStatus === 'synced'
      ? syncModeLabel || 'Reading progress synced'
      : syncStatus === 'syncing'
        ? 'Syncing reading progress…'
        : syncStatus === 'offline'
          ? 'Offline — saved locally'
          : 'Local only — enable Folder Sync or Supabase in Settings';

  return (
    <header
      data-tauri-drag-region
      className={`h-[40px] shrink-0 select-none flex items-center justify-between border-b-[1.5px] border-hairline bg-rail px-3 z-50 transition-all duration-150 ${
        mode === 'reader' ? 'fixed top-0 inset-x-0' : ''
      } ${
        mode === 'reader' && hiddenInReader
          ? 'opacity-0 -translate-y-1 pointer-events-none'
          : 'opacity-100 translate-y-0'
      }`}
    >
      {/* Left section: navigation + Folio wordmark + sync status */}
      <div className="flex items-center gap-2.5 min-w-0" data-tauri-drag-region>
        {mode === 'reader' && onBackToLibrary ? (
          <button
            type="button"
            onClick={onBackToLibrary}
            title="Back to Library (Esc)"
            className="flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Library</span>
          </button>
        ) : (
          <div className="flex items-center gap-2 pl-1" data-tauri-drag-region>
            <span className="inline-block h-3.5 w-[3px] rounded-full bg-copper" />
            <span
              data-tauri-drag-region
              className="font-semibold text-[14px] tracking-[-0.02em] text-parchment"
            >
              Folio
            </span>
          </div>
        )}

        {mode === 'reader' && readerTitle && (
          <>
            <span className="text-hairline">/</span>
            <span
              data-tauri-drag-region
              className="truncate max-w-[360px] text-xs font-serif text-parchment/85"
            >
              {readerTitle}
            </span>
          </>
        )}

        {/* Sync status indicator — click to open Sync Devices */}
        <button
          type="button"
          onClick={onOpenSync}
          title={`${syncTooltip} — click to sync devices`}
          className="ml-1 flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] text-muted hover:text-parchment hover:bg-surface-hover/70 transition-colors duration-150"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${syncDotClass}`} />
          <span className="hidden sm:inline">
            {syncStatus === 'synced'
              ? 'Synced'
              : syncStatus === 'syncing'
                ? 'Syncing'
                : syncStatus === 'offline'
                  ? 'Offline'
                  : 'Sync Devices'}
          </span>
        </button>
      </div>

      {/* Flexible drag handle spacer */}
      <div className="flex-1 h-full" data-tauri-drag-region />

      {/* Right section: quick actions + native Windows controls */}
      <div className="flex items-center h-full">
        {updateInfo?.has_update && onInstallUpdate && (
          <button
            type="button"
            onClick={onInstallUpdate}
            disabled={isInstallingUpdate}
            title={`Download and install Folio v${updateInfo.latest_version}`}
            className="mr-1.5 inline-flex items-center gap-1.5 rounded-full border border-copper/50 bg-copper/15 px-2.5 py-0.5 text-[11px] font-medium text-copper hover:bg-copper/25 transition-colors duration-150 disabled:opacity-60"
          >
            <Download className={`h-3 w-3 ${isInstallingUpdate ? 'animate-bounce' : ''}`} />
            <span>
              {isInstallingUpdate ? 'Updating…' : `Update v${updateInfo.latest_version}`}
            </span>
          </button>
        )}

        {mode === 'library' && onManualSync && (
          <button
            type="button"
            onClick={onManualSync}
            disabled={isSyncing}
            title="Rescan folder & sync"
            className="h-[38px] w-9 flex items-center justify-center text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin text-copper' : ''}`} />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenTimer}
          title={timerRunning ? 'Focus Timer running — click to view (M)' : 'Focus Timer (M)'}
          className="relative h-[40px] w-9 flex items-center justify-center text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
        >
          <Timer className={`h-3.5 w-3.5 ${timerRunning ? 'text-copper' : ''}`} />
          {timerRunning && (
            <span className="absolute top-2.5 right-2 h-1.5 w-1.5 rounded-full bg-copper animate-pulse-subtle" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleUiTheme}
          title={uiTheme === 'dark' ? 'Switch to Nordic Light UI' : 'Switch to Nordic Dark UI'}
          className="mr-1 inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface px-2.5 py-1 text-[11px] font-medium text-parchment hover:bg-surface-hover transition-colors duration-150"
        >
          {uiTheme === 'dark' ? (
            <>
              <Sun className="h-3 w-3 text-copper" />
              <span className="hidden sm:inline">Light</span>
            </>
          ) : (
            <>
              <Moon className="h-3 w-3 text-copper" />
              <span className="hidden sm:inline">Dark</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          className="h-[40px] w-9 flex items-center justify-center text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-px bg-hairline" />

        <button
          type="button"
          onClick={handleMinimize}
          aria-label="Minimize"
          className="h-[38px] w-10 flex items-center justify-center text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleToggleMaximize}
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
          className="h-[38px] w-10 flex items-center justify-center text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
        >
          {isMaximized ? (
            <Copy className="h-3 w-3 rotate-90" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          className="h-[40px] w-11 -mr-3 flex items-center justify-center text-muted hover:text-[#FAF8F3] hover:bg-[#B84A3E] transition-colors duration-150"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
