import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Check,
  Copy,
  FolderSync,
  Globe,
  Laptop,
  Loader2,
  RefreshCw,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  DetectedSyncFolder,
  DiscoveredPeer,
  PeerSyncReport,
  SyncProgressEvent,
  SyncServerStatus,
} from '../types';
import {
  detectSyncFolders,
  getDiscoveredPeers,
  getSyncServerStatus,
  isTauriRuntime,
  startInternetTunnel,
  stopInternetTunnel,
  syncWithPeer,
} from '../lib/tauri';

interface SyncModalProps {
  isOpen: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSyncCompleted: (report: PeerSyncReport) => Promise<void>;
  onManualFolderSync: () => Promise<void>;
}

export function SyncModal({
  isOpen,
  settings,
  onClose,
  onSaveSettings,
  onSyncCompleted,
  onManualFolderSync,
}: SyncModalProps) {
  const [tab, setTab] = useState<'devices' | 'folder'>('devices');
  const [serverStatus, setServerStatus] = useState<SyncServerStatus | null>(null);
  const [peers, setPeers] = useState<DiscoveredPeer[]>([]);
  const [detectedFolders, setDetectedFolders] = useState<DetectedSyncFolder[]>([]);

  const [deviceName, setDeviceName] = useState(settings.device_name || '');
  const [peerAddress, setPeerAddress] = useState(settings.last_peer_address || '');
  const [pairingCode, setPairingCode] = useState(settings.last_peer_code || '');
  const [syncPdfs, setSyncPdfs] = useState(true);

  const [isSyncingPeer, setIsSyncingPeer] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressEvent | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen || !isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    listen<SyncProgressEvent>('sync-progress', (event) => {
      setSyncProgress(event.payload);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setDeviceName(settings.device_name || '');
    setPeerAddress(settings.last_peer_address || '');
    setPairingCode(settings.last_peer_code || '');
    setFeedback(null);

    const refresh = () => {
      getSyncServerStatus()
        .then((st) => {
          if (st) {
            setServerStatus(st);
            if (!settings.device_name && st.device_name) {
              setDeviceName(st.device_name);
            }
          }
        })
        .catch(() => {});

      getDiscoveredPeers()
        .then(setPeers)
        .catch(() => {});
    };

    refresh();
    detectSyncFolders()
      .then(setDetectedFolders)
      .catch(() => {});

    const interval = window.setInterval(refresh, 2500);
    return () => window.clearInterval(interval);
  }, [isOpen, settings.device_name, settings.last_peer_address, settings.last_peer_code]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleSaveDeviceName = () => {
    const clean = deviceName.trim();
    if (clean && clean !== settings.device_name) {
      onSaveSettings({ ...settings, device_name: clean });
    }
  };

  const handleToggleInternetTunnel = async () => {
    setTunnelBusy(true);
    setFeedback(null);
    try {
      if (serverStatus?.internet_url) {
        const next = await stopInternetTunnel();
        setServerStatus(next);
      } else {
        const next = await startInternetTunnel();
        setServerStatus(next);
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not start Internet sync link.',
      });
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleSyncWithPeer = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAddr = peerAddress.trim();
    const cleanCode = pairingCode.trim();
    if (!cleanAddr) {
      setFeedback({ ok: false, text: 'Click a nearby device or paste a sync link first.' });
      return;
    }
    if (!cleanCode) {
      setFeedback({ ok: false, text: 'Enter the 6-digit code shown on your other device.' });
      return;
    }

    setIsSyncingPeer(true);
    setSyncProgress({ phase: 'Connecting…', current: 0, total: 0, file_name: '' });
    setFeedback(null);
    onSaveSettings({
      ...settings,
      device_name: deviceName.trim() || settings.device_name,
      last_peer_address: cleanAddr,
      last_peer_code: cleanCode,
    });

    try {
      const report = await syncWithPeer(cleanAddr, cleanCode, syncPdfs);
      await onSyncCompleted(report);
      const parts: string[] = [`Synced with ${report.peer_name}`];
      if (report.pdfs_downloaded > 0) parts.push(`${report.pdfs_downloaded} received`);
      if (report.pdfs_uploaded > 0) parts.push(`${report.pdfs_uploaded} sent`);
      if (report.progress_updated > 0) {
        parts.push(`${report.progress_updated} progress updated`);
      }
      if (report.errors && report.errors.length > 0) {
        parts.push(`${report.errors.length} error(s): ${report.errors[0]}`);
      } else if (
        report.pdfs_downloaded === 0 &&
        report.pdfs_uploaded === 0 &&
        report.progress_updated === 0
      ) {
        parts.push('Everything is already up to date');
      }
      setFeedback({ ok: !report.errors || report.errors.length === 0, text: parts.join(' · ') });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Sync failed.',
      });
    } finally {
      setIsSyncingPeer(false);
      setSyncProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[620px] max-h-[86vh] flex flex-col rounded-xl border border-hairline bg-surface shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <div>
            <h2 className="font-serif text-lg text-parchment">Sync Devices</h2>
            <p className="text-xs text-muted mt-0.5">
              Combine your books, categories, bookmarks, and reading progress across PC and laptop
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sync modal"
            className="rounded-md p-1.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-obsidian p-1">
            <button
              type="button"
              onClick={() => setTab('devices')}
              className={`flex items-center justify-center gap-2 rounded-md py-2 text-xs font-medium transition-colors duration-150 ${
                tab === 'devices'
                  ? 'bg-surface-hover text-parchment shadow-sm'
                  : 'text-muted hover:text-parchment'
              }`}
            >
              <Wifi className="h-3.5 w-3.5 text-copper" />
              <span>Direct Device Sync</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('folder')}
              className={`flex items-center justify-center gap-2 rounded-md py-2 text-xs font-medium transition-colors duration-150 ${
                tab === 'folder'
                  ? 'bg-surface-hover text-parchment shadow-sm'
                  : 'text-muted hover:text-parchment'
              }`}
            >
              <FolderSync className="h-3.5 w-3.5 text-copper" />
              <span>Cloud Folder (Always On)</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {tab === 'devices' ? (
            <>
              {/* This Device Identity & Pairing Code */}
              <div className="rounded-xl border border-hairline bg-obsidian/80 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex-1 min-w-[180px]">
                    <label className="block text-[10px] uppercase tracking-[0.08em] text-muted mb-1">
                      This Device Name (Book Origin)
                    </label>
                    <input
                      type="text"
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      onBlur={handleSaveDeviceName}
                      placeholder="e.g. Home PC or Laptop"
                      className="w-full rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment focus:border-copper focus:outline-none"
                    />
                  </div>

                  {serverStatus?.running && (
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-[0.08em] text-muted mb-1">
                        Your Pairing Code
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('code', serverStatus.pairing_code)}
                        title="Click to copy pairing code"
                        className="inline-flex items-center gap-2 rounded-md border border-copper/40 bg-copper/10 px-3 py-1 font-mono text-sm font-medium text-copper hover:bg-copper/15 transition-colors duration-150 tabular-nums"
                      >
                        <span>{serverStatus.pairing_code}</span>
                        {copiedField === 'code' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* Long-Distance Internet Sync Toggle */}
                <div className="pt-2 border-t border-hairline/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-parchment">
                      <Globe className="h-3.5 w-3.5 text-copper" />
                      <span>Long-Distance Sync (Over the Internet)</span>
                    </div>
                    <p className="text-[11px] text-muted mt-0.5">
                      Turn this on to get a private temporary link when your devices are on different
                      networks.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleInternetTunnel}
                    disabled={tunnelBusy}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors duration-150 disabled:opacity-60 ${
                      serverStatus?.internet_url
                        ? 'border-[#BDD8CC] dark:border-[#324D42] bg-sage-soft text-[#254A3C] dark:text-[#B5DEC8] hover:opacity-90'
                        : 'border-hairline bg-surface text-parchment hover:bg-surface-hover'
                    }`}
                  >
                    {tunnelBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Connecting…</span>
                      </>
                    ) : serverStatus?.internet_url ? (
                      <span>Stop Link</span>
                    ) : (
                      <span>Get Internet Link</span>
                    )}
                  </button>
                </div>

                {serverStatus?.internet_url && (
                  <div className="rounded-lg border border-copper/35 bg-surface px-3 py-2 flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-parchment">
                      {serverStatus.internet_url}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText('url', serverStatus.internet_url!)}
                      className="shrink-0 inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-copper hover:bg-surface-hover"
                    >
                      {copiedField === 'url' ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Nearby Auto-Discovered Devices (Cable & Wi-Fi on Same Router) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                    Nearby Devices (Automatic · Cable &amp; Wi-Fi)
                  </span>
                  <span className="text-[11px] text-muted/80">
                    {peers.length > 0 ? `${peers.length} found` : 'Listening…'}
                  </span>
                </div>

                {peers.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {peers.map((peer) => {
                      const selected = peerAddress === peer.address;
                      return (
                        <button
                          key={peer.instance_id}
                          type="button"
                          onClick={() => setPeerAddress(peer.address)}
                          className={`flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-150 ${
                            selected
                              ? 'border-copper bg-surface-hover'
                              : 'border-hairline bg-obsidian/60 hover:bg-surface-hover/60'
                          }`}
                        >
                          <Laptop className="h-4 w-4 text-copper shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-parchment truncate">
                              {peer.device_name}
                            </div>
                            <div className="font-mono text-[10px] text-muted truncate">
                              {peer.address}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-hairline bg-obsidian/40 px-4 py-3 text-xs text-muted">
                    Open Folio on your other PC or laptop on the same home network (Ethernet cable or
                    Wi-Fi) and it will appear here automatically—no IP typing needed.
                  </div>
                )}
              </div>

              {/* Connect & Sync Form */}
              <form onSubmit={handleSyncWithPeer} className="space-y-3 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-muted mb-1">
                      Device Address or Internet Sync Link
                    </label>
                    <input
                      type="text"
                      value={peerAddress}
                      onChange={(e) => setPeerAddress(e.target.value)}
                      placeholder="Select a nearby device above, or paste https://…lhr.life"
                      className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-muted mb-1">6-Digit Code</label>
                    <input
                      type="text"
                      value={pairingCode}
                      onChange={(e) => setPairingCode(e.target.value)}
                      placeholder="123-456"
                      className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-xs text-parchment/90 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncPdfs}
                    onChange={(e) => setSyncPdfs(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-hairline bg-obsidian accent-copper"
                  />
                  <span>
                    Transfer missing PDF books in both directions (combines both libraries)
                  </span>
                </label>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={isSyncingPeer}
                    className="inline-flex items-center gap-2 rounded-lg bg-copper px-4 py-2 text-xs font-semibold text-[#FAF8F3] hover:bg-[#3F6D5B] transition-colors duration-150 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncingPeer ? 'animate-spin' : ''}`} />
                    <span>{isSyncingPeer ? 'Syncing Books & Progress…' : 'Sync Now'}</span>
                  </button>
                  <span className="text-[11px] text-muted">
                    Saved automatically for 1-click sync next time
                  </span>
                </div>

                {isSyncingPeer && syncProgress && (
                  <div className="rounded-lg border border-copper/35 bg-obsidian/80 px-3.5 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-parchment font-medium truncate">
                        {syncProgress.phase}
                        {syncProgress.file_name ? ` · ${syncProgress.file_name}` : ''}
                      </span>
                      {syncProgress.total > 0 && (
                        <span className="font-mono text-[11px] text-copper shrink-0 tabular-nums">
                          {syncProgress.current} / {syncProgress.total}
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-hairline overflow-hidden">
                      <div
                        className="h-full rounded-full bg-copper transition-all duration-200"
                        style={{
                          width:
                            syncProgress.total > 0
                              ? `${Math.max(5, Math.round((syncProgress.current / syncProgress.total) * 100))}%`
                              : '35%',
                        }}
                      />
                    </div>
                  </div>
                )}

                {feedback && (
                  <div
                    className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                      feedback.ok
                        ? 'border-[#BDD8CC] dark:border-[#324D42] bg-sage-soft text-[#254A3C] dark:text-[#B5DEC8]'
                        : 'border-[#E6B8B2] dark:border-[#6B322C] bg-[#F7E3E0] dark:bg-[#3A201E] text-[#8E352B] dark:text-[#F0B4AE]'
                    }`}
                  >
                    {feedback.text}
                  </div>
                )}
              </form>
            </>
          ) : (
            /* Cloud Folder Tab (Always-On even when one device is off) */
            <div className="space-y-4">
              <div className="rounded-xl border border-hairline bg-obsidian/80 p-4 space-y-2.5">
                <div className="text-sm font-medium text-parchment">
                  Automatic Sync via OneDrive, Google Drive, Dropbox, or Syncthing
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  Point Folio on both devices to the same cloud-synced folder. Folio automatically
                  saves <code className="font-mono text-[11px] text-parchment/85">.folio-progress.json</code>{' '}
                  inside it—so both your PDFs and your reading progress, categories, and bookmarks
                  stay in sync across any distance, even when one computer is turned off.
                </p>

                <div className="pt-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-[0.08em] text-muted">
                      Current Books Folder
                    </div>
                    <div className="font-mono text-xs text-parchment truncate mt-0.5">
                      {settings.books_dir || 'Not selected yet'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onManualFolderSync()}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-xs text-parchment hover:bg-surface-hover"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-copper" />
                    <span>Sync Folder</span>
                  </button>
                </div>
              </div>

              {detectedFolders.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                    Detected Folders on This PC
                  </div>
                  <div className="space-y-1.5">
                    {detectedFolders.map((folder) => {
                      const active =
                        settings.books_dir?.toLowerCase() === folder.path.toLowerCase();
                      return (
                        <div
                          key={folder.path}
                          className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-obsidian/60 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-parchment">{folder.label}</div>
                            <div className="font-mono text-[11px] text-muted truncate">
                              {folder.path}
                            </div>
                          </div>
                          {active ? (
                            <span className="shrink-0 rounded-full bg-copper/15 px-2.5 py-1 text-[11px] font-medium text-copper">
                              Active
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onSaveSettings({
                                  ...settings,
                                  books_dir: folder.path,
                                  folder_sync_enabled: true,
                                })
                              }
                              className="shrink-0 rounded-md border border-hairline bg-surface px-2.5 py-1 text-xs text-parchment hover:bg-surface-hover"
                            >
                              Use Folder
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
