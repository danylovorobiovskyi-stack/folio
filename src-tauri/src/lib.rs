mod sync;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager, State};
use walkdir::WalkDir;

const HASH_SAMPLE_BYTES: usize = 1024 * 1024; // First 1 MB
const FOLDER_SYNC_FILENAME: &str = ".folio-progress.json";
const FOLDER_SYNC_CONFLICT_PREFIX: &str = ".folio-progress.sync-conflict-";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedBook {
    pub file_hash: String,
    pub file_path: String,
    pub file_name: String,
    pub file_size: u64,
    pub modified_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Bookmark {
    #[serde(default)]
    pub id: String,
    #[serde(default = "default_page")]
    pub page: u32,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookProgress {
    pub file_hash: String,
    #[serde(default)]
    pub display_title: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub origin_device: String,
    #[serde(default = "default_page")]
    pub current_page: u32,
    #[serde(default)]
    pub scroll_ratio: f64,
    #[serde(default)]
    pub total_pages: u32,
    #[serde(default)]
    pub bookmarks: Vec<Bookmark>,
    #[serde(default)]
    pub is_finished: bool,
    #[serde(default)]
    pub last_read_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub books_dir: Option<String>,
    #[serde(default)]
    pub device_name: String,
    #[serde(default)]
    pub my_pairing_code: String,
    #[serde(default = "default_ui_theme")]
    pub ui_theme: String,
    #[serde(default)]
    pub reopen_last_book: bool,
    #[serde(default = "default_theme")]
    pub default_theme: String,
    #[serde(default = "default_view_mode")]
    pub default_view_mode: String,
    #[serde(default = "default_zoom_mode")]
    pub default_zoom_mode: String,
    #[serde(default = "default_zoom_scale")]
    pub default_zoom_scale: f64,
    #[serde(default = "default_library_layout")]
    pub library_layout: String,
    #[serde(default = "default_library_sort")]
    pub library_sort: String,
    #[serde(default = "default_true")]
    pub sound_effects_enabled: bool,
    #[serde(default = "default_timer_mode")]
    pub timer_mode: String,
    #[serde(default = "default_timer_taper_preset")]
    pub timer_taper_preset: String,
    #[serde(default = "default_timer_normal")]
    pub timer_normal_min: u32,
    #[serde(default = "default_timer_pomo_focus")]
    pub timer_pomo_focus_min: u32,
    #[serde(default = "default_timer_pomo_break")]
    pub timer_pomo_break_min: u32,
    #[serde(default = "default_timer_taper_start")]
    pub timer_taper_start_min: u32,
    #[serde(default = "default_timer_taper_step")]
    pub timer_taper_step_min: u32,
    #[serde(default = "default_timer_taper_min")]
    pub timer_taper_min_min: u32,
    #[serde(default = "default_timer_taper_break")]
    pub timer_taper_break_min: u32,
    #[serde(default = "default_true")]
    pub folder_sync_enabled: bool,
    #[serde(default)]
    pub last_peer_address: String,
    #[serde(default)]
    pub last_peer_code: String,
    #[serde(default)]
    pub supabase_url: String,
    #[serde(default)]
    pub supabase_anon_key: String,
    #[serde(default)]
    pub last_opened_hash: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            books_dir: None,
            device_name: sync::get_device_name(),
            my_pairing_code: String::new(),
            ui_theme: default_ui_theme(),
            reopen_last_book: false,
            default_theme: default_theme(),
            default_view_mode: default_view_mode(),
            default_zoom_mode: default_zoom_mode(),
            default_zoom_scale: default_zoom_scale(),
            library_layout: default_library_layout(),
            library_sort: default_library_sort(),
            sound_effects_enabled: true,
            timer_mode: default_timer_mode(),
            timer_taper_preset: default_timer_taper_preset(),
            timer_normal_min: default_timer_normal(),
            timer_pomo_focus_min: default_timer_pomo_focus(),
            timer_pomo_break_min: default_timer_pomo_break(),
            timer_taper_start_min: default_timer_taper_start(),
            timer_taper_step_min: default_timer_taper_step(),
            timer_taper_min_min: default_timer_taper_min(),
            timer_taper_break_min: default_timer_taper_break(),
            folder_sync_enabled: true,
            last_peer_address: String::new(),
            last_peer_code: String::new(),
            supabase_url: String::new(),
            supabase_anon_key: String::new(),
            last_opened_hash: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FolderSyncFile {
    #[serde(default = "default_sync_version")]
    pub version: u32,
    #[serde(default)]
    pub books: HashMap<String, BookProgress>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppState {
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub books: HashMap<String, BookProgress>,
}

fn default_page() -> u32 {
    1
}

fn default_theme() -> String {
    "obsidian".to_string()
}

fn default_ui_theme() -> String {
    "dark".to_string()
}

fn default_view_mode() -> String {
    "continuous".to_string()
}

fn default_zoom_mode() -> String {
    "fit-width".to_string()
}

fn default_zoom_scale() -> f64 {
    1.25
}

fn default_library_layout() -> String {
    "grid".to_string()
}

fn default_library_sort() -> String {
    "last-read".to_string()
}

fn default_timer_mode() -> String {
    "tapered".to_string()
}

fn default_timer_taper_preset() -> String {
    "shifted-40".to_string()
}

fn default_timer_normal() -> u32 {
    30
}

fn default_timer_pomo_focus() -> u32 {
    25
}

fn default_timer_pomo_break() -> u32 {
    5
}

fn default_timer_taper_start() -> u32 {
    50
}

fn default_timer_taper_step() -> u32 {
    10
}

fn default_timer_taper_min() -> u32 {
    10
}

fn default_timer_taper_break() -> u32 {
    10
}

fn default_true() -> bool {
    true
}

fn default_sync_version() -> u32 {
    1
}

pub(crate) fn merge_book_maps(
    target: &mut HashMap<String, BookProgress>,
    incoming: HashMap<String, BookProgress>,
) {
    for (hash, candidate) in incoming {
        if candidate.updated_at.is_empty() {
            continue;
        }
        match target.get(&hash) {
            Some(existing) if existing.updated_at >= candidate.updated_at => {}
            Some(existing) => {
                let mut merged = candidate;
                if merged.total_pages == 0 {
                    merged.total_pages = existing.total_pages;
                }
                if merged.origin_device.is_empty() {
                    merged.origin_device = existing.origin_device.clone();
                }
                if merged.category.is_empty() {
                    merged.category = existing.category.clone();
                }
                target.insert(hash, merged);
            }
            None => {
                target.insert(hash, candidate);
            }
        }
    }
}

fn collect_folder_sync_files(root: &Path) -> (PathBuf, Vec<PathBuf>) {
    let primary = root.join(FOLDER_SYNC_FILENAME);
    let mut conflicts = Vec::new();
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.starts_with(FOLDER_SYNC_CONFLICT_PREFIX) && name.ends_with(".json") {
                    conflicts.push(path);
                }
            }
        }
    }
    (primary, conflicts)
}

pub(crate) fn read_folder_sync_merged(root: &Path) -> (HashMap<String, BookProgress>, Vec<PathBuf>) {
    let (primary, conflicts) = collect_folder_sync_files(root);
    let mut merged: HashMap<String, BookProgress> = HashMap::new();

    let mut all_paths = Vec::with_capacity(conflicts.len() + 1);
    if primary.exists() {
        all_paths.push(primary);
    }
    all_paths.extend(conflicts.iter().cloned());

    for path in all_paths {
        if let Ok(content) = fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<FolderSyncFile>(&content) {
                merge_book_maps(&mut merged, parsed.books);
            }
        }
    }

    (merged, conflicts)
}

pub(crate) fn is_valid_hash(hash: &str) -> bool {
    !hash.is_empty() && hash.len() <= 128 && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

fn compute_book_hash(path: &Path, file_size: u64) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open {}: {}", path.display(), e))?;
    let sample_len = (file_size.min(HASH_SAMPLE_BYTES as u64) as usize).max(1);
    let mut buffer = vec![0u8; sample_len];
    let mut total_read = 0usize;

    while total_read < HASH_SAMPLE_BYTES {
        let slice_end = buffer.len();
        if total_read >= slice_end {
            break;
        }
        let n = file
            .read(&mut buffer[total_read..slice_end])
            .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
        if n == 0 {
            break;
        }
        total_read += n;
    }

    let mut hasher = Sha256::new();
    hasher.update(&buffer[..total_read]);
    hasher.update(file_size.to_le_bytes());
    Ok(hex::encode(hasher.finalize()))
}

fn state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create app_data_dir: {}", e))?;
    Ok(dir.join("state.json"))
}

fn thumbnails_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Could not resolve app_cache_dir: {}", e))?
        .join("thumbnails");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create thumbnails cache dir: {}", e))?;
    Ok(dir)
}

pub(crate) fn scan_library_sync(folder_path: &str) -> Result<Vec<ScannedBook>, String> {
    let root = Path::new(folder_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Books folder does not exist: {}", folder_path));
    }

    let mut deduped: HashMap<String, ScannedBook> = HashMap::new();

    for entry in WalkDir::new(root)
        .follow_links(true)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let is_pdf = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);

        if !is_pdf {
            continue;
        }

        let metadata = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        let file_size = metadata.len();
        if file_size == 0 {
            continue;
        }

        let modified_at = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let file_hash = match compute_book_hash(path, file_size) {
            Ok(h) => h,
            Err(_) => continue,
        };

        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Untitled.pdf")
            .to_string();

        let scanned = ScannedBook {
            file_hash: file_hash.clone(),
            file_path: path.to_string_lossy().to_string(),
            file_name,
            file_size,
            modified_at,
        };

        match deduped.get(&file_hash) {
            Some(existing) if existing.modified_at >= scanned.modified_at => {}
            _ => {
                deduped.insert(file_hash, scanned);
            }
        }
    }

    let mut books: Vec<ScannedBook> = deduped.into_values().collect();
    books.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(books)
}

#[tauri::command]
async fn scan_library(folder_path: String) -> Result<Vec<ScannedBook>, String> {
    tauri::async_runtime::spawn_blocking(move || scan_library_sync(&folder_path))
        .await
        .map_err(|e| format!("Library scan task failed: {}", e))?
}

#[tauri::command]
async fn read_pdf_bytes(file_path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        fs::read(&file_path).map_err(|e| format!("Failed to read PDF {}: {}", file_path, e))
    })
    .await
    .map_err(|e| format!("PDF read task failed: {}", e))??;

    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn get_pdf_size(file_path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::metadata(&file_path)
            .map(|m| m.len())
            .map_err(|e| format!("Failed to stat PDF {}: {}", file_path, e))
    })
    .await
    .map_err(|e| format!("PDF stat task failed: {}", e))?
}

#[tauri::command]
async fn read_pdf_range(
    file_path: String,
    offset: u64,
    length: usize,
) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mut file = File::open(&file_path)
            .map_err(|e| format!("Failed to open PDF {}: {}", file_path, e))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("Failed to stat PDF {}: {}", file_path, e))?
            .len();

        if offset >= file_len || length == 0 {
            return Ok::<Vec<u8>, String>(Vec::new());
        }

        let to_read = (length as u64).min(file_len - offset) as usize;
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| format!("Failed to seek PDF {}: {}", file_path, e))?;

        let mut buf = vec![0u8; to_read];
        let mut total = 0usize;
        while total < to_read {
            let n = file
                .read(&mut buf[total..])
                .map_err(|e| format!("Failed to read PDF range {}: {}", file_path, e))?;
            if n == 0 {
                break;
            }
            total += n;
        }
        buf.truncate(total);
        Ok(buf)
    })
    .await
    .map_err(|e| format!("PDF range task failed: {}", e))??;

    Ok(tauri::ipc::Response::new(bytes))
}

pub(crate) fn load_state_sync(app: &AppHandle) -> Result<AppState, String> {
    let path = state_file_path(app)?;
    if !path.exists() {
        return Ok(AppState::default());
    }
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Failed to read state.json: {}", e))?;
    serde_json::from_str::<AppState>(&content)
        .map_err(|e| format!("Failed to parse state.json: {}", e))
}

pub(crate) fn save_state_sync(app: &AppHandle, state: &AppState) -> Result<(), String> {
    let path = state_file_path(app)?;
    let tmp_path = path.with_extension("json.tmp");
    let serialized = serde_json::to_vec_pretty(state)
        .map_err(|e| format!("Failed to serialize state: {}", e))?;

    {
        let mut tmp_file = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create state.json.tmp: {}", e))?;
        tmp_file
            .write_all(&serialized)
            .map_err(|e| format!("Failed to write state.json.tmp: {}", e))?;
        tmp_file
            .sync_all()
            .map_err(|e| format!("Failed to sync state.json.tmp: {}", e))?;
    }

    fs::rename(&tmp_path, &path)
        .map_err(|e| format!("Failed to atomically rename state.json: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn load_local_state(app: AppHandle) -> Result<AppState, String> {
    tauri::async_runtime::spawn_blocking(move || load_state_sync(&app))
        .await
        .map_err(|e| format!("State load task failed: {}", e))?
}

#[tauri::command]
async fn save_local_state(app: AppHandle, state: AppState) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_state_sync(&app, &state))
        .await
        .map_err(|e| format!("State save task failed: {}", e))?
}

#[tauri::command]
async fn get_thumbnail_bytes(
    app: AppHandle,
    file_hash: String,
) -> Result<tauri::ipc::Response, String> {
    if !is_valid_hash(&file_hash) {
        return Err("Invalid file hash".to_string());
    }
    let thumb_path = thumbnails_dir_path(&app)?.join(format!("{}.webp", file_hash));
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        if !thumb_path.exists() {
            return Ok(Vec::new());
        }
        fs::read(&thumb_path).map_err(|e| format!("Failed to read thumbnail: {}", e))
    })
    .await
    .map_err(|e| format!("Thumbnail read task failed: {}", e))??;

    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn save_thumbnail_bytes(
    app: AppHandle,
    file_hash: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if !is_valid_hash(&file_hash) {
        return Err("Invalid file hash".to_string());
    }
    let dir = thumbnails_dir_path(&app)?;
    let final_path = dir.join(format!("{}.webp", file_hash));
    let tmp_path = dir.join(format!("{}.webp.tmp", file_hash));

    tauri::async_runtime::spawn_blocking(move || {
        {
            let mut file = File::create(&tmp_path)
                .map_err(|e| format!("Failed to create thumbnail tmp: {}", e))?;
            file.write_all(&bytes)
                .map_err(|e| format!("Failed to write thumbnail: {}", e))?;
        }
        fs::rename(&tmp_path, &final_path)
            .map_err(|e| format!("Failed to finalize thumbnail: {}", e))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Thumbnail save task failed: {}", e))?
}

#[tauri::command]
async fn read_folder_progress(
    folder_path: String,
) -> Result<HashMap<String, BookProgress>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&folder_path);
        if !root.exists() || !root.is_dir() {
            return Err(format!("Books folder does not exist: {}", folder_path));
        }
        let (merged, _) = read_folder_sync_merged(root);
        Ok(merged)
    })
    .await
    .map_err(|e| format!("Folder sync read task failed: {}", e))?
}

pub(crate) fn write_folder_sync_atomic(
    root: &Path,
    books: &HashMap<String, BookProgress>,
) -> Result<HashMap<String, BookProgress>, String> {
    let (mut merged, conflicts) = read_folder_sync_merged(root);
    merge_book_maps(&mut merged, books.clone());

    let payload = FolderSyncFile {
        version: 1,
        books: merged.clone(),
    };

    let serialized = serde_json::to_vec_pretty(&payload)
        .map_err(|e| format!("Failed to serialize folder sync file: {}", e))?;

    let final_path = root.join(FOLDER_SYNC_FILENAME);
    let tmp_path = root.join(format!("{}.tmp", FOLDER_SYNC_FILENAME));

    {
        let mut tmp_file = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create folder sync tmp file: {}", e))?;
        tmp_file
            .write_all(&serialized)
            .map_err(|e| format!("Failed to write folder sync tmp file: {}", e))?;
        tmp_file
            .sync_all()
            .map_err(|e| format!("Failed to sync folder sync tmp file: {}", e))?;
    }

    fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("Failed to finalize .folio-progress.json: {}", e))?;

    for conflict in conflicts {
        let _ = fs::remove_file(conflict);
    }

    Ok(merged)
}

#[tauri::command]
async fn write_folder_progress(
    folder_path: String,
    books: HashMap<String, BookProgress>,
) -> Result<HashMap<String, BookProgress>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&folder_path);
        if !root.exists() || !root.is_dir() {
            return Err(format!("Books folder does not exist: {}", folder_path));
        }
        write_folder_sync_atomic(root, &books)
    })
    .await
    .map_err(|e| format!("Folder sync write task failed: {}", e))?
}

#[tauri::command]
fn detect_sync_folders() -> Vec<sync::DetectedSyncFolder> {
    sync::detect_sync_folders_impl()
}

#[tauri::command]
fn get_sync_server_status(
    app: AppHandle,
    state: State<'_, sync::SyncServerState>,
) -> sync::SyncServerStatus {
    sync::get_sync_server_status_impl(&app, &state)
}

#[tauri::command]
fn start_sync_server(
    app: AppHandle,
    state: State<'_, sync::SyncServerState>,
) -> Result<sync::SyncServerStatus, String> {
    sync::start_sync_server_impl(app, &state)
}

#[tauri::command]
fn stop_sync_server(
    app: AppHandle,
    state: State<'_, sync::SyncServerState>,
) -> sync::SyncServerStatus {
    sync::stop_sync_server_impl(&app, &state)
}

#[tauri::command]
fn get_discovered_peers(state: State<'_, sync::SyncServerState>) -> Vec<sync::DiscoveredPeer> {
    sync::get_discovered_peers_impl(&state)
}

#[tauri::command]
async fn start_internet_tunnel(
    app: AppHandle,
    state: State<'_, sync::SyncServerState>,
) -> Result<sync::SyncServerStatus, String> {
    let status = sync::start_sync_server_impl(app.clone(), &state)?;
    let port = status.port;
    let url = tauri::async_runtime::spawn_blocking(move || sync::spawn_ssh_tunnel_blocking(port))
        .await
        .map_err(|e| format!("Tunnel task failed: {}", e))??;
    Ok(sync::set_tunnel_state_impl(&app, &state, url))
}

#[tauri::command]
fn stop_internet_tunnel(
    app: AppHandle,
    state: State<'_, sync::SyncServerState>,
) -> sync::SyncServerStatus {
    sync::stop_internet_tunnel_impl(&app, &state)
}

#[tauri::command]
async fn sync_with_peer(
    app: AppHandle,
    peer_address: String,
    pairing_code: String,
    sync_pdfs: bool,
) -> Result<sync::PeerSyncReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sync::sync_with_peer_impl(&app, peer_address, pairing_code, sync_pdfs)
    })
    .await
    .map_err(|e| format!("Sync task failed: {}", e))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub download_url: String,
    pub release_url: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v');
    let mut parts = clean.split('.').map(|p| {
        p.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u64>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[tauri::command]
async fn check_for_update() -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = env!("CARGO_PKG_VERSION").to_string();
        let mut cmd = std::process::Command::new("curl.exe");
        #[cfg(not(target_os = "windows"))]
        {
            cmd = std::process::Command::new("curl");
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let output = cmd
            .args([
                "-sS",
                "--max-time",
                "10",
                "-H",
                "User-Agent: Folio-Updater",
                "-H",
                "Accept: application/vnd.github+json",
                "https://api.github.com/repos/danylovorobiovskyi-stack/folio/releases/latest",
            ])
            .output()
            .map_err(|e| format!("Could not check for updates: {}", e))?;

        if !output.status.success() {
            return Err("Could not reach GitHub Releases.".to_string());
        }

        let json: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "Unexpected response from GitHub Releases.".to_string())?;

        let tag = json["tag_name"].as_str().unwrap_or("").trim().to_string();
        if tag.is_empty() {
            return Ok(UpdateInfo {
                current_version: current.clone(),
                latest_version: current,
                has_update: false,
                download_url: String::new(),
                release_url: "https://github.com/danylovorobiovskyi-stack/folio/releases".to_string(),
            });
        }

        let latest = tag.trim_start_matches('v').to_string();
        let release_url = json["html_url"]
            .as_str()
            .unwrap_or("https://github.com/danylovorobiovskyi-stack/folio/releases/latest")
            .to_string();

        let mut download_url = String::new();
        if let Some(assets) = json["assets"].as_array() {
            for asset in assets {
                let name = asset["name"].as_str().unwrap_or("");
                if name.ends_with("-setup.exe") {
                    download_url = asset["browser_download_url"]
                        .as_str()
                        .unwrap_or("")
                        .to_string();
                    break;
                }
            }
        }

        let has_update = parse_semver(&latest) > parse_semver(&current) && !download_url.is_empty();

        Ok(UpdateInfo {
            current_version: current,
            latest_version: latest,
            has_update,
            download_url,
            release_url,
        })
    })
    .await
    .map_err(|e| format!("Update check task failed: {}", e))?
}

#[tauri::command]
async fn install_update(app: AppHandle, download_url: String) -> Result<(), String> {
    if !download_url.starts_with("https://github.com/danylovorobiovskyi-stack/folio/releases/download/") {
        return Err("Refusing to download update from untrusted URL.".to_string());
    }

    let installer_path = tauri::async_runtime::spawn_blocking(move || {
        let dest = std::env::temp_dir().join("Folio-update-setup.exe");
        let _ = fs::remove_file(&dest);

        let mut cmd = std::process::Command::new("curl.exe");
        #[cfg(not(target_os = "windows"))]
        {
            cmd = std::process::Command::new("curl");
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let output = cmd
            .args([
                "-sS",
                "-L",
                "--max-time",
                "180",
                "-o",
                &dest.to_string_lossy(),
                "-w",
                "%{http_code}",
                &download_url,
            ])
            .output()
            .map_err(|e| format!("Failed downloading update: {}", e))?;

        let code: u16 = String::from_utf8_lossy(&output.stdout)
            .trim()
            .parse()
            .unwrap_or(0);
        if code != 200 || !dest.exists() {
            let _ = fs::remove_file(&dest);
            return Err(format!("Update download failed (HTTP {}).", code));
        }

        Ok::<PathBuf, String>(dest)
    })
    .await
    .map_err(|e| format!("Update download task failed: {}", e))??;

    // Smooth zero-click silent upgrade on Windows:
    // 1) Wait for current folio.exe PID to exit (force-close lingering handles if needed)
    // 2) Run NSIS installer silently (/S) and wait until finished
    // 3) Automatically relaunch updated Folio and clean up temp files
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let current_pid = std::process::id();
        let current_exe = std::env::current_exe()
            .ok()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let script_path = std::env::temp_dir().join("folio-silent-update.ps1");
        let ps_script = format!(
            r#"$pidToWait = {pid}
$installer = '{installer}'
$fallbackExe = '{current_exe}'
for ($i = 0; $i -lt 50; $i++) {{
  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) {{ break }}
  Start-Sleep -Milliseconds 200
}}
Stop-Process -Name folio -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400
Start-Process -FilePath $installer -ArgumentList '/S' -Wait
Start-Sleep -Milliseconds 500
$installedExe = Join-Path $env:LOCALAPPDATA 'Folio\folio.exe'
if (Test-Path $installedExe) {{
  Start-Process -FilePath $installedExe
}} elseif ($fallbackExe -and (Test-Path $fallbackExe)) {{
  Start-Process -FilePath $fallbackExe
}}
Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
"#,
            pid = current_pid,
            installer = installer_path.display().to_string().replace('\'', "''"),
            current_exe = current_exe.replace('\'', "''"),
        );

        fs::write(&script_path, ps_script)
            .map_err(|e| format!("Failed preparing updater script: {}", e))?;

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
                &script_path.to_string_lossy(),
            ])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Failed launching silent updater: {}", e))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new(&installer_path)
            .spawn()
            .map_err(|e| format!("Failed launching update installer: {}", e))?;
    }

    app.exit(0);
    Ok(())
}

#[tauri::command]
fn reveal_in_explorer(file_path: String) -> Result<(), String> {
    let path = Path::new(&file_path);
    if !path.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", file_path))
            .spawn()
            .map_err(|e| format!("Failed to launch Explorer: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &file_path])
            .spawn()
            .map_err(|e| format!("Failed to reveal in Finder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(parent) = path.parent() {
            std::process::Command::new("xdg-open")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {}", e))?;
        }
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(sync::SyncServerState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            // Auto-start local network sync & discovery so devices find each other automatically
            let handle = app.handle().clone();
            let state = app.state::<sync::SyncServerState>();
            let _ = sync::start_sync_server_impl(handle, &state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_library,
            read_pdf_bytes,
            get_pdf_size,
            read_pdf_range,
            load_local_state,
            save_local_state,
            get_thumbnail_bytes,
            save_thumbnail_bytes,
            read_folder_progress,
            write_folder_progress,
            detect_sync_folders,
            get_sync_server_status,
            start_sync_server,
            stop_sync_server,
            get_discovered_peers,
            start_internet_tunnel,
            stop_internet_tunnel,
            sync_with_peer,
            check_for_update,
            install_update,
            reveal_in_explorer
        ])
        .run(tauri::generate_context!())
        .expect("error while running Folio");
}
