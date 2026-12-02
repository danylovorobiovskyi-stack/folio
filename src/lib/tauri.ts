import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { AppState, BookProgress, ScannedBook } from '../types';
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

export async function revealInExplorer(filePath: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('reveal_in_explorer', { filePath });
}
