import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  FolderSync,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AppSettings, ReadingTheme, UpdateInfo } from '../types';
import { SUPABASE_SETUP_SQL, testSupabaseConnection } from '../lib/supabase';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  updateInfo: UpdateInfo | null;
  isInstallingUpdate: boolean;
  onCheckForUpdate: () => Promise<UpdateInfo | null>;
  onInstallUpdate: () => Promise<void>;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onPickFolder: () => Promise<string | null>;
  onRescanNow: () => Promise<void>;
  onSyncNow: (overrideUrl?: string, overrideKey?: string) => Promise<boolean>;
}

const THEME_OPTIONS: { value: ReadingTheme; label: string; description: string; swatch: string }[] = [
  {
    value: 'obsidian',
    label: 'Obsidian Dark',
    description: 'Inverted low-glare dark pages on deep obsidian',
    swatch: 'bg-[#120F0C] border-copper/50',
  },
  {
    value: 'warm-paper',
    label: 'Warm Paper',
    description: 'Soft cream tint that eliminates harsh blue glare',
    swatch: 'bg-[#E8DEC8] border-[#C4956A]/60',
  },
  {
    value: 'original',
    label: 'Original',
    description: 'Unmodified crisp white pages',
    swatch: 'bg-[#F7F6F3] border-hairline',
  },
];

export function SettingsModal({
  isOpen,
  settings,
  updateInfo,
  isInstallingUpdate,
  onCheckForUpdate,
  onInstallUpdate,
  onClose,
  onSaveSettings,
  onPickFolder,
  onRescanNow,
  onSyncNow,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [testingSync, setTestingSync] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraft(settings);
      setSyncFeedback(null);
    }
  }, [isOpen, settings]);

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

  const updateDraft = (patch: Partial<AppSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    onSaveSettings(next);
  };

  const handleChangeFolder = async () => {
    const selected = await onPickFolder();
    if (selected) {
      updateDraft({ books_dir: selected });
    }
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescanNow();
    } finally {
      setRescanning(false);
    }
  };

  const handleTestAndSync = async () => {
    setTestingSync(true);
    setSyncFeedback(null);
    const trimmedUrl = draft.supabase_url.trim();
    const trimmedKey = draft.supabase_anon_key.trim();
    updateDraft({ supabase_url: trimmedUrl, supabase_anon_key: trimmedKey });

    try {
      const result = await testSupabaseConnection(trimmedUrl, trimmedKey);
      if (!result.ok) {
        setSyncFeedback({
          ok: false,
          message: result.error || 'Connection failed.',
        });
        return;
      }

      const synced = await onSyncNow(trimmedUrl, trimmedKey);
      if (synced) {
        setSyncFeedback({
          ok: true,
          message: `Connected and synced (${result.count ?? 0} cloud ${result.count === 1 ? 'record' : 'records'}).`,
        });
      } else {
        setSyncFeedback({
          ok: false,
          message: 'Connected, but sync encountered an error.',
        });
      }
    } finally {
      setTestingSync(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      // Clipboard fallback not required
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[580px] max-h-[85vh] flex flex-col rounded-xl border border-hairline bg-surface shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <div>
            <h2 className="font-serif text-lg text-parchment">Settings</h2>
            <p className="text-xs text-muted mt-0.5">
              Library folder, reading defaults, and optional cloud sync
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-md p-1.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Books Folder */}
          <section className="space-y-2.5">
            <label className="block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              Books Folder
            </label>
            <div className="rounded-lg border border-hairline bg-obsidian px-3.5 py-2.5 flex items-center justify-between gap-3">
              <span className="truncate font-mono text-xs text-parchment/90">
                {draft.books_dir || 'No folder selected'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleChangeFolder}
                  className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-parchment hover:bg-surface-hover transition-colors duration-150"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-copper" />
                  <span>Change Folder</span>
                </button>
                {draft.books_dir && (
                  <button
                    type="button"
                    onClick={handleRescan}
                    disabled={rescanning}
                    className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin text-copper' : ''}`} />
                    <span>Rescan</span>
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Point Folio at your Syncthing or local PDF folder. Books are tracked by content hash,
              so renaming files never loses reading progress.
            </p>
          </section>

          <div className="h-px bg-hairline" />

          {/* Startup & Reading Theme */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-parchment">
                  Reopen last read book on launch
                </div>
                <div className="text-xs text-muted mt-0.5">
                  Return straight to your active page whenever Folio opens
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.reopen_last_book}
                onClick={() => updateDraft({ reopen_last_book: !draft.reopen_last_book })}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ${
                  draft.reopen_last_book
                    ? 'bg-copper/85 border-copper'
                    : 'bg-obsidian border-hairline'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-parchment transition-transform duration-150 ${
                    draft.reopen_last_book ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-parchment">
                  Subtle tactile sounds
                </div>
                <div className="text-xs text-muted mt-0.5">
                  Quiet wooden pops when opening books or panels, and a soft bell when timers finish
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.sound_effects_enabled}
                onClick={() =>
                  updateDraft({ sound_effects_enabled: !draft.sound_effects_enabled })
                }
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ${
                  draft.sound_effects_enabled
                    ? 'bg-copper/85 border-copper'
                    : 'bg-obsidian border-hairline'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-parchment transition-transform duration-150 ${
                    draft.sound_effects_enabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                App Appearance
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      value: 'dark',
                      label: 'Warm Dark',
                      desc: 'Deep warm charcoal & clear amber contrast',
                      swatch: 'bg-[#11100E] border-[#D49A6A]',
                    },
                    {
                      value: 'light',
                      label: 'Warm Paper',
                      desc: 'Soft cream paper & rich copper contrast',
                      swatch: 'bg-[#F6F2EA] border-[#B8733E]',
                    },
                  ] as const
                ).map((opt) => {
                  const active = (draft.ui_theme || 'dark') === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateDraft({ ui_theme: opt.value })}
                      className={`text-left rounded-lg border p-3 transition-all duration-150 ${
                        active
                          ? 'border-copper bg-surface-hover'
                          : 'border-hairline bg-obsidian/70 hover:bg-surface-hover/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`h-3.5 w-3.5 rounded-full border ${opt.swatch}`} />
                        <span className="text-xs font-semibold text-parchment">{opt.label}</span>
                      </div>
                      <p className="text-[11px] text-muted leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                Default Reading Theme
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {THEME_OPTIONS.map((option) => {
                  const active = draft.default_theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => updateDraft({ default_theme: option.value })}
                      className={`text-left rounded-lg border p-3 transition-all duration-150 ${
                        active
                          ? 'border-copper bg-surface-hover'
                          : 'border-hairline bg-obsidian/70 hover:bg-surface-hover/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className={`h-3.5 w-3.5 rounded-full border ${option.swatch}`} />
                        <span className="text-xs font-medium text-parchment">{option.label}</span>
                      </div>
                      <p className="text-[11px] text-muted leading-snug">{option.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="h-px bg-hairline" />

          {/* Folder Sync (Syncthing — Zero Accounts) */}
          <section className="space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FolderSync className="h-4 w-4 text-copper" />
                  <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                    Folder Sync (Syncthing)
                  </span>
                </div>
                <div className="text-sm font-medium text-parchment">
                  Sync progress inside Books folder
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  Writes a lightweight <code className="font-mono text-[11px] text-parchment/85">.folio-progress.json</code>{' '}
                  inside your Books folder and automatically merges Syncthing conflict files using
                  last-write-wins—no cloud account required.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.folder_sync_enabled}
                onClick={() => updateDraft({ folder_sync_enabled: !draft.folder_sync_enabled })}
                className={`relative mt-1 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ${
                  draft.folder_sync_enabled
                    ? 'bg-copper/85 border-copper'
                    : 'bg-obsidian border-hairline'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-parchment transition-transform duration-150 ${
                    draft.folder_sync_enabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </section>

          <div className="h-px bg-hairline" />

          {/* Supabase Cloud Sync */}
          <section className="space-y-3.5">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-copper" />
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                Cloud Sync — Supabase (Optional)
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Optional. Only page numbers, scroll position, bookmarks, and book metadata are synced—your
              PDF files stay strictly on your devices.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-muted mb-1">Project URL</label>
                <input
                  type="url"
                  value={draft.supabase_url}
                  onChange={(e) => updateDraft({ supabase_url: e.target.value })}
                  placeholder="https://your-project.supabase.co"
                  className="w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none transition-colors duration-150"
                />
              </div>

              <div>
                <label className="block text-xs text-muted mb-1">Anon Public Key</label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={draft.supabase_anon_key}
                    onChange={(e) => updateDraft({ supabase_anon_key: e.target.value })}
                    placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…"
                    className="w-full rounded-lg border border-hairline bg-obsidian pl-3 pr-9 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-copper focus:outline-none transition-colors duration-150"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Hide key' : 'Show key'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-parchment"
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-0.5">
                <button
                  type="button"
                  onClick={handleTestAndSync}
                  disabled={testingSync}
                  className="inline-flex items-center gap-2 rounded-lg bg-copper px-3.5 py-2 text-xs font-semibold text-[#11100E] hover:opacity-90 transition-opacity duration-150 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testingSync ? 'animate-spin' : ''}`} />
                  <span>{testingSync ? 'Syncing…' : 'Test Connection & Sync Now'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSql((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs text-muted hover:text-parchment transition-colors duration-150"
                >
                  {showSql ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>Show SQL Setup</span>
                </button>
              </div>

              {syncFeedback && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    syncFeedback.ok
                      ? 'border-[#BDD8CC] dark:border-[#324D42] bg-sage-soft text-[#254A3C] dark:text-[#B5DEC8]'
                      : 'border-[#E6B8B2] dark:border-[#6B322C] bg-[#F7E3E0] dark:bg-[#3A201E] text-[#8E352B] dark:text-[#F0B4AE]'
                  }`}
                >
                  {syncFeedback.message}
                </div>
              )}

              {showSql && (
                <div className="rounded-lg border border-hairline bg-obsidian overflow-hidden">
                  <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
                    <span className="font-mono text-[11px] text-muted">supabase/schema.sql</span>
                    <button
                      type="button"
                      onClick={handleCopySql}
                      className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-parchment hover:bg-surface-hover transition-colors duration-150"
                    >
                      {copiedSql ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3 text-copper" />
                          <span>Copy SQL</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 font-mono text-[11px] leading-relaxed text-parchment/85 overflow-x-auto max-h-52">
                    {SUPABASE_SETUP_SQL}
                  </pre>
                </div>
              )}
            </div>
          </section>
          <div className="h-px bg-hairline" />

          {/* App Updates (1-click in-app upgrade from GitHub Releases) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                  App Updates
                </div>
                <div className="text-sm font-medium text-parchment mt-0.5">
                  Folio v{updateInfo?.current_version || '0.4.4'}
                </div>
                <p className="text-xs text-muted mt-0.5">
                  {updateInfo?.has_update
                    ? `Version v${updateInfo.latest_version} is ready to install.`
                    : updateMsg || 'Checks GitHub Releases and installs updates in place.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {updateInfo?.has_update ? (
                  <button
                    type="button"
                    onClick={() => onInstallUpdate()}
                    disabled={isInstallingUpdate}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3.5 py-2 text-xs font-semibold text-[#FAF8F3] hover:bg-[#3F6D5B] transition-colors duration-150 disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{isInstallingUpdate ? 'Downloading…' : `Update to v${updateInfo.latest_version}`}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={async () => {
                      setCheckingUpdate(true);
                      setUpdateMsg(null);
                      try {
                        const info = await onCheckForUpdate();
                        if (info && !info.has_update) {
                          setUpdateMsg(`You’re on the latest version (v${info.current_version}).`);
                        } else if (!info) {
                          setUpdateMsg('Could not check for updates right now.');
                        }
                      } finally {
                        setCheckingUpdate(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-obsidian px-3 py-1.5 text-xs text-parchment hover:bg-surface-hover transition-colors duration-150 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-copper ${checkingUpdate ? 'animate-spin' : ''}`} />
                    <span>{checkingUpdate ? 'Checking…' : 'Check for Updates'}</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-hairline px-6 py-3 bg-obsidian/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-hairline bg-surface-hover px-4 py-1.5 text-xs font-medium text-parchment hover:border-copper/60 transition-colors duration-150"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
