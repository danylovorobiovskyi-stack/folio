use crate::{
    is_valid_hash, load_state_sync, merge_book_maps, read_folder_sync_merged, save_state_sync,
    scan_library_sync, write_folder_sync_atomic, BookProgress, ScannedBook,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const DEFAULT_SYNC_PORT: u16 = 47821;
const DISCOVERY_UDP_PORT: u16 = 47822;
const MAX_PDF_UPLOAD_BYTES: u64 = 512 * 1024 * 1024; // 512 MB safety cap
const IO_BUF_SIZE: usize = 256 * 1024; // 256 KB streaming buffer
const PARALLEL_TRANSFERS: usize = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedSyncFolder {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredPeer {
    pub instance_id: String,
    pub device_name: String,
    pub address: String,
    pub last_seen_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncServerStatus {
    pub running: bool,
    pub address: String,
    pub port: u16,
    pub pairing_code: String,
    pub device_name: String,
    pub internet_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerBookMeta {
    pub file_hash: String,
    pub file_name: String,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncProgressEvent {
    pub phase: String,
    pub current: usize,
    pub total: usize,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DiscoveryBeacon {
    app: String,
    instance_id: String,
    device_name: String,
    address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SyncStateRequest {
    device_name: String,
    books: HashMap<String, BookProgress>,
    hashes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SyncStateResponse {
    device_name: String,
    merged_books: HashMap<String, BookProgress>,
    server_files: Vec<PeerBookMeta>,
    missing_on_server: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerSyncReport {
    pub peer_name: String,
    pub progress_updated: usize,
    pub pdfs_downloaded: usize,
    pub pdfs_uploaded: usize,
    pub errors: Vec<String>,
    pub merged_books: HashMap<String, BookProgress>,
}

pub struct TunnelHandle {
    pub url: String,
    pub child: Child,
}

pub struct SyncServerState {
    inner: Mutex<Option<RunningServer>>,
    peers: Arc<Mutex<HashMap<String, DiscoveredPeer>>>,
    tunnel: Mutex<Option<TunnelHandle>>,
    file_index: Arc<Mutex<HashMap<String, PathBuf>>>,
}

impl Default for SyncServerState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(None),
            peers: Arc::new(Mutex::new(HashMap::new())),
            tunnel: Mutex::new(None),
            file_index: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

struct RunningServer {
    stop_flag: Arc<AtomicBool>,
    address: String,
    port: u16,
    pairing_code: String,
}

pub fn get_device_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Folio Device".to_string())
}

fn resolve_configured_device_name(app: &AppHandle) -> String {
    if let Ok(st) = load_state_sync(app) {
        let custom = st.settings.device_name.trim();
        if !custom.is_empty() {
            return custom.to_string();
        }
    }
    get_device_name()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn fast_copy<R: Read, W: Write>(reader: &mut R, writer: &mut W) -> std::io::Result<u64> {
    let mut buf = vec![0u8; IO_BUF_SIZE];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n])?;
        total += n as u64;
    }
    Ok(total)
}

fn atomic_rename_with_retry(tmp: &Path, dest: &Path) -> Result<(), String> {
    let mut last_err = String::new();
    for attempt in 0..8 {
        match fs::rename(tmp, dest) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = e.to_string();
                thread::sleep(Duration::from_millis(120 * (attempt + 1)));
            }
        }
    }
    // Fallback if Windows Defender / Indexer still holds a rename lock on tmp
    fs::copy(tmp, dest).map_err(|e| {
        format!(
            "Could not save {} ({} / copy: {})",
            dest.display(),
            last_err,
            e
        )
    })?;
    let _ = fs::remove_file(tmp);
    Ok(())
}

pub fn detect_local_lan_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip();
                if !ip.is_loopback() {
                    return ip.to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn generate_pairing_code() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(123456);
    let num = ((nanos ^ (nanos >> 17) ^ (std::process::id() as u128 * 7919)) % 900_000) + 100_000;
    let s = format!("{:06}", num);
    format!("{}-{}", &s[0..3], &s[3..6])
}

fn resolve_or_create_pairing_code(app: &AppHandle) -> String {
    if let Ok(mut st) = load_state_sync(app) {
        let existing = st.settings.my_pairing_code.trim().to_string();
        if !existing.is_empty() {
            return existing;
        }
        let fresh = generate_pairing_code();
        st.settings.my_pairing_code = fresh.clone();
        let _ = save_state_sync(app, &st);
        return fresh;
    }
    generate_pairing_code()
}

fn normalize_code(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

pub fn detect_sync_folders_impl() -> Vec<DetectedSyncFolder> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();

    let mut add_if_exists = |label: &str, path: PathBuf| {
        if path.exists() && path.is_dir() {
            let s = path.to_string_lossy().to_string();
            let key = s.to_lowercase();
            if seen.insert(key) {
                found.push(DetectedSyncFolder {
                    label: label.to_string(),
                    path: s,
                });
            }
        }
    };

    if let Ok(onedrive) = std::env::var("OneDrive") {
        add_if_exists("OneDrive", PathBuf::from(onedrive));
    }
    if let Ok(onedrive_consumer) = std::env::var("OneDriveConsumer") {
        add_if_exists("OneDrive", PathBuf::from(onedrive_consumer));
    }

    if let Ok(profile) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        let home = PathBuf::from(profile);
        add_if_exists("OneDrive", home.join("OneDrive"));
        add_if_exists("Google Drive", home.join("Google Drive"));
        add_if_exists("Dropbox", home.join("Dropbox"));
        add_if_exists("iCloud Drive", home.join("iCloudDrive"));
        add_if_exists("Syncthing", home.join("Sync"));
        add_if_exists("Documents\\books", home.join("Documents").join("books"));
    }

    found
}

pub fn get_discovered_peers_impl(state: &SyncServerState) -> Vec<DiscoveredPeer> {
    let cutoff = now_ms().saturating_sub(14_000);
    let mut guard = state.peers.lock().unwrap();
    guard.retain(|_, p| p.last_seen_ms >= cutoff);
    let mut list: Vec<DiscoveredPeer> = guard.values().cloned().collect();
    list.sort_by(|a, b| a.device_name.cmp(&b.device_name));
    list
}

pub fn get_sync_server_status_impl(app: &AppHandle, state: &SyncServerState) -> SyncServerStatus {
    let device_name = resolve_configured_device_name(app);
    let internet_url = state
        .tunnel
        .lock()
        .unwrap()
        .as_ref()
        .map(|t| t.url.clone());

    let guard = state.inner.lock().unwrap();
    match &*guard {
        Some(srv) if !srv.stop_flag.load(Ordering::Relaxed) => SyncServerStatus {
            running: true,
            address: srv.address.clone(),
            port: srv.port,
            pairing_code: srv.pairing_code.clone(),
            device_name,
            internet_url,
        },
        _ => SyncServerStatus {
            running: false,
            address: String::new(),
            port: 0,
            pairing_code: String::new(),
            device_name,
            internet_url,
        },
    }
}

pub fn stop_internet_tunnel_impl(app: &AppHandle, state: &SyncServerState) -> SyncServerStatus {
    {
        let mut tguard = state.tunnel.lock().unwrap();
        if let Some(mut handle) = tguard.take() {
            let _ = handle.child.kill();
            let _ = handle.child.wait();
        }
    }
    get_sync_server_status_impl(app, state)
}

pub fn set_tunnel_state_impl(
    app: &AppHandle,
    state: &SyncServerState,
    handle: TunnelHandle,
) -> SyncServerStatus {
    {
        let mut tguard = state.tunnel.lock().unwrap();
        if let Some(mut old) = tguard.take() {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
        *tguard = Some(handle);
    }
    get_sync_server_status_impl(app, state)
}

fn extract_https_url(line: &str) -> Option<String> {
    for token in line.split_whitespace() {
        let cleaned = token.trim_matches(|c: char| {
            matches!(c, ',' | '.' | ';' | ')' | '(' | '"' | '\'' | '\r' | '\n')
        });
        if cleaned.starts_with("https://")
            && (cleaned.contains(".lhr.life") || cleaned.contains(".localhost.run"))
        {
            return Some(cleaned.to_string());
        }
    }
    None
}

pub fn spawn_ssh_tunnel_blocking(port: u16) -> Result<TunnelHandle, String> {
    let mut cmd = Command::new("ssh");
    cmd.args([
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=NUL",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ExitOnForwardFailure=yes",
        "-R",
        &format!("80:127.0.0.1:{}", port),
        "nokey@localhost.run",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not start built-in SSH tunnel: {}", e))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to read tunnel output".to_string())?;
    let stderr = child.stderr.take();

    let found_url: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let url_out = Arc::clone(&found_url);

    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Some(u) = extract_https_url(&line) {
                let mut g = url_out.lock().unwrap();
                if g.is_none() {
                    *g = Some(u);
                }
            }
        }
    });

    if let Some(err_stream) = stderr {
        let url_err = Arc::clone(&found_url);
        thread::spawn(move || {
            let reader = BufReader::new(err_stream);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(u) = extract_https_url(&line) {
                    let mut g = url_err.lock().unwrap();
                    if g.is_none() {
                        *g = Some(u);
                    }
                }
            }
        });
    }

    for _ in 0..150 {
        if let Some(url) = found_url.lock().unwrap().clone() {
            return Ok(TunnelHandle { url, child });
        }
        if let Ok(Some(_)) = child.try_wait() {
            return Err("Internet sync tunnel exited before creating a link. Check your internet connection.".to_string());
        }
        thread::sleep(Duration::from_millis(100));
    }

    let _ = child.kill();
    Err("Timed out creating Internet sync link. Please try again.".to_string())
}

pub fn stop_sync_server_impl(app: &AppHandle, state: &SyncServerState) -> SyncServerStatus {
    let _ = stop_internet_tunnel_impl(app, state);
    let mut guard = state.inner.lock().unwrap();
    if let Some(srv) = guard.take() {
        srv.stop_flag.store(true, Ordering::Relaxed);
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from(([127, 0, 0, 1], srv.port)),
            Duration::from_millis(150),
        );
    }
    get_sync_server_status_impl(app, state)
}

pub fn start_sync_server_impl(
    app: AppHandle,
    state: &SyncServerState,
) -> Result<SyncServerStatus, String> {
    {
        let guard = state.inner.lock().unwrap();
        if let Some(srv) = &*guard {
            if !srv.stop_flag.load(Ordering::Relaxed) {
                return Ok(SyncServerStatus {
                    running: true,
                    address: srv.address.clone(),
                    port: srv.port,
                    pairing_code: srv.pairing_code.clone(),
                    device_name: resolve_configured_device_name(&app),
                    internet_url: state.tunnel.lock().unwrap().as_ref().map(|t| t.url.clone()),
                });
            }
        }
    }

    let listener = TcpListener::bind(("0.0.0.0", DEFAULT_SYNC_PORT))
        .or_else(|_| TcpListener::bind(("0.0.0.0", 0)))
        .map_err(|e| format!("Could not start local sync server: {}", e))?;

    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure sync socket: {}", e))?;

    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to inspect sync port: {}", e))?
        .port();

    let lan_ip = detect_local_lan_ip();
    let address = format!("{}:{}", lan_ip, port);
    let pairing_code = resolve_or_create_pairing_code(&app);
    let normalized_expected = normalize_code(&pairing_code);
    let instance_id = format!("{}-{}", std::process::id(), now_ms());
    let stop_flag = Arc::new(AtomicBool::new(false));

    // 1. HTTP sync accept thread (with O(1) cached file_index)
    let thread_stop = Arc::clone(&stop_flag);
    let app_for_http = app.clone();
    let index_for_http = Arc::clone(&state.file_index);
    thread::spawn(move || {
        while !thread_stop.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((stream, _)) => {
                    if thread_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    let app_clone = app_for_http.clone();
                    let code_clone = normalized_expected.clone();
                    let idx_clone = Arc::clone(&index_for_http);
                    thread::spawn(move || {
                        let _ = handle_client_connection(stream, &app_clone, &code_clone, &idx_clone);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(50));
                }
                Err(_) => {
                    thread::sleep(Duration::from_millis(100));
                }
            }
        }
    });

    // 2. UDP Auto-Discovery Broadcaster (works seamlessly Cable <-> Wi-Fi on same router)
    let broadcast_stop = Arc::clone(&stop_flag);
    let app_for_beacon = app.clone();
    let beacon_id = instance_id.clone();
    let beacon_addr = address.clone();
    thread::spawn(move || {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            let _ = sock.set_broadcast(true);
            while !broadcast_stop.load(Ordering::Relaxed) {
                let beacon = DiscoveryBeacon {
                    app: "folio".to_string(),
                    instance_id: beacon_id.clone(),
                    device_name: resolve_configured_device_name(&app_for_beacon),
                    address: beacon_addr.clone(),
                };
                if let Ok(bytes) = serde_json::to_vec(&beacon) {
                    let _ = sock.send_to(&bytes, ("255.255.255.255", DISCOVERY_UDP_PORT));
                }
                for _ in 0..25 {
                    if broadcast_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(100));
                }
            }
        }
    });

    // 3. UDP Auto-Discovery Listener
    let listen_stop = Arc::clone(&stop_flag);
    let peers_map = Arc::clone(&state.peers);
    let self_id = instance_id;
    thread::spawn(move || {
        if let Ok(sock) = UdpSocket::bind(("0.0.0.0", DISCOVERY_UDP_PORT)) {
            let _ = sock.set_read_timeout(Some(Duration::from_millis(400)));
            let mut buf = [0u8; 2048];
            while !listen_stop.load(Ordering::Relaxed) {
                if let Ok((n, _src)) = sock.recv_from(&mut buf) {
                    if let Ok(beacon) = serde_json::from_slice::<DiscoveryBeacon>(&buf[..n]) {
                        if beacon.app == "folio" && beacon.instance_id != self_id {
                            let mut guard = peers_map.lock().unwrap();
                            guard.insert(
                                beacon.instance_id.clone(),
                                DiscoveredPeer {
                                    instance_id: beacon.instance_id,
                                    device_name: beacon.device_name,
                                    address: beacon.address,
                                    last_seen_ms: now_ms(),
                                },
                            );
                        }
                    }
                }
            }
        }
    });

    let mut guard = state.inner.lock().unwrap();
    *guard = Some(RunningServer {
        stop_flag,
        address,
        port,
        pairing_code,
    });
    drop(guard);

    Ok(get_sync_server_status_impl(&app, state))
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) -> Result<(), String> {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    stream
        .write_all(header.as_bytes())
        .and_then(|_| stream.write_all(body))
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Write failed: {}", e))
}

fn sanitize_pdf_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Book.pdf");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "Book.pdf".to_string()
    } else if trimmed.to_lowercase().ends_with(".pdf") {
        trimmed.to_string()
    } else {
        format!("{}.pdf", trimmed)
    }
}

fn unique_dest_path(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Book");
    for idx in 1..=999 {
        let alt = dir.join(format!("{} ({}).pdf", stem, idx));
        if !alt.exists() {
            return alt;
        }
    }
    dir.join(format!("{}-{}.pdf", stem, now_ms()))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn handle_client_connection(
    mut stream: TcpStream,
    app: &AppHandle,
    expected_code: &str,
    file_index: &Arc<Mutex<HashMap<String, PathBuf>>>,
) -> Result<(), String> {
    // CRITICAL on Windows: accepted sockets inherit non-blocking mode from the listener.
    // Must switch back to blocking before reading/writing large PDF payloads.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(300)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(300)));

    let mut reader = BufReader::with_capacity(
        IO_BUF_SIZE,
        stream
            .try_clone()
            .map_err(|e| format!("Stream clone failed: {}", e))?,
    );

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        return write_http_response(&mut stream, "400 Bad Request", "text/plain", b"Bad request");
    }
    let method = parts[0];
    let target = parts[1];

    let mut headers: HashMap<String, String> = HashMap::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    // Handle HTTP/1.1 Expect: 100-continue immediately so clients never stall
    if let Some(expect) = headers.get("expect") {
        if expect.eq_ignore_ascii_case("100-continue") {
            let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
            let _ = stream.flush();
        }
    }

    let provided_code = headers
        .get("x-folio-code")
        .map(|v| normalize_code(v))
        .unwrap_or_default();

    if provided_code != expected_code {
        return write_http_response(
            &mut stream,
            "401 Unauthorized",
            "text/plain",
            b"Invalid pairing code",
        );
    }

    let content_length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let my_device_name = resolve_configured_device_name(app);

    if method == "GET" && target == "/ping" {
        let body = serde_json::json!({
            "device_name": my_device_name,
            "ok": true
        })
        .to_string();
        return write_http_response(&mut stream, "200 OK", "application/json", body.as_bytes());
    }

    if method == "POST" && target == "/sync-state" {
        if content_length > 25 * 1024 * 1024 {
            return write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "text/plain",
                b"State too large",
            );
        }
        let mut body = vec![0u8; content_length];
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("Failed reading sync payload: {}", e))?;

        let mut req: SyncStateRequest = serde_json::from_slice(&body)
            .map_err(|e| format!("Invalid sync JSON: {}", e))?;

        let mut local_state = load_state_sync(app)?;
        if let Some(dir) = &local_state.settings.books_dir {
            let root = Path::new(dir);
            if root.exists() {
                let (folder_books, _) = read_folder_sync_merged(root);
                merge_book_maps(&mut local_state.books, folder_books);
            }
        }

        for book in req.books.values_mut() {
            if book.origin_device.is_empty() && !req.device_name.is_empty() {
                book.origin_device = req.device_name.clone();
            }
        }

        for book in local_state.books.values_mut() {
            if book.origin_device.is_empty() {
                book.origin_device = my_device_name.clone();
            }
        }

        merge_book_maps(&mut local_state.books, req.books);
        save_state_sync(app, &local_state)?;

        if local_state.settings.folder_sync_enabled {
            if let Some(dir) = &local_state.settings.books_dir {
                let root = Path::new(dir);
                if root.exists() {
                    let _ = write_folder_sync_atomic(root, &local_state.books);
                }
            }
        }

        let scanned: Vec<ScannedBook> = match &local_state.settings.books_dir {
            Some(dir) => scan_library_sync(dir).unwrap_or_default(),
            None => Vec::new(),
        };

        // Populate O(1) hash -> file_path cache so GET /book/<hash> never re-scans disk!
        {
            let mut idx_guard = file_index.lock().unwrap();
            idx_guard.clear();
            for b in &scanned {
                idx_guard.insert(b.file_hash.clone(), PathBuf::from(&b.file_path));
            }
        }

        let server_hashes: HashSet<String> = scanned.iter().map(|b| b.file_hash.clone()).collect();
        let missing_on_server: Vec<String> = req
            .hashes
            .into_iter()
            .filter(|h| !server_hashes.contains(h))
            .collect();

        let server_files: Vec<PeerBookMeta> = scanned
            .into_iter()
            .map(|b| PeerBookMeta {
                file_hash: b.file_hash,
                file_name: b.file_name,
                file_size: b.file_size,
            })
            .collect();

        let resp = SyncStateResponse {
            device_name: my_device_name,
            merged_books: local_state.books,
            server_files,
            missing_on_server,
        };
        let bytes = serde_json::to_vec(&resp).map_err(|e| e.to_string())?;
        return write_http_response(&mut stream, "200 OK", "application/json", &bytes);
    }

    if method == "GET" && target.starts_with("/book/") {
        let hash = &target["/book/".len()..];
        if !is_valid_hash(hash) {
            return write_http_response(&mut stream, "400 Bad Request", "text/plain", b"Bad hash");
        }

        // Fast O(1) lookup from cached file_index (fallback to scan only if cache empty)
        let mut book_path = file_index.lock().unwrap().get(hash).cloned();
        if book_path.as_ref().map(|p| !p.exists()).unwrap_or(true) {
            let local_state = load_state_sync(app)?;
            if let Some(dir) = local_state.settings.books_dir {
                let scanned = scan_library_sync(&dir).unwrap_or_default();
                let mut idx_guard = file_index.lock().unwrap();
                for b in &scanned {
                    idx_guard.insert(b.file_hash.clone(), PathBuf::from(&b.file_path));
                }
                book_path = idx_guard.get(hash).cloned();
            }
        }

        let Some(path) = book_path else {
            return write_http_response(&mut stream, "404 Not Found", "text/plain", b"Not found");
        };

        let mut file = File::open(&path)
            .map_err(|e| format!("Could not open PDF for sync: {}", e))?;
        let file_len = file.metadata().map(|m| m.len()).unwrap_or(0);
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/pdf\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            file_len
        );
        stream
            .write_all(header.as_bytes())
            .map_err(|e| e.to_string())?;
        fast_copy(&mut file, &mut stream).map_err(|e| e.to_string())?;
        let _ = stream.flush();
        return Ok(());
    }

    if method == "POST" && target.starts_with("/book") {
        if content_length as u64 > MAX_PDF_UPLOAD_BYTES || content_length == 0 {
            return write_http_response(
                &mut stream,
                "400 Bad Request",
                "text/plain",
                b"Invalid PDF size",
            );
        }
        let local_state = load_state_sync(app)?;
        let books_dir = match local_state.settings.books_dir {
            Some(d) => PathBuf::from(d),
            None => {
                return write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "text/plain",
                    b"Books folder not configured on receiving device",
                )
            }
        };

        let raw_name = headers
            .get("x-folio-filename")
            .map(|v| percent_decode(v))
            .unwrap_or_else(|| "Synced Book.pdf".to_string());
        let safe_name = sanitize_pdf_filename(&raw_name);
        let dest = unique_dest_path(&books_dir, &safe_name);
        let tmp = books_dir.join(format!(".folio-incoming-{}-{}.tmp", std::process::id(), now_ms()));

        let write_result: Result<u64, String> = (|| {
            let mut out_file =
                File::create(&tmp).map_err(|e| format!("Failed creating incoming PDF: {}", e))?;
            let mut limited = reader.take(content_length as u64);
            let written = fast_copy(&mut limited, &mut out_file)
                .map_err(|e| format!("Failed saving incoming PDF: {}", e))?;
            let _ = out_file.sync_all();
            Ok(written)
        })();

        match write_result {
            Ok(written) if written == content_length as u64 => {
                if let Err(e) = atomic_rename_with_retry(&tmp, &dest) {
                    let _ = fs::remove_file(&tmp);
                    return write_http_response(
                        &mut stream,
                        "500 Internal Server Error",
                        "text/plain",
                        e.as_bytes(),
                    );
                }
                return write_http_response(
                    &mut stream,
                    "200 OK",
                    "application/json",
                    b"{\"ok\":true}",
                );
            }
            Ok(written) => {
                let _ = fs::remove_file(&tmp);
                let msg = format!(
                    "Incomplete upload ({} of {} bytes received)",
                    written, content_length
                );
                return write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "text/plain",
                    msg.as_bytes(),
                );
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                return write_http_response(
                    &mut stream,
                    "500 Internal Server Error",
                    "text/plain",
                    e.as_bytes(),
                );
            }
        }
    }

    write_http_response(&mut stream, "404 Not Found", "text/plain", b"Not found")
}

fn is_https_peer(input: &str) -> bool {
    let t = input.trim().to_ascii_lowercase();
    t.starts_with("https://") || t.starts_with("http://")
}

fn normalize_https_base(input: &str) -> String {
    input.trim().trim_end_matches('/').to_string()
}

fn parse_lan_addr(input: &str) -> Result<String, String> {
    let trimmed = input
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Select a nearby device or paste an Internet Sync Link.".to_string());
    }
    if trimmed.contains(':') {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{}:{}", trimmed, DEFAULT_SYNC_PORT))
    }
}

fn curl_cmd() -> Command {
    let mut cmd = Command::new("curl.exe");
    #[cfg(not(target_os = "windows"))]
    {
        cmd = Command::new("curl");
    }
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn send_http_request_https(
    base_url: &str,
    path: &str,
    pairing_code: &str,
    body: &[u8],
) -> Result<(u16, Vec<u8>), String> {
    let tmp_req = std::env::temp_dir().join(format!("folio-sync-req-{}.json", now_ms()));
    let tmp_resp = std::env::temp_dir().join(format!("folio-sync-resp-{}.json", now_ms()));
    fs::write(&tmp_req, body).map_err(|e| e.to_string())?;

    let full_url = format!("{}{}", base_url, path);
    let output = curl_cmd()
        .args([
            "-sS",
            "-L",
            "--http1.1",
            "--max-time",
            "60",
            "-X",
            "POST",
            "-H",
            "Expect:",
            "-H",
            &format!("X-Folio-Code: {}", pairing_code),
            "-H",
            "Content-Type: application/json",
            "--data-binary",
            &format!("@{}", tmp_req.display()),
            "-o",
            &tmp_resp.to_string_lossy(),
            "-w",
            "%{http_code}",
            &full_url,
        ])
        .output()
        .map_err(|e| format!("Failed connecting over internet: {}", e))?;

    let _ = fs::remove_file(&tmp_req);
    let resp_bytes = fs::read(&tmp_resp).unwrap_or_default();
    let _ = fs::remove_file(&tmp_resp);

    let status_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let status_code: u16 = status_str.parse().unwrap_or(0);
    if status_code == 0 {
        return Err(format!(
            "Could not reach {} — check that Get Internet Link is turned on on the other device.",
            base_url
        ));
    }
    Ok((status_code, resp_bytes))
}

fn send_http_request_lan(
    addr: &str,
    method: &str,
    path: &str,
    pairing_code: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) -> Result<(u16, Vec<u8>), String> {
    let mut stream = TcpStream::connect(addr).map_err(|_| {
        format!(
            "Could not reach {} — make sure Folio is open on the other device on the same network.",
            addr
        )
    })?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));

    let mut req = format!(
        "{} {} HTTP/1.1\r\nHost: {}\r\nX-Folio-Code: {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        method,
        path,
        addr,
        pairing_code,
        body.len()
    );
    for (k, v) in extra_headers {
        req.push_str(&format!("{}: {}\r\n", k, v));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.write_all(body))
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed sending sync request: {}", e))?;

    let mut reader = BufReader::with_capacity(IO_BUF_SIZE, stream);
    let mut status_line = String::new();
    reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Failed reading peer response: {}", e))?;
    let status_code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(500);

    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
            break;
        }
    }

    let mut resp_body = Vec::new();
    reader
        .read_to_end(&mut resp_body)
        .map_err(|e| format!("Failed reading response body: {}", e))?;

    Ok((status_code, resp_body))
}

fn download_pdf_from_peer(
    peer_input: &str,
    pairing_code: &str,
    file_hash: &str,
    dest_dir: &Path,
    file_name: &str,
) -> Result<(), String> {
    let safe_name = sanitize_pdf_filename(file_name);
    let dest = unique_dest_path(dest_dir, &safe_name);
    let tmp = dest_dir.join(format!(".folio-download-{}-{}.tmp", file_hash, now_ms()));

    if is_https_peer(peer_input) {
        let base = normalize_https_base(peer_input);
        let url = format!("{}/book/{}", base, file_hash);
        let output = curl_cmd()
            .args([
                "-sS",
                "-L",
                "--http1.1",
                "--max-time",
                "300",
                "-H",
                &format!("X-Folio-Code: {}", pairing_code),
                "-o",
                &tmp.to_string_lossy(),
                "-w",
                "%{http_code}",
                &url,
            ])
            .output()
            .map_err(|e| e.to_string())?;
        let code: u16 = String::from_utf8_lossy(&output.stdout)
            .trim()
            .parse()
            .unwrap_or(0);
        if code != 200 {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Failed to download {} (HTTP {})", file_name, code));
        }
        atomic_rename_with_retry(&tmp, &dest)?;
        return Ok(());
    }

    let addr = parse_lan_addr(peer_input)?;
    let mut stream = TcpStream::connect(&addr)
        .map_err(|e| format!("Could not connect to download {}: {}", file_name, e))?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(300)));

    let req = format!(
        "GET /book/{} HTTP/1.1\r\nHost: {}\r\nX-Folio-Code: {}\r\nConnection: close\r\n\r\n",
        file_hash, addr, pairing_code
    );
    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| e.to_string())?;

    let mut reader = BufReader::with_capacity(IO_BUF_SIZE, stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line).map_err(|e| e.to_string())?;
    let status_code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(500);

    let mut expected_len: Option<u64> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = line.trim().split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                expected_len = v.trim().parse::<u64>().ok();
            }
        }
    }

    if status_code != 200 {
        return Err(format!("Failed to download {} (HTTP {})", file_name, status_code));
    }

    let written = (|| -> Result<u64, String> {
        let mut out_file = File::create(&tmp)
            .map_err(|e| format!("Cannot create file in {}: {}", dest_dir.display(), e))?;
        let n = fast_copy(&mut reader, &mut out_file)
            .map_err(|e| format!("Failed writing {}: {}", file_name, e))?;
        let _ = out_file.sync_all();
        Ok(n)
    })()
    .map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e
    })?;

    if let Some(exp) = expected_len {
        if exp > 0 && written != exp {
            let _ = fs::remove_file(&tmp);
            return Err(format!(
                "Incomplete download for {} ({} of {} bytes)",
                file_name, written, exp
            ));
        }
    }

    if let Err(e) = atomic_rename_with_retry(&tmp, &dest) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

fn upload_pdf_to_peer(
    peer_input: &str,
    pairing_code: &str,
    book: &ScannedBook,
) -> Result<(), String> {
    let file_len = fs::metadata(&book.file_path).map(|m| m.len()).unwrap_or(0);
    if file_len == 0 || file_len > MAX_PDF_UPLOAD_BYTES {
        return Ok(());
    }

    let encoded_name = percent_encode(&book.file_name);

    if is_https_peer(peer_input) {
        let base = normalize_https_base(peer_input);
        let url = format!("{}/book", base);
        let output = curl_cmd()
            .args([
                "-sS",
                "-L",
                "--http1.1",
                "--max-time",
                "300",
                "-X",
                "POST",
                "-H",
                "Expect:",
                "-H",
                &format!("X-Folio-Code: {}", pairing_code),
                "-H",
                &format!("X-Folio-Filename: {}", encoded_name),
                "-H",
                "Content-Type: application/pdf",
                "--data-binary",
                &format!("@{}", book.file_path),
                "-o",
                "NUL",
                "-w",
                "%{http_code}",
                &url,
            ])
            .output()
            .map_err(|e| e.to_string())?;
        let code: u16 = String::from_utf8_lossy(&output.stdout)
            .trim()
            .parse()
            .unwrap_or(0);
        if code != 200 {
            return Err(format!("Failed to upload {} (HTTP {})", book.file_name, code));
        }
        return Ok(());
    }

    let addr = parse_lan_addr(peer_input)?;
    let mut file = File::open(&book.file_path).map_err(|e| e.to_string())?;
    let mut stream = TcpStream::connect(&addr)
        .map_err(|e| format!("Could not connect to upload {}: {}", book.file_name, e))?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(300)));
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));

    let header = format!(
        "POST /book HTTP/1.1\r\nHost: {}\r\nX-Folio-Code: {}\r\nX-Folio-Filename: {}\r\nContent-Type: application/pdf\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        addr, pairing_code, encoded_name, file_len
    );
    stream.write_all(header.as_bytes()).map_err(|e| e.to_string())?;
    fast_copy(&mut file, &mut stream).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    let _ = reader.read_line(&mut status_line);
    let status_code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(500);

    if status_code != 200 {
        return Err(format!("Failed to upload {} (HTTP {})", book.file_name, status_code));
    }
    Ok(())
}

pub fn sync_with_peer_impl(
    app: &AppHandle,
    peer_address: String,
    pairing_code: String,
    sync_pdfs: bool,
) -> Result<PeerSyncReport, String> {
    let normalized = normalize_code(&pairing_code);
    if normalized.len() < 4 {
        return Err("Enter the 6-digit pairing code shown on the other device.".to_string());
    }

    let _ = app.emit(
        "sync-progress",
        SyncProgressEvent {
            phase: "Connecting & merging reading progress…".to_string(),
            current: 0,
            total: 0,
            file_name: String::new(),
        },
    );

    let my_device_name = resolve_configured_device_name(app);
    let mut local_state = load_state_sync(app)?;
    let scanned_local: Vec<ScannedBook> = match &local_state.settings.books_dir {
        Some(dir) => scan_library_sync(dir).unwrap_or_default(),
        None => Vec::new(),
    };
    let local_hashes: HashSet<String> = scanned_local.iter().map(|b| b.file_hash.clone()).collect();

    for book in local_state.books.values_mut() {
        if book.origin_device.is_empty() {
            book.origin_device = my_device_name.clone();
        }
    }

    let payload = SyncStateRequest {
        device_name: my_device_name.clone(),
        books: local_state.books.clone(),
        hashes: local_hashes.iter().cloned().collect(),
    };
    let req_bytes = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;

    let (status, resp_bytes) = if is_https_peer(&peer_address) {
        let base = normalize_https_base(&peer_address);
        send_http_request_https(&base, "/sync-state", &normalized, &req_bytes)?
    } else {
        let addr = parse_lan_addr(&peer_address)?;
        send_http_request_lan(
            &addr,
            "POST",
            "/sync-state",
            &normalized,
            &[("Content-Type", "application/json")],
            &req_bytes,
        )?
    };

    if status == 401 {
        return Err(
            "Wrong pairing code — check the 6-digit code shown on the other device.".to_string(),
        );
    }
    if status != 200 {
        let msg = String::from_utf8_lossy(&resp_bytes);
        return Err(format!("Sync failed ({}): {}", status, msg));
    }

    let mut resp: SyncStateResponse = serde_json::from_slice(&resp_bytes)
        .map_err(|e| format!("Invalid peer response: {}", e))?;

    for book in resp.merged_books.values_mut() {
        if book.origin_device.is_empty() && !resp.device_name.is_empty() {
            book.origin_device = resp.device_name.clone();
        }
    }

    let mut progress_updated = 0usize;
    for (hash, remote_book) in &resp.merged_books {
        match local_state.books.get(hash) {
            Some(local) if remote_book.updated_at > local.updated_at => {
                progress_updated += 1;
            }
            None if !remote_book.updated_at.is_empty() => {
                progress_updated += 1;
            }
            _ => {}
        }
    }

    merge_book_maps(&mut local_state.books, resp.merged_books);
    save_state_sync(app, &local_state)?;

    if local_state.settings.folder_sync_enabled {
        if let Some(dir) = &local_state.settings.books_dir {
            let root = Path::new(dir);
            if root.exists() {
                let _ = write_folder_sync_atomic(root, &local_state.books);
            }
        }
    }

    let downloaded_count = Arc::new(AtomicUsize::new(0));
    let uploaded_count = Arc::new(AtomicUsize::new(0));
    let errors_list: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));

    if sync_pdfs {
        let to_download: Vec<PeerBookMeta> = resp
            .server_files
            .into_iter()
            .filter(|f| !local_hashes.contains(&f.file_hash))
            .collect();

        let missing_set: HashSet<String> = resp.missing_on_server.into_iter().collect();
        let to_upload: Vec<ScannedBook> = scanned_local
            .into_iter()
            .filter(|b| missing_set.contains(&b.file_hash))
            .collect();

        let total_transfers = to_download.len() + to_upload.len();
        let completed_transfers = Arc::new(AtomicUsize::new(0));

        if !to_download.is_empty() {
            match &local_state.settings.books_dir {
                Some(dir) if Path::new(dir).exists() => {
                    let dest_dir = PathBuf::from(dir);
                    // Probe write permission upfront so we give a clear message instead of 34 identical errors
                    let probe_path = dest_dir.join(format!(".folio-write-probe-{}.tmp", now_ms()));
                    match File::create(&probe_path) {
                        Ok(_) => {
                            let _ = fs::remove_file(&probe_path);
                        }
                        Err(e) => {
                            errors_list.lock().unwrap().push(format!(
                                "Cannot write to {} ({}). Choose a writable folder (e.g. a folder outside protected system folders) or allow Folio in Windows Security.",
                                dest_dir.display(),
                                e
                            ));
                            return Ok(PeerSyncReport {
                                peer_name: resp.device_name,
                                progress_updated,
                                pdfs_downloaded: 0,
                                pdfs_uploaded: 0,
                                errors: errors_list.lock().unwrap().clone(),
                                merged_books: local_state.books,
                            });
                        }
                    }

                    let queue = Arc::new(Mutex::new(to_download));
                    let worker_count = PARALLEL_TRANSFERS.min(queue.lock().unwrap().len().max(1));
                    let mut handles = Vec::new();

                    for _ in 0..worker_count {
                        let q = Arc::clone(&queue);
                        let dest = dest_dir.clone();
                        let addr = peer_address.clone();
                        let code = normalized.clone();
                        let app_c = app.clone();
                        let done_counter = Arc::clone(&completed_transfers);
                        let dl_counter = Arc::clone(&downloaded_count);
                        let errs = Arc::clone(&errors_list);

                        handles.push(thread::spawn(move || loop {
                            let next_item = q.lock().unwrap().pop();
                            let Some(item) = next_item else { break };
                            let current_idx = done_counter.load(Ordering::Relaxed) + 1;
                            let _ = app_c.emit(
                                "sync-progress",
                                SyncProgressEvent {
                                    phase: "Receiving books".to_string(),
                                    current: current_idx.min(total_transfers),
                                    total: total_transfers,
                                    file_name: item.file_name.clone(),
                                },
                            );

                            match download_pdf_from_peer(
                                &addr,
                                &code,
                                &item.file_hash,
                                &dest,
                                &item.file_name,
                            ) {
                                Ok(()) => {
                                    dl_counter.fetch_add(1, Ordering::Relaxed);
                                }
                                Err(e) => {
                                    errs.lock().unwrap().push(e);
                                }
                            }
                            done_counter.fetch_add(1, Ordering::Relaxed);
                        }));
                    }

                    for h in handles {
                        let _ = h.join();
                    }
                }
                _ => {
                    errors_list.lock().unwrap().push(
                        "Select a local Books folder on this device first to receive books."
                            .to_string(),
                    );
                }
            }
        }

        if !to_upload.is_empty() {
            let queue = Arc::new(Mutex::new(to_upload));
            let worker_count = PARALLEL_TRANSFERS.min(queue.lock().unwrap().len().max(1));
            let mut handles = Vec::new();

            for _ in 0..worker_count {
                let q = Arc::clone(&queue);
                let addr = peer_address.clone();
                let code = normalized.clone();
                let app_c = app.clone();
                let done_counter = Arc::clone(&completed_transfers);
                let up_counter = Arc::clone(&uploaded_count);
                let errs = Arc::clone(&errors_list);

                handles.push(thread::spawn(move || loop {
                    let next_item = q.lock().unwrap().pop();
                    let Some(item) = next_item else { break };
                    let current_idx = done_counter.load(Ordering::Relaxed) + 1;
                    let _ = app_c.emit(
                        "sync-progress",
                        SyncProgressEvent {
                            phase: "Sending books".to_string(),
                            current: current_idx.min(total_transfers),
                            total: total_transfers,
                            file_name: item.file_name.clone(),
                        },
                    );

                    match upload_pdf_to_peer(&addr, &code, &item) {
                        Ok(()) => {
                            up_counter.fetch_add(1, Ordering::Relaxed);
                        }
                        Err(e) => {
                            errs.lock().unwrap().push(e);
                        }
                    }
                    done_counter.fetch_add(1, Ordering::Relaxed);
                }));
            }

            for h in handles {
                let _ = h.join();
            }
        }
    }

    let final_errors = errors_list.lock().unwrap().clone();
    Ok(PeerSyncReport {
        peer_name: resp.device_name,
        progress_updated,
        pdfs_downloaded: downloaded_count.load(Ordering::Relaxed),
        pdfs_uploaded: uploaded_count.load(Ordering::Relaxed),
        errors: final_errors,
        merged_books: local_state.books,
    })
}
