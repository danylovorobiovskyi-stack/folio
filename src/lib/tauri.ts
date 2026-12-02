import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  AppState,
  BookProgress,
  DetectedSyncFolder,
  DiscoveredPeer,
  PeerSyncReport,
  ScannedBook,
  SyncServerStatus,
  UpdateInfo,
} from '../types';
import { DEFAULT_STATE } from '../types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function pickBooksFolder(defaultPath?: string | null): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Select your Books folder',
    defaultPath: defaultPath || undefined,
  });

  if (typeof selected === 'string') {
    return selected;
  }
  return null;
}

export async function scanLibrary(folderPath: string): Promise<ScannedBook[]> {
  return invoke<ScannedBook[]>('scan_library', { folderPath });
}

export async function readPdfBytes(filePath: string): Promise<Uint8Array> {
  const buffer = await invoke<ArrayBuffer>('read_pdf_bytes', { filePath });
  return new Uint8Array(buffer);
}

export async function getPdfSize(filePath: string): Promise<number> {
  return invoke<number>('get_pdf_size', { filePath });
}

export async function readPdfRange(
  filePath: string,
  offset: number,
  length: number
): Promise<Uint8Array> {
  const buffer = await invoke<ArrayBuffer>('read_pdf_range', {
    filePath,
    offset,
    length,
  });
  return new Uint8Array(buffer);
}

export async function loadLocalState(): Promise<AppState> {
  if (!isTauriRuntime()) {
    return DEFAULT_STATE;
  }
  const state = await invoke<AppState>('load_local_state');
  return {
    settings: {
      ...DEFAULT_STATE.settings,
      ...state.settings,
    },
    books: state.books ?? {},
  };
}

export async function saveLocalState(state: AppState): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('save_local_state', { state });
}

export async function getThumbnailBytes(fileHash: string): Promise<Uint8Array | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const buffer = await invoke<ArrayBuffer>('get_thumbnail_bytes', { fileHash });
  if (!buffer || buffer.byteLength === 0) {
    return null;
  }
  return new Uint8Array(buffer);
}

export async function saveThumbnailBytes(fileHash: string, bytes: Uint8Array): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('save_thumbnail_bytes', {
    fileHash,
    bytes: Array.from(bytes),
  });
}

export async function readFolderProgress(
  folderPath: string
): Promise<Record<string, BookProgress>> {
  if (!isTauriRuntime()) {
    return {};
  }
  return invoke<Record<string, BookProgress>>('read_folder_progress', { folderPath });
}

export async function writeFolderProgress(
  folderPath: string,
  books: Record<string, BookProgress>
): Promise<Record<string, BookProgress>> {
  if (!isTauriRuntime()) {
    return books;
  }
  return invoke<Record<string, BookProgress>>('write_folder_progress', {
    folderPath,
    books,
  });
}

export async function detectSyncFolders(): Promise<DetectedSyncFolder[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DetectedSyncFolder[]>('detect_sync_folders');
}

export async function getSyncServerStatus(): Promise<SyncServerStatus | null> {
  if (!isTauriRuntime()) return null;
  return invoke<SyncServerStatus>('get_sync_server_status');
}

export async function startSyncServer(): Promise<SyncServerStatus> {
  return invoke<SyncServerStatus>('start_sync_server');
}

export async function stopSyncServer(): Promise<SyncServerStatus> {
  return invoke<SyncServerStatus>('stop_sync_server');
}

export async function getDiscoveredPeers(): Promise<DiscoveredPeer[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DiscoveredPeer[]>('get_discovered_peers');
}

export async function startInternetTunnel(): Promise<SyncServerStatus> {
  return invoke<SyncServerStatus>('start_internet_tunnel');
}

export async function stopInternetTunnel(): Promise<SyncServerStatus> {
  return invoke<SyncServerStatus>('stop_internet_tunnel');
}

export async function syncWithPeer(
  peerAddress: string,
  pairingCode: string,
  syncPdfs: boolean
): Promise<PeerSyncReport> {
  return invoke<PeerSyncReport>('sync_with_peer', {
    peerAddress,
    pairingCode,
    syncPdfs,
  });
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<UpdateInfo>('check_for_update');
}

export async function installUpdate(downloadUrl: string): Promise<void> {
  await invoke<void>('install_update', { downloadUrl });
}

export async function revealInExplorer(filePath: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('reveal_in_explorer', { filePath });
}
