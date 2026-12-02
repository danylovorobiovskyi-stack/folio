import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BookProgress, Bookmark } from '../types';
import { EPOCH_ZERO_ISO } from '../types';

export const SUPABASE_SETUP_SQL = `create table if not exists public.reading_state (
  file_hash text primary key,
  display_title text not null,
  author text default '',
  current_page integer not null default 1,
  scroll_ratio double precision not null default 0,
  total_pages integer not null default 0,
  bookmarks jsonb not null default '[]'::jsonb,
  is_finished boolean not null default false,
  last_read_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_reading_state_last_read
  on public.reading_state (last_read_at desc);

alter table public.reading_state enable row level security;

drop policy if exists "Personal access" on public.reading_state;
create policy "Personal access" on public.reading_state
  for all using (true) with check (true);`;

interface RemoteReadingRow {
  file_hash: string;
  display_title: string;
  author: string | null;
  current_page: number;
  scroll_ratio: number;
  total_pages: number;
  bookmarks: Bookmark[] | null;
  is_finished: boolean;
  last_read_at: string;
  updated_at: string;
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function isSupabaseConfigured(url: string, anonKey: string): boolean {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  return cleanUrl.startsWith('http') && cleanKey.length > 10;
}

export function getSupabaseClient(url: string, anonKey: string): SupabaseClient | null {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  if (!isSupabaseConfigured(cleanUrl, cleanKey)) {
    return null;
  }

  const cacheKey = `${cleanUrl}::${cleanKey}`;
  if (cachedClient && cachedKey === cacheKey) {
    return cachedClient;
  }

  cachedClient = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedKey = cacheKey;
  return cachedClient;
}

function parseTimestamp(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function rowToBookProgress(row: RemoteReadingRow): BookProgress {
  return {
    file_hash: row.file_hash,
    display_title: row.display_title || 'Untitled Document',
    author: row.author ?? '',
    category: '',
    origin_device: '',
    current_page: Math.max(1, row.current_page || 1),
    scroll_ratio: Number.isFinite(row.scroll_ratio) ? Math.max(0, Math.min(1, row.scroll_ratio)) : 0,
    total_pages: Math.max(0, row.total_pages || 0),
    bookmarks: Array.isArray(row.bookmarks) ? row.bookmarks : [],
    is_finished: Boolean(row.is_finished),
    last_read_at: row.last_read_at === EPOCH_ZERO_ISO ? '' : row.last_read_at,
    updated_at: row.updated_at,
  };
}

function bookProgressToRow(book: BookProgress): RemoteReadingRow {
  const nowIso = new Date().toISOString();
  return {
    file_hash: book.file_hash,
    display_title: book.display_title || 'Untitled Document',
    author: book.author || '',
    current_page: Math.max(1, Math.round(book.current_page || 1)),
    scroll_ratio: Number.isFinite(book.scroll_ratio) ? Math.max(0, Math.min(1, book.scroll_ratio)) : 0,
    total_pages: Math.max(0, Math.round(book.total_pages || 0)),
    bookmarks: book.bookmarks ?? [],
    is_finished: Boolean(book.is_finished),
    last_read_at: book.last_read_at || EPOCH_ZERO_ISO,
    updated_at: book.updated_at || nowIso,
  };
}

export function isRemoteStrictlyNewer(local: BookProgress | undefined, remote: BookProgress): boolean {
  if (!local) return true;
  const localMs = parseTimestamp(local.updated_at);
  const remoteMs = parseTimestamp(remote.updated_at);
  return remoteMs > localMs;
}

export async function upsertBookProgress(
  url: string,
  anonKey: string,
  book: BookProgress
): Promise<boolean> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return false;

  const payload = bookProgressToRow(book);
  const { error } = await client
    .from('reading_state')
    .upsert(payload, { onConflict: 'file_hash' });

  if (error) {
    throw new Error(error.message);
  }
  return true;
}

export async function upsertBooksBatch(
  url: string,
  anonKey: string,
  books: BookProgress[]
): Promise<boolean> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || books.length === 0) return false;

  const rows = books.filter((b) => Boolean(b.updated_at)).map(bookProgressToRow);
  if (rows.length === 0) return true;

  const { error } = await client
    .from('reading_state')
    .upsert(rows, { onConflict: 'file_hash' });

  if (error) {
    throw new Error(error.message);
  }
  return true;
}

export async function fetchRemoteBook(
  url: string,
  anonKey: string,
  fileHash: string,
  timeoutMs = 2400
): Promise<BookProgress | null> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return null;

  const queryPromise = client
    .from('reading_state')
    .select('*')
    .eq('file_hash', fileHash)
    .maybeSingle();

  const timeoutPromise = new Promise<never>((_, reject) => {
    window.setTimeout(() => reject(new Error('Sync request timed out')), timeoutMs);
  });

  const { data, error } = await Promise.race([queryPromise, timeoutPromise]);
  if (error) {
    throw new Error(error.message);
  }
  if (!data) return null;
  return rowToBookProgress(data as RemoteReadingRow);
}

export async function fetchAllRemoteBooks(
  url: string,
  anonKey: string
): Promise<Record<string, BookProgress>> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return {};

  const { data, error } = await client
    .from('reading_state')
    .select('*')
    .order('last_read_at', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const map: Record<string, BookProgress> = {};
  for (const row of (data ?? []) as RemoteReadingRow[]) {
    const progress = rowToBookProgress(row);
    map[progress.file_hash] = progress;
  }
  return map;
}

export interface MergeResult {
  mergedBooks: Record<string, BookProgress>;
  localNewerToPush: BookProgress[];
  remoteAppliedCount: number;
}

export function mergeLibraryProgress(
  localBooks: Record<string, BookProgress>,
  remoteBooks: Record<string, BookProgress>
): MergeResult {
  const mergedBooks: Record<string, BookProgress> = { ...localBooks };
  const localNewerToPush: BookProgress[] = [];
  let remoteAppliedCount = 0;

  const allHashes = new Set([...Object.keys(localBooks), ...Object.keys(remoteBooks)]);

  for (const hash of allHashes) {
    const local = localBooks[hash];
    const remote = remoteBooks[hash];

    if (local && remote) {
      const localMs = parseTimestamp(local.updated_at);
      const remoteMs = parseTimestamp(remote.updated_at);

      if (remoteMs > localMs) {
        mergedBooks[hash] = {
          ...local,
          ...remote,
          total_pages: remote.total_pages || local.total_pages,
        };
        remoteAppliedCount += 1;
      } else if (localMs > remoteMs && local.updated_at) {
        localNewerToPush.push(local);
      }
    } else if (remote && !local) {
      mergedBooks[hash] = remote;
      remoteAppliedCount += 1;
    } else if (local && !remote && local.updated_at) {
      localNewerToPush.push(local);
    }
  }

  return { mergedBooks, localNewerToPush, remoteAppliedCount };
}

export async function testSupabaseConnection(
  url: string,
  anonKey: string
): Promise<{ ok: boolean; count?: number; error?: string }> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) {
    return { ok: false, error: 'Enter a valid Supabase Project URL and Anon Key.' };
  }

  try {
    const { count, error } = await client
      .from('reading_state')
      .select('file_hash', { count: 'exact', head: true });

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true, count: count ?? 0 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase.',
    };
  }
}
