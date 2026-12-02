# Folio

A fast, quiet, native desktop PDF library and synced reader built with **Tauri v2**, **React**, **TypeScript**, **Tailwind CSS**, and **`pdfjs-dist`**.

Designed for people who keep their own PDF library in a local or **Syncthing**-synced folder—instant opening, distraction-free reading, rename-proof progress tracking, and zero vendor lock-in.

---

## Download

Grab the latest Windows installer (`.exe` or `.msi`) from the [**Releases page**](https://github.com/danylovorobiovskyi-stack/folio/releases/latest) — no build tools required.

---

## Features

- **Instant Browser-Speed PDF Loading:** Uses Rust byte-range reads (`read_pdf_range`) paired with PDF.js `PDFDataRangeTransport`, so 50+ MB books open in milliseconds without loading the entire file into memory.
- **Virtualized HiDPI Reader:** Renders only `currentPage ± 2` canvases at native high-DPI sharpness with clean render-task cancellation, selectable text (`TextLayer`), continuous scroll and single-page modes, and instant pre-paint scroll/page restore.
- **Three Reading Shaders:** Toggle instantly (`T`) between **Obsidian Dark** (seamless dark reading), **Warm Paper** (low-glare sepia cream tint), and **Original**.
- **Auto-Hiding Minimal HUD:** Fades away completely while reading. Move to the top/bottom edge (or press `H`) for navigation, TOC outline drawer, bookmarks with notes, zoom controls, and an interactive progress scrubber with bookmark markers.
- **Rename-Proof Book Identity:** Identifies every PDF by the SHA-256 hash of its first 1 MB + file size—renaming or reorganizing files across devices never breaks progress, custom titles, or bookmarks.
- **Automatic Device Sync (Home & Long-Distance):** Folio automatically discovers other devices running Folio on your home network (Ethernet cable or Wi-Fi—zero IP typing), merges reading progress & bookmarks, and transfers missing PDFs in both directions so both libraries combine into one. For long distances, turn on **Get Internet Link** for a temporary private HTTPS link protected by your 6-digit code.
- **Categories & Book Origin:** Books are organized into categories (with smart auto-categorization and custom categories) and display which device each book originally came from.
- **Zero-Account Folder Sync:** Also writes and merges `.folio-progress.json` inside your Books folder for always-on OneDrive, Google Drive, Dropbox, or Syncthing sync (even when one device is off).
- **Optional Supabase Cloud Sync:** Ready-to-run `supabase/schema.sql` included if you also want cloud-synced reading progress.
- **Editorial Library Shelf:** Continue Reading hero cards, lazy `.webp` cover thumbnail cache, instant search (`/`), filters, sorting, and right-click metadata editing.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `/` (Library) | Focus instant search |
| `Esc` | Save & return to Library (or close drawer/modal) |
| `J` / `K` or `↓` / `↑` | Smooth scroll (or next/prev page in Single-Page mode) |
| `→` / `←` or `PgDn` / `PgUp` | Next / previous page |
| `T` | Cycle reading theme (Obsidian Dark → Warm Paper → Original) |
| `B` | Toggle bookmark on current page |
| `G` | Jump to page |
| `H` | Pin / hide HUD |
| `F` or `F11` | Toggle fullscreen |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` / `Ctrl + Scroll` | Zoom in / Zoom out / Fit Width |

---

## Tech Stack

- **Backend:** Rust (edition 2021), Tauri v2, `tauri-plugin-dialog`, `tauri-plugin-window-state`, `sha2`, `walkdir`, `serde`
- **Frontend:** Vite, React 18, TypeScript (strict), Tailwind CSS, `lucide-react`, `pdfjs-dist`
- **Storage & Sync:** Atomic local JSON (`state.json`), cached `.webp` thumbnails, Syncthing-safe `.folio-progress.json`, optional `@supabase/supabase-js`

---

## Development & Building

### Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Rust](https://rustup.rs/) (MSVC with Visual Studio C++ Build Tools, or Windows GNU/MinGW-w64)

### Run in Development

```bash
npm install
npm run tauri dev
```

### Build Native Installer

```bash
npm run tauri build
```

Installers (`.exe` NSIS and `.msi` on Windows) are output to `src-tauri/target/release/bundle/`.

---

## Syncing Across Devices

### Option 1: Syncthing Folder Sync (Default — Free, No Account)
1. Pair your `Books/` folder across devices with [Syncthing](https://syncthing.net/).
2. Point Folio at that folder on each device.
3. Keep **Settings → Folder Sync (Syncthing)** enabled—Folio keeps `.folio-progress.json` inside the folder and automatically merges progress and conflict files using last-write-wins.

### Option 2: Supabase Cloud Sync (Optional)
1. Run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase SQL Editor.
2. Enter your **Project URL** and **Anon Key** in Folio **Settings** and click **Test Connection & Sync Now**.

---

## License

MIT — see [LICENSE](LICENSE).
